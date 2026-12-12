/**
 * The inside of a card that points at a research object: a source (with
 * its excerpts tucked in, plan §3.1), an excerpt, or a point. Read-only;
 * the object is edited where it lives (the reader, the points view).
 */

import React from 'react';
import { useT, type Translate } from '../../shared/i18n';
import { Icon } from '../../components/ui/Icons';
import { BOARD_REF_MIME, encodeDraggedRef, familyNames, type BoardDisagreement, type BoardExcerpt, type BoardOutput, type BoardPoint, type BoardSource } from './content';
import { knowledgeRef } from '../../domain/canvas';

export type ObjectView =
  | { readonly kind: 'source'; readonly source: BoardSource | null; readonly excerpts: readonly BoardExcerpt[] }
  | { readonly kind: 'excerpt'; readonly excerpt: BoardExcerpt | null; readonly source: BoardSource | null }
  | { readonly kind: 'point'; readonly point: BoardPoint | null }
  | { readonly kind: 'decision'; readonly decision: BoardDecisionView | null }
  | { readonly kind: 'output'; readonly output: BoardOutput | null }
  | { readonly kind: 'disagreement'; readonly disagreement: BoardDisagreement | null }
  | { readonly kind: 'other' };

/** A decision card (plan §4.3): read from the board's own records. */
export interface BoardDecisionView {
  readonly statement: string;
  readonly overturned: boolean;
  readonly reasons: number;
  /** The first message it rests on, to follow it back. */
  readonly messageId: string | null;
}

export interface ObjectCardBodyProps {
  readonly view: ObjectView;
  /** False until the project's content is read; nothing is shown as gone before then. */
  readonly loaded: boolean;
  readonly showExcerpts: boolean;
  readonly onOpenSource?: (workId: string, page?: number) => void;
  /** Follow a card back to the conversation message it came from. */
  readonly onShowMessage?: (messageId: string) => void;
  /** Open a piece of writing in its card, as text or as its source report (W4). */
  readonly onOpenWriting?: (view: 'write' | 'report') => void;
  /** Members' names by user id. */
  readonly names?: Readonly<Record<string, string>>;
  /** Open a disagreement in its card (W5). */
  readonly onOpenDisagreement?: () => void;
}

/** How many tucked-in excerpts a source card lists before "and N more". */
const DOCKED_LIMIT = 4;

export function authorLine(t: Translate, source: BoardSource): string {
  const names = familyNames(source.authors);
  const who =
    names.length === 0
      ? ''
      : names.length === 1
        ? names[0]!
        : names.length === 2
          ? t('board.source.authorsTwo', { first: names[0]!, second: names[1]! })
          : t('board.source.authorsMany', { first: names[0]! });
  return [who, source.year ? String(source.year) : ''].filter(Boolean).join(' · ');
}

/** One-line description of an object, for labels and announcements. */
export function objectLabel(t: Translate, view: ObjectView): string {
  switch (view.kind) {
    case 'source':
      return view.source ? view.source.title || t('board.source.untitled') : t('board.card.gone');
    case 'excerpt':
      return view.excerpt ? view.excerpt.quote || view.excerpt.note : t('board.card.gone');
    case 'point':
      return view.point ? view.point.title || view.point.body : t('board.card.gone');
    case 'decision':
      return view.decision ? t('board.decision.label', { statement: view.decision.statement }) : t('board.card.gone');
    case 'output':
      return view.output ? t('board.output.label', { title: view.output.title }) : t('board.card.gone');
    case 'disagreement':
      return view.disagreement ? t('board.dispute.label', { question: view.disagreement.question }) : t('board.card.gone');
    default:
      return t('board.card.object');
  }
}

export function ObjectCardBody({ view, loaded, showExcerpts, onOpenSource, onShowMessage, onOpenWriting, names, onOpenDisagreement }: ObjectCardBodyProps): React.ReactElement {
  const t = useT();
  if (view.kind === 'decision') {
    // Decisions live with the board, so they never wait for research content.
    const d = view.decision;
    if (!d) return <Gone />;
    return (
      <div className={`board-card__decision${d.overturned ? ' is-overturned' : ''}`} data-testid="board-decision">
        <p className="board-card__kind">
          <Icon name="decision" size="sm" /> {t('board.decision.tag')}
          {d.overturned && <span className="board-card__badge">{t('board.decision.overturned')}</span>}
        </p>
        <p className="board-card__decision-text" title={d.statement}>{d.statement}</p>
        <p className="board-card__meta">
          {d.reasons > 0 ? t('board.decision.reasons', { count: d.reasons }) : t('board.decision.noReasons')}
          {d.messageId && onShowMessage && (
            <button
              type="button"
              className="board-card__from"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => onShowMessage(d.messageId!)}
              data-testid="board-card-from"
            >
              {t('board.card.fromConversation')}
            </button>
          )}
        </p>
      </div>
    );
  }
  if (!loaded) return <div className="board-card__object-loading" aria-hidden />;

  if (view.kind === 'source') {
    const { source, excerpts } = view;
    if (!source) return <Gone />;
    const shown = showExcerpts ? excerpts.slice(0, DOCKED_LIMIT) : [];
    return (
      <div className="board-object board-object--source">
        <p className="board-object__kind">
          <Icon name="source" size="sm" />
          <span>{t('board.source.kind')}</span>
          <span className="board-object__count">{t('board.source.excerptCount', { count: excerpts.length })}</span>
        </p>
        <p className="board-object__title">{source.title || t('board.source.untitled')}</p>
        <p className="board-object__meta">{authorLine(t, source)}</p>
        {shown.length > 0 && (
          <ul className="board-object__excerpts" aria-label={t('board.source.excerptsLabel')}>
            {shown.map((e) => (
              <li key={e.id}>
                <button
                  type="button"
                  className="board-object__excerpt"
                  disabled={!source.readable || !onOpenSource}
                  onClick={() => onOpenSource?.(source.id, e.page)}
                  title={`${source.readable ? t('board.source.openAtPage', { page: e.page ?? 1 }) : ''}${source.readable ? '\n' : ''}${t('board.source.dragExcerpt')}`}
                  draggable
                  onDragStart={(event) => {
                    event.dataTransfer.setData(BOARD_REF_MIME, encodeDraggedRef(knowledgeRef(e.id, 'evidence')));
                    event.dataTransfer.effectAllowed = 'copy';
                  }}
                  data-testid="board-docked-excerpt"
                >
                  {e.page !== undefined && <span className="board-object__page">{t('board.page', { page: e.page })}</span>}
                  <span className="board-object__quote">{e.quote || e.note}</span>
                </button>
              </li>
            ))}
            {excerpts.length > shown.length && (
              <li className="board-object__more">{t('board.source.moreExcerpts', { count: excerpts.length - shown.length })}</li>
            )}
          </ul>
        )}
        {source.readable && onOpenSource && (
          <button type="button" className="board-object__read" onClick={() => onOpenSource(source.id)}>
            <Icon name="read" size="sm" />
            <span>{t('board.source.read')}</span>
          </button>
        )}
      </div>
    );
  }

  if (view.kind === 'excerpt') {
    const { excerpt, source } = view;
    if (!excerpt) return <Gone />;
    return (
      <div className="board-object board-object--excerpt">
        <p className="board-object__kind">
          <Icon name="excerpt" size="sm" />
          <span>{t('board.excerpt.kind')}</span>
        </p>
        {excerpt.quote && <blockquote className="board-object__quote-block">{excerpt.quote}</blockquote>}
        {excerpt.note && <p className="board-object__note">{excerpt.note}</p>}
        {excerpt.reusedFrom && (
          <p className="board-object__reused" data-testid="board-excerpt-reused">
            {t('board.excerpt.reused')}
          </p>
        )}
        <p className="board-object__meta">
          {source && onOpenSource && source.readable ? (
            <button type="button" className="board-object__cite" onClick={() => onOpenSource(source.id, excerpt.page)}>
              {citation(t, source, excerpt)}
            </button>
          ) : (
            source && citation(t, source, excerpt)
          )}
        </p>
      </div>
    );
  }

  if (view.kind === 'point') {
    if (!view.point) return <Gone />;
    return (
      <div className="board-object board-object--point">
        <p className="board-object__kind">
          <Icon name="point" size="sm" />
          <span>{t('board.point.kind')}</span>
        </p>
        <p className="board-object__title">{view.point.title}</p>
        {view.point.body && view.point.body !== view.point.title && <p className="board-object__note">{view.point.body}</p>}
      </div>
    );
  }

  if (view.kind === 'output') {
    const o = view.output;
    if (!o) return <Gone />;
    const owners = o.sections.flatMap((sec, i) => (sec.owner ? [t('board.output.sectionOwner', { n: i + 1, name: names?.[sec.owner] ?? t('board.output.someone') })] : []));
    return (
      <div className="board-object board-object--output" data-testid="board-output">
        <p className="board-object__kind">
          <Icon name="pen" size="sm" />
          <span>{t('board.output.kind')}</span>
          <span className="board-object__count">{t('board.output.paragraphs', { count: o.paragraphs })}</span>
        </p>
        <p className="board-object__title">{o.title}</p>
        <p className="board-object__meta">
          {[t('board.output.sections', { count: o.sections.length }), t('board.output.backed', { backed: o.backed, count: o.paragraphs })].join(' · ')}
        </p>
        {owners.length > 0 && <p className="board-object__note board-object__owners">{owners.join(t('conversation.listSeparator'))}</p>}
        {onOpenWriting && (
          <p className="board-object__actions">
            <button type="button" className="board-object__read" onPointerDown={(e) => e.stopPropagation()} onClick={() => onOpenWriting('write')} data-testid="board-output-write">
              <Icon name="pen" size="sm" />
              <span>{t('board.output.write')}</span>
            </button>
            <button type="button" className="board-object__read" onPointerDown={(e) => e.stopPropagation()} onClick={() => onOpenWriting('report')} data-testid="board-output-report">
              <Icon name="log" size="sm" />
              <span>{t('board.output.report')}</span>
            </button>
          </p>
        )}
      </div>
    );
  }

  if (view.kind === 'disagreement') {
    const d = view.disagreement;
    if (!d) return <Gone />;
    const backed = d.positions.reduce((n, p) => n + p.evidence.length, 0);
    return (
      <div className={`board-object board-object--disagreement${d.status === 'settled' ? ' is-settled' : ''}`} data-testid="board-disagreement">
        <p className="board-object__kind">
          <Icon name="dispute" size="sm" />
          <span>{t('board.dispute.kind')}</span>
          <span className="board-object__count">{d.status === 'settled' ? t('board.dispute.settled') : t('board.dispute.open')}</span>
        </p>
        <p className="board-object__title">{d.question}</p>
        {d.outcome ? (
          <p className="board-object__note">{t('board.dispute.outcome', { summary: d.outcome.summary })}</p>
        ) : (
          <p className="board-object__meta">
            {[t('board.dispute.views', { count: d.positions.length }), t('board.dispute.backed', { count: backed })].join(' · ')}
          </p>
        )}
        {onOpenDisagreement && (
          <p className="board-object__actions">
            <button type="button" className="board-object__read" onPointerDown={(e) => e.stopPropagation()} onClick={onOpenDisagreement} data-testid="board-disagreement-open">
              <Icon name="read" size="sm" />
              <span>{t('board.dispute.open.action')}</span>
            </button>
          </p>
        )}
      </div>
    );
  }

  return (
    <p className="board-object__kind">
      <Icon name="link" size="sm" />
      <span>{t('board.card.object')}</span>
    </p>
  );
}

function citation(t: Translate, source: BoardSource, excerpt: BoardExcerpt): string {
  const who = authorLine(t, source) || source.title;
  return excerpt.page !== undefined ? t('board.excerpt.citation', { source: who, page: excerpt.page }) : who;
}

function Gone(): React.ReactElement {
  const t = useT();
  return (
    <p className="board-object__gone">
      <Icon name="warning" size="sm" />
      <span>{t('board.card.gone')}</span>
    </p>
  );
}
