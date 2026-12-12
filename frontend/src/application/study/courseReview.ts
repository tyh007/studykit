/**
 * StudyKit v0.6 S3 — flipping through a course's question cards.
 *
 * Like paper flashcards: the question on the front, the answer written on
 * the back (and the slides it came from). Nothing is scored or counted.
 * Two things are the person's own and stay on this device: the cards they
 * labelled "see again", and when each card was last turned over. With an
 * exam date set, "see again" cards and the ones not turned for longest
 * come first; that is all the date does (no reminders).
 *
 * S5 (D3): the person may turn on "按遗忘曲线排序" (FSRS, `fsrs.ts`): after
 * turning a card over they say how it went, and cards they are likely to
 * have forgotten come first. Off by default; still only the order.
 */

import { isQuestionCard, type FreeCard } from '../../domain/board';
import type { EntityContainer } from '../../domain/entityMeta';
import { readText, writeText } from '../../domain/text';
import { touchMeta } from '../../domain/entityMeta';
import { now, type BoardDeps } from '../board/boardUseCases';
import { isWeights, rate, retrievability, TARGET_RETENTION, type CardMemory, type FittedWeights, type Recall, type Weights } from './fsrs';

/** The question cards of a board: made as questions, or written on it ending in a question mark. */
export function questionCards(cards: readonly FreeCard[]): FreeCard[] {
  return cards.filter((c) => isQuestionCard(c) && readText(c.text).trim().length > 0);
}

export interface ReviewState {
  /** Card ids labelled "see again". */
  readonly seeAgain: readonly string[];
  /** Card id → when it was last turned over (ISO). */
  readonly flipped: Readonly<Record<string, string>>;
  /** `YYYY-MM-DD`, or absent. */
  readonly examDate?: string;
  /** S5: card id → how many times it was turned over (for "questions I keep coming back to"). */
  readonly turns?: Readonly<Record<string, number>>;
  /** S5 (D3): "按遗忘曲线排序" is on (off unless the person turns it on). */
  readonly spaced?: boolean;
  /** S5 (D3): card id → its memory, from the person's own "recalled / hard / did not". */
  readonly memory?: Readonly<Record<string, CardMemory>>;
  /**
   * The chance of recalling a card below which it counts as due, chosen
   * by the person (one of `RETENTION_CHOICES`); absent: 90%. Higher brings
   * cards back sooner.
   */
  readonly retention?: number;
  /**
   * Every rating, oldest first, kept on this device: `[cardId, at (ISO),
   * 1 | 2 | 3]`, for fitting FSRS to the person's own reviews. Capped at
   * `MAX_REVIEW_LOG`, oldest dropped.
   */
  readonly log?: readonly ReviewLogEntry[];
  /**
   * Weights fitted to this person's ratings when they asked for it; absent:
   * FSRS's defaults. Used for ratings from then on (memories so far stay).
   */
  readonly fitted?: { readonly weights: Weights; readonly reviews: number; readonly at: string };
}

export type ReviewLogEntry = readonly [cardId: string, at: string, recall: Recall];

/** Ratings kept per course (a few years of daily review). */
export const MAX_REVIEW_LOG = 5000;

/** What the person may pick for `retention`. */
export const RETENTION_CHOICES = [0.8, 0.85, 0.9, 0.95] as const;

export const EMPTY_REVIEW: ReviewState = { seeAgain: [], flipped: {} };

/** Kept per person and course on this device. */
export interface ReviewStore {
  get(key: string): string | null;
  set(key: string, value: string): void;
}

function storageKey(userId: string, courseId: string): string {
  return `studykit.review.${userId || 'local'}.${courseId}`;
}

/** This device's storage (private mode: nothing is kept). */
export const deviceReviewStore: ReviewStore = {
  get: (key) => {
    try {
      return globalThis.localStorage?.getItem(key) ?? null;
    } catch {
      return null;
    }
  },
  set: (key, value) => {
    try {
      globalThis.localStorage?.setItem(key, value);
    } catch {
      /* private mode: the order is simply not kept */
    }
  },
};

export function loadReview(store: ReviewStore, userId: string, courseId: string): ReviewState {
  try {
    const raw = store.get(storageKey(userId, courseId));
    if (!raw) return EMPTY_REVIEW;
    const v = JSON.parse(raw) as Partial<ReviewState>;
    return {
      seeAgain: Array.isArray(v.seeAgain) ? v.seeAgain.filter((x): x is string => typeof x === 'string') : [],
      flipped: v.flipped && typeof v.flipped === 'object' ? (v.flipped as Record<string, string>) : {},
      ...(typeof v.examDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.examDate) ? { examDate: v.examDate } : {}),
      ...(v.turns && typeof v.turns === 'object' ? { turns: v.turns as Record<string, number> } : {}),
      ...(v.spaced === true ? { spaced: true } : {}),
      ...(v.memory && typeof v.memory === 'object' ? { memory: validMemory(v.memory) } : {}),
      ...(isRetentionChoice(v.retention) && v.retention !== TARGET_RETENTION ? { retention: v.retention } : {}),
      ...(Array.isArray(v.log) ? { log: v.log.filter(isLogEntry) } : {}),
      ...(isFitted(v.fitted) ? { fitted: v.fitted } : {}),
    };
  } catch {
    return EMPTY_REVIEW;
  }
}

function isFitted(v: unknown): v is NonNullable<ReviewState['fitted']> {
  const x = v as Partial<NonNullable<ReviewState['fitted']>> | null | undefined;
  return !!x && isWeights(x.weights) && typeof x.reviews === 'number' && typeof x.at === 'string';
}

function validMemory(raw: object): Record<string, CardMemory> {
  const out: Record<string, CardMemory> = {};
  for (const [id, m] of Object.entries(raw)) {
    const x = m as Partial<CardMemory>;
    if (typeof x?.s === 'number' && x.s > 0 && typeof x.d === 'number' && typeof x.at === 'string') out[id] = { s: x.s, d: x.d, at: x.at };
  }
  return out;
}

export function saveReview(store: ReviewStore, userId: string, courseId: string, state: ReviewState): void {
  store.set(storageKey(userId, courseId), JSON.stringify(state));
}

export function withSeeAgain(state: ReviewState, cardId: string, on: boolean): ReviewState {
  const rest = state.seeAgain.filter((id) => id !== cardId);
  return { ...state, seeAgain: on ? [...rest, cardId] : rest };
}

export function withFlipped(state: ReviewState, cardId: string, at: string): ReviewState {
  return { ...state, flipped: { ...state.flipped, [cardId]: at }, turns: { ...state.turns, [cardId]: (state.turns?.[cardId] ?? 0) + 1 } };
}

/** S5 (D3): turn "按遗忘曲线排序" on or off. What was rated is kept either way. */
export function withSpaced(state: ReviewState, on: boolean): ReviewState {
  const { spaced: _drop, ...rest } = state;
  void _drop;
  return on ? { ...rest, spaced: true } : rest;
}

function isLogEntry(e: unknown): e is ReviewLogEntry {
  return Array.isArray(e) && e.length === 3 && typeof e[0] === 'string' && typeof e[1] === 'string' && (e[2] === 1 || e[2] === 2 || e[2] === 3);
}

function isRetentionChoice(v: unknown): v is number {
  return typeof v === 'number' && (RETENTION_CHOICES as readonly number[]).includes(v);
}

/** The person's own target: how sure they want to be of recalling a card. 90% is the default and is not stored. */
export function withRetention(state: ReviewState, retention: number): ReviewState {
  const { retention: _drop, ...rest } = state;
  void _drop;
  return isRetentionChoice(retention) && retention !== TARGET_RETENTION ? { ...rest, retention } : rest;
}

/** S5 (D3): the person says how it went with this card. */
export function withRecall(state: ReviewState, cardId: string, recall: Recall, at: string): ReviewState {
  const entry: ReviewLogEntry = [cardId, at, recall];
  return {
    ...state,
    memory: { ...state.memory, [cardId]: rate(state.memory?.[cardId], recall, at, state.fitted?.weights) },
    log: [...(state.log ?? []), entry].slice(-MAX_REVIEW_LOG),
  };
}

/** Use weights fitted to the person's ratings (null: back to FSRS's defaults). */
export function withFitted(state: ReviewState, fitted: FittedWeights | null, at: string): ReviewState {
  const { fitted: _drop, ...rest } = state;
  void _drop;
  return fitted ? { ...rest, fitted: { weights: fitted.weights, reviews: fitted.reviews, at } } : rest;
}

/** S5: turned over this often, a question counts as one I keep coming back to. */
export const OFTEN_TURNED = 3;

/**
 * Question cards I keep coming back to: turned over often, or labelled
 * "see again" by me. A list for me to look at, from my own review; it
 * goes to the AI only if I choose to remember one.
 */
export function oftenTurned(cards: readonly FreeCard[], state: ReviewState, limit = 10): { card: FreeCard; turns: number }[] {
  const again = new Set(state.seeAgain);
  return questionCards(cards)
    .map((card) => ({ card, turns: state.turns?.[card.id] ?? 0 }))
    .filter((x) => x.turns >= OFTEN_TURNED || again.has(x.card.id))
    .sort((a, b) => b.turns - a.turns)
    .slice(0, limit);
}

export function withExamDate(state: ReviewState, date: string | null): ReviewState {
  const { examDate: _drop, ...rest } = state;
  void _drop;
  return date ? { ...rest, examDate: date } : rest;
}

/**
 * The order to turn the cards over: the board's order (oldest first); with
 * an exam date, "see again" first, then the ones not turned for longest
 * (never turned before any).
 */
export function reviewOrder(cards: readonly FreeCard[], state: ReviewState, at: string = new Date().toISOString()): FreeCard[] {
  const byAge = [...cards].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  if (state.spaced) return spacedOrder(byAge, state, at);
  if (!state.examDate) return byAge;
  const again = new Set(state.seeAgain);
  const last = (c: FreeCard) => state.flipped[c.id] ?? '';
  return byAge
    .map((c, i) => ({ c, i }))
    .sort((x, y) => {
      const ax = again.has(x.c.id) ? 0 : 1;
      const ay = again.has(y.c.id) ? 0 : 1;
      if (ax !== ay) return ax - ay;
      const t = last(x.c).localeCompare(last(y.c));
      return t !== 0 ? t : x.i - y.i;
    })
    .map(({ c }) => c);
}

/**
 * S5 (D3), with "按遗忘曲线排序" on: "see again" first; then cards whose
 * chance of being recalled has fallen below the person's target (90%
 * unless they chose another), lowest first; then cards
 * never rated, in the board's order; then the rest, lowest chance first.
 * With an exam date, the chance is taken at the exam date.
 */
function spacedOrder(byAge: readonly FreeCard[], state: ReviewState, at: string): FreeCard[] {
  const again = new Set(state.seeAgain);
  const when = state.examDate && state.examDate > at.slice(0, 10) ? `${state.examDate}T09:00:00.000Z` : at;
  const rank = (c: FreeCard, i: number): [number, number] => {
    if (again.has(c.id)) return [0, i];
    const m = state.memory?.[c.id];
    if (!m) return [2, i];
    const r = retrievability(m, when);
    return [r < (state.retention ?? TARGET_RETENTION) ? 1 : 3, r];
  };
  return byAge
    .map((c, i) => ({ c, k: rank(c, i), i }))
    .sort((x, y) => x.k[0] - y.k[0] || x.k[1] - y.k[1] || x.i - y.i)
    .map(({ c }) => c);
}

/** Write the back of a question card. */
export async function writeAnswer(deps: BoardDeps, container: EntityContainer, cardId: string, text: string): Promise<void> {
  await deps.repository.transact(container, (tx) => {
    const card = tx.get('free_card', cardId);
    if (!card) throw new Error(`Card ${cardId} is not on this board`);
    if ((card.answer ? readText(card.answer) : '') === text) return;
    const { answer: _old, ...rest } = card;
    void _old;
    tx.save('free_card', {
      ...touchMeta(rest, deps.actor, now(deps)),
      ...(text.trim().length > 0 ? { answer: writeText(card.answer ?? null, text, deps.actor) } : {}),
    });
  });
}
