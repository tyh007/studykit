/**
 * "Where we are" at the top of the conversation (plan §4.6): the focus,
 * what is settled, what only seems settled, what is still open and the
 * to-dos. It is not a message and never interrupts. Every row leads
 * back to where it came from; guesses stay apart from confirmed
 * decisions and change nothing until a person confirms them.
 */

import React from 'react';
import {
  answerJudgement,
  assignTodo,
  confirmDecision,
  dismissDraft,
  parkTopic,
  placeDraft,
  setDriftReminder,
  setFocus,
  type ConversationDeps,
} from '../../application/conversation/conversationUseCases';
import { roleCan } from '../../application/sync/registry';
import type { CanvasObjectRef } from '../../domain/canvas';
import type { EntityContainer } from '../../domain/entityMeta';
import type { BoardState } from '../../repositories/board';
import { useT } from '../../shared/i18n';
import type { ProviderRouter } from '../ai/kernel/providerRouter';
import { readJudgeSwitch, useStatusJudgement, writeJudgeSwitch } from './useStatusJudgement';
import { discussionStatus, type Clash, type OpenDisagreement, type SeemsSettled, type StatusRow, type TodoRow } from './status';

export interface DiscussionStatusProps {
  readonly deps: ConversationDeps;
  readonly container: EntityContainer;
  readonly state: BoardState;
  readonly names: Readonly<Record<string, string>>;
  readonly projectQuestion: string;
  readonly onShowMessage: (messageId: string) => void;
  readonly onShowCard: (ref: CanvasObjectRef) => void;
  /** W3: a shared project with other members (to-dos can be given; drifting is pointed out). */
  readonly group?: boolean;
  /** The local user's role in the shared project; null when not shared. */
  readonly role?: string | null;
  /** W5: the project's disagreements (open ones on the board are listed). */
  readonly disagreements?: readonly OpenDisagreement[];
  /** W5: raise a guessed disagreement as a card; absent where that cannot be done. */
  readonly onRaiseClash?: (clash: Clash) => Promise<CanvasObjectRef>;
  /** The AI, when it can be used: the person may let it judge the guesses (off unless switched on). */
  readonly router?: ProviderRouter | null;
  readonly aiAvailable?: boolean;
}

const COLLAPSED_KEY = 'studykit.conversation.statusCollapsed';

export function DiscussionStatus(props: DiscussionStatusProps): React.ReactElement | null {
  const t = useT();
  const { deps, container } = props;
  const canJudge = Boolean(props.aiAvailable && props.router);
  const [judgeOn, setJudgeOn] = React.useState(readJudgeSwitch);
  const { judgement, failed: judgeFailed } = useStatusJudgement({
    on: canJudge && judgeOn,
    router: props.router ?? null,
    container,
    messages: props.state.messages,
  });
  const status = React.useMemo(
    () =>
      discussionStatus(props.state, {
        projectQuestion: props.projectQuestion,
        group: Boolean(props.group),
        driftReminder: props.state.conversation?.driftReminder === true,
        ...(props.disagreements ? { disagreements: props.disagreements } : {}),
        judgement,
      }),
    [props.state, props.projectQuestion, props.group, props.disagreements, judgement],
  );
  const byModel = status.guessedBy === 'model';
  const [collapsed, setCollapsed] = React.useState(() => {
    try {
      return localStorage.getItem(COLLAPSED_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [editing, setEditing] = React.useState<string | null>(null);
  const [problem, setProblem] = React.useState<string | null>(null);
  const bodyId = React.useId();

  if (props.state.conversation && !props.state.conversation.statusEnabled) return null;

  const toggle = (): void => {
    setCollapsed((c) => {
      try {
        localStorage.setItem(COLLAPSED_KEY, c ? '0' : '1');
      } catch {
        /* not remembered */
      }
      return !c;
    });
  };
  const run = (work: () => Promise<unknown>): void => {
    setProblem(null);
    work().catch((e: unknown) => setProblem(t('conversation.actionFailed', { message: e instanceof Error ? e.message : String(e) })));
  };
  const inbox = { inbox: 'decision' as const, name: t('conversation.inbox') };
  const me = deps.actor.userId;
  const memberName = (userId: string): string => (userId === me ? t('conversation.author.you') : props.names[userId] ?? t('conversation.author.member'));
  // The same rule the server applies: one's own cards with board.contribute, others' with board.edit.
  const mayChange = (row: TodoRow): boolean => {
    if (!props.role) return true;
    const card = row.card?.kind === 'free' ? props.state.freeCards.find((c) => c.id === row.card!.id) : undefined;
    if (!card) return false;
    return roleCan(props.role, card.createdBy.userId === me ? 'board.contribute' : 'board.edit');
  };
  const assign = (row: TodoRow, assignee: string): void =>
    run(() => assignTodo(deps, container, { cardId: row.card!.id, assignee: assignee || null }));
  const offTopic = status.offTopic;
  const park = (): void =>
    run(async () => {
      if (!offTopic) return;
      const card = await parkTopic(deps, container, { text: offTopic.text, messageIds: offTopic.messageIds, subject: offTopic.id, at: { inbox: 'other', name: t('conversation.inbox') } });
      props.onShowCard(card);
    });
  const onTopic = (): void =>
    run(() => (offTopic ? answerJudgement(deps, container, { subject: offTopic.id, verdict: 'on-topic', messageIds: offTopic.messageIds }) : Promise.resolve()));

  const confirm = (row: SeemsSettled): void =>
    run(async () => {
      if (row.source.type === 'draft') {
        const result = await placeDraft(deps, container, { messageId: row.source.messageId, draftId: row.source.draftId, at: inbox });
        if (result.card) props.onShowCard(result.card);
      } else {
        const decision = await confirmDecision(deps, container, { statement: row.text, messageIds: row.messageIds, subject: row.id, at: inbox });
        props.onShowCard({ kind: 'decision', id: decision.id });
      }
    });
  const notYet = (row: SeemsSettled): void =>
    run(() =>
      row.source.type === 'draft'
        ? dismissDraft(deps, container, { messageId: row.source.messageId, draftId: row.source.draftId })
        : answerJudgement(deps, container, { subject: row.id, verdict: 'not-settled', messageIds: row.messageIds }),
    );

  // W5: opening a disagreement is for those who run them (owner, editor), as on the server.
  const mayRaise = Boolean(props.onRaiseClash) && (!props.role || roleCan(props.role, 'board.edit'));
  const raise = (clash: Clash): void =>
    run(async () => {
      const card = await props.onRaiseClash!(clash);
      props.onShowCard(card);
    });
  const notAClash = (clash: Clash): void => run(() => answerJudgement(deps, container, { subject: clash.id, verdict: 'dismissed', messageIds: clash.messageIds }));

  const focusText = status.focus ?? (props.projectQuestion ? t('status.focus.project', { question: props.projectQuestion }) : null);
  const setter = status.focusSetBy && status.focusSetBy !== deps.actor.userId ? props.names[status.focusSetBy] : null;

  const sourceLink = (row: StatusRow): React.ReactNode =>
    row.messageIds.length > 0 ? (
      <button type="button" className="conversation-link" onClick={() => props.onShowMessage(row.messageIds[0]!)} data-testid="status-source">
        {t('status.fromMessages', { count: row.messageIds.length })}
      </button>
    ) : null;

  const rowText = (row: StatusRow): React.ReactNode =>
    row.card ? (
      <button type="button" className="status__text status__text--link" onClick={() => props.onShowCard(row.card!)} data-testid="status-card">
        {row.text}
      </button>
    ) : (
      <button type="button" className="status__text status__text--link" onClick={() => props.onShowMessage(row.messageIds[0]!)} data-testid="status-message">
        {row.text}
      </button>
    );

  return (
    <section className={`status${collapsed ? ' is-collapsed' : ''}`} aria-label={t('status.title')} data-testid="discussion-status">
      <button type="button" className="status__toggle" aria-expanded={!collapsed} aria-controls={bodyId} onClick={toggle} data-testid="status-toggle">
        <span className="status__title">{t('status.title')}</span>
        {collapsed && (
          <span className="status__summary" data-testid="status-summary">
            {focusText ? `${focusText} · ` : ''}
            {t('status.summary', { settled: status.settled.length, open: status.openQuestions.length, todos: status.todos.length })}
          </span>
        )}
      </button>
      {!collapsed && (
        <div id={bodyId} className="status__body">
          <div className="status__focus">
            <span className="status__label">{t('status.focus')}</span>
            {editing !== null ? (
              <form
                className="status__focus-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  const next = editing;
                  setEditing(null);
                  run(() => setFocus(deps, container, next.trim() || null));
                }}
              >
                <input
                  className="status__focus-input"
                  value={editing}
                  autoFocus
                  aria-label={t('status.focus.edit')}
                  onChange={(e) => setEditing(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      setEditing(null);
                    }
                  }}
                  data-testid="status-focus-input"
                />
                <button type="submit" className="conversation-button conversation-button--primary">
                  {t('status.focus.save')}
                </button>
              </form>
            ) : (
              <button type="button" className="status__focus-text" onClick={() => setEditing(status.focus ?? '')} title={t('status.focus.edit')} data-testid="status-focus">
                {focusText ?? t('status.focus.none')}
                {setter && <span className="status__by">{t('status.focus.setBy', { name: setter })}</span>}
              </button>
            )}
          </div>

          {offTopic && (
            <div className="status__drift" role="note" data-testid="status-off-topic">
              <p className="status__drift-text">{t('status.offTopic.body', { focus: offTopic.focus, text: offTopic.text })}</p>
              <span className="status__actions">
                <button type="button" className="conversation-button conversation-button--primary" onClick={park} data-testid="status-park">
                  {t('status.offTopic.park')}
                </button>
                <button type="button" className="conversation-button" onClick={onTopic} data-testid="status-on-topic">
                  {t('status.offTopic.onTopic')}
                </button>
              </span>
            </div>
          )}

          <StatusGroup title={t('status.settled')} empty={t('status.empty')} testId="status-settled" kind="settled">
            {status.settled.map((row) => (
              <li key={row.id} className="status__row">
                {rowText(row)}
                {sourceLink(row)}
              </li>
            ))}
          </StatusGroup>

          {status.seemsSettled.length > 0 && (
            <StatusGroup title={t('status.seems')} hint={t(byModel ? 'status.guessModel' : 'status.guessRule')} testId="status-seems" kind="seems">
              {status.seemsSettled.map((row) => (
                <li key={row.id} className="status__row status__row--guess" data-testid="status-guess">
                  <span className="status__text">{row.text}</span>
                  {sourceLink(row)}
                  <span className="status__actions">
                    <button type="button" className="conversation-button conversation-button--primary" onClick={() => confirm(row)} data-testid="status-confirm">
                      {t('status.confirm')}
                    </button>
                    <button type="button" className="conversation-button" onClick={() => notYet(row)} data-testid="status-not-yet">
                      {t('status.notYet')}
                    </button>
                  </span>
                </li>
              ))}
            </StatusGroup>
          )}

          {props.group && (status.disagreements.length > 0 || status.clashes.length > 0) && (
            <StatusGroup title={t('status.disagreements')} hint={status.clashes.length > 0 ? t(byModel ? 'status.clashModel' : 'status.clashRule') : undefined} testId="status-disagreements" kind="disagreements">
              {[
                ...status.disagreements.map((row) => (
                  <li key={row.id} className="status__row">
                    {rowText(row)}
                    {sourceLink(row)}
                  </li>
                )),
                ...status.clashes.map((clash) => (
                  <li key={clash.id} className="status__row status__row--guess" data-testid="status-clash">
                    <span className="status__clash">
                      {clash.sides.map((side) => (
                        <button
                          key={side.messageId}
                          type="button"
                          className="status__text status__text--link"
                          onClick={() => props.onShowMessage(side.messageId)}
                          data-testid="status-clash-side"
                        >
                          {t('status.clash.side', { name: memberName(side.userId), text: side.text })}
                        </button>
                      ))}
                    </span>
                    <span className="status__actions">
                      {mayRaise && (
                        <button type="button" className="conversation-button conversation-button--primary" onClick={() => raise(clash)} data-testid="status-raise">
                          {t('status.clash.raise')}
                        </button>
                      )}
                      <button type="button" className="conversation-button" onClick={() => notAClash(clash)} data-testid="status-not-clash">
                        {t('status.clash.dismiss')}
                      </button>
                    </span>
                  </li>
                )),
              ]}
            </StatusGroup>
          )}

          <StatusGroup title={t('status.questions')} empty={t('status.empty')} testId="status-questions" kind="questions">
            {status.openQuestions.map((row) => (
              <li key={row.id} className="status__row">
                {rowText(row)}
                {row.card && sourceLink(row)}
              </li>
            ))}
          </StatusGroup>

          <StatusGroup title={t('status.todos')} empty={t('status.empty')} testId="status-todos" kind="todos">
            {status.todos.map((row) => (
              <li key={row.id} className="status__row">
                {rowText(row)}
                {sourceLink(row)}
                {props.group && row.card?.kind === 'free' && (
                  mayChange(row) ? (
                    <select
                      className="status__assign"
                      value={row.assignee ?? ''}
                      onChange={(e) => assign(row, e.target.value)}
                      aria-label={t('status.todo.assign', { text: row.text })}
                      data-testid="status-assign"
                    >
                      <option value="">{t('status.todo.nobody')}</option>
                      {[me, ...Object.keys(props.names).filter((id) => id !== me)].map((id) => (
                        <option key={id} value={id}>
                          {memberName(id)}
                        </option>
                      ))}
                    </select>
                  ) : (
                    row.assignee && <span className="status__by">{t('status.todo.givenTo', { name: memberName(row.assignee) })}</span>
                  )
                )}
              </li>
            ))}
          </StatusGroup>
          {props.group && (
            <div className="status__judge">
              <label className="status__judge-switch">
                <input
                  type="checkbox"
                  checked={props.state.conversation?.driftReminder === true}
                  onChange={(e) => run(() => setDriftReminder(deps, container, e.target.checked))}
                  data-testid="status-drift-switch"
                />
                {t('status.drift.switch')}
              </label>
              <p className="status__hint">{t('status.drift.note')}</p>
            </div>
          )}
          {canJudge && (
            <div className="status__judge">
              <label className="status__judge-switch">
                <input
                  type="checkbox"
                  checked={judgeOn}
                  onChange={(e) => {
                    writeJudgeSwitch(e.target.checked);
                    setJudgeOn(e.target.checked);
                  }}
                  data-testid="status-ai-judge"
                />
                {t('status.aiJudge')}
              </label>
              <p className="status__hint">{t(judgeFailed ? 'status.aiJudge.failed' : 'status.aiJudge.note')}</p>
            </div>
          )}
          {problem && (
            <p className="conversation__problem" role="alert">
              {problem}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

function StatusGroup(props: { title: string; hint?: string; empty?: string; testId: string; kind: string; children: React.ReactNode[] }): React.ReactElement {
  const items = React.Children.toArray(props.children);
  return (
    <div className={`status__group status__group--${props.kind}`} data-testid={props.testId}>
      <h3 className="status__label">
        {props.title}
        <span className="status__count">{items.length}</span>
      </h3>
      {props.hint && <p className="status__hint">{props.hint}</p>}
      {items.length > 0 ? <ul className="status__list">{items}</ul> : props.empty ? <p className="status__empty">{props.empty}</p> : null}
    </div>
  );
}
