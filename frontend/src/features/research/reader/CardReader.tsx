/**
 * StudyKit v0.6 — reading a source inside its board card (plan §3.1).
 *
 * Shows one page at a time; select text on it and "Excerpt this" saves
 * an excerpt with its page and position (the same `captureExcerpt` the
 * full reader uses), so it appears in the source card and in every
 * other view at once. Excerpts already taken are highlighted on the
 * page.
 *
 * The board decides which card is open and on which page; this
 * component only reports the page count and asks for page changes.
 * Loaded on first use: pdf.js stays out of the board's own chunk.
 */

import React from 'react';
import PdfViewer from './PdfViewer';
import { PageHighlights, type RenderedPage } from './PageHighlights';
import { toPageRects, type PageRect } from './highlightGeometry';
import { MAX_EXCERPT_CHARS, buildPageLocator } from './pageLocator';
import { useResearchDeps } from '../researchContext';
import { captureExcerpt } from '../../../application/research/researchUseCases';
import { importAcquiredPdf, importLocalPdf } from '../../../application/research/importLocalPdf';
import { resolveWorkReaderSource, type WorkReaderSourceResult } from '../../../application/research/workReaderSource';
import type { Work } from '../../../domain/research';
import { useT } from '../../../shared/i18n';
import { Icon } from '../../../components/ui/Icons';
import './card-reader.css';

export interface CardReaderProps {
  readonly projectId: string;
  readonly workId: string;
  /** 1-based. */
  readonly page: number;
  readonly onPageChange: (page: number) => void;
  readonly onPageCount: (count: number) => void;
  readonly onClose: () => void;
  /** Open the full reader (its own tab). */
  readonly onOpenFull?: (page: number) => void;
}

interface Selected {
  readonly text: string;
  readonly page: number;
  readonly rects?: readonly PageRect[];
}

export default function CardReader(props: CardReaderProps): React.ReactElement {
  const t = useT();
  const deps = useResearchDeps();
  const [work, setWork] = React.useState<Work | null | undefined>(undefined);
  const [source, setSource] = React.useState<WorkReaderSourceResult | null>(null);
  const [rendered, setRendered] = React.useState<RenderedPage | null>(null);
  const [openExcerpt, setOpenExcerpt] = React.useState<string | null>(null);
  const [count, setCount] = React.useState(0);
  const [selected, setSelected] = React.useState<Selected | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState<{ kind: 'saved' | 'error'; text: string } | null>(null);
  const [importing, setImporting] = React.useState(false);
  const areaRef = React.useRef<HTMLDivElement>(null);
  const fileRef = React.useRef<HTMLInputElement>(null);
  const pageIndex = Math.max(0, props.page - 1);

  // The work, kept current (a PDF added elsewhere shows up here).
  React.useEffect(() => {
    let live = true;
    const load = () =>
      void deps.repository.getWork(props.workId).then((w) => {
        if (live) setWork(w);
      });
    load();
    const off = deps.repository.subscribe(load);
    return () => {
      live = false;
      off();
    };
  }, [deps.repository, props.workId]);

  // Its file. Re-resolved only when the attached files change.
  const assetKey = work ? work.assetIds.join(',') : '';
  React.useEffect(() => {
    if (!work) return;
    let live = true;
    void resolveWorkReaderSource(deps.repository, work, deps.sourceAssets).then((r) => {
      if (live) setSource(r);
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deps.repository, deps.sourceAssets, work?.id, assetKey]);

  // The viewer reloads the file whenever this callback changes, so it must not.
  const onPageCount = props.onPageCount;
  const countRef = React.useRef(onPageCount);
  countRef.current = onPageCount;
  const reportCount = React.useCallback((n: number) => {
    setCount(n);
    countRef.current(n);
  }, []);

  // A text selection inside the page becomes the thing to excerpt.
  React.useEffect(() => {
    const read = () => {
      const sel = window.getSelection?.();
      const area = areaRef.current;
      if (!sel || sel.isCollapsed || sel.rangeCount === 0 || !area) return setSelected(null);
      const range = sel.getRangeAt(0);
      if (!area.contains(range.commonAncestorContainer)) return;
      const text = sel.toString().replace(/\s+/g, ' ').trim();
      if (!text) return setSelected(null);
      const pageEl = area.querySelector('[data-testid="pdf-page"]');
      const rects =
        pageEl && typeof range.getClientRects === 'function'
          ? toPageRects(Array.from(range.getClientRects()), pageEl.getBoundingClientRect())
          : [];
      setSelected({ text, page: props.page, ...(rects.length > 0 ? { rects } : {}) });
      setMessage(null);
    };
    document.addEventListener('mouseup', read);
    document.addEventListener('keyup', read);
    return () => {
      document.removeEventListener('mouseup', read);
      document.removeEventListener('keyup', read);
    };
  }, [props.page]);

  React.useEffect(() => {
    setSelected(null);
    setOpenExcerpt(null);
  }, [props.page]);

  const save = async () => {
    if (!selected || !work || busy) return;
    const truncated = selected.text.length > MAX_EXCERPT_CHARS;
    const text = selected.text.slice(0, MAX_EXCERPT_CHARS);
    const assetId = source?.kind === 'ok' ? source.source.assetId : undefined;
    setBusy(true);
    try {
      await captureExcerpt(deps.repository, {
        projectId: props.projectId,
        workId: work.id,
        // A cut selection no longer matches its rectangles; the text search places it instead.
        locator: buildPageLocator(work.id, assetId, selected.page, text, truncated ? undefined : selected.rects),
        exactQuote: text,
      });
      setMessage({ kind: 'saved', text: t(truncated ? 'cardReader.savedCut' : 'cardReader.saved', { page: selected.page }) });
      setSelected(null);
      window.getSelection?.()?.removeAllRanges();
    } catch (error) {
      setMessage({ kind: 'error', text: t('cardReader.saveFailed', { message: error instanceof Error ? error.message : String(error) }) });
    } finally {
      setBusy(false);
    }
  };

  const importPdf = () => {
    if (!work) return;
    setMessage(null);
    if (!deps.sourceAssets) {
      fileRef.current?.click();
      return;
    }
    const bridge = deps.sourceAssets;
    setImporting(true);
    void bridge
      .choosePdf()
      .then(async (acquired) => {
        if (!acquired) return;
        try {
          await importAcquiredPdf(deps.repository, { projectId: props.projectId, acquired, existingWorkId: work.id });
        } catch (error) {
          await bridge.discard(acquired.assetId).catch(() => undefined);
          throw error;
        }
      })
      .catch((error: unknown) => setMessage({ kind: 'error', text: t('cardReader.importFailed', { message: error instanceof Error ? error.message : String(error) }) }))
      .finally(() => setImporting(false));
  };

  const importFile = async (file: File) => {
    if (!work) return;
    setImporting(true);
    try {
      await importLocalPdf(deps.repository, { projectId: props.projectId, file, existingWorkId: work.id });
    } catch (error) {
      setMessage({ kind: 'error', text: t('cardReader.importFailed', { message: error instanceof Error ? error.message : String(error) }) });
    } finally {
      setImporting(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const title = work?.title || t('board.source.untitled');
  const canTurn = source?.kind === 'ok' && count > 0;

  return (
    <div className="card-reader" data-card-reader="" data-testid="card-reader">
      {/* The bar is where the card is dragged from while it is open. */}
      <header className="card-reader__bar" data-board-grip="">
        <Icon name="read" size="sm" />
        <p className="card-reader__title" title={title}>
          {title}
        </p>
        <div className="card-reader__pager" role="group" aria-label={t('cardReader.pages')}>
          <button
            type="button"
            className="card-reader__button"
            onClick={() => props.onPageChange(props.page - 1)}
            disabled={!canTurn || props.page <= 1}
            aria-label={t('cardReader.previous')}
            title={t('cardReader.previous')}
          >
            <Icon name="chevronLeft" size="sm" />
          </button>
          <span className="card-reader__page-number" aria-live="polite" data-testid="card-reader-page">
            {count > 0 ? t('cardReader.pageOf', { page: props.page, count }) : t('board.page', { page: props.page })}
          </span>
          <button
            type="button"
            className="card-reader__button"
            onClick={() => props.onPageChange(props.page + 1)}
            disabled={!canTurn || props.page >= count}
            aria-label={t('cardReader.next')}
            title={t('cardReader.next')}
          >
            <Icon name="chevronRight" size="sm" />
          </button>
        </div>
        {props.onOpenFull && (
          <button
            type="button"
            className="card-reader__button"
            onClick={() => props.onOpenFull?.(props.page)}
            aria-label={t('cardReader.openFull')}
            title={t('cardReader.openFull')}
          >
            <Icon name="externalLink" size="sm" />
          </button>
        )}
        <button type="button" className="card-reader__button" onClick={props.onClose} aria-label={t('cardReader.close')} title={t('cardReader.close')} data-testid="card-reader-close">
          <Icon name="close" size="sm" />
        </button>
      </header>

      <div ref={areaRef} className="card-reader__page">
        {work === null ? (
          <p className="card-reader__hint">{t('board.card.gone')}</p>
        ) : !source ? (
          <p className="card-reader__hint" role="status">
            {t('cardReader.opening')}
          </p>
        ) : source.kind === 'ok' && work ? (
          <PdfViewer
            source={source.source}
            currentPageIndex={pageIndex}
            totalPages={count}
            onPageChange={(i) => props.onPageChange(i + 1)}
            onTotalPagesChange={reportCount}
            zoom={100}
            onZoomChange={() => undefined}
            showToolbar={false}
            loadingLabel={t('cardReader.opening')}
            onPageRendered={setRendered}
            annotationOverlay={
              <PageHighlights
                projectId={props.projectId}
                workId={work.id}
                pageNumber={props.page}
                rendered={rendered}
                openId={openExcerpt}
                onOpen={setOpenExcerpt}
              />
            }
          />
        ) : (
          <div className="card-reader__hint">
            <p>{t('cardReader.noFile')}</p>
            <button type="button" className="card-reader__action" onClick={importPdf} disabled={importing || !work}>
              <Icon name="upload" size="sm" />
              <span>{t(importing ? 'cardReader.importing' : 'cardReader.import')}</span>
            </button>
          </div>
        )}
      </div>

      <footer className="card-reader__footer">
        {selected ? (
          <div className="card-reader__selection" role="group" aria-label={t('cardReader.selection')}>
            <span className="card-reader__selection-text">{selected.text}</span>
            <button
              type="button"
              className="card-reader__action card-reader__action--primary"
              // Keep the text selected while the button is pressed.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => void save()}
              disabled={busy}
              data-testid="card-reader-excerpt"
            >
              <Icon name="excerpt" size="sm" />
              <span>{t('cardReader.excerpt')}</span>
            </button>
          </div>
        ) : message ? (
          <p className={`card-reader__message is-${message.kind}`} role={message.kind === 'error' ? 'alert' : 'status'}>
            {message.text}
          </p>
        ) : (
          <p className="card-reader__hint-line">{t('cardReader.hint')}</p>
        )}
      </footer>
      <input
        ref={fileRef}
        type="file"
        accept="application/pdf,.pdf"
        hidden
        onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          if (file) void importFile(file);
        }}
      />
    </div>
  );
}
