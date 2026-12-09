/**
 * StudyKit v0.6 — conversation use cases (plan §4, §5A.1, §7.2, §7.7)
 *
 * What the conversation panel, the discussion status and `/` skills
 * call. Each is one transaction on the container's records, shared with
 * the board, so a gesture that touches both — marking a message puts a
 * card on the board — lands whole or not at all.
 *
 * The principle these enforce, together with the domain checks: the AI
 * never writes to the board or to the team's memory by itself. It posts
 * answers carrying draft cards; a person puts a draft on the board,
 * confirms a decision or a memory.
 */

import { itemIdFor, type BoardGroup, type BoardItem, type Bounds, type FreeCard } from '../../domain/board';
import { decisionRef, disagreementRef, freeRef, type CanvasObjectRef, type CognitiveRole } from '../../domain/canvas';
import {
  conversationIdFor,
  type AiActions,
  type AiAnswer,
  type AiSuggestion,
  type NewSuggestion,
  type Conversation,
  type ConversationMessage,
  type Decision,
  type DecisionReason,
  type DraftCard,
  type DraftOutcome,
  type MarkKind,
  MEMORY_REVISIONS,
  PINNED_LIMIT,
  standingOf,
  type MemoryItem,
  type MemoryLayer,
  type MessageEmbed,
  type MessageMark,
  SKILL_HISTORY,
  type Skill,
  type SkillParam,
  type SkillVersion,
  type SourceLink,
  type StatusVerdict,
  type VerdictKind,
} from '../../domain/conversation';
import { containerKey, newEntityMeta, touchMeta, type Actor, type EntityContainer } from '../../domain/entityMeta';
import { plainText, readText } from '../../domain/text';
import type { BoardTransaction } from '../../repositories/board';
import { DEFAULT_CARD_SIZE, ensureBoardIn, newId, now, topZ, type BoardDeps } from '../board/boardUseCases';

export type ConversationDeps = BoardDeps;

export class ConversationError extends Error {
  constructor(
    readonly problem: 'not-found' | 'not-a-person' | 'already-decided' | 'not-yours' | 'not-personal' | 'not-memory' | 'not-skill' | 'not-shared' | 'too-many-pinned',
    message?: string,
  ) {
    super(message ?? `Conversation: ${problem}`);
    this.name = 'ConversationError';
  }
}

function requirePerson(actor: Actor): void {
  if (actor.kind !== 'user') throw new ConversationError('not-a-person', 'Only a person can do this; the AI can only propose it.');
}

function ensureConversationIn(tx: BoardTransaction, deps: ConversationDeps, container: EntityContainer): Conversation {
  const id = conversationIdFor(container);
  const existing = tx.get('conversation', id);
  if (existing) return existing;
  const conversation: Conversation = {
    ...newEntityMeta({ id, container, actor: deps.actor, now: now(deps) }),
    focus: null,
    focusSetBy: null,
    focusSetAt: null,
    statusEnabled: true,
    importedThreadIds: [],
  };
  tx.save('conversation', conversation);
  return conversation;
}

/** Put a new card on the board in the same transaction. */
function placeIn(tx: BoardTransaction, deps: ConversationDeps, container: EntityContainer, ref: CanvasObjectRef, at: { x: number; y: number }, stamp: string): BoardItem {
  ensureBoardIn(tx, deps, container);
  const id = itemIdFor(container, ref);
  const existing = tx.get('item', id);
  if (existing) return existing;
  const item: BoardItem = {
    ...newEntityMeta({ id, container, actor: deps.actor, now: stamp }),
    ref,
    x: at.x,
    y: at.y,
    ...DEFAULT_CARD_SIZE,
    z: topZ(tx) + 1,
    collapsed: false,
    excerptsDocked: true,
  };
  tx.save('item', item);
  return item;
}

function freeCardIn(
  tx: BoardTransaction,
  deps: ConversationDeps,
  container: EntityContainer,
  input: { text: string; hintRole: CognitiveRole; fromMessages: readonly string[]; mark?: FreeCard['mark'] },
  at: { x: number; y: number },
  stamp: string,
): CanvasObjectRef {
  const card: FreeCard = {
    ...newEntityMeta({ id: newId(deps, 'fc'), container, actor: deps.actor, now: stamp }),
    text: plainText(input.text),
    hintRole: input.hintRole,
    fromMessages: [...input.fromMessages],
    ...(input.mark ? { mark: input.mark } : {}),
  };
  tx.save('free_card', card);
  const ref = freeRef(card.id);
  placeIn(tx, deps, container, ref, at, stamp);
  return ref;
}

function decisionIn(
  tx: BoardTransaction,
  deps: ConversationDeps,
  container: EntityContainer,
  input: { statement: string; reasons: readonly DecisionReason[]; participants?: readonly string[]; supersedes?: string | null },
  stamp: string,
): Decision {
  requirePerson(deps.actor);
  const participants = new Set(input.participants ?? []);
  participants.add(deps.actor.userId);
  const decision: Decision = {
    ...newEntityMeta({ id: newId(deps, 'dec'), container, actor: deps.actor, now: stamp }),
    statement: plainText(input.statement.trim()),
    reasons: [...input.reasons],
    participants: [...participants],
    status: 'active',
    supersedes: input.supersedes ?? null,
    supersededBy: null,
    confirmedBy: deps.actor,
    confirmedAt: stamp,
  };
  tx.save('decision', decision);
  return decision;
}


// ---------------------------------------------------------------------------
// Where cards from the conversation go
// ---------------------------------------------------------------------------

/** A spot on the board, or the conversation area when not given. */
export type Spot = { readonly x: number; readonly y: number } | { readonly inbox: InboxColumn; readonly name: string };

export const INBOX_COLUMNS = ['decision', 'question', 'todo', 'other'] as const;
export type InboxColumn = (typeof INBOX_COLUMNS)[number];

const INBOX_GAP = 16;
const INBOX_PAD = 24;
const INBOX_HEAD = 40;

export function inboxGroupId(container: EntityContainer): string {
  return `group:conversation:${containerKey(container)}`;
}

function overlaps(a: Bounds, b: Bounds): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/**
 * The "decisions / questions / to-dos" area (plan §4.1): a named group
 * that appears beside the board's cards the first time something comes
 * from the conversation, with one column per kind. It is an ordinary
 * group, so it can be moved, renamed or removed like any other.
 */
function inboxSpot(tx: BoardTransaction, deps: ConversationDeps, container: EntityContainer, column: InboxColumn, name: string, stamp: string): { x: number; y: number } {
  ensureBoardIn(tx, deps, container);
  const { w, h } = DEFAULT_CARD_SIZE;
  const id = inboxGroupId(container);
  let group = tx.get('group', id);
  const items = tx.list('item');
  if (!group) {
    const right = items.reduce((max, i) => Math.max(max, i.x + i.w), 0);
    const top = items.length > 0 ? items.reduce((min, i) => Math.min(min, i.y), Infinity) : 0;
    const created: BoardGroup = {
      ...newEntityMeta({ id, container, actor: deps.actor, now: stamp }),
      name,
      bounds: { x: right + 120, y: top, w: INBOX_PAD * 2 + INBOX_COLUMNS.length * w + (INBOX_COLUMNS.length - 1) * INBOX_GAP, h: INBOX_HEAD + h + INBOX_PAD },
    };
    tx.save('group', created);
    group = created;
  }
  const b = group.bounds;
  const x = b.x + INBOX_PAD + INBOX_COLUMNS.indexOf(column) * (w + INBOX_GAP);
  let y = b.y + INBOX_HEAD;
  while (items.some((i) => overlaps({ x, y, w, h }, i))) y += h + INBOX_GAP;
  if (y + h + INBOX_PAD > b.y + b.h) {
    tx.save('group', { ...touchMeta(group, deps.actor, stamp), bounds: { ...b, h: y + h + INBOX_PAD - b.y } });
  }
  return { x, y };
}

function resolveSpot(tx: BoardTransaction, deps: ConversationDeps, container: EntityContainer, spot: Spot, stamp: string): { x: number; y: number } {
  return 'inbox' in spot ? inboxSpot(tx, deps, container, spot.inbox, spot.name, stamp) : spot;
}

// ---------------------------------------------------------------------------
// The conversation
// ---------------------------------------------------------------------------

export async function openConversation(deps: ConversationDeps, container: EntityContainer): Promise<Conversation> {
  return deps.repository.transact(container, (tx) => ensureConversationIn(tx, deps, container));
}

/** §4.6: a person sets the focus; null goes back to the project question. */
export async function setFocus(deps: ConversationDeps, container: EntityContainer, focus: string | null): Promise<Conversation> {
  requirePerson(deps.actor);
  return deps.repository.transact(container, (tx) => {
    const current = ensureConversationIn(tx, deps, container);
    const stamp = now(deps);
    const text = focus?.trim() ?? '';
    const next: Conversation = {
      ...touchMeta(current, deps.actor, stamp),
      focus: text ? plainText(text) : null,
      focusSetBy: deps.actor,
      focusSetAt: stamp,
    };
    tx.save('conversation', next);
    return next;
  });
}

/** Off-focus reminders for the group: off unless someone in it turns them on. */
export async function setDriftReminder(deps: ConversationDeps, container: EntityContainer, on: boolean): Promise<void> {
  requirePerson(deps.actor);
  await deps.repository.transact(container, (tx) => {
    const current = ensureConversationIn(tx, deps, container);
    tx.save('conversation', { ...touchMeta(current, deps.actor, now(deps)), driftReminder: on });
  });
}

export async function setStatusEnabled(deps: ConversationDeps, container: EntityContainer, enabled: boolean): Promise<void> {
  await deps.repository.transact(container, (tx) => {
    const current = ensureConversationIn(tx, deps, container);
    tx.save('conversation', { ...touchMeta(current, deps.actor, now(deps)), statusEnabled: enabled });
  });
}

export interface PostMessageInput {
  readonly body: string;
  readonly replyTo?: string | null;
  readonly about?: CanvasObjectRef | null;
  readonly embeds?: readonly MessageEmbed[];
  readonly skillId?: string | null;
}

/** A member's message. Messages are never edited afterwards. */
export async function postMessage(deps: ConversationDeps, container: EntityContainer, input: PostMessageInput): Promise<ConversationMessage> {
  requirePerson(deps.actor);
  return deps.repository.transact(container, (tx) => {
    ensureConversationIn(tx, deps, container);
    if (input.replyTo && !tx.get('message', input.replyTo)) throw new ConversationError('not-found', 'The message replied to does not exist.');
    const message: ConversationMessage = {
      ...newEntityMeta({ id: newId(deps, 'msg'), container, actor: deps.actor, now: now(deps) }),
      body: plainText(input.body),
      replyTo: input.replyTo ?? null,
      about: input.about ?? null,
      embeds: [...(input.embeds ?? [])],
      ai: null,
      skillId: input.skillId ?? null,
    };
    tx.save('message', message);
    return message;
  });
}

export interface PostAnswerInput {
  readonly answers: string;
  readonly body: string;
  readonly provider: string;
  readonly model: string;
  readonly drafts?: readonly Omit<DraftCard, 'draftId'>[];
  readonly embeds?: readonly MessageEmbed[];
  readonly context: AiAnswer['context'];
  readonly skillId?: string | null;
  readonly memoryIds?: readonly string[];
  readonly citedMemoryIds?: readonly string[];
  readonly status?: AiAnswer['status'];
  readonly skippedOwnThinking?: boolean;
  readonly withoutTools?: boolean;
  /** v0.6: what the AI did on the board. */
  readonly actions?: AiActions;
  /** v0.6: what it may only suggest (ids are given here). */
  readonly suggestions?: readonly NewSuggestion[];
}

/**
 * The AI's answer to a member's message, written on that member's
 * behalf (`deps.actor` is the person who asked). Suggestions come as
 * draft cards inside the message; nothing else is written.
 */
export async function postAnswer(deps: ConversationDeps, container: EntityContainer, input: PostAnswerInput): Promise<ConversationMessage> {
  requirePerson(deps.actor);
  return deps.repository.transact(container, (tx) => {
    ensureConversationIn(tx, deps, container);
    const question = tx.get('message', input.answers);
    if (!question) throw new ConversationError('not-found', 'The message answered does not exist.');
    const ai: Actor = { kind: 'ai', userId: deps.actor.userId, provider: input.provider, model: input.model };
    const drafts: MessageEmbed[] = (input.drafts ?? []).map((d) => ({ type: 'draft', draft: { ...d, draftId: newId(deps, 'draft') } }));
    const suggestions: MessageEmbed[] = (input.suggestions ?? []).map((x) => ({ type: 'suggestion', suggestion: { ...x, suggestionId: newId(deps, 'sug') } as AiSuggestion }));
    const message: ConversationMessage = {
      ...newEntityMeta({ id: newId(deps, 'msg'), container, actor: ai, now: now(deps), visibility: question.visibility }),
      body: plainText(input.body),
      replyTo: question.id,
      about: question.about,
      embeds: [...(input.embeds ?? []), ...drafts, ...suggestions],
      ai: {
        answers: question.id,
        context: [...input.context],
        skillId: input.skillId ?? null,
        memoryIds: [...(input.memoryIds ?? [])],
        ...(input.citedMemoryIds ? { citedMemoryIds: [...input.citedMemoryIds] } : {}),
        status: input.status ?? 'complete',
        ...(input.skippedOwnThinking ? { skippedOwnThinking: true } : {}),
        ...(input.withoutTools ? { withoutTools: true } : {}),
        ...(input.actions ? { actions: input.actions } : {}),
      },
      skillId: null,
    };
    tx.save('message', message);
    return message;
  });
}

/**
 * v0.6 MCP: an outside AI agent's report in the board's conversation:
 * what it did on the board (one undo step) and what it only suggested.
 * Written as the AI acting for the person on this device, named after the
 * agent, so every member sees it.
 */
export async function postAgentMessage(
  deps: ConversationDeps,
  container: EntityContainer,
  input: { readonly agent: string; readonly note?: string; readonly actions?: AiActions; readonly suggestions?: readonly NewSuggestion[] },
): Promise<ConversationMessage> {
  requirePerson(deps.actor);
  const agent = input.agent.trim().slice(0, 60) || 'AI agent';
  return deps.repository.transact(container, (tx) => {
    ensureConversationIn(tx, deps, container);
    const ai: Actor = { kind: 'ai', userId: deps.actor.userId, provider: 'mcp', model: agent };
    const suggestions: MessageEmbed[] = (input.suggestions ?? []).map((x) => ({ type: 'suggestion', suggestion: { ...x, suggestionId: newId(deps, 'sug') } as AiSuggestion }));
    const message: ConversationMessage = {
      ...newEntityMeta({ id: newId(deps, 'msg'), container, actor: ai, now: now(deps) }),
      body: plainText((input.note ?? '').trim().slice(0, 2_000)),
      replyTo: null,
      about: null,
      embeds: suggestions,
      ai: {
        answers: '',
        agent,
        context: [],
        skillId: null,
        memoryIds: [],
        status: 'complete',
        ...(input.actions ? { actions: input.actions } : {}),
      },
      skillId: null,
    };
    tx.save('message', message);
    return message;
  });
}

// ---------------------------------------------------------------------------
// Conversation → board (§4.1)
// ---------------------------------------------------------------------------

const MARK_ROLE: Record<Exclude<MarkKind, 'decision'>, CognitiveRole> = { question: 'question', todo: 'task' };

export interface MarkInput {
  readonly messageId: string;
  readonly kind: MarkKind;
  /** Part of the message; the whole message when absent. */
  readonly excerpt?: string | null;
  /** Where the card goes on the board. */
  readonly at: Spot;
}

export interface MarkResult {
  readonly mark: MessageMark;
  readonly card: CanvasObjectRef;
}

/**
 * ✅ / ❓ / ☐ on a message: a decision, question or to-do card on the
 * board that links back to the message, and a mark beside the message.
 * The message itself is not changed.
 */
export async function markMessage(deps: ConversationDeps, container: EntityContainer, input: MarkInput): Promise<MarkResult> {
  requirePerson(deps.actor);
  return deps.repository.transact(container, (tx) => {
    const message = tx.get('message', input.messageId);
    if (!message) throw new ConversationError('not-found', 'The message does not exist.');
    const stamp = now(deps);
    const text = (input.excerpt?.trim() || readText(message.body)).trim();
    const at = resolveSpot(tx, deps, container, input.at, stamp);
    let card: CanvasObjectRef;
    if (input.kind === 'decision') {
      const participants = message.createdBy.kind === 'user' ? [message.createdBy.userId] : [];
      card = decisionRef(decisionIn(tx, deps, container, { statement: text, reasons: [{ type: 'message', id: message.id }], participants }, stamp).id);
      placeIn(tx, deps, container, card, at, stamp);
    } else {
      card = freeCardIn(tx, deps, container, { text, hintRole: MARK_ROLE[input.kind], fromMessages: [message.id], mark: input.kind }, at, stamp);
    }
    const mark: MessageMark = {
      ...newEntityMeta({ id: newId(deps, 'mark'), container, actor: deps.actor, now: stamp, visibility: message.visibility }),
      messageId: message.id,
      kind: input.kind,
      excerpt: input.excerpt?.trim() || null,
      result: card.kind === 'decision' ? { type: 'decision', id: card.id } : card,
    };
    tx.save('mark', mark);
    return { mark, card };
  });
}

/** Undo a mark: the mark and the card it made go; the message stays. */
export async function unmark(deps: ConversationDeps, container: EntityContainer, markId: string): Promise<void> {
  await deps.repository.transact(container, (tx) => {
    const mark = tx.get('mark', markId);
    if (!mark) return;
    if (mark.createdBy.userId !== deps.actor.userId) throw new ConversationError('not-yours', 'Each person can undo only their own marks.');
    tx.remove('mark', markId, deps.actor);
    removeResult(tx, deps, container, mark.result);
  });
}

function removeResult(tx: BoardTransaction, deps: ConversationDeps, container: EntityContainer, result: MessageMark['result']): void {
  if (!result) return;
  const ref: CanvasObjectRef = 'type' in result ? decisionRef(result.id) : result;
  const itemId = itemIdFor(container, ref);
  if (tx.get('item', itemId)) tx.remove('item', itemId, deps.actor);
  if (ref.kind === 'free') tx.remove('free_card', ref.id, deps.actor);
  if (ref.kind === 'decision') tx.remove('decision', ref.id, deps.actor);
  for (const link of tx.list('link')) {
    if (itemIdFor(container, link.from) === itemId || itemIdFor(container, link.to) === itemId) tx.remove('link', link.id, deps.actor);
  }
}

/** Drag: a quote card with the message's words, who said it and when. */
export async function quoteToBoard(
  deps: ConversationDeps,
  container: EntityContainer,
  input: { readonly messageId: string; readonly excerpt?: string | null; readonly at: Spot },
): Promise<CanvasObjectRef> {
  requirePerson(deps.actor);
  return deps.repository.transact(container, (tx) => {
    const message = tx.get('message', input.messageId);
    if (!message) throw new ConversationError('not-found', 'The message does not exist.');
    const text = input.excerpt?.trim() || readText(message.body);
    const stamp = now(deps);
    return freeCardIn(tx, deps, container, { text, hintRole: 'free', fromMessages: [message.id], mark: 'quote' }, resolveSpot(tx, deps, container, input.at, stamp), stamp);
  });
}

/**
 * W3: give a to-do card to a member, or take it back (`null`). Who may
 * change someone else's card is the server's rule (board.edit).
 */
export async function assignTodo(deps: ConversationDeps, container: EntityContainer, input: { readonly cardId: string; readonly assignee: string | null }): Promise<FreeCard> {
  requirePerson(deps.actor);
  return deps.repository.transact(container, (tx) => {
    const card = tx.get('free_card', input.cardId);
    if (!card) throw new Error('the to-do is gone');
    const { assignee: _old, ...rest } = card;
    const next: FreeCard = { ...touchMeta(rest, deps.actor, now(deps)), ...(input.assignee ? { assignee: input.assignee } : {}) };
    tx.save('free_card', next);
    return next;
  });
}

/** "Park it on the board" from an off-topic reminder (§4.6). */
export async function parkTopic(
  deps: ConversationDeps,
  container: EntityContainer,
  input: { readonly text: string; readonly messageIds: readonly string[]; readonly subject: string; readonly at: Spot },
): Promise<CanvasObjectRef> {
  requirePerson(deps.actor);
  return deps.repository.transact(container, (tx) => {
    const stamp = now(deps);
    const card = freeCardIn(tx, deps, container, { text: input.text, hintRole: 'free', fromMessages: input.messageIds, mark: 'parked' }, resolveSpot(tx, deps, container, input.at, stamp), stamp);
    saveVerdict(tx, deps, container, { subject: input.subject, verdict: 'parked', messageIds: input.messageIds }, stamp);
    return card;
  });
}

const DRAFT_ROLE: Record<DraftCard['kind'], CognitiveRole> = {
  decision: 'free',
  question: 'question',
  todo: 'task',
  idea: 'free',
  point: 'claim',
  critique: 'counterevidence',
  excerpt: 'evidence',
  paragraph: 'output',
  disagreement: 'free',
  memory: 'free',
  skill: 'free',
};

export interface PlaceDraftResult {
  readonly outcome: DraftOutcome;
  readonly card: CanvasObjectRef | null;
  readonly memory?: MemoryItem;
}

/**
 * Memory P0: a remembered draft links to the answer it came in and to the
 * messages it was drawn from (the person's own words), not only the answer.
 */
function memorySources(answer: ConversationMessage, draft: DraftCard, projectId?: string): SourceLink[] {
  const at = projectId ? { projectId } : {};
  const drawnFrom = draft.sourceMessageIds.filter((id) => id !== answer.id);
  return [{ type: 'answer', id: answer.id, ...at }, ...[...new Set(drawnFrom)].map((id): SourceLink => ({ type: 'message', id, ...at }))];
}

function findDraft(tx: BoardTransaction, messageId: string, draftId: string): { message: ConversationMessage; draft: DraftCard } {
  const message = tx.get('message', messageId);
  const embed = message?.embeds.find((e): e is Extract<MessageEmbed, { type: 'draft' }> => e.type === 'draft' && e.draft.draftId === draftId);
  if (!message || !embed) throw new ConversationError('not-found', 'The draft card does not exist.');
  if (tx.list('draft_outcome').some((o) => o.messageId === messageId && o.draftId === draftId)) {
    throw new ConversationError('already-decided', 'Someone already placed or dismissed this draft.');
  }
  return { message, draft: embed.draft };
}

/**
 * "Put it on the board": the only way an AI suggestion reaches the
 * board. A decision draft becomes a confirmed decision (the person
 * clicking confirms it); a memory draft becomes a draft memory to
 * confirm separately; everything else becomes a card that links back.
 */
export async function placeDraft(
  deps: ConversationDeps,
  container: EntityContainer,
  input: { readonly messageId: string; readonly draftId: string; readonly at: Spot; readonly text?: string },
): Promise<PlaceDraftResult> {
  requirePerson(deps.actor);
  return deps.repository.transact(container, (tx) => {
    const { message, draft } = findDraft(tx, input.messageId, input.draftId);
    const stamp = now(deps);
    const text = (input.text ?? draft.text).trim();
    const sources = draft.sourceMessageIds.length > 0 ? draft.sourceMessageIds : [message.id];
    let card: CanvasObjectRef | null = null;
    let memory: MemoryItem | undefined;
    if (draft.kind === 'decision') {
      const decision = decisionIn(tx, deps, container, { statement: text, reasons: sources.map((id) => ({ type: 'message', id })) }, stamp);
      card = decisionRef(decision.id);
      placeIn(tx, deps, container, card, resolveSpot(tx, deps, container, input.at, stamp), stamp);
    } else if (draft.kind === 'memory') {
      const layer: MemoryLayer = container.kind === 'personal' ? 'personal' : 'team';
      memory = memoryIn(tx, deps, container, { content: text, layer, sources: memorySources(message, draft), wordedBy: input.text !== undefined && input.text.trim() !== draft.text.trim() ? 'person' : 'ai' }, stamp);
    } else {
      const mark = draft.kind === 'question' || draft.kind === 'todo' ? draft.kind : undefined;
      const at = resolveSpot(tx, deps, container, input.at, stamp);
      card = freeCardIn(tx, deps, container, { text, hintRole: DRAFT_ROLE[draft.kind], fromMessages: sources, ...(mark ? { mark } : {}) }, at, stamp);
    }
    const outcome: DraftOutcome = {
      ...newEntityMeta({ id: newId(deps, 'out'), container, actor: deps.actor, now: stamp, visibility: message.visibility }),
      messageId: message.id,
      draftId: draft.draftId,
      outcome: 'placed',
      result: card ? (card.kind === 'decision' ? { type: 'decision', id: card.id } : card) : null,
    };
    tx.save('draft_outcome', outcome);
    return { outcome, card, ...(memory ? { memory } : {}) };
  });
}

export async function dismissDraft(deps: ConversationDeps, container: EntityContainer, input: { readonly messageId: string; readonly draftId: string }): Promise<DraftOutcome> {
  requirePerson(deps.actor);
  return deps.repository.transact(container, (tx) => {
    const { message, draft } = findDraft(tx, input.messageId, input.draftId);
    const outcome: DraftOutcome = {
      ...newEntityMeta({ id: newId(deps, 'out'), container, actor: deps.actor, now: now(deps), visibility: message.visibility }),
      messageId: message.id,
      draftId: draft.draftId,
      outcome: 'dismissed',
      result: null,
    };
    tx.save('draft_outcome', outcome);
    return outcome;
  });
}

/**
 * v0.6 two-tier rules: a person's answer to one of the AI's suggestions
 * (removing cards, relating an excerpt to a point). The caller has done
 * the thing itself when confirming; this records that it is settled.
 */
export async function settleSuggestion(
  deps: ConversationDeps,
  container: EntityContainer,
  input: { readonly messageId: string; readonly suggestionId: string; readonly outcome: 'placed' | 'dismissed' },
): Promise<DraftOutcome> {
  requirePerson(deps.actor);
  return deps.repository.transact(container, (tx) => {
    const message = tx.get('message', input.messageId);
    const found = message?.embeds.some((e) => e.type === 'suggestion' && e.suggestion.suggestionId === input.suggestionId);
    if (!message || !found) throw new ConversationError('not-found', 'The suggestion does not exist.');
    if (tx.list('draft_outcome').some((o) => o.messageId === input.messageId && o.draftId === input.suggestionId)) {
      throw new ConversationError('already-decided', 'Someone already answered this suggestion.');
    }
    const outcome: DraftOutcome = {
      ...newEntityMeta({ id: newId(deps, 'out'), container, actor: deps.actor, now: now(deps), visibility: message.visibility }),
      messageId: message.id,
      draftId: input.suggestionId,
      outcome: input.outcome,
      result: null,
    };
    tx.save('draft_outcome', outcome);
    return outcome;
  });
}

/** Undo "put it on the board" or "dismiss": the draft is open again. */
export async function undoDraftOutcome(deps: ConversationDeps, container: EntityContainer, outcomeId: string): Promise<void> {
  await deps.repository.transact(container, (tx) => {
    const outcome = tx.get('draft_outcome', outcomeId);
    if (!outcome) return;
    if (outcome.createdBy.userId !== deps.actor.userId) throw new ConversationError('not-yours', 'Each person can undo only their own actions.');
    tx.remove('draft_outcome', outcomeId, deps.actor);
    removeResult(tx, deps, container, outcome.result);
  });
}

// ---------------------------------------------------------------------------
// Decisions (§4.3) and the discussion status (§4.6)
// ---------------------------------------------------------------------------

/** "Seems settled — confirm?" → a decision on the board, and the AI's judgement answered. */
export async function confirmDecision(
  deps: ConversationDeps,
  container: EntityContainer,
  input: {
    readonly statement: string;
    readonly messageIds: readonly string[];
    readonly subject?: string;
    readonly at: Spot;
    /** W5: cards it rests on too, e.g. the disagreement it settles. */
    readonly cards?: readonly CanvasObjectRef[];
    /** W5: who took part, besides the authors of `messageIds`. */
    readonly participants?: readonly string[];
  },
): Promise<Decision> {
  requirePerson(deps.actor);
  return deps.repository.transact(container, (tx) => {
    const stamp = now(deps);
    const participants = [
      ...new Set([
        ...input.messageIds
          .map((id) => tx.get('message', id)?.createdBy)
          .filter((a): a is Actor => a?.kind === 'user')
          .map((a) => a.userId),
        ...(input.participants ?? []),
      ]),
    ];
    const reasons: DecisionReason[] = [...input.messageIds.map((id) => ({ type: 'message' as const, id })), ...(input.cards ?? []).map((ref) => ({ type: 'card' as const, ref }))];
    const decision = decisionIn(tx, deps, container, { statement: input.statement, reasons, participants }, stamp);
    placeIn(tx, deps, container, decisionRef(decision.id), resolveSpot(tx, deps, container, input.at, stamp), stamp);
    if (input.subject) saveVerdict(tx, deps, container, { subject: input.subject, verdict: 'confirmed', messageIds: input.messageIds }, stamp);
    return decision;
  });
}

/**
 * W5: a disagreement (kept in the research store) as a card on the
 * board. From the discussion status, the guess it came from is answered
 * so it is not raised again.
 */
export async function placeDisagreement(
  deps: ConversationDeps,
  container: EntityContainer,
  input: { readonly disagreementId: string; readonly at: Spot; readonly subject?: string; readonly messageIds?: readonly string[] },
): Promise<CanvasObjectRef> {
  requirePerson(deps.actor);
  return deps.repository.transact(container, (tx) => {
    const stamp = now(deps);
    const ref = disagreementRef(input.disagreementId);
    if (!tx.get('item', itemIdFor(container, ref))) {
      const item = placeIn(tx, deps, container, ref, resolveSpot(tx, deps, container, input.at, stamp), stamp);
      // Room for the question and how many views and excerpts it has.
      tx.save('item', { ...item, h: Math.max(item.h, 200) });
    }
    if (input.subject) saveVerdict(tx, deps, container, { subject: input.subject, verdict: 'confirmed', messageIds: input.messageIds ?? [] }, stamp);
    return ref;
  });
}

/**
 * Overturn a decision: a new decision replaces it, and the two link to
 * each other, so "why we changed our mind" can be followed back.
 */
export async function overturnDecision(
  deps: ConversationDeps,
  container: EntityContainer,
  input: { readonly decisionId: string; readonly statement: string; readonly reasons: readonly DecisionReason[] },
): Promise<Decision> {
  requirePerson(deps.actor);
  return deps.repository.transact(container, (tx) => {
    const old = tx.get('decision', input.decisionId);
    if (!old) throw new ConversationError('not-found', 'The decision does not exist.');
    if (old.status === 'overturned') throw new ConversationError('already-decided', 'This decision was already overturned.');
    const stamp = now(deps);
    const next = decisionIn(tx, deps, container, { statement: input.statement, reasons: input.reasons, supersedes: old.id }, stamp);
    tx.save('decision', { ...touchMeta(old, deps.actor, stamp), status: 'overturned', supersededBy: next.id });
    const oldItem = tx.get('item', itemIdFor(container, decisionRef(old.id)));
    placeIn(tx, deps, container, decisionRef(next.id), oldItem ? { x: oldItem.x + 40, y: oldItem.y + 40 } : { x: 0, y: 0 }, stamp);
    return next;
  });
}

export async function addDecisionReason(deps: ConversationDeps, container: EntityContainer, decisionId: string, reason: DecisionReason): Promise<void> {
  requirePerson(deps.actor);
  await deps.repository.transact(container, (tx) => {
    const decision = tx.get('decision', decisionId);
    if (!decision) throw new ConversationError('not-found', 'The decision does not exist.');
    const key = (r: DecisionReason) => (r.type === 'message' ? `m:${r.id}` : `c:${r.ref.kind}:${r.ref.id}`);
    if (decision.reasons.some((r) => key(r) === key(reason))) return;
    tx.save('decision', { ...touchMeta(decision, deps.actor, now(deps)), reasons: [...decision.reasons, reason] });
  });
}

function saveVerdict(
  tx: BoardTransaction,
  deps: ConversationDeps,
  container: EntityContainer,
  input: { subject: string; verdict: VerdictKind; messageIds: readonly string[] },
  stamp: string,
): StatusVerdict {
  const verdict: StatusVerdict = {
    ...newEntityMeta({ id: newId(deps, 'verdict'), container, actor: deps.actor, now: stamp }),
    subject: input.subject,
    verdict: input.verdict,
    messageIds: [...input.messageIds],
  };
  tx.save('verdict', verdict);
  return verdict;
}

/** A person's answer to an AI judgement: "not settled yet", "it is on topic", "dismiss". */
export async function answerJudgement(
  deps: ConversationDeps,
  container: EntityContainer,
  input: { readonly subject: string; readonly verdict: VerdictKind; readonly messageIds: readonly string[] },
): Promise<StatusVerdict> {
  requirePerson(deps.actor);
  return deps.repository.transact(container, (tx) => saveVerdict(tx, deps, container, input, now(deps)));
}

// ---------------------------------------------------------------------------
// Memory and skills (§5A.1, §7.7)
// ---------------------------------------------------------------------------

function memoryIn(
  tx: BoardTransaction,
  deps: ConversationDeps,
  container: EntityContainer,
  input: { content: string; layer: MemoryLayer; sources: readonly SourceLink[]; wordedBy?: 'person' | 'ai' },
  stamp: string,
): MemoryItem {
  const memory: MemoryItem = {
    ...newEntityMeta({ id: newId(deps, 'mem'), container, actor: deps.actor, now: stamp }),
    content: plainText(input.content.trim()),
    layer: input.layer,
    sources: [...input.sources],
    status: 'draft',
    confirmedBy: null,
    confirmedAt: null,
    standing: 'anchor',
    wordedBy: input.wordedBy ?? (deps.actor.kind === 'ai' ? 'ai' : 'person'),
  };
  tx.save('memory', memory);
  return memory;
}

/**
 * Propose something to remember. Anyone — including the AI, on a
 * member's behalf — may propose; it does not count until confirmed.
 * Personal memory goes in the personal container (and never syncs to
 * other members); team memory in the project.
 */
export async function proposeMemory(
  deps: ConversationDeps,
  container: EntityContainer,
  input: { readonly content: string; readonly layer: MemoryLayer; readonly sources: readonly SourceLink[]; readonly wordedBy?: 'person' | 'ai' },
): Promise<MemoryItem> {
  return deps.repository.transact(container, (tx) => memoryIn(tx, deps, container, input, now(deps)));
}

function getMemory(tx: BoardTransaction, memoryId: string): MemoryItem {
  const memory = tx.get('memory', memoryId);
  if (!memory) throw new ConversationError('not-found', 'The memory does not exist.');
  return memory;
}

/** Memory P1: the wording before a change is kept (the last few), newest first. */
function withRevision(memory: MemoryItem): Pick<MemoryItem, 'revisions'> {
  const earlier = { content: memory.content, at: memory.updatedAt, by: memory.updatedBy };
  return { revisions: [earlier, ...(memory.revisions ?? [])].slice(0, MEMORY_REVISIONS) };
}

export async function confirmMemory(deps: ConversationDeps, container: EntityContainer, memoryId: string): Promise<MemoryItem> {
  requirePerson(deps.actor);
  return deps.repository.transact(container, (tx) => {
    const memory = getMemory(tx, memoryId);
    const stamp = now(deps);
    // A person confirming it makes it an anchor: from now on only people change its words.
    const { retiredReason: _reason, ...rest } = memory;
    const next: MemoryItem = { ...touchMeta(rest, deps.actor, stamp), status: 'active', confirmedBy: deps.actor, confirmedAt: stamp, standing: 'anchor' };
    tx.save('memory', next);
    return next;
  });
}

export async function editMemory(deps: ConversationDeps, container: EntityContainer, memoryId: string, content: string): Promise<void> {
  requirePerson(deps.actor);
  await deps.repository.transact(container, (tx) => {
    const memory = getMemory(tx, memoryId);
    const text = content.trim();
    if (text === readText(memory.content).trim()) return;
    const stamp = now(deps);
    // Words a person wrote: an anchor, theirs (an organised memory a person rewrites becomes one too).
    const confirmed = memory.status === 'active' ? { confirmedBy: deps.actor, confirmedAt: stamp } : {};
    tx.save('memory', {
      ...touchMeta(memory, deps.actor, stamp),
      ...withRevision(memory),
      ...confirmed,
      content: plainText(text),
      standing: 'anchor',
      wordedBy: 'person',
    });
  });
}

/** Memory P1: put an earlier wording back (the current one is kept as a revision). */
export async function restoreMemoryRevision(deps: ConversationDeps, container: EntityContainer, memoryId: string, index: number): Promise<void> {
  requirePerson(deps.actor);
  await deps.repository.transact(container, (tx) => {
    const memory = getMemory(tx, memoryId);
    const earlier = memory.revisions?.[index];
    if (!earlier) throw new ConversationError('not-found', 'That wording is no longer kept.');
    const stamp = now(deps);
    const kept = withRevision(memory).revisions!.filter((r) => r !== earlier);
    const confirmed = memory.status === 'active' ? { confirmedBy: deps.actor, confirmedAt: stamp } : {};
    tx.save('memory', { ...touchMeta(memory, deps.actor, stamp), ...confirmed, content: earlier.content, revisions: kept, standing: 'anchor', wordedBy: 'person' });
  });
}

/**
 * Memory P1: a pinned memory is always given to the AI, whatever the
 * question. At most PINNED_LIMIT per container (D7).
 */
export async function pinMemory(deps: ConversationDeps, container: EntityContainer, memoryId: string, pinned: boolean): Promise<void> {
  requirePerson(deps.actor);
  await deps.repository.transact(container, (tx) => {
    const memory = getMemory(tx, memoryId);
    if (pinned && !memory.pinned && tx.list('memory').filter((m) => m.pinned && m.status === 'active').length >= PINNED_LIMIT) {
      throw new ConversationError('too-many-pinned', `At most ${PINNED_LIMIT} memories can be pinned here.`);
    }
    tx.save('memory', { ...touchMeta(memory, deps.actor, now(deps)), pinned });
  });
}

/** Memory P1: a heading on the memory page; empty takes it away. */
export async function setMemoryTopic(deps: ConversationDeps, container: EntityContainer, memoryId: string, topic: string): Promise<void> {
  requirePerson(deps.actor);
  await deps.repository.transact(container, (tx) => {
    const { topic: _old, ...memory } = getMemory(tx, memoryId);
    const next = topic.trim().slice(0, 80);
    tx.save('memory', { ...touchMeta(memory, deps.actor, now(deps)), ...(next ? { topic: next } : {}) });
  });
}

/** Whose words these are, for the page and the prompt. */
export function memoryIsAnchor(memory: MemoryItem): boolean {
  return standingOf(memory) === 'anchor';
}

export async function retireMemory(deps: ConversationDeps, container: EntityContainer, memoryId: string): Promise<void> {
  requirePerson(deps.actor);
  await deps.repository.transact(container, (tx) => {
    const memory = tx.get('memory', memoryId);
    if (!memory) return;
    tx.save('memory', { ...touchMeta(memory, deps.actor, now(deps)), status: 'retired', retiredReason: 'by-hand', pinned: false });
  });
}

export async function forgetMemory(deps: ConversationDeps, container: EntityContainer, memoryId: string): Promise<void> {
  requirePerson(deps.actor);
  await deps.repository.transact(container, (tx) => tx.remove('memory', memoryId, deps.actor));
}

/**
 * W7: "Remember for me": an AI memory draft from a project's
 * conversation becomes the person's own memory, used in all their
 * projects and never shared. The project records only that the draft was
 * taken (no card, nothing about what was remembered); the memory, in the
 * personal container, links back to the answer in that project.
 */
export async function rememberDraftForMe(
  deps: ConversationDeps,
  container: EntityContainer,
  personal: EntityContainer,
  input: { readonly messageId: string; readonly draftId: string; readonly text?: string },
): Promise<MemoryItem> {
  requirePerson(deps.actor);
  if (personal.kind !== 'personal') throw new ConversationError('not-personal', 'Personal memory lives in the personal container.');
  const { text, sources } = await deps.repository.transact(container, (tx) => {
    const { message, draft } = findDraft(tx, input.messageId, input.draftId);
    if (draft.kind !== 'memory') throw new ConversationError('not-memory', 'Only a memory draft can be remembered.');
    const stamp = now(deps);
    const outcome: DraftOutcome = {
      ...newEntityMeta({ id: newId(deps, 'out'), container, actor: deps.actor, now: stamp, visibility: message.visibility }),
      messageId: message.id,
      draftId: draft.draftId,
      outcome: 'placed',
      result: null,
    };
    tx.save('draft_outcome', outcome);
    return { text: (input.text ?? draft.text).trim(), sources: memorySources(message, draft, container.id) };
  });
  return deps.repository.transact(personal, (tx) => {
    const stamp = now(deps);
    const memory = memoryIn(tx, deps, personal, { content: text, layer: 'personal', sources, wordedBy: input.text !== undefined ? 'person' : 'ai' }, stamp);
    const active: MemoryItem = { ...memory, status: 'active', confirmedBy: deps.actor, confirmedAt: stamp };
    tx.save('memory', active);
    return active;
  });
}

/**
 * W7: a skill the AI offered in a conversation becomes the person's own
 * skill (listed under `/` in all their projects). Like "remember just for
 * me", the project records only that the draft was taken; the skill links
 * back to the answer it came from.
 */
export async function saveDraftAsMySkill(
  deps: ConversationDeps,
  container: EntityContainer,
  personal: EntityContainer,
  input: { readonly messageId: string; readonly draftId: string },
): Promise<Skill> {
  requirePerson(deps.actor);
  if (personal.kind !== 'personal') throw new ConversationError('not-personal', 'Personal skills live in the personal container.');
  const { name, instructions, messageId } = await deps.repository.transact(container, (tx) => {
    const { message, draft } = findDraft(tx, input.messageId, input.draftId);
    if (draft.kind !== 'skill' || !draft.name) throw new ConversationError('not-skill', 'Only a skill draft can be saved as a skill.');
    const outcome: DraftOutcome = {
      ...newEntityMeta({ id: newId(deps, 'out'), container, actor: deps.actor, now: now(deps), visibility: message.visibility }),
      messageId: message.id,
      draftId: draft.draftId,
      outcome: 'placed',
      result: null,
    };
    tx.save('draft_outcome', outcome);
    return { name: draft.name, instructions: draft.text, messageId: message.id };
  });
  const firstLine = instructions.trim().split('\n')[0] ?? '';
  return saveSkill(deps, personal, {
    name,
    summary: firstLine.length > 120 ? `${firstLine.slice(0, 119)}…` : firstLine,
    instructions,
    origin: 'distilled',
    sources: [{ type: 'answer', id: messageId, projectId: container.id }],
  });
}

export interface SaveSkillInput {
  readonly id?: string;
  readonly name: string;
  readonly summary: string;
  readonly instructions: string;
  readonly params?: readonly SkillParam[];
  readonly origin: Exclude<Skill['origin'], 'builtin'>;
  readonly sources?: readonly SourceLink[];
  readonly sharedFrom?: Skill['sharedFrom'];
}

/** Write a skill, or a new version of one (W7 builds the editor on this). */
export async function saveSkill(deps: ConversationDeps, container: EntityContainer, input: SaveSkillInput): Promise<Skill> {
  requirePerson(deps.actor);
  return deps.repository.transact(container, (tx) => {
    const stamp = now(deps);
    const before = input.id ? tx.get('skill', input.id) : null;
    const scope: Skill['scope'] = container.kind === 'personal' ? 'personal' : container.kind === 'course' ? 'class' : 'team';
    const base = before
      ? touchMeta(before, deps.actor, stamp)
      : newEntityMeta({ id: input.id ?? newId(deps, 'skill'), container, actor: deps.actor, now: stamp });
    // Memory P3: the earlier wording is kept as it was. A person's edit
    // takes a trial skill into use, and drops an addition being tried on
    // words that no longer exist.
    const { standing: _standing, challenger: _challenger, ...kept } = (before ?? {}) as Partial<Skill>;
    const history = before ? [...(before.history ?? []), versionOf(before)].slice(-SKILL_HISTORY) : undefined;
    const skill: Skill = {
      ...(before ? kept : {}),
      ...base,
      name: input.name.trim(),
      summary: input.summary.trim(),
      instructions: plainText(input.instructions),
      params: [...(input.params ?? [])],
      origin: input.origin,
      scope,
      version: before ? before.version + 1 : 1,
      sharedFrom: input.sharedFrom ?? null,
      sources: [...(input.sources ?? [])],
      ...(history ? { history } : {}),
    } as Skill;
    tx.save('skill', skill);
    return skill;
  });
}

/**
 * v0.6 W4 (plan §5, §7.6): a section of a piece of writing given to
 * someone becomes their to-do on the board (one card per section, kept
 * up to date; cleared when nobody looks after it any more). The card
 * only divides the work: anyone who may write can still change the section.
 */
export async function sectionTask(
  deps: ConversationDeps,
  container: EntityContainer,
  input: { readonly sectionId: string; readonly text: string; readonly assignee: string | null; readonly at: Spot },
): Promise<FreeCard | null> {
  requirePerson(deps.actor);
  const id = `fc_section_${input.sectionId.replace(/[^A-Za-z0-9_-]/g, '')}`;
  return deps.repository.transact(container, (tx) => {
    const stamp = now(deps);
    const existing = tx.get('free_card', id);
    if (!existing) {
      if (!input.assignee) return null;
      const card: FreeCard = {
        ...newEntityMeta({ id, container, actor: deps.actor, now: stamp }),
        text: plainText(input.text),
        hintRole: 'free',
        mark: 'todo',
        assignee: input.assignee,
      };
      tx.save('free_card', card);
      placeIn(tx, deps, container, freeRef(id), resolveSpot(tx, deps, container, input.at, stamp), stamp);
      return card;
    }
    const { assignee: _old, ...rest } = existing;
    const next: FreeCard = {
      ...touchMeta(rest, deps.actor, stamp),
      text: plainText(input.text),
      ...(input.assignee ? { assignee: input.assignee } : {}),
    };
    tx.save('free_card', next);
    return next;
  });
}

/**
 * W7: share one of my skills with the project (or class): a copy in that
 * container that records which version it came from. Sharing again
 * updates the same copy to the newer version.
 */
export async function shareSkill(deps: ConversationDeps, container: EntityContainer, skill: Skill): Promise<Skill> {
  requirePerson(deps.actor);
  if (container.kind === 'personal') throw new ConversationError('not-shared', 'A skill is shared with a project or class.');
  const existing = (await deps.repository.load(container)).skills.find((s) => s.sharedFrom?.skillId === skill.id);
  return saveSkill(deps, container, {
    ...(existing ? { id: existing.id } : {}),
    name: skill.name,
    summary: skill.summary,
    instructions: readText(skill.instructions),
    params: skill.params,
    origin: 'shared',
    sources: skill.sources,
    sharedFrom: { skillId: skill.id, version: skill.version },
  });
}

/** One version of a skill as it stands, for its history. */
export function versionOf(skill: Skill): SkillVersion {
  return { version: skill.version, name: skill.name, summary: skill.summary, instructions: skill.instructions, at: skill.updatedAt, by: skill.updatedBy };
}

export async function removeSkill(deps: ConversationDeps, container: EntityContainer, skillId: string): Promise<void> {
  requirePerson(deps.actor);
  await deps.repository.transact(container, (tx) => tx.remove('skill', skillId, deps.actor));
}
