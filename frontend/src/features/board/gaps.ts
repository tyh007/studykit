/**
 * The gaps lens (plan §3.4): everything still missing, and which card
 * each gap is on. The research gaps come with the board's content; the
 * board adds questions written on it that nothing answers yet — a card
 * ending in a question mark with no line to any other card (plan §3.1,
 * §4.6 "板上没挂任何东西的问题卡").
 */

import { itemIdFor, type BoardItem, type BoardLink, type FreeCard } from '../../domain/board';
import type { EntityContainer } from '../../domain/entityMeta';
import { readText } from '../../domain/text';
import { BOARD_GAP_ORDER, type BoardGap, type BoardGapKind, type BoardRelation } from './content';

const QUESTION = /[?？]\s*$/;

/** A card written as a question. */
export function isQuestionText(text: string): boolean {
  return QUESTION.test(text.trim());
}

export interface BoardGapsInput {
  readonly container: EntityContainer;
  readonly researchGaps: readonly BoardGap[];
  readonly items: readonly BoardItem[];
  readonly freeCards: readonly FreeCard[];
  readonly links: readonly BoardLink[];
  readonly relations: readonly BoardRelation[];
}

export interface BoardGaps {
  /** Every gap, most pressing first. */
  readonly list: readonly BoardGap[];
  /** Gap kinds per card on the board, by item id. */
  readonly byItem: ReadonlyMap<string, readonly BoardGapKind[]>;
}

export function boardGaps(input: BoardGapsInput): BoardGaps {
  const onBoard = new Set(input.items.map((i) => i.id));
  const linked = new Set<string>();
  for (const l of input.links) {
    linked.add(itemIdFor(input.container, l.from));
    linked.add(itemIdFor(input.container, l.to));
  }
  const questions: BoardGap[] = [];
  for (const card of input.freeCards) {
    const text = readText(card.text);
    if (!isQuestionText(text)) continue;
    const ref = { kind: 'free', id: card.id } as const;
    const itemId = itemIdFor(input.container, ref);
    if (!onBoard.has(itemId) || linked.has(itemId)) continue;
    questions.push({ kind: 'open-question', ref, title: text.trim() });
  }
  const rank = (k: BoardGapKind) => BOARD_GAP_ORDER.indexOf(k);
  const list = [...input.researchGaps, ...questions].sort((a, b) => rank(a.kind) - rank(b.kind));

  const byItem = new Map<string, BoardGapKind[]>();
  for (const gap of list) {
    if (!gap.ref) continue;
    const id = itemIdFor(input.container, gap.ref);
    if (!onBoard.has(id)) continue;
    const kinds = byItem.get(id);
    if (!kinds) byItem.set(id, [gap.kind]);
    else if (!kinds.includes(gap.kind)) kinds.push(gap.kind);
  }
  return { list, byItem };
}
