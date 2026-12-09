/**
 * The discussion status (plan §4.6), worked out from the records: pure,
 * so every member sees the same status for the same records.
 *
 *   settled        decisions a person confirmed — and only those
 *   seems settled  guesses, each with the messages it came from: an AI
 *                  draft decision nobody has acted on, or a message
 *                  agreeing with the one before it. "Confirm" makes a
 *                  decision; "not yet" stops the guess coming back
 *   open questions questions asked in the conversation that nobody has
 *                  answered, replied to or marked, and question cards
 *                  on the board with nothing connected to them
 *   to-dos         messages marked as a to-do, while their card is on
 *                  the board, with whom each is given to (W3)
 *   disagreements  W5, in a group: open disagreements on the board, and
 *                  guesses — a message disagreeing with another member's,
 *                  each side linked to its message. "Make a disagreement
 *                  card" raises it; "not a disagreement" stops it coming
 *                  back
 *   off topic      W3, in a group: the last few messages share no words
 *                  with the focus (or the project question). A reminder,
 *                  never a block: "park it on the board" or "not off
 *                  topic" answers it, for everyone
 *
 * Every row carries the messages (and card) it came from, so it can
 * always be followed back. The guesses come from simple rules, or, when
 * the person has switched it on, from the model's judgement of the recent
 * messages (`application/conversation/judgeStatus`); messages newer than
 * the judgement still go by the rules until it catches up.
 */

import { decisionRef, disagreementRef, freeRef, type CanvasObjectRef } from '../../domain/canvas';
import type { JudgedPair, StatusJudgement } from '../../application/conversation/judgeStatus';
import type { ConversationMessage, Decision, DraftCard, MessageMark } from '../../domain/conversation';
import { readText } from '../../domain/text';
import type { BoardState } from '../../repositories/board';

export interface StatusRow {
  /** Stable: also the subject of a verdict on a guess. */
  readonly id: string;
  readonly text: string;
  readonly messageIds: readonly string[];
  readonly card: CanvasObjectRef | null;
}

export interface SeemsSettled extends StatusRow {
  /** Where the guess came from: an AI draft card, or agreement between messages. */
  readonly source: { readonly type: 'draft'; readonly messageId: string; readonly draftId: string } | { readonly type: 'agreement' };
}

export interface TodoRow extends StatusRow {
  /** The member it is given to (a user id). */
  readonly assignee: string | null;
}

/** One side of a clash: who said what, where. */
export interface ClashSide {
  readonly userId: string;
  readonly text: string;
  readonly messageId: string;
}

/** W5: two members seem to disagree (a guess until someone raises it). */
export interface Clash extends StatusRow {
  readonly sides: readonly [ClashSide, ClashSide];
}

/** W5: an open disagreement, for the status (from the research store). */
export interface OpenDisagreement {
  readonly id: string;
  readonly question: string;
  readonly status: 'open' | 'settled';
  readonly fromMessages?: readonly string[];
}

export interface OffTopic {
  /** Also the subject of the verdict that answers it. */
  readonly id: string;
  /** What it seems to be about instead (the first message, clipped). */
  readonly text: string;
  readonly messageIds: readonly string[];
  /** What it drifted from. */
  readonly focus: string;
}

export interface DiscussionStatusData {
  readonly focus: string | null;
  readonly focusSetBy: string | null;
  readonly settled: readonly StatusRow[];
  readonly seemsSettled: readonly SeemsSettled[];
  readonly openQuestions: readonly StatusRow[];
  readonly todos: readonly TodoRow[];
  readonly offTopic: OffTopic | null;
  /** W5: open disagreements on the board (rows) and guessed ones (clashes); empty alone. */
  readonly disagreements: readonly StatusRow[];
  readonly clashes: readonly Clash[];
  /** Where the guesses came from: the rules alone, or the model's judgement. */
  readonly guessedBy: 'rules' | 'model';
}

/** How many messages in a row, with nothing in common with the focus, make a reminder. */
export const OFF_TOPIC_RUN = 3;

const STOPWORDS = new Set(
  'the and for are but not you all any can had her was one our out has have this that with from they will would there their what about which when your into than then them these some could also just like more been only over such very should because does did how why who its'.split(' '),
);

/**
 * The words of a text, for "do these talk about the same thing": Latin
 * words of three letters or more (without common ones), and pairs of
 * neighbouring characters in Chinese (which has no spaces).
 */
export function topicTerms(text: string): Set<string> {
  const terms = new Set<string>();
  const lower = text.toLowerCase();
  for (const w of lower.match(/[a-z][a-z0-9'-]{2,}/g) ?? []) {
    const word = w.replace(/'s$/, '');
    if (!STOPWORDS.has(word)) terms.add(word.length > 4 ? word.replace(/(ing|ed|es|s)$/, '') : word);
  }
  for (const run of lower.match(/[\u3400-\u9fff]+/g) ?? []) {
    if (run.length === 1) terms.add(run);
    for (let i = 0; i + 1 < run.length; i += 1) terms.add(run.slice(i, i + 2));
  }
  return terms;
}

function shares(a: Set<string>, b: Set<string>): boolean {
  for (const t of a) if (b.has(t)) return true;
  return false;
}

/**
 * The last OFF_TOPIC_RUN messages from people (since the focus was set)
 * all share no word with the focus. Messages asking the AI, very short
 * ones ("ok") and ones already answered by a verdict do not count.
 */
export function offTopicGuess(state: BoardState, focus: string | null, judged: ReadonlySet<string>): OffTopic | null {
  if (!focus) return null;
  const focusTerms = topicTerms(focus);
  if (focusTerms.size < 2) return null;
  const since = state.conversation?.focusSetAt ?? '';
  const recent = state.messages.filter((m) => {
    if (m.createdBy.kind !== 'user' || m.createdAt < since) return false;
    const body = readText(m.body);
    return body.trim().length >= 6 && !/(^|\s)@ai\b/i.test(body);
  });
  // Once a reminder is answered, only what is said after its run counts.
  let start = 0;
  recent.forEach((m, i) => {
    if (judged.has(`drift:${m.id}`)) start = Math.max(start, i + OFF_TOPIC_RUN);
  });
  const run = recent.slice(start).slice(-OFF_TOPIC_RUN);
  if (run.length < OFF_TOPIC_RUN) return null;
  if (run.some((m) => shares(topicTerms(readText(m.body)), focusTerms))) return null;
  return { id: `drift:${run[0]!.id}`, text: clip(readText(run[0]!.body), 80), messageIds: run.map((m) => m.id), focus: clip(focus, 80) };
}

const AGREEMENT = /(^|[\s,.!，。！])(agreed|agree|sounds good|let'?s (go with|do) (that|it)|ok,? let'?s|同意|赞成|就这么定|就这样定|定了|可以，就|没问题，就)/i;
const QUESTION = /[?？]\s*$/;
// English phrases need a word boundary; Chinese has no spaces, so its phrases match anywhere.
const DISAGREEMENT =
  /(^|[\s,.!，。！])(i disagree|disagree|i don'?t (think so|agree)|i'?m not (sure|convinced) (that|about)|that'?s not (right|true)|on the contrary|not really,)|不同意|不这么(看|认为|觉得)|不太对|我觉得不是|恰恰相反|但我觉得|可我觉得|我反对/i;

export function isQuestion(text: string): boolean {
  return QUESTION.test(text.trim());
}

function clip(text: string, limit = 160): string {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length > limit ? `${one.slice(0, limit - 1)}…` : one;
}

/** A message agreeing with the member message just before it. */
export function agreementGuesses(messages: readonly ConversationMessage[]): SeemsSettled[] {
  const out: SeemsSettled[] = [];
  const people = messages.filter((m) => m.createdBy.kind === 'user');
  for (let i = 1; i < people.length; i += 1) {
    const message = people[i]!;
    const body = readText(message.body);
    // "I don't agree" / "不同意" contain the words for agreeing.
    if (!AGREEMENT.test(body) || DISAGREEMENT.test(body)) continue;
    const target = message.replyTo ? people.find((m) => m.id === message.replyTo) : people[i - 1];
    if (!target || target.createdBy.userId === message.createdBy.userId || isQuestion(readText(target.body))) continue;
    out.push(agreementRow(target, message));
  }
  return out;
}

/**
 * A message disagreeing with another member's message: the one it
 * replies to, or the member message just before it. Each side keeps its
 * message, so a disagreement card links both back.
 */
export function clashGuesses(messages: readonly ConversationMessage[]): Clash[] {
  const out: Clash[] = [];
  const people = messages.filter((m) => m.createdBy.kind === 'user');
  for (let i = 1; i < people.length; i += 1) {
    const message = people[i]!;
    const body = readText(message.body);
    if (!DISAGREEMENT.test(body)) continue;
    const target = message.replyTo ? people.find((m) => m.id === message.replyTo) : people[i - 1];
    if (!target || target.createdBy.userId === message.createdBy.userId) continue;
    out.push(clashRow(target, message));
  }
  return out;
}

function agreementRow(target: ConversationMessage, by: ConversationMessage): SeemsSettled {
  return { id: `agree:${target.id}`, text: clip(readText(target.body)), messageIds: [target.id, by.id], card: null, source: { type: 'agreement' } };
}

function clashRow(target: ConversationMessage, by: ConversationMessage): Clash {
  const said = readText(target.body);
  return {
    id: `clash:${target.id}`,
    text: clip(said),
    messageIds: [target.id, by.id],
    card: null,
    sides: [
      { userId: target.createdBy.userId, text: clip(said, 400), messageId: target.id },
      { userId: by.createdBy.userId, text: clip(readText(by.body), 400), messageId: by.id },
    ],
  };
}

/**
 * The model's pairs as rows, plus the rules' guesses for anything after
 * what it read. Pairs whose messages are gone are dropped.
 */
function withJudgement<T extends { readonly messageIds: readonly string[] }>(
  messages: readonly ConversationMessage[],
  judgement: StatusJudgement,
  pairs: readonly JudgedPair[],
  row: (target: ConversationMessage, by: ConversationMessage) => T,
  rules: (messages: readonly ConversationMessage[]) => T[],
): T[] {
  const byId = new Map(messages.map((m) => [m.id, m]));
  const fromModel = pairs.flatMap((p) => {
    const target = byId.get(p.target);
    const by = byId.get(p.by);
    return target && by ? [row(target, by)] : [];
  });
  const cut = messages.findIndex((m) => m.id === judgement.upTo);
  if (cut < 0) return rules(messages);
  const newer = new Set(messages.slice(cut + 1).map((m) => m.id));
  // A rule guess counts only when its answering message is newer than the judgement.
  const fromRules = rules(messages).filter((g) => newer.has(g.messageIds[1]!));
  return [...fromModel, ...fromRules];
}

function decisionRow(d: Decision): StatusRow {
  return {
    id: d.id,
    text: clip(readText(d.statement)),
    messageIds: d.reasons.flatMap((r) => (r.type === 'message' ? [r.id] : [])),
    card: decisionRef(d.id),
  };
}

export function discussionStatus(
  state: BoardState,
  options: {
    readonly projectQuestion?: string;
    readonly group?: boolean;
    /** Off-focus reminders: only when the group turned them on. */
    readonly driftReminder?: boolean;
    readonly disagreements?: readonly OpenDisagreement[];
    /** The model's reading of the recent messages, when switched on. */
    readonly judgement?: StatusJudgement | null;
  } = {},
): DiscussionStatusData {
  const messages = state.messages;
  const judgement = options.judgement && messages.some((m) => m.id === options.judgement!.upTo) ? options.judgement : null;
  const answered = new Set<string>();
  for (const m of messages) {
    if (m.replyTo) answered.add(m.replyTo);
    if (m.ai?.answers && m.ai.status === 'complete') answered.add(m.ai.answers);
  }
  const marked = new Map<string, MessageMark[]>();
  for (const mark of state.marks) marked.set(mark.messageId, [...(marked.get(mark.messageId) ?? []), mark]);
  const judged = new Set(state.verdicts.map((v) => v.subject));
  const decided = new Set(state.draftOutcomes.map((o) => `${o.messageId}:${o.draftId}`));
  const decisionMessages = new Set(state.decisions.flatMap((d) => d.reasons.flatMap((r) => (r.type === 'message' ? [r.id] : []))));
  const onBoard = new Set(state.items.map((i) => (i.ref.kind === 'knowledge' ? `${i.ref.objectKind}:${i.ref.id}` : `${i.ref.kind}:${i.ref.id}`)));

  const settled = state.decisions.filter((d) => d.status === 'active').map(decisionRow);

  const fromDrafts: SeemsSettled[] = messages.flatMap((m) =>
    m.embeds.flatMap((e): SeemsSettled[] => {
      if (e.type !== 'draft' || e.draft.kind !== 'decision') return [];
      const draft: DraftCard = e.draft;
      const id = `draft:${m.id}:${draft.draftId}`;
      if (decided.has(`${m.id}:${draft.draftId}`) || judged.has(id)) return [];
      return [{ id, text: clip(draft.text), messageIds: draft.sourceMessageIds, card: null, source: { type: 'draft', messageId: m.id, draftId: draft.draftId } }];
    }),
  );
  const agreementList = judgement ? withJudgement(messages, judgement, judgement.agreements, agreementRow, agreementGuesses) : agreementGuesses(messages);
  const fromAgreement = agreementList.filter(
    (g) => !judged.has(g.id) && !g.messageIds.some((id) => decisionMessages.has(id) || (marked.get(id) ?? []).some((mk) => mk.kind === 'decision')),
  );

  const chatQuestions: StatusRow[] = messages
    .filter(
      (m) =>
        m.createdBy.kind === 'user' &&
        isQuestion(readText(m.body)) &&
        !/(^|\s)@ai\b/i.test(readText(m.body)) &&
        !answered.has(m.id) &&
        !marked.has(m.id) &&
        !judged.has(`question:${m.id}`),
    )
    .map((m) => ({ id: `question:${m.id}`, text: clip(readText(m.body)), messageIds: [m.id], card: null }));
  const linked = new Set(state.links.flatMap((l) => [l.from, l.to].map((r) => `${r.kind}:${r.id}`)));
  const boardQuestions: StatusRow[] = state.freeCards
    .filter((c) => (c.mark === 'question' || c.hintRole === 'question') && onBoard.has(`free:${c.id}`) && !linked.has(`free:${c.id}`))
    .map((c) => ({ id: `card:${c.id}`, text: clip(readText(c.text)), messageIds: c.fromMessages ?? [], card: freeRef(c.id) }));

  const todos: TodoRow[] = state.marks
    .filter((m) => m.kind === 'todo' && m.result && !('type' in m.result) && onBoard.has(`${m.result.kind}:${m.result.id}`))
    .map((m) => {
      const card = m.result as CanvasObjectRef;
      const free = card.kind === 'free' ? state.freeCards.find((c) => c.id === card.id) : undefined;
      const message = messages.find((x) => x.id === m.messageId);
      return {
        id: m.id,
        text: clip(free ? readText(free.text) : m.excerpt ?? (message ? readText(message.body) : '')),
        messageIds: [m.messageId],
        card,
        assignee: free?.assignee ?? null,
      };
    });

  // W5: disagreements need two people.
  const raised = new Set((options.disagreements ?? []).flatMap((d) => d.fromMessages ?? []));
  const disagreements: StatusRow[] = options.group
    ? (options.disagreements ?? [])
        .filter((d) => d.status === 'open' && onBoard.has(`disagreement:${d.id}`))
        .map((d) => ({ id: `disagreement:${d.id}`, text: clip(d.question), messageIds: d.fromMessages ?? [], card: disagreementRef(d.id) }))
    : [];
  const clashList = judgement ? withJudgement(messages, judgement, judgement.clashes, clashRow, clashGuesses) : clashGuesses(messages);
  const clashes = options.group ? clashList.filter((c) => !judged.has(c.id) && !c.messageIds.some((id) => raised.has(id))) : [];

  const focusText = state.conversation?.focus ? readText(state.conversation.focus) : null;
  return {
    guessedBy: judgement ? 'model' : 'rules',
    disagreements,
    clashes,
    focus: focusText,
    focusSetBy: state.conversation?.focusSetBy?.userId ?? null,
    settled,
    seemsSettled: [...fromDrafts, ...fromAgreement],
    openQuestions: [...chatQuestions, ...boardQuestions],
    todos,
    // A reminder for a group that asked for it; alone, drifting is thinking.
    offTopic: options.group && options.driftReminder ? offTopicGuess(state, focusText ?? options.projectQuestion ?? null, judged) : null,
  };
}
