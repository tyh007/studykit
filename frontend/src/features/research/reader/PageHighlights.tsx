/**
 * v0.5 P7b — the project's excerpts, drawn on the page they came from.
 *
 * Checked excerpts and unchecked ones look different. Opening one shows
 * the quote and, if it isn't checked yet, lets the user check it right
 * here, against the page: say what it shows, and it can back a point.
 * This is where highlights brought in from the old literature hub get
 * checked.
 */

import React from 'react';
import { useResearchDeps } from '../researchContext';
import { verifyEvidence } from '../../../application/research/researchUseCases';
import { isEvidenceReadyForVerification, type Evidence } from '../../../domain/research';
import { excerptsOnPage, findQuoteRange, savedPageRects, toPageRects, type PageRect } from './highlightGeometry';
import { CloseIcon } from '../../../components/ui/Icons';
import { useT } from '../../../shared/i18n';

export interface RenderedPage {
  readonly pageEl: HTMLElement;
  readonly textLayer: HTMLElement;
  readonly pageIndex: number;
}

function useWorkExcerpts(projectId: string, workId: string): readonly Evidence[] {
  const { repository } = useResearchDeps();
  const [rows, setRows] = React.useState<readonly Evidence[]>([]);
  React.useEffect(() => {
    let cancelled = false;
    const load = (): void => {
      void repository.listEvidence({ projectId }).then((all) => {
        if (!cancelled) setRows(all.filter((e) => e.workId === workId));
      });
    };
    load();
    const off = repository.subscribe(load);
    return () => {
      cancelled = true;
      off();
    };
  }, [repository, projectId, workId]);
  return rows;
}

interface Placed {
  readonly evidence: Evidence;
  readonly rects: readonly PageRect[] | null;
}

/** Overlay for the PDF page: highlights plus a marker to open each one. */
export function PageHighlights(props: {
  readonly projectId: string;
  readonly workId: string;
  /** 1-based page shown. */
  readonly pageNumber: number;
  readonly rendered: RenderedPage | null;
  readonly openId: string | null;
  readonly onOpen: (evidenceId: string) => void;
}): React.ReactElement | null {
  const t = useT();
  const placed = usePlacedExcerpts(props);
  // Numbered top to bottom, as they read on the page.
  const shown = placed
    .filter((p) => p.rects && p.rects.length > 0)
    .sort((a, b) => a.rects![0]!.y - b.rects![0]!.y || a.rects![0]!.x - b.rects![0]!.x);
  if (shown.length === 0) return null;
  return (
    <div className="reader-highlights" data-testid="reader-highlights">
      {shown.map(({ evidence, rects }, i) => {
        const checked = evidence.status === 'verified';
        const first = rects![0]!;
        return (
          <React.Fragment key={evidence.id}>
            {rects!.map((r, k) => (
              <div
                key={k}
                className={`reader-highlight${checked ? ' reader-highlight--checked' : ''}${props.openId === evidence.id ? ' reader-highlight--open' : ''}`}
                style={{ left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.width * 100}%`, height: `${r.height * 100}%` }}
              />
            ))}
            <button
              type="button"
              className={`reader-highlight-marker${checked ? ' reader-highlight-marker--checked' : ''}`}
              style={{ left: `${first.x * 100}%`, top: `${first.y * 100}%` }}
              aria-label={t(checked ? 'reader.hl.markerChecked' : 'reader.hl.marker', { n: i + 1, quote: evidence.exactQuote.slice(0, 80) })}
              data-testid={`reader-highlight-${evidence.id}`}
              onClick={() => props.onOpen(evidence.id)}
            >
              {i + 1}
            </button>
          </React.Fragment>
        );
      })}
    </div>
  );
}

function usePlacedExcerpts(props: { projectId: string; workId: string; pageNumber: number; rendered: RenderedPage | null }): Placed[] {
  const excerpts = useWorkExcerpts(props.projectId, props.workId);
  const onPage = React.useMemo(() => excerptsOnPage(excerpts, props.workId, props.pageNumber), [excerpts, props.workId, props.pageNumber]);
  const rendered = props.rendered && props.rendered.pageIndex === props.pageNumber - 1 ? props.rendered : null;
  return React.useMemo(
    () =>
      onPage.map((evidence) => {
        const saved = savedPageRects(evidence);
        if (saved) return { evidence, rects: saved };
        if (!rendered) return { evidence, rects: null };
        const range = findQuoteRange(rendered.textLayer, evidence.exactQuote);
        if (!range || typeof range.getClientRects !== 'function') return { evidence, rects: null };
        const rects = toPageRects(Array.from(range.getClientRects()), rendered.pageEl.getBoundingClientRect());
        return { evidence, rects: rects.length > 0 ? rects : null };
      }),
    [onPage, rendered],
  );
}

/**
 * The strip beside the page: how many excerpts this page has, the ones
 * that couldn't be placed on it, and the one the user opened.
 */
export function PageExcerptsPanel(props: {
  readonly projectId: string;
  readonly workId: string;
  readonly pageNumber: number;
  readonly rendered: RenderedPage | null;
  readonly openId: string | null;
  readonly onOpen: (evidenceId: string | null) => void;
  /** Drawn before the column while it is shown (its resize bar). */
  readonly before?: React.ReactNode;
  /** Collapsed by the reader: only `before` is drawn. */
  readonly collapsed?: boolean;
}): React.ReactElement | null {
  const t = useT();
  const placed = usePlacedExcerpts(props);
  const open = placed.find((p) => p.evidence.id === props.openId)?.evidence ?? null;
  // Wait for the page before saying an excerpt can't be found on it.
  const unplaced = props.rendered ? placed.filter((p) => !p.rects) : [];
  if (placed.length === 0) return null;
  const unchecked = placed.filter((p) => p.evidence.status !== 'verified').length;
  if (props.collapsed) return <>{props.before}</>;
  return (
    <>
    {props.before}
    <aside id="reader-page-excerpts" className="reader-excerpts" data-testid="reader-page-excerpts" aria-label={t('reader.hl.panel', { page: props.pageNumber })}>
      <p className="reader-excerpts__count">
        {t('reader.hl.count', { count: placed.length })}
        {unchecked > 0 ? ` · ${t('reader.hl.unchecked', { count: unchecked })}` : ''}
      </p>
      {open ? <ExcerptCard key={open.id} evidence={open} onClose={() => props.onOpen(null)} /> : null}
      {unplaced.length > 0 ? (
        <div className="reader-excerpts__unplaced">
          <p className="reader-excerpts__hint">{t('reader.hl.unplaced')}</p>
          <ul>
            {unplaced.map(({ evidence }) => (
              <li key={evidence.id}>
                <button type="button" className="reader-excerpts__link" onClick={() => props.onOpen(evidence.id)}>
                  “{evidence.exactQuote.length > 70 ? `${evidence.exactQuote.slice(0, 70)}…` : evidence.exactQuote}”
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </aside>
    </>
  );
}

function ExcerptCard(props: { readonly evidence: Evidence; readonly onClose: () => void }): React.ReactElement {
  const t = useT();
  const { repository } = useResearchDeps();
  const e = props.evidence;
  const checked = e.status === 'verified';
  const [meaning, setMeaning] = React.useState(e.userInterpretation);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const ready = isEvidenceReadyForVerification({ locator: e.locator, exactQuote: e.exactQuote, userInterpretation: meaning });

  const check = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await verifyEvidence(repository, { evidenceId: e.id, userInterpretation: meaning.trim() });
    } catch (err) {
      setError(err instanceof Error ? err.message : t('reader.hl.checkFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="reader-excerpt-card" data-testid="reader-excerpt-card">
      <header>
        <span className={`reader-excerpt-card__status${checked ? ' is-checked' : ''}`}>{checked ? t('reader.hl.checked') : t('reader.hl.notChecked')}</span>
        <button type="button" className="btn btn-ghost btn-sm" onClick={props.onClose} aria-label={t('reader.hl.close')}>
          <CloseIcon size="sm" />
        </button>
      </header>
      <blockquote>{e.exactQuote}</blockquote>
      {e.note ? <p className="reader-excerpt-card__note">{e.note}</p> : null}
      {checked ? (
        <p className="reader-excerpt-card__meaning">{e.userInterpretation}</p>
      ) : (
        <>
          <label className="reader-excerpt-card__label" htmlFor={`meaning-${e.id}`}>
            {t('reader.hl.meaning')}
          </label>
          <textarea id={`meaning-${e.id}`} rows={3} value={meaning} onChange={(ev) => setMeaning(ev.currentTarget.value)} />
          {!e.locator.assetId ? <p className="reader-excerpt-card__note">{t('reader.hl.noFile')}</p> : null}
          <button type="button" className="btn btn-primary btn-sm" disabled={!ready || busy} onClick={() => void check()}>
            {busy ? t('reader.saving') : t('reader.hl.mark')}
          </button>
          {error ? <p role="alert">{error}</p> : null}
        </>
      )}
    </section>
  );
}
