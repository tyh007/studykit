/** S5: fitting FSRS to the person's own ratings. */
import { describe, expect, it } from 'vitest';
import { DEFAULT_WEIGHTS, fitData, fitWeights, isWeights, rate, retrievability, type CardMemory, type Recall } from './fsrs';

const DAY = 86_400_000;

/** A learner who forgets much faster than FSRS's defaults expect, reviewing every few days. */
function forgetfulLog(cards: number, rounds: number): [string, string, Recall][] {
  let seed = 7;
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const log: [string, string, Recall][] = [];
  for (let c = 0; c < cards; c++) {
    let at = Date.UTC(2026, 0, 1) + c * 3_600_000;
    for (let i = 0; i < rounds; i++) {
      // Real chance of recalling: half a day of stability, whatever happened before.
      const days = i === 0 ? 0 : 2 + (c + i) % 4;
      at += days * DAY;
      const recalled = i === 0 ? random() < 0.5 : random() < Math.pow(1 + (19 / 81) * days / 0.5, -0.5);
      log.push([`c${c}`, new Date(at).toISOString(), recalled ? 3 : 1]);
    }
  }
  return log;
}

describe('fitting the forgetting curve to the person (S5)', () => {
  it('needs enough later ratings over enough cards', () => {
    const few = forgetfulLog(5, 4);
    expect(fitData(few)).toEqual({ reviews: 15, cards: 5 });
    expect(fitWeights(few)).toBeNull();
  });

  it('predicts a forgetful learner better than the defaults, within bounds', () => {
    const log = forgetfulLog(40, 6);
    const fitted = fitWeights(log)!;
    expect(fitted).not.toBeNull();
    expect(fitted.reviews).toBe(200);
    expect(fitted.after).toBeLessThan(fitted.before * 0.99);
    expect(isWeights(fitted.weights)).toBe(true);
    // Their cards are expected to be forgotten sooner than with the defaults.
    const at = '2026-01-01T00:00:00.000Z';
    const later = new Date(Date.parse(at) + 3 * DAY).toISOString();
    const mine: CardMemory = rate(rate(undefined, 3, at, fitted.weights), 3, later, fitted.weights);
    const usual: CardMemory = rate(rate(undefined, 3, at), 3, later);
    const week = new Date(Date.parse(later) + 7 * DAY).toISOString();
    expect(retrievability(mine, week)).toBeLessThan(retrievability(usual, week));
  });

  it('defaults are valid weights; a wrong shape is not', () => {
    expect(isWeights(DEFAULT_WEIGHTS)).toBe(true);
    expect(isWeights([1, 2, 3])).toBe(false);
    expect(isWeights(DEFAULT_WEIGHTS.map((w, i) => (i === 7 ? 5 : w)))).toBe(false);
  });
});
