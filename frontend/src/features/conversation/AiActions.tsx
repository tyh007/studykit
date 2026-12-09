/**
 * StudyKit v0.6 — under an AI answer: what it did on the board, and what
 * it only suggested (AI agent plan §2, §4).
 *
 *   - "On the board: made 3 cards · moved 8 · 1 group" with "Show" and
 *     "Undo all of it" (the task is one step of the board's history; it
 *     can be taken back from the page that ran it, also with ⌘Z).
 *   - Tokens used, since a task costs several calls (plan §7 费用可见).
 *   - Suggestions (removing cards, relating an excerpt to a point) wait
 *     for a person: confirm, or "no" and they go away.
 */

import React from 'react';
import type { BoardHistory } from '../../application/board/boardHistory';
import type { BoardDeps } from '../../application/board/boardUseCases';
import type { CanvasObjectRef } from '../../domain/canvas';
import type { AiSuggestion, ConversationMessage, DraftOutcome } from '../../domain/conversation';
import { useT, type MessageKey } from '../../shared/i18n';

export function AiActionsLine(props: {
  readonly message: ConversationMessage;
  readonly history: BoardHistory | null;
  readonly deps: BoardDeps;
  /** Light cards up on the board, with a line saying which step this is. */
  readonly onShow: (refs: readonly CanvasObjectRef[], caption?: string) => void;
  readonly onError: (message: string) => void;
}): React.ReactElement | null {
  const t = useT();
  const actions = props.message.ai?.actions;
  const history = props.history;
  const stepId = actions?.stepId ?? null;
  const [, rerender] = React.useState(0);
  const [done, setDone] = React.useState<string | null>(null);
  /** The replay step being shown, or null. */
  const [replaying, setReplaying] = React.useState<number | null>(null);
  React.useEffect(() => history?.subscribe(() => rerender((n) => n + 1)), [history]);
  const steps = actions?.steps ?? [];
  const onShow = props.onShow;
  React.useEffect(() => {
    if (replaying === null) return;
    const step = steps[replaying];
    if (!step) {
      setReplaying(null);
      return;
    }
    const what = t(TOOL_LABEL[step.tool] ?? 'conversation.ai.step.other');
    onShow(step.refs, t('conversation.ai.replayStep', { n: replaying + 1, total: steps.length, what }));
    const timer = window.setTimeout(() => setReplaying((n) => (n === null ? null : n + 1)), REPLAY_STEP_MS);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replaying]);
  if (!actions) return null;
  const parts = [
    actions.made ? t('conversation.ai.made', { count: actions.made }) : '',
    actions.edited ? t('conversation.ai.edited', { count: actions.edited }) : '',
    actions.moved ? t('conversation.ai.moved', { count: actions.moved }) : '',
    actions.grouped ? t('conversation.ai.grouped', { count: actions.grouped }) : '',
    actions.linked ? t('conversation.ai.linked', { count: actions.linked }) : '',
    actions.placed ? t('conversation.ai.placed', { count: actions.placed }) : '',
  ].filter(Boolean);
  const undoable = Boolean(stepId && history?.list().some((s) => s.id === stepId));
  const tokens = actions.usage ? actions.usage.input + actions.usage.output : 0;
  return (
    <div className="conversation-ai-actions" data-testid="conversation-ai-actions">
      <p className="conversation-ai-actions__what">
        {parts.length ? t('conversation.ai.did', { items: parts.join(' · ') }) : t('conversation.ai.nothing')}
        {actions.stopped ? ` ${t('conversation.ai.stopped')}` : ''}
      </p>
      <p className="conversation-ai-actions__meta">
        {tokens > 0 && <span data-testid="conversation-ai-usage">{t('conversation.ai.usage', { tokens, calls: actions.rounds })}</span>}
        {actions.refs.length > 0 && !done && (
          <button type="button" className="conversation-link" onClick={() => props.onShow(actions.refs)} data-testid="conversation-ai-show">
            {t('conversation.ai.show')}
          </button>
        )}
        {steps.length > 1 && !done && (
          <button
            type="button"
            className="conversation-link"
            onClick={() => setReplaying((n) => (n === null ? 0 : null))}
            aria-pressed={replaying !== null}
            data-testid="conversation-ai-replay"
          >
            {replaying === null ? t('conversation.ai.replay') : t('conversation.ai.replayStop')}
          </button>
        )}
        {undoable && !done && (
          <button
            type="button"
            className="conversation-link"
            onClick={() => {
              setReplaying(null);
              void history!
                .undoStep(stepId!, props.deps)
                .then((r) => setDone(r && r.skipped > 0 ? t('board.undo.skipped', { count: r.skipped }) : t('board.undo.done')))
                .catch((e: unknown) => props.onError(e instanceof Error ? e.message : String(e)));
            }}
            data-testid="conversation-ai-undo"
          >
            {t('conversation.ai.undo')}
          </button>
        )}
        {done && <span role="status">{done}</span>}
      </p>
    </div>
  );
}

/** Each replay step shows this long. */
export const REPLAY_STEP_MS = 2600;

const TOOL_LABEL: Readonly<Record<string, MessageKey>> = {
  add_cards: 'conversation.ai.step.add_cards',
  edit_card: 'conversation.ai.step.edit_card',
  move_cards: 'conversation.ai.step.move_cards',
  arrange: 'conversation.ai.step.arrange',
  group: 'conversation.ai.step.group',
  rename_group: 'conversation.ai.step.rename_group',
  connect: 'conversation.ai.step.connect',
  place: 'conversation.ai.step.place',
  add_point: 'conversation.ai.step.add_point',
};

const RELATION_KEY: Record<'supports' | 'contradicts' | 'qualifies', MessageKey> = {
  supports: 'board.relation.supports',
  contradicts: 'board.relation.contradicts',
  qualifies: 'board.relation.qualifies',
};

export function AiSuggestions(props: {
  readonly message: ConversationMessage;
  readonly outcomes: ReadonlyMap<string, DraftOutcome>;
  readonly nameOf: (userId: string) => string;
  /** Null when the suggestion cannot be acted on here (a relation without the project's records). */
  readonly canConfirm: (suggestion: AiSuggestion) => boolean;
  readonly onConfirm: (suggestion: AiSuggestion) => void;
  readonly onDismiss: (suggestion: AiSuggestion) => void;
}): React.ReactElement | null {
  const t = useT();
  const list = props.message.embeds.flatMap((e) => (e.type === 'suggestion' ? [e.suggestion] : []));
  if (list.length === 0) return null;
  return (
    <ul className="conversation-suggestions" aria-label={t('conversation.suggest.label')}>
      {list.map((s) => {
        const outcome = props.outcomes.get(`${props.message.id}:${s.suggestionId}`);
        return (
          <li key={s.suggestionId} className={`conversation-suggestion${outcome ? ` is-${outcome.outcome}` : ''}`} data-testid="conversation-suggestion">
            <span className="conversation-suggestion__kind">{t('conversation.suggest.label')}</span>
            <p className="conversation-suggestion__text">
              {s.op === 'remove'
                ? t('conversation.suggest.remove', { cards: s.labels.map((l) => `“${l}”`).join('、') })
                : t('conversation.suggest.relate', { excerpt: s.labels[0] ?? '', point: s.labels[1] ?? '', relation: t(RELATION_KEY[s.relation]) })}
            </p>
            {s.reason && <p className="conversation-suggestion__reason">{s.reason}</p>}
            {outcome ? (
              <p className="conversation-suggestion__done">
                {outcome.outcome === 'dismissed'
                  ? t('conversation.suggest.dismissed', { name: props.nameOf(outcome.createdBy.userId) })
                  : t('conversation.suggest.confirmed', { name: props.nameOf(outcome.createdBy.userId) })}
              </p>
            ) : (
              <div className="conversation-suggestion__actions">
                {props.canConfirm(s) && (
                  <button type="button" className="conversation-button conversation-button--primary" onClick={() => props.onConfirm(s)} data-testid="conversation-suggestion-confirm">
                    {t(s.op === 'remove' ? 'conversation.suggest.confirmRemove' : 'conversation.suggest.confirm')}
                  </button>
                )}
                <button type="button" className="conversation-button" onClick={() => props.onDismiss(s)} data-testid="conversation-suggestion-dismiss">
                  {t('conversation.suggest.no')}
                </button>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
