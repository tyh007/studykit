/**
 * StudyKit v0.6 memory P1 — which memories the AI is given (memory
 * report §4.3).
 *
 *   1. Within the budget (about 2,000 tokens) every memory in use goes
 *      in: the most accurate, and the simplest.
 *   2. Over it: pinned ones always; the rest by a score of how recently
 *      and often they were used (ACT-R), how much they share with the
 *      question (Chinese two-character pieces and words, no download),
 *      whether they came from this project, minus "not relevant" marks;
 *      plus one little-used but relevant memory now and then, so a
 *      memory that was never picked still gets a chance.
 *   3. Order for the provider's cache: pinned, then anchors (people's
 *      words), then organised ones; the question-dependent part last.
 *
 * Memories not used for a long time are "long unused": not given to the
 * AI when over budget, but still found by search and on the memory page.
 */

import { standingOf, type MemoryItem } from '../../domain/conversation';
import { readText } from '../../domain/text';
import type { MemoryUse, MemoryUseMap } from './memoryUse';

export const MEMORY_BUDGET_TOKENS = 2_000;
const DAY = 24 * 60 * 60 * 1000;

/** Rough: a Chinese character is about a token; other text about four characters a token. */
export function estimateTokens(text: string): number {
  const cjk = (text.match(/[　-鿿豈-﫿]/g) ?? []).length;
  return cjk + Math.ceil((text.length - cjk) / 4);
}

/** Pieces to compare: two-character pieces of Chinese, whole words otherwise. */
export function pieces(text: string): Set<string> {
  const out = new Set<string>();
  const lower = text.toLowerCase();
  for (const run of lower.match(/[㐀-鿿豈-﫿]+/g) ?? []) {
    if (run.length === 1) out.add(run);
    for (let i = 0; i + 1 < run.length; i++) out.add(run.slice(i, i + 2));
  }
  for (const word of lower.match(/[a-z0-9][a-z0-9'-]+/g) ?? []) out.add(word);
  return out;
}

/** 0 (nothing shared) to 1. */
export function relevance(query: Set<string>, text: Set<string>): number {
  if (query.size === 0 || text.size === 0) return 0;
  let shared = 0;
  for (const p of text) if (query.has(p)) shared += 1;
  return shared / Math.sqrt(query.size * text.size);
}

/**
 * ACT-R base level: ln Σ t^-0.5, t in days since each use (and since it
 * was made). Falls slowly when unused, rises each time it is used.
 */
export function activation(memory: MemoryItem, use: MemoryUse | undefined, now: number): number {
  const times = [Date.parse(memory.createdAt), ...(use?.uses ?? [])];
  let sum = 0;
  for (const at of times) {
    if (Number.isNaN(at)) continue;
    const days = Math.max((now - at) / DAY, 1 / 24);
    sum += days ** -0.5;
  }
  return sum > 0 ? Math.log(sum) : -Infinity;
}

/** About 100 days unused (a one-off), longer for anchors and memories used often. */
export function isLongUnused(memory: MemoryItem, use: MemoryUse | undefined, now: number): boolean {
  if (memory.pinned) return false;
  const often = (use?.cited ?? 0) >= 3;
  const floor = standingOf(memory) === 'anchor' || often ? -3 : -2.3;
  return activation(memory, use, now) < floor;
}

/** Past its "look again" date: still used, but marked as perhaps out of date. */
export function isStale(memory: MemoryItem, now: number): boolean {
  return Boolean(memory.recheckAfter && Date.parse(memory.recheckAfter) < now);
}

export interface SelectOptions {
  /** The question and what it refers to. */
  readonly query: string;
  readonly use?: MemoryUseMap;
  readonly now?: number;
  readonly budget?: number;
  /** The project being asked in: a personal memory from it ranks higher. */
  readonly projectId?: string;
  /** 0–1; the "now and then" chance (tests pass a fixed one). */
  readonly random?: () => number;
}

const ORDER = (m: MemoryItem): number => (m.pinned ? 0 : standingOf(m) === 'anchor' ? (m.layer === 'team' ? 1 : 2) : 3);

/** Prompt order: pinned, anchors (the project's, then the person's), organised. */
export function promptOrder(list: readonly MemoryItem[]): MemoryItem[] {
  return [...list].sort((a, b) => ORDER(a) - ORDER(b) || (a.createdAt ?? '').localeCompare(b.createdAt ?? ''));
}

export function selectMemories(memories: readonly MemoryItem[], options: SelectOptions): { chosen: MemoryItem[]; overBudget: boolean } {
  const budget = options.budget ?? MEMORY_BUDGET_TOKENS;
  const now = options.now ?? Date.now();
  const use = options.use ?? new Map<string, MemoryUse>();
  const cost = (m: MemoryItem) => estimateTokens(readText(m.content)) + 4;
  const total = memories.reduce((n, m) => n + cost(m), 0);
  if (total <= budget) return { chosen: promptOrder(memories), overBudget: false };

  const query = pieces(options.query);
  const chosen: MemoryItem[] = [];
  let spent = 0;
  const take = (m: MemoryItem): boolean => {
    if (spent + cost(m) > budget && chosen.length > 0) return false;
    chosen.push(m);
    spent += cost(m);
    return true;
  };
  for (const m of memories) if (m.pinned) take(m);

  const scored = memories
    .filter((m) => !m.pinned)
    .map((m) => {
      const u = use.get(m.id);
      const rel = relevance(query, pieces(readText(m.content) + ' ' + (m.topic ?? '')));
      const here = options.projectId && m.sources.some((s) => s.projectId === options.projectId) ? 0.5 : 0;
      const anchor = standingOf(m) === 'anchor' ? 0.3 : 0;
      const score = activation(m, u, now) + 4 * rel + here + anchor - 0.7 * (u?.notRelevant ?? 0);
      return { m, rel, score, unused: isLongUnused(m, u, now), uses: u?.uses.length ?? 0 };
    })
    // Long unused: only when the question is clearly about it.
    .filter((x) => !x.unused || x.rel >= 0.3)
    .sort((a, b) => b.score - a.score);

  const random = options.random ?? Math.random;
  const explore = scored.filter((x) => x.rel >= 0.2 && x.uses <= 1);
  const pick = explore.length > 0 && random() < 0.3 ? explore[Math.floor(random() * explore.length)] : undefined;
  if (pick) take(pick.m);
  for (const x of scored) if (x !== pick) take(x.m);
  return { chosen: promptOrder(chosen), overBudget: true };
}
