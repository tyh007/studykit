import { describe, expect, it } from 'vitest';
import type { FreeCard } from '../../domain/board';
import { rate, retrievability } from './fsrs';
import { EMPTY_REVIEW, loadReview, reviewOrder, saveReview, withRecall, withSeeAgain, withSpaced, type ReviewStore } from './courseReview';

const DAY = 86_400_000;
const at = (days: number) => new Date(Date.UTC(2026, 11, 1) + days * DAY).toISOString();

describe('FSRS (S5, D3)', () => {
  it('a first rating sets the published starting stability; recall falls to 90% after S days', () => {
    const good = rate(undefined, 3, at(0));
    expect(good.s).toBeCloseTo(3.7145, 4);
    expect(rate(undefined, 1, at(0)).s).toBeCloseTo(0.4872, 4);
    expect(retrievability(good, at(0))).toBeCloseTo(1, 6);
    expect(retrievability(good, at(good.s))).toBeCloseTo(0.9, 6);
    expect(retrievability(good, at(30))).toBeLessThan(0.7);
  });

  it('recalling after a wait makes it last longer; forgetting makes it shorter; hard sits between', () => {
    const first = rate(undefined, 3, at(0));
    const recalled = rate(first, 3, at(4));
    const hard = rate(first, 2, at(4));
    const forgot = rate(first, 1, at(4));
    expect(recalled.s).toBeGreaterThan(first.s * 2);
    expect(hard.s).toBeGreaterThan(first.s);
    expect(hard.s).toBeLessThan(recalled.s);
    expect(forgot.s).toBeLessThan(first.s);
    expect(forgot.d).toBeGreaterThan(recalled.d);
  });
});

function card(id: string, n: number): FreeCard {
  return { id, createdAt: at(-10 + n) } as unknown as FreeCard;
}

describe('按遗忘曲线排序 in review', () => {
  const cards = [card('a', 0), card('b', 1), card('c', 2), card('d', 3)];

  it('off by default: the board order, as before', () => {
    expect(reviewOrder(cards, EMPTY_REVIEW, at(0)).map((c) => c.id)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('on: see again, then due (least likely recalled first), then never rated, then the rest', () => {
    let s = withSpaced(EMPTY_REVIEW, true);
    s = withRecall(s, 'a', 3, at(-1)); // fresh: not due
    s = withRecall(s, 'b', 1, at(-5)); // forgotten long ago: most due
    s = withRecall(s, 'c', 3, at(-6)); // due, but less so
    s = withSeeAgain(s, 'd', true);
    expect(reviewOrder(cards, s, at(0)).map((c) => c.id)).toEqual(['d', 'b', 'c', 'a']);
    // Never-rated cards come after the due ones and before the fresh ones.
    expect(reviewOrder([...cards, card('e', 4)], withSeeAgain(s, 'd', false), at(0)).map((c) => c.id)).toEqual(['b', 'c', 'd', 'e', 'a']);
    // Turned off: back to the board order; the ratings are kept.
    const off = withSpaced(s, false);
    expect(off.memory?.a).toBeDefined();
    expect(reviewOrder(cards, withSeeAgain(off, 'd', false), at(0)).map((c) => c.id)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('is kept on this device with the rest of the review', () => {
    const map = new Map<string, string>();
    const store: ReviewStore = { get: (k) => map.get(k) ?? null, set: (k, v) => void map.set(k, v) };
    const s = withRecall(withSpaced(EMPTY_REVIEW, true), 'a', 2, at(0));
    saveReview(store, 'u1', 'course-1', s);
    const back = loadReview(store, 'u1', 'course-1');
    expect(back.spaced).toBe(true);
    expect(back.memory?.a).toEqual(s.memory?.a);
  });
});
