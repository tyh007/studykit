/**
 * StudyKit v0.6 S3 — flipping through a course's question cards.
 *
 * Like paper flashcards: the question on the front, the answer written on
 * the back (and the slides it came from). Nothing is scored or counted.
 * Two things are the person's own and stay on this device: the cards they
 * labelled "see again", and when each card was last turned over. With an
 * exam date set, "see again" cards and the ones not turned for longest
 * come first; that is all the date does (no reminders).
 */

import type { FreeCard } from '../../domain/board';
import type { EntityContainer } from '../../domain/entityMeta';
import { readText, writeText } from '../../domain/text';
import { touchMeta } from '../../domain/entityMeta';
import { now, type BoardDeps } from '../board/boardUseCases';

/** The question cards of a board: made as questions, or written with the question hint. */
export function questionCards(cards: readonly FreeCard[]): FreeCard[] {
  return cards.filter((c) => (c.mark === 'question' || c.hintRole === 'question') && readText(c.text).trim().length > 0);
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
}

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
    };
  } catch {
    return EMPTY_REVIEW;
  }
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
export function reviewOrder(cards: readonly FreeCard[], state: ReviewState): FreeCard[] {
  const byAge = [...cards].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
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
