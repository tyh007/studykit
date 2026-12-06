/**
 * v0.6 W4 (plan §3.3, §7.6): a piece of writing opened in its board card.
 *
 * Sections in order, each with who looks after it, and its paragraphs.
 * Every paragraph shows the sources behind it (each opens the source at
 * its page) and, when others write the same text, who is changing it now
 * or changed it last. One person per paragraph: clicking into one takes
 * it; leaving it, 30 s without typing or losing the connection frees it.
 * Paragraphs are saved while typing (a short pause), so others see a
 * change within about two seconds.
 *
 * A paragraph changed here and by someone else at the same time (one of
 * them offline) is never overwritten: both versions are shown, and the
 * writer chooses.
 */

import React from 'react';
import './writing.css';
import { useResearchDeps } from '../research/researchContext';
import { useI18n, useT, type MessageKey, type Translate } from '../../shared/i18n';
import { Icon } from '../../components/ui/Icons';
import { addSection, deleteStatement, renameOutput, updateStatement, attachSupport } from '../../application/output/outputUseCases';
import { documentOutline, insertParagraph, moveNeighbour, moveParagraph, renameSection, setSectionOwner } from '../../application/output/writingUseCases';
import { buildExport, citedPlaces, exportFileBase, toDocx, toHtml, toPlainText } from '../../application/output/documentExport';
import { isChineseStyle, type CitationLanguage, type CitationStyle } from '../../application/output/citationFormatting';
import type { OutputSection, OutputStatement } from '../../domain/output';
import type { Evidence, Work } from '../../domain/research';
import type { KeptAside } from '../../application/sync/keptAside';
import { CHANGED_SHOWN_MS, IDLE_RELEASE_MS, LOCK_RENEW_MS, SAVE_DELAY_MS, SOLO_WRITING, type WritingCollab, type WritingPerson } from './collab';
import { useWritingDocument, type WritingDocument } from './useWritingDocument';

export interface DraftWriterProps {
  readonly projectId: string;
  readonly outputId: string;
  readonly view: 'write' | 'report';
  readonly onView: (view: 'write' | 'report') => void;
  readonly onClose: () => void;
  readonly collab?: WritingCollab;
  /** Open a source at a page (in its card on the board, or the reader). */
  readonly onOpenSource?: (workId: string, page?: number) => void;
  /** Open the full writing editor (citation checks, AI drafts). */
  readonly onOpenFull?: () => void;
  /** The source report, shown in place of the text. */
  readonly report?: React.ReactNode;
}

const STYLES: readonly { readonly id: CitationStyle; readonly label: MessageKey }[] = [
  { id: 'apa', label: 'output.style.apa' },
  { id: 'mla', label: 'output.style.mla' },
  { id: 'chicago-author-date', label: 'output.style.chicago' },
  { id: 'gb-t-7714-author-date', label: 'output.style.gbt' },
  { id: 'gb-t-7714-numeric', label: 'output.style.gbtNumeric' },
];

export function DraftWriter(props: DraftWriterProps): React.ReactElement {
  const t = useT();
  const { repository } = useResearchDeps();
  const collab = props.collab ?? SOLO_WRITING;
  const load = useWritingDocument(repository, props.projectId, props.outputId);
  const [problem, setProblem] = React.useState<string | null>(null);
  const attempt = React.useCallback(
    async (work: () => Promise<unknown>) => {
      try {
        await work();
        setProblem(null);
      } catch (error) {
        setProblem(t('writing.failed', { message: error instanceof Error ? error.message.replace(/^\w+: /, '') : String(error) }));
      }
    },
    [t],
  );

  const onKeyDown = (e: React.KeyboardEvent) => {
    // Esc in a paragraph leaves it (saved); the board closes the card on the next Esc.
    if (e.key === 'Escape' && e.target instanceof HTMLTextAreaElement) {
      e.preventDefault();
      e.stopPropagation();
      e.target.blur();
    }
  };

  const title = load.status === 'ready' ? load.doc.output.title : t('writing.label');
  return (
    <div className="writer" data-card-reader="" data-testid="writer" onKeyDown={onKeyDown}>
      <header className="writer__bar" data-board-grip="">
        <Icon name="pen" size="sm" />
        <p className="writer__bar-title" title={title}>
          {title}
        </p>
        <div className="writer__tabs" role="tablist" aria-label={t('writing.label')}>
          {(['write', 'report'] as const).map((v) => (
            <button
              key={v}
              type="button"
              role="tab"
              aria-selected={props.view === v}
              className={`writer__tab${props.view === v ? ' is-current' : ''}`}
              onClick={() => props.onView(v)}
              data-testid={`writer-tab-${v}`}
            >
              {t(v === 'write' ? 'writing.tab.write' : 'writing.tab.report')}
            </button>
          ))}
        </div>
        {props.onOpenFull && (
          <button type="button" className="writer__icon" onClick={props.onOpenFull} title={t('writing.openFull')} aria-label={t('writing.openFull')} data-testid="writer-open-full">
            <Icon name="externalLink" size="sm" />
          </button>
        )}
        <button type="button" className="writer__icon" onClick={props.onClose} title={t('writing.close')} aria-label={t('writing.close')} data-testid="writer-close">
          <Icon name="close" size="sm" />
        </button>
      </header>
      {problem && (
        <p className="writer__problem" role="alert">
          <Icon name="warning" size="sm" /> {problem}
        </p>
      )}
      <div className="writer__body">
        {load.status === 'loading' ? (
          <p className="writer__muted" role="status">
            {t('writing.loading')}
          </p>
        ) : load.status === 'missing' ? (
          <p className="writer__muted">{t('writing.missing')}</p>
        ) : props.view === 'report' ? (
          props.report ?? null
        ) : (
          <WriterText doc={load.doc} collab={collab} attempt={attempt} {...(props.onOpenSource ? { onOpenSource: props.onOpenSource } : {})} />
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The text
// ---------------------------------------------------------------------------

interface TextProps {
  readonly doc: WritingDocument;
  readonly collab: WritingCollab;
  readonly attempt: (work: () => Promise<unknown>) => Promise<void>;
  readonly onOpenSource?: (workId: string, page?: number) => void;
}

function WriterText({ doc, collab, attempt, onOpenSource }: TextProps): React.ReactElement {
  const t = useT();
  const { repository } = useResearchDeps();
  const outline = React.useMemo(() => documentOutline(doc.sections, doc.statements), [doc.sections, doc.statements]);
  const evidenceById = React.useMemo(() => new Map(doc.evidence.map((e) => [e.id, e])), [doc.evidence]);
  const workById = React.useMemo(() => new Map(doc.works.map((w) => [w.id, w])), [doc.works]);
  const nameOf = React.useCallback((userId: string | undefined | null) => (userId && collab.names[userId]) || t('writing.someone'), [collab.names, t]);

  // Paragraphs this person may still change while offline: held before the drop, or added since.
  const ownedOffline = React.useRef(new Set<string>());

  // Paragraphs someone else just changed: marked for a few seconds.
  const seen = React.useRef<Map<string, string> | null>(null);
  const [changed, setChanged] = React.useState<ReadonlyMap<string, string>>(new Map());
  React.useEffect(() => {
    const before = seen.current;
    seen.current = new Map(doc.statements.map((s) => [s.id, s.body]));
    if (!before) return;
    const fresh = doc.statements.filter((s) => before.has(s.id) && before.get(s.id) !== s.body && s.updatedBy && s.updatedBy !== collab.me);
    if (fresh.length === 0) return;
    setChanged((prev) => {
      const next = new Map(prev);
      for (const s of fresh) next.set(s.id, s.updatedBy!);
      return next;
    });
    const timer = setTimeout(() => {
      setChanged((prev) => {
        const next = new Map(prev);
        for (const s of fresh) next.delete(s.id);
        return next;
      });
    }, CHANGED_SHOWN_MS);
    return () => clearTimeout(timer);
  }, [doc.statements, collab.me]);

  const paragraphs = outline.flatMap((o) => o.paragraphs);
  const backed = paragraphs.filter((p) => citedPlaces(p, doc.supports, doc.citations, evidenceById).length > 0).length;
  const keptById = React.useMemo(() => new Map(collab.kept.map((k) => [k.entityId, k])), [collab.kept]);
  const verifiedExcerpts = React.useMemo(() => doc.evidence.filter((e) => e.status === 'verified'), [doc.evidence]);

  const busy = (id: string | undefined): boolean => Boolean(id && collab.holders.has(id));

  return (
    <div className="writer__text">
      <TitleField
        value={doc.output.title}
        disabled={!collab.canWrite}
        onSave={(title) => attempt(() => renameOutput(repository, { outputId: doc.output.id, title }))}
      />
      <p className="writer__summary" data-testid="writer-summary">
        <span>{t('writing.status', { backed, count: paragraphs.length })}</span>
        {collab.mode === 'live' && <span className="writer__mode">{t('writing.mode.live')}</span>}
        {collab.mode === 'offline' && <span className="writer__mode is-offline">{t('writing.mode.offline')}</span>}
        {!collab.canWrite && <span className="writer__mode">{t('writing.readOnly')}</span>}
      </p>
      <ExportBar doc={doc} />

      {outline.map(({ section, paragraphs: list }, si) => (
        <section key={section.id} className="writer__section" aria-label={section.title} data-testid="writer-section">
          <SectionHeading
            section={section}
            number={si + 1}
            collab={collab}
            nameOf={nameOf}
            onRename={(title) => attempt(() => renameSection(repository, { sectionId: section.id, title }))}
            onOwner={(owner) =>
              attempt(async () => {
                await setSectionOwner(repository, { sectionId: section.id, owner });
                collab.ownerSet?.({ sectionId: section.id, outputTitle: doc.output.title, sectionTitle: section.title, sectionNumber: si + 1, owner });
              })
            }
          />
          <InsertPoint
            show={collab.canWrite}
            blocked={busy(list[0]?.id)}
            onInsert={(body) =>
              attempt(async () => {
                const s = await insertParagraph(repository, { sectionId: section.id, after: null, body });
                ownedOffline.current.add(s.id);
              })
            }
          />
          {list.map((p, pi) => {
            const next = list[pi + 1];
            const prev = list[pi - 1];
            return (
              <React.Fragment key={p.id}>
                <Paragraph
                  statement={p}
                  number={pi + 1}
                  collab={collab}
                  nameOf={nameOf}
                  changedBy={changed.get(p.id) ?? null}
                  kept={keptById.get(p.id) ?? null}
                  ownedOffline={ownedOffline.current}
                  sources={citedPlaces(p, doc.supports, doc.citations, evidenceById)}
                  workById={workById}
                  excerpts={verifiedExcerpts}
                  canMoveUp={Boolean(prev) && !busy(prev?.id)}
                  canMoveDown={Boolean(next) && !busy(next?.id)}
                  attempt={attempt}
                  onMove={(offset) => attempt(() => moveParagraph(repository, { statementId: p.id, offset }))}
                  onRemove={() => attempt(() => deleteStatement(repository, { statementId: p.id }))}
                  onAttach={(evidenceId) => attempt(() => attachSupport(repository, { statementId: p.id, ref: { kind: 'evidence', id: evidenceId }, relation: 'supports' }))}
                  {...(onOpenSource ? { onOpenSource } : {})}
                />
                <InsertPoint
                  show={collab.canWrite}
                  blocked={busy(p.id) || busy(next?.id)}
                  onInsert={(body) =>
                    attempt(async () => {
                      const s = await insertParagraph(repository, { sectionId: section.id, after: p.id, body });
                      ownedOffline.current.add(s.id);
                    })
                  }
                />
              </React.Fragment>
            );
          })}
        </section>
      ))}
      {collab.canWrite && (
        <button
          type="button"
          className="writer__add-section"
          onClick={() => void attempt(() => addSection(repository, { outputId: doc.output.id, title: t('writing.section.new', { n: outline.length + 1 }) }))}
          data-testid="writer-add-section"
        >
          <Icon name="add" size="sm" /> {t('writing.section.add')}
        </button>
      )}
    </div>
  );
}

function TitleField(props: { value: string; disabled: boolean; onSave: (title: string) => Promise<void> }): React.ReactElement {
  const t = useT();
  const [draft, setDraft] = React.useState(props.value);
  React.useEffect(() => setDraft(props.value), [props.value]);
  return (
    <input
      className="writer__title"
      value={draft}
      disabled={props.disabled}
      aria-label={t('writing.title')}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft.trim() && draft.trim() !== props.value) void props.onSave(draft);
        else setDraft(props.value);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
      }}
      data-testid="writer-title"
    />
  );
}

function SectionHeading(props: {
  section: OutputSection;
  number: number;
  collab: WritingCollab;
  nameOf: (userId: string | undefined) => string;
  onRename: (title: string) => Promise<void>;
  onOwner: (owner: string | null) => Promise<void>;
}): React.ReactElement {
  const t = useT();
  const { section, collab } = props;
  const [draft, setDraft] = React.useState(section.title);
  React.useEffect(() => setDraft(section.title), [section.title]);
  const people: readonly WritingPerson[] = collab.members;
  return (
    <div className="writer__section-head">
      <span className="writer__section-number">§{props.number}</span>
      <input
        className="writer__section-title"
        value={draft}
        disabled={!collab.canWrite}
        aria-label={t('writing.section.title')}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          if (draft.trim() && draft.trim() !== section.title) void props.onRename(draft);
          else setDraft(section.title);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
        data-testid="writer-section-title"
      />
      {collab.canWrite && people.length > 0 ? (
        <label className="writer__owner">
          <span className="sk-visually-hidden">{t('writing.section.owner')}</span>
          <select
            value={section.owner ?? ''}
            onChange={(e) => void props.onOwner(e.target.value || null)}
            title={t('writing.section.owner')}
            data-testid="writer-section-owner"
          >
            <option value="">{t('writing.section.nobody')}</option>
            {people.map((p) => (
              <option key={p.userId} value={p.userId}>
                {t('writing.section.ownedBy', { name: p.name })}
              </option>
            ))}
          </select>
        </label>
      ) : section.owner ? (
        <span className="writer__owner-label" data-testid="writer-section-owner-label">
          {t('writing.section.ownedBy', { name: props.nameOf(section.owner) })}
        </span>
      ) : null}
    </div>
  );
}

/** Between paragraphs: add one here (unless someone is changing a paragraph on either side). */
function InsertPoint(props: { show: boolean; blocked: boolean; onInsert: (body: string) => Promise<void> }): React.ReactElement | null {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  const [draft, setDraft] = React.useState('');
  if (!props.show) return null;
  if (!open) {
    return (
      <div className="writer__insert">
        <button
          type="button"
          className="writer__insert-button"
          disabled={props.blocked}
          onClick={() => setOpen(true)}
          title={props.blocked ? t('writing.paragraph.busyNeighbour') : t('writing.paragraph.add')}
          aria-label={t('writing.paragraph.add')}
          data-testid="writer-insert"
        >
          <Icon name="add" size="sm" />
        </button>
      </div>
    );
  }
  const finish = () => {
    const body = draft.trim();
    setOpen(false);
    setDraft('');
    if (body) void props.onInsert(body);
  };
  return (
    <textarea
      className="writer__paragraph-input"
      autoFocus
      value={draft}
      placeholder={t('writing.paragraph.placeholder')}
      aria-label={t('writing.paragraph.add')}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={finish}
      rows={3}
      data-testid="writer-new-paragraph"
    />
  );
}

// ---------------------------------------------------------------------------
// One paragraph
// ---------------------------------------------------------------------------

interface ParagraphProps {
  readonly statement: OutputStatement;
  readonly number: number;
  readonly collab: WritingCollab;
  readonly nameOf: (userId: string | undefined | null) => string;
  readonly changedBy: string | null;
  readonly kept: KeptAside | null;
  readonly ownedOffline: Set<string>;
  readonly sources: readonly { readonly workId: string; readonly page?: number }[];
  readonly workById: ReadonlyMap<string, Work>;
  readonly excerpts: readonly Evidence[];
  readonly canMoveUp: boolean;
  readonly canMoveDown: boolean;
  readonly attempt: (work: () => Promise<unknown>) => Promise<void>;
  readonly onMove: (offset: -1 | 1) => Promise<void>;
  readonly onRemove: () => Promise<void>;
  readonly onAttach: (evidenceId: string) => Promise<void>;
  readonly onOpenSource?: (workId: string, page?: number) => void;
}

function Paragraph(props: ParagraphProps): React.ReactElement {
  const t = useT();
  const { repository } = useResearchDeps();
  const { statement, collab } = props;
  const id = statement.id;
  const holder = collab.holders.get(id) ?? null;
  const typing = collab.typing.get(id) ?? null;
  const offlineBlocked = collab.mode === 'offline' && !props.ownedOffline.has(id);
  const canEdit = collab.canWrite && !holder && !offlineBlocked;

  /** The text being typed; null when not editing this paragraph. */
  const [draft, setDraft] = React.useState<string | null>(null);
  const draftRef = React.useRef<string | null>(null);
  draftRef.current = draft;
  const saved = React.useRef(statement.body);
  const timers = React.useRef<{ save?: ReturnType<typeof setTimeout>; idle?: ReturnType<typeof setTimeout> }>({});
  const lastRenew = React.useRef(0);
  const areaRef = React.useRef<HTMLTextAreaElement>(null);
  const [confirmRemove, setConfirmRemove] = React.useState(false);
  const [emptyNote, setEmptyNote] = React.useState(false);

  // What others see is the stored text; while not typing, show the latest.
  React.useEffect(() => {
    if (draftRef.current === null) saved.current = statement.body;
  }, [statement.body]);

  const save = React.useCallback(async () => {
    clearTimeout(timers.current.save);
    const text = draftRef.current;
    if (text === null) return;
    const body = text.trim();
    if (!body || body === saved.current.trim()) return;
    saved.current = body;
    await props.attempt(() => updateStatement(repository, { statementId: id, body }));
  }, [id, repository, props]);

  const leave = React.useCallback(() => {
    clearTimeout(timers.current.idle);
    const text = draftRef.current;
    void save();
    if (text !== null && !text.trim()) setEmptyNote(true);
    setDraft(null);
    collab.release(id);
  }, [save, collab, id]);

  // Leaving the writer (or the card closing) leaves the paragraph, saved.
  const leaveRef = React.useRef(leave);
  leaveRef.current = leave;
  React.useEffect(() => () => {
    if (draftRef.current !== null) leaveRef.current();
  }, []);

  const armIdle = () => {
    clearTimeout(timers.current.idle);
    // Thirty seconds without typing: save, let go, and leave the field.
    timers.current.idle = setTimeout(() => areaRef.current?.blur(), IDLE_RELEASE_MS);
  };

  const onFocus = () => {
    if (!canEdit) return;
    setEmptyNote(false);
    setDraft(statement.body);
    saved.current = statement.body;
    collab.acquire(id);
    lastRenew.current = Date.now();
    if (collab.mode === 'live') props.ownedOffline.add(id);
    armIdle();
  };

  const onChange = (value: string) => {
    if (draftRef.current === null) return;
    setDraft(value);
    collab.typed(id);
    const now = Date.now();
    if (now - lastRenew.current > LOCK_RENEW_MS) {
      lastRenew.current = now;
      collab.renew(id);
    }
    clearTimeout(timers.current.save);
    timers.current.save = setTimeout(() => void save(), SAVE_DELAY_MS);
    armIdle();
  };

  // Someone else took it (they asked a moment earlier): keep what was typed, saved, and let go.
  React.useEffect(() => {
    if (holder && draftRef.current !== null) {
      void save();
      setDraft(null);
    }
  }, [holder, save]);

  const shown = draft ?? statement.body;
  const label = t('writing.paragraph.label', { n: props.number });
  return (
    <div
      className={`writer__paragraph${holder ? ' is-held' : ''}${draft !== null ? ' is-editing' : ''}${props.changedBy ? ' is-changed' : ''}${props.kept ? ' has-kept' : ''}`}
      data-testid="writer-paragraph"
      data-statement-id={id}
    >
      <AutoTextarea
        ref={areaRef}
        className="writer__paragraph-input"
        value={shown}
        readOnly={!canEdit}
        aria-label={label}
        aria-readonly={!canEdit}
        placeholder={t('writing.paragraph.placeholder')}
        onFocus={onFocus}
        onChange={(value) => onChange(value)}
        onBlur={leave}
        data-testid="writer-paragraph-input"
      />
      <div className="writer__paragraph-meta">
        {holder ? (
          <span className="writer__who is-holding" data-testid="writer-paragraph-holder">
            <Icon name="pen" size="sm" /> {typing ? t('writing.paragraph.typing', { name: holder.name }) : t('writing.paragraph.heldBy', { name: holder.name })}
          </span>
        ) : props.changedBy ? (
          <span className="writer__who is-changed" data-testid="writer-paragraph-changed">
            {t('writing.paragraph.changedBy', { name: props.nameOf(props.changedBy) })}
          </span>
        ) : offlineBlocked && collab.canWrite ? (
          <span className="writer__who">{t('writing.paragraph.offlineWait')}</span>
        ) : null}
        {emptyNote && (
          <span className="writer__who" role="status">
            {t('writing.paragraph.empty')}
          </span>
        )}
        <Sources sources={props.sources} workById={props.workById} {...(props.onOpenSource ? { onOpenSource: props.onOpenSource } : {})} />
        {collab.canWrite && (
          <span className="writer__paragraph-tools">
            {props.excerpts.length > 0 && canEdit && <AttachSource excerpts={props.excerpts} workById={props.workById} onAttach={props.onAttach} />}
            <button
              type="button"
              className="writer__icon"
              disabled={!canEdit || !props.canMoveUp}
              onClick={() => void props.onMove(-1)}
              title={t('writing.paragraph.moveUp')}
              aria-label={t('writing.paragraph.moveUp')}
            >
              <Icon name="arrowUp" size="sm" />
            </button>
            <button
              type="button"
              className="writer__icon"
              disabled={!canEdit || !props.canMoveDown}
              onClick={() => void props.onMove(1)}
              title={t('writing.paragraph.moveDown')}
              aria-label={t('writing.paragraph.moveDown')}
            >
              <Icon name="arrowDown" size="sm" />
            </button>
            <button
              type="button"
              className={`writer__icon${confirmRemove ? ' is-danger' : ''}`}
              disabled={!canEdit}
              onClick={() => {
                if (!confirmRemove) {
                  setConfirmRemove(true);
                  setTimeout(() => setConfirmRemove(false), 4000);
                  return;
                }
                void props.onRemove();
              }}
              title={confirmRemove ? t('writing.paragraph.removeConfirm') : t('writing.paragraph.remove')}
              aria-label={confirmRemove ? t('writing.paragraph.removeConfirm') : t('writing.paragraph.remove')}
              data-testid="writer-paragraph-remove"
            >
              <Icon name="trash" size="sm" />
            </button>
          </span>
        )}
      </div>
      {props.kept && <KeptChoice kept={props.kept} holder={holder} collab={collab} nameOf={props.nameOf} statementId={id} attempt={props.attempt} />}
    </div>
  );
}

const AutoTextarea = React.forwardRef<
  HTMLTextAreaElement,
  Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, 'onChange'> & { value: string; onChange: (value: string) => void; 'data-testid'?: string }
>(function AutoTextarea({ value, onChange, ...rest }, ref) {
  const inner = React.useRef<HTMLTextAreaElement | null>(null);
  React.useLayoutEffect(() => {
    const el = inner.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);
  return (
    <textarea
      {...rest}
      ref={(el) => {
        inner.current = el;
        if (typeof ref === 'function') ref(el);
        else if (ref) ref.current = el;
      }}
      rows={2}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  );
});

function sourceLabel(t: Translate, work: Work | undefined, page: number | undefined): string {
  const names = (work?.authors ?? []).map((a) => a.split(',')[0]!.trim()).filter(Boolean);
  const who = names.length === 0 ? work?.title || t('board.source.untitled') : names.length === 1 ? names[0]! : names.length === 2 ? t('board.source.authorsTwo', { first: names[0]!, second: names[1]! }) : t('board.source.authorsMany', { first: names[0]! });
  const base = [who, work?.year ? String(work.year) : ''].filter(Boolean).join(' ');
  return page !== undefined ? t('board.excerpt.citation', { source: base, page }) : base;
}

function Sources(props: {
  sources: readonly { readonly workId: string; readonly page?: number }[];
  workById: ReadonlyMap<string, Work>;
  onOpenSource?: (workId: string, page?: number) => void;
}): React.ReactElement {
  const t = useT();
  if (props.sources.length === 0) {
    return <span className="writer__sources is-empty">{t('writing.sources.none')}</span>;
  }
  return (
    <span className="writer__sources" aria-label={t('writing.sources.label')} data-testid="writer-sources">
      {props.sources.map((s) => {
        const label = sourceLabel(t, props.workById.get(s.workId), s.page);
        return (
          <button
            key={`${s.workId}:${s.page ?? ''}`}
            type="button"
            className="writer__source"
            disabled={!props.onOpenSource}
            onClick={() => props.onOpenSource?.(s.workId, s.page)}
            title={t('writing.sources.open', { source: label })}
            data-testid="writer-source"
          >
            <Icon name="cite" size="sm" />
            {label}
          </button>
        );
      })}
    </span>
  );
}

function AttachSource(props: { excerpts: readonly Evidence[]; workById: ReadonlyMap<string, Work>; onAttach: (evidenceId: string) => Promise<void> }): React.ReactElement {
  const t = useT();
  return (
    <select
      className="writer__attach"
      value=""
      onChange={(e) => {
        if (e.target.value) void props.onAttach(e.target.value);
      }}
      title={t('writing.sources.add')}
      aria-label={t('writing.sources.add')}
      data-testid="writer-attach"
    >
      <option value="">{t('writing.sources.choose')}</option>
      {props.excerpts.map((e) => {
        const page = (e.locator as { pageNumber?: number }).pageNumber;
        const quote = e.exactQuote.trim().replace(/\s+/g, ' ');
        return (
          <option key={e.id} value={e.id}>
            {`${sourceLabel(t, props.workById.get(e.workId), page)} · ${quote.length > 60 ? `${quote.slice(0, 59)}…` : quote}`}
          </option>
        );
      })}
    </select>
  );
}

/** Both versions of a paragraph changed at once; the writer picks (plan §7.6). */
function KeptChoice(props: {
  kept: KeptAside;
  holder: WritingPerson | null;
  collab: WritingCollab;
  nameOf: (userId: string | undefined | null) => string;
  statementId: string;
  attempt: (work: () => Promise<unknown>) => Promise<void>;
}): React.ReactElement {
  const t = useT();
  const { repository } = useResearchDeps();
  const { kept, collab } = props;
  const theirs = typeof kept.theirs.body === 'string' ? kept.theirs.body : '';
  const mine = typeof kept.mine.body === 'string' ? kept.mine.body : '';
  const who = props.nameOf(kept.theirsBy);
  const [merging, setMerging] = React.useState<string | null>(null);
  const blocked = Boolean(props.holder) || !collab.canWrite;
  const write = (body: string) =>
    props.attempt(async () => {
      collab.acquire(props.statementId);
      try {
        await updateStatement(repository, { statementId: props.statementId, body });
      } finally {
        collab.release(props.statementId);
      }
      collab.resolveKept(props.statementId);
    });
  return (
    <div className="writer__kept" role="group" aria-label={t('writing.kept.title', { name: who })} data-testid="writer-kept">
      <p className="writer__kept-title">
        <Icon name="warning" size="sm" /> {t('writing.kept.title', { name: who })}
      </p>
      <div className="writer__kept-versions">
        <figure>
          <figcaption>{t('writing.kept.theirs', { name: who })}</figcaption>
          <p>{theirs}</p>
        </figure>
        <figure>
          <figcaption>{t('writing.kept.mine')}</figcaption>
          <p data-testid="writer-kept-mine">{mine}</p>
        </figure>
      </div>
      {merging !== null ? (
        <>
          <textarea className="writer__paragraph-input" value={merging} onChange={(e) => setMerging(e.target.value)} rows={4} aria-label={t('writing.kept.merge')} data-testid="writer-kept-merge-text" />
          <p className="writer__kept-actions">
            <button type="button" className="writer__button is-primary" disabled={blocked || !merging.trim()} onClick={() => void write(merging.trim())} data-testid="writer-kept-merge-save">
              {t('writing.kept.saveMerged')}
            </button>
            <button type="button" className="writer__button" onClick={() => setMerging(null)}>
              {t('writing.kept.cancel')}
            </button>
          </p>
        </>
      ) : (
        <p className="writer__kept-actions">
          <button type="button" className="writer__button" disabled={blocked} onClick={() => collab.resolveKept(props.statementId)} data-testid="writer-kept-theirs">
            {t('writing.kept.useTheirs', { name: who })}
          </button>
          <button type="button" className="writer__button is-primary" disabled={blocked} onClick={() => void write(mine)} data-testid="writer-kept-mine-use">
            {t('writing.kept.useMine')}
          </button>
          <button type="button" className="writer__button" disabled={blocked} onClick={() => setMerging(`${theirs}\n\n${mine}`)} data-testid="writer-kept-merge">
            {t('writing.kept.merge')}
          </button>
          {props.holder && <span className="writer__who">{t('writing.paragraph.heldBy', { name: props.holder.name })}</span>}
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

function ExportBar({ doc }: { doc: WritingDocument }): React.ReactElement {
  const t = useT();
  const { locale } = useI18n();
  const zh = locale.startsWith('zh');
  const [style, setStyle] = React.useState<CitationStyle>(zh ? 'gb-t-7714-author-date' : 'apa');
  const [note, setNote] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const language: CitationLanguage = isChineseStyle(style) || zh ? 'zh-CN' : 'en-GB';

  const build = () =>
    buildExport({
      output: doc.output,
      sections: doc.sections,
      statements: doc.statements,
      supports: doc.supports,
      citations: doc.citations,
      evidence: doc.evidence,
      works: doc.works,
      style,
      language,
      referencesHeading: t('writing.export.references'),
    });

  const run = async (work: () => Promise<string>) => {
    setBusy(true);
    try {
      setNote(await work());
    } catch (error) {
      setNote(t('writing.export.failed', { message: error instanceof Error ? error.message : String(error) }));
    } finally {
      setBusy(false);
    }
  };

  const word = () =>
    run(async () => {
      const exported = await build();
      const bytes = toDocx(exported);
      const name = `${exportFileBase(exported.title)}.docx`;
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return t('writing.export.saved', { file: name });
    });

  const google = () =>
    run(async () => {
      const exported = await build();
      const html = toHtml(exported);
      const text = toPlainText(exported);
      const clip = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
      if (clip && typeof ClipboardItem !== 'undefined' && typeof clip.write === 'function') {
        await clip.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) })]);
      } else if (clip) {
        await clip.writeText(text);
      } else {
        throw new Error(t('writing.export.noClipboard'));
      }
      return t('writing.export.copied');
    });

  return (
    <div className="writer__export" role="group" aria-label={t('writing.export.label')}>
      <label className="writer__style">
        <span>{t('writing.export.style')}</span>
        <select value={style} onChange={(e) => setStyle(e.target.value as CitationStyle)} data-testid="writer-export-style">
          {STYLES.map((s) => (
            <option key={s.id} value={s.id}>
              {t(s.label)}
            </option>
          ))}
        </select>
      </label>
      <button type="button" className="writer__button" disabled={busy} onClick={() => void word()} data-testid="writer-export-word">
        <Icon name="export" size="sm" /> {t('writing.export.word')}
      </button>
      <button type="button" className="writer__button" disabled={busy} onClick={() => void google()} data-testid="writer-export-google">
        <Icon name="copy" size="sm" /> {t('writing.export.google')}
      </button>
      {note && (
        <span className="writer__muted" role="status" data-testid="writer-export-note">
          {note}
        </span>
      )}
    </div>
  );
}
