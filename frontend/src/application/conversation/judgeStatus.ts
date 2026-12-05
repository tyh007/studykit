/**
 * v0.6 — the discussion status, judged by the model (plan §4.6).
 *
 * The rules in `features/conversation/status` guess "seems settled" and
 * "seems to disagree" from words like "agreed" or "I disagree". When the
 * person has switched it on, the model reads the recent member messages
 * instead and names the pairs: which message agrees with which, which
 * pushes back on which. Its answer is only a guess, like the rules': a
 * person still confirms a decision or raises a disagreement.
 *
 * Only pairs between two different members, in order, count; anything
 * else in the answer is dropped.
 */

import type { ConversationMessage } from '../../domain/conversation';
import { readText } from '../../domain/text';
import type { ProviderRouter } from '../../features/ai/kernel/providerRouter';

/** One message answering another (by message id). */
export interface JudgedPair {
  readonly target: string;
  readonly by: string;
}

export interface StatusJudgement {
  /** The last member message the model read; later ones are not judged yet. */
  readonly upTo: string;
  readonly agreements: readonly JudgedPair[];
  readonly clashes: readonly JudgedPair[];
}

/** How many recent member messages the model reads. */
export const JUDGE_WINDOW = 30;
const MESSAGE_LIMIT = 600;

const SYSTEM = [
  'You read a research group’s conversation and say only two things, as JSON.',
  'agreements: where a message agrees to a proposal or plan in an earlier message by someone else, so that it seems settled.',
  'clashes: where a message disagrees with or pushes back on what someone else said in an earlier message.',
  'Questions, thanks, and partial or doubtful replies are neither. When unsure, leave it out.',
  'Messages are tagged like [m3] with their author. Answer with JSON only, exactly like:',
  '{"agreements": [{"target": "m2", "by": "m3"}], "clashes": [{"target": "m4", "by": "m6"}]}',
].join('\n');

const clip = (text: string): string => {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length > MESSAGE_LIMIT ? `${one.slice(0, MESSAGE_LIMIT - 1)}…` : one;
};

/** The member messages the model reads: the most recent, in order. */
export function judgeWindow(messages: readonly ConversationMessage[]): ConversationMessage[] {
  return messages.filter((m) => m.createdBy.kind === 'user').slice(-JUDGE_WINDOW);
}

/** Members are named by letter only: their names are not sent. */
export function buildJudgeMessages(window: readonly ConversationMessage[]) {
  const tags = new Map<string, string>();
  const letters = new Map<string, string>();
  const names = (userId: string): string => {
    if (!letters.has(userId)) letters.set(userId, `Member ${String.fromCharCode(65 + (letters.size % 26))}`);
    return letters.get(userId)!;
  };
  const lines = window.map((m, i) => {
    const tag = `m${i + 1}`;
    tags.set(tag, m.id);
    const reply = m.replyTo ? [...tags].find(([, id]) => id === m.replyTo)?.[0] : undefined;
    return `[${tag}] ${names(m.createdBy.userId)}${reply ? ` (replying to ${reply})` : ''}: ${clip(readText(m.body))}`;
  });
  return {
    tags,
    messages: [
      { role: 'system' as const, content: SYSTEM },
      { role: 'user' as const, content: lines.join('\n') },
    ],
  };
}

/** Read the model's answer; anything that does not fit is dropped. */
export function parseJudgement(content: string, window: readonly ConversationMessage[], tags: ReadonlyMap<string, string>): Omit<StatusJudgement, 'upTo'> {
  const json = /\{[\s\S]*\}/.exec(content)?.[0];
  let raw: Record<string, unknown> = {};
  try {
    raw = json ? (JSON.parse(json) as Record<string, unknown>) : {};
  } catch {
    raw = {};
  }
  const order = new Map(window.map((m, i) => [m.id, i]));
  const author = new Map(window.map((m) => [m.id, m.createdBy.userId]));
  const pairs = (list: unknown): JudgedPair[] => {
    if (!Array.isArray(list)) return [];
    const seen = new Set<string>();
    return list.flatMap((p): JudgedPair[] => {
      const r = (p ?? {}) as Record<string, unknown>;
      const tag = (v: unknown) => (typeof v === 'string' ? tags.get(v.replace(/^\[|\]$/g, '').trim()) : undefined);
      const target = tag(r.target);
      const by = tag(r.by);
      if (!target || !by || seen.has(target)) return [];
      if (order.get(by)! <= order.get(target)! || author.get(by) === author.get(target)) return [];
      seen.add(target);
      return [{ target, by }];
    });
  };
  return { agreements: pairs(raw.agreements), clashes: pairs(raw.clashes) };
}

/** Ask the model; throws when it cannot be reached (the rules stay in use). */
export async function judgeStatus(
  router: ProviderRouter,
  messages: readonly ConversationMessage[],
): Promise<StatusJudgement | null> {
  const window = judgeWindow(messages);
  const last = window[window.length - 1];
  if (!last || window.length < 2) return null;
  const { tags, messages: prompt } = buildJudgeMessages(window);
  const response = await router.chat({ messages: prompt });
  return { upTo: last.id, ...parseJudgement(response.content, window, tags) };
}
