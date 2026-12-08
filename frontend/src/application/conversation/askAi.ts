/**
 * StudyKit v0.6 — asking the AI in the conversation (plan §4.4, §5A.1)
 *
 *   - The AI speaks only when asked: a member's message that says @AI,
 *     uses a `/` skill, or asks to tidy up.
 *   - Its context is the cards the message refers to plus the recent
 *     conversation; with no cards, the cards visible on the board. The
 *     answer records what it looked at, the skill and the memories used.
 *   - Suggestions come back as draft cards inside the answer. Nothing
 *     reaches the board until a person chooses "put it on the board".
 *   - Tidying ("@AI 整理一下", `/tidy`) asks for decisions, open
 *     questions, to-dos, disagreements and new ideas as drafts, each
 *     naming the messages it came from.
 */

import { plainText } from '../ai/plainText';
import {
  DRAFT_KINDS,
  MAX_DRAFTS_TEXT,
  MAX_SKILL_NAME,
  type AnswerContextItem,
  type ConversationMessage,
  type DraftCard,
  type DraftKind,
  type MemoryItem,
} from '../../domain/conversation';
import type { EntityContainer } from '../../domain/entityMeta';
import type { SkillChoice } from '../../domain/skills';
import { readText } from '../../domain/text';
import type { ProviderRouter } from '../../features/ai/kernel/providerRouter';
import { normaliseProviderError } from '../../features/ai/kernel/providerRouter';
import { postAnswer, type ConversationDeps } from './conversationUseCases';

/** A card the answer may use, with exactly the text sent. */
export interface AskContextCard {
  readonly kind: 'card' | 'quote';
  readonly id: string;
  readonly label: string;
  readonly text: string;
}

export interface AskAiInput {
  readonly question: ConversationMessage;
  /** The conversation before the question, oldest first. */
  readonly history: readonly ConversationMessage[];
  readonly cards: readonly AskContextCard[];
  /** True when `cards` are the board's visible cards rather than ones referred to. */
  readonly cardsFromBoard?: boolean;
  readonly skill?: SkillChoice | null;
  readonly tidy?: boolean;
  /** Confirmed memories the AI may rely on. Drafts and retired ones are ignored. */
  readonly memories?: readonly MemoryItem[];
  /**
   * Memory P0 / D6: other people read this conversation, so the asker's
   * personal memories are left out (they could be repeated to the group).
   */
  readonly group?: boolean;
  /** "Don't use memory this time": no memories at all for this question. */
  readonly withoutMemory?: boolean;
  /** userId → display name, for the transcript the model reads. */
  readonly names?: Readonly<Record<string, string>>;
  readonly projectQuestion?: string;
}

export const HISTORY_LIMIT = 30;
const CARD_TEXT_LIMIT = 2_000;

const BASE_SYSTEM = [
  'You are the AI in a research group’s conversation, next to their shared board. You are a thinking partner, not a ghostwriter.',
  'Answer briefly: at most four short sentences, one small step, then one question back.',
  'Use only the cards and messages given; when you go beyond them, say so plainly.',
  'Messages are tagged like [m3]. Refer to them by tag when it helps.',
  'If, and only if, something you say belongs on the board, end with a block exactly like:',
  '```cards',
  '{"cards": [{"kind": "idea", "text": "one sentence", "from": ["m3"]}]}',
  '```',
  `kind is one of: ${DRAFT_KINDS.join(', ')}. At most four cards. Otherwise add nothing.`,
  'When the person asks for a check or a way of working they are likely to want again, you may offer it as a skill:',
  '{"kind": "skill", "name": "a short name", "text": "the instructions, written to you, that would do it again"}.',
  'Offer a skill only for something repeatable, at most one per answer; the person decides whether to keep it.',
  'Offer to remember something (kind "memory", one sentence) only when the person asks you to remember it or says it holds from now on, states a convention, standard or definition the group will keep using, or corrects you on the same point a second time. Otherwise offer no memory.',
].join('\n');

/** How the model is asked to say which memories it relied on. */
const MEMORY_CITE = 'Memories are tagged like [k2]. When a sentence of your answer relies on one, end that sentence with its tag.';

const TIDY = [
  'Tidy up the conversation so far. Do not answer anything new.',
  'Give one short sentence of summary, in the language of the conversation and with no label in front, then the cards: the decisions people seem to have reached (kind "decision"),',
  'questions still open ("question"), things someone said they would do ("todo", with "owner" if a name was given),',
  'disagreements ("disagreement"), and new ideas ("idea"). Each card names the messages it came from in "from".',
  'Up to eight cards. Never present a decision nobody agreed to.',
].join(' ');

function clamp(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}

function authorName(message: ConversationMessage, names: Readonly<Record<string, string>>): string {
  if (message.createdBy.kind === 'ai') return 'AI';
  return names[message.createdBy.userId] ?? 'Member';
}

export function transcript(
  messages: readonly ConversationMessage[],
  names: Readonly<Record<string, string>> = {},
): { lines: string[]; tags: Map<string, string> } {
  const tags = new Map<string, string>();
  const lines = messages.map((m, i) => {
    const tag = `m${i + 1}`;
    tags.set(tag, m.id);
    return `[${tag}] ${authorName(m, names)}: ${readText(m.body)}`;
  });
  return { lines, tags };
}

/**
 * The memories the AI is shown: confirmed ones; none when the person said
 * not this time; no personal ones in a conversation others read (D6).
 */
export function memoriesShown(input: Pick<AskAiInput, 'memories' | 'group' | 'withoutMemory'>): MemoryItem[] {
  if (input.withoutMemory) return [];
  return (input.memories ?? []).filter((m) => m.status === 'active' && !(input.group && m.layer === 'personal'));
}

/** Memory P0: each memory gets a tag (`k1`, `k2` …) the answer can cite. */
export function memoryTags(memories: readonly MemoryItem[]): Map<string, string> {
  return new Map(memories.map((m, i) => [`k${i + 1}`, m.id]));
}

/** W7: the project's memory and the asker's own, kept apart so the model knows whose each is. */
function remembered(memories: readonly MemoryItem[]): string[] {
  const list = (personal: boolean): string =>
    memories
      .map((m, i) => ({ m, tag: `k${i + 1}` }))
      .filter(({ m }) => (m.layer === 'personal') === personal)
      .map(({ m, tag }) => `[${tag}] ${readText(m.content)}`)
      .join('\n');
  const team = list(false);
  const mine = list(true);
  if (!team && !mine) return [];
  return [
    MEMORY_CITE,
    team ? `Things this project asked you to remember:\n${team}` : '',
    mine ? `Things the person asking asked you to remember (in all their projects):\n${mine}` : '',
  ];
}

const MEMORY_TAG = /\s*\[(k\d+)\]/g;

/**
 * Memory P0: the memories the answer tagged, in order, and the text
 * without the tags (people read the "used" line instead).
 */
export function citedMemories(body: string, tags: ReadonlyMap<string, string>): { body: string; cited: string[] } {
  const cited: string[] = [];
  const clean = body.replace(MEMORY_TAG, (_whole, tag: string) => {
    const id = tags.get(tag);
    if (id && !cited.includes(id)) cited.push(id);
    return '';
  });
  return { body: clean, cited };
}

/** What the model is sent. Pure, for tests. */
export function buildAskMessages(input: AskAiInput): { messages: { role: 'system' | 'user'; content: string }[]; tags: Map<string, string> } {
  const names = input.names ?? {};
  const history = input.history.slice(-HISTORY_LIMIT);
  const { lines, tags } = transcript([...history, input.question], names);
  const memories = memoriesShown(input);
  const system = [
    BASE_SYSTEM,
    input.skill ? `Skill to use:\n${input.skill.instructions}` : '',
    input.tidy ? TIDY : '',
    input.projectQuestion ? `The project asks: ${input.projectQuestion}` : '',
    ...remembered(memories),
    input.cards.length > 0
      ? `${input.cardsFromBoard ? 'Cards visible on the board' : 'Cards referred to'}:\n${input.cards
          .map((c) => `## ${c.label}\n${clamp(c.text, CARD_TEXT_LIMIT)}`)
          .join('\n')}`
      : 'No cards were referred to.',
  ]
    .filter(Boolean)
    .join('\n\n');
  return {
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: `Conversation:\n${lines.join('\n')}\n\nAnswer the last message ([m${lines.length}]).` },
    ],
    tags,
  };
}

const CARDS_BLOCK = /```(?:cards|json)\s*([\s\S]*?)```\s*$/;

/** Split a reply into text and draft cards. A malformed block is dropped and ignored. */
export function parseAnswer(
  content: string,
  tags: ReadonlyMap<string, string>,
  fallbackSource: string,
): { body: string; drafts: Omit<DraftCard, 'draftId'>[] } {
  const trimmed = content.trim();
  const match = CARDS_BLOCK.exec(trimmed);
  if (!match) return { body: plainText(trimmed), drafts: [] };
  const body = plainText(trimmed.slice(0, match.index));
  let raw: unknown[] = [];
  try {
    const parsed = JSON.parse(match[1] ?? '') as { cards?: unknown };
    if (Array.isArray(parsed.cards)) raw = parsed.cards;
  } catch {
    raw = [];
  }
  const drafts = raw.flatMap((c): Omit<DraftCard, 'draftId'>[] => {
    const card = (c ?? {}) as Record<string, unknown>;
    const text = typeof card.text === 'string' ? card.text.trim() : '';
    if (!text || !(DRAFT_KINDS as readonly unknown[]).includes(card.kind)) return [];
    const from = Array.isArray(card.from)
      ? card.from.flatMap((t) => (typeof t === 'string' && tags.has(t.replace(/^\[|\]$/g, '')) ? [tags.get(t.replace(/^\[|\]$/g, ''))!] : []))
      : [];
    const owner = typeof card.owner === 'string' && card.owner.trim() ? { owner: card.owner.trim().slice(0, 80) } : {};
    let name = {};
    if (card.kind === 'skill') {
      // A skill needs a name to be listed under `/`.
      const given = typeof card.name === 'string' ? card.name.trim() : '';
      if (!given) return [];
      name = { name: clamp(given, MAX_SKILL_NAME) };
    }
    return [{ kind: card.kind as DraftKind, text: clamp(text, MAX_DRAFTS_TEXT), sourceMessageIds: from.length > 0 ? [...new Set(from)] : [fallbackSource], ...owner, ...name }];
  });
  const firstSkill = drafts.findIndex((d) => d.kind === 'skill');
  const kept = drafts.filter((d, i) => d.kind !== 'skill' || i === firstSkill);
  return { body, drafts: kept.slice(0, 8) };
}

/**
 * Ask the AI to answer `input.question`, which is already posted. The
 * answer is written whatever happens: a failure is a `failed` answer
 * the person can retry, so the question is never left hanging silently.
 */
export async function askAi(
  deps: ConversationDeps,
  router: ProviderRouter,
  container: EntityContainer,
  input: AskAiInput,
): Promise<ConversationMessage> {
  const { messages, tags } = buildAskMessages(input);
  const context: AnswerContextItem[] = [
    ...input.cards.map((c): AnswerContextItem => ({ kind: input.cardsFromBoard ? 'board' : c.kind, id: c.id, label: c.label })),
    { kind: 'message', id: null, label: `${Math.min(input.history.length, HISTORY_LIMIT) + 1}` },
  ];
  const shown = memoriesShown(input);
  const memoryIds = shown.map((m) => m.id);
  const common = {
    answers: input.question.id,
    context,
    skillId: input.skill?.id ?? null,
    memoryIds,
  };
  try {
    const response = await router.chat({ messages });
    const parsed = parseAnswer(response.content, tags, input.question.id);
    const { body, cited } = citedMemories(parsed.body, memoryTags(shown));
    return await postAnswer(deps, container, {
      ...common,
      ...(shown.length > 0 ? { citedMemoryIds: cited } : {}),
      body: body || '…',
      drafts: parsed.drafts.map((d) => ({ ...d, text: d.text.replace(MEMORY_TAG, '').trim() || d.text })),
      provider: response.provider || 'ai',
      model: response.model || 'unknown',
    });
  } catch (error) {
    return postAnswer(deps, container, {
      ...common,
      body: normaliseProviderError(error).message,
      provider: 'ai',
      model: 'unknown',
      status: 'failed',
    });
  }
}

/** Does this message ask the AI? (`@AI` anywhere, case-insensitive, or a skill / tidy.) */
export function asksAi(body: string): boolean {
  return /(^|\s)@ai\b/i.test(body);
}

/** "@AI 整理一下", "@AI tidy up", or `/tidy`. */
export function asksToTidy(body: string): boolean {
  return /(^|\s)\/tidy\b/i.test(body) || (asksAi(body) && /整理|tidy|summari[sz]e/i.test(body));
}
