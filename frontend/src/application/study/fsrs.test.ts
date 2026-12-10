import { describe, expect, it } from 'vitest';
import type { FreeCard } from '../../domain/board';
import { rate, retrievability } from './fsrs';
import { EMPTY_REVIEW, MAX_REVIEW_LOG, loadReview, reviewOrder, saveReview, withRecall, withRetention, withSeeAgain, withSpaced, type ReviewStore } from './courseReview';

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

  it('the person’s own target: a higher one counts a card as due sooner; 90% is the default and not stored', () => {
    // Rated "recalled" 5 days ago: S ≈ 3.7 days, so recall is now about 0.87.
    let s = withRecall(withSpaced(EMPTY_REVIEW, true), 'a', 3, at(-5));
    s = withRecall(s, 'b', 3, at(-1)); // about 0.97
    const order = (st: typeof s) => reviewOrder([card('b', 0), card('a', 1), card('c', 2)], st, at(0)).map((c) => c.id);
    // 90%: a is due (before the never-rated c); b is not.
    expect(order(s)).toEqual(['a', 'c', 'b']);
    // 80%: nothing is due yet; the never-rated card comes first.
    expect(order(withRetention(s, 0.8))).toEqual(['c', 'a', 'b']);
    expect(withRetention(s, 0.9).retention).toBeUndefined();
    expect(withRetention(s, 0.42).retention).toBeUndefined();

    const map = new Map<string, string>();
    const store: ReviewStore = { get: (k) => map.get(k) ?? null, set: (k, v) => void map.set(k, v) };
    saveReview(store, 'u1', 'course-1', withRetention(s, 0.95));
    expect(loadReview(store, 'u1', 'course-1').retention).toBe(0.95);
  });

  it('every rating is logged on this device, oldest first and capped; nothing else changes', () => {
    let s = withRecall(withSpaced(EMPTY_REVIEW, true), 'a', 3, at(0));
    s = withRecall(s, 'b', 1, at(1));
    s = withRecall(s, 'a', 2, at(2));
    expect(s.log).toEqual([['a', at(0), 3], ['b', at(1), 1], ['a', at(2), 2]]);
    const map = new Map<string, string>();
    const store: ReviewStore = { get: (k) => map.get(k) ?? null, set: (k, v) => void map.set(k, v) };
    saveReview(store, 'u1', 'course-1', { ...s, log: [...s.log!, ['x', 'bad'] as never] });
    expect(loadReview(store, 'u1', 'course-1').log).toEqual(s.log);
    let big = s;
    for (let i = 0; i < MAX_REVIEW_LOG; i += 1) big = withRecall(big, 'c', 3, at(3));
    expect(big.log).toHaveLength(MAX_REVIEW_LOG);
    expect(big.log![0]![0]).toBe('c');
  });
});
