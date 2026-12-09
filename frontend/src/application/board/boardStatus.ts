/**
 * StudyKit v0.6 — the board status (AI agent plan §3): the AI writes what
 * it sees on the board in one fixed place, and does nothing else.
 *
 *   - Describes, never advises: "this group's 6 cards have no source",
 *     "two points say opposite things". No "you should", no questions.
 *   - Each line names the cards it is about, so a click shows them.
 *   - Updated after the board has been quiet a while, or on "Refresh";
 *     with the person's own AI account; it can be switched off.
 *   - Rules for what to write here come only from the person.
 */

import type { CanvasObjectRef } from '../../domain/canvas';
import type { ProviderRouter } from '../../features/ai/kernel/providerRouter';
import type { BoardState } from '../../repositories/board';
import { describeBoard, newTags, withoutTags, type Tags } from '../conversation/aiTask';
import { plainText } from '../ai/plainText';

/** Lines at most. */
export const STATUS_ITEMS = 6;

export interface BoardStatusItem {
  readonly text: string;
  readonly refs: readonly CanvasObjectRef[];
}

export interface BoardStatusReading {
  readonly items: readonly BoardStatusItem[];
  /** The board's revision it read. */
  readonly revision: number;
  readonly at: string;
  readonly tokens: number;
}

type Describe = Parameters<typeof describeBoard>[2];

const SYSTEM = [
  'You look at a study or research group’s board and write down what is there: a few short observations, nothing else.',
  'Describe only. Never advise, never say what anyone should or could do, never ask questions, never judge people.',
  'Worth noting, when true: groups whose cards have no source or excerpt; points with no excerpt; cards or points that say opposite things;',
  'questions or to-dos with no answer or owner; cards outside every group; cards that repeat each other; a disagreement still open.',
  `At most ${STATUS_ITEMS} items, one short sentence each. Each item names the cards it is about by tag (c3), in "cards"; never write tags in the text.`,
  'When there is nothing worth noting, give no items.',
  'Reply with only JSON: {"items": [{"text": "...", "cards": ["c3", "c5"]}]}',
].join('\n');

export function buildBoardStatusMessages(
  state: BoardState,
  describe: Describe,
  me: string,
  options: { rules?: readonly string[]; language?: string } = {},
): { messages: { role: 'system' | 'user'; content: string }[]; tags: Tags } {
  const tags = newTags();
  const board = describeBoard(state, tags, describe, me);
  const rules = (options.rules ?? []).map((r) => r.trim()).filter(Boolean);
  const system = [
    SYSTEM,
    options.language ? `Write in ${options.language}.` : 'Write in the language of the board.',
    rules.length ? `The person set these rules for this area; follow them too, still only describing:\n${rules.map((r) => `- ${r}`).join('\n')}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
  return { messages: [{ role: 'system', content: system }, { role: 'user', content: board }], tags };
}

export function parseBoardStatus(content: string, tags: Tags): BoardStatusItem[] {
  const block = /```(?:json)?\s*([\s\S]*?)```/.exec(content)?.[1] ?? content;
  let raw: unknown[] = [];
  try {
    const parsed = JSON.parse(block.trim()) as { items?: unknown };
    if (Array.isArray(parsed.items)) raw = parsed.items;
  } catch {
    return [];
  }
  return raw
    .flatMap((x): BoardStatusItem[] => {
      const item = (x ?? {}) as { text?: unknown; cards?: unknown };
      const text = typeof item.text === 'string' ? plainText(withoutTags(item.text.trim(), tags.labels)).trim() : '';
      if (!text) return [];
      const refs = (Array.isArray(item.cards) ? item.cards : []).flatMap((c): CanvasObjectRef[] => {
        const target = tags.get(c);
        return target && target.t === 'item' ? [target.ref] : [];
      });
      return [{ text: text.length > 240 ? `${text.slice(0, 239)}…` : text, refs }];
    })
    .slice(0, STATUS_ITEMS);
}

export async function readBoardStatus(
  router: ProviderRouter,
  state: BoardState,
  describe: Describe,
  me: string,
  options: { rules?: readonly string[]; language?: string; now?: () => string } = {},
): Promise<BoardStatusReading> {
  const { messages, tags } = buildBoardStatusMessages(state, describe, me, options);
  const r = await router.chat({ messages });
  return {
    items: parseBoardStatus(r.content, tags),
    revision: state.revision,
    at: options.now?.() ?? new Date().toISOString(),
    tokens: (r.usage?.input ?? 0) + (r.usage?.output ?? 0),
  };
}
