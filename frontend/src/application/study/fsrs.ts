/**
 * StudyKit v0.6 S5 (D3) — FSRS, for the "按遗忘曲线排序" choice in review.
 *
 * FSRS-4.5 (open-spaced-repetition, MIT) with its published default
 * weights: each card has a stability S (days until the chance of
 * recalling it falls to 90%) and a difficulty D (1–10). After the person
 * says how it went, S and D are updated; the chance of recalling it now
 * is R = (1 + 19/81 · t/S)^−0.5.
 *
 * It only decides the order cards are turned over in. Nothing here
 * reminds, schedules a notification or counts anything.
 */

/** How the person says it went: 1 did not recall, 2 hard, 3 recalled. */
export type Recall = 1 | 2 | 3;

export interface CardMemory {
  /** Stability, days. */
  readonly s: number;
  /** Difficulty, 1–10. */
  readonly d: number;
  /** Last rated (ISO). */
  readonly at: string;
}

/** FSRS-4.5 default weights. */
const W = [0.4872, 1.4003, 3.7145, 13.8206, 5.1618, 1.2298, 0.8975, 0.031, 1.6474, 0.1367, 1.0461, 2.1072, 0.0793, 0.3246, 1.587, 0.2272, 2.8755] as const;
const DECAY = -0.5;
const FACTOR = 19 / 81;
const DAY = 86_400_000;

/** The chance of recalling the card (0–1) wanting it at `when`. */
export function retrievability(m: CardMemory, when: string | number | Date): number {
  const days = Math.max(0, (new Date(when).getTime() - new Date(m.at).getTime()) / DAY);
  return Math.pow(1 + (FACTOR * days) / m.s, DECAY);
}

const clampD = (d: number): number => Math.min(10, Math.max(1, d));
const initialD = (g: number): number => clampD(W[4] - (g - 3) * W[5]);

/** The card's memory after the person rates it at `at`. */
export function rate(before: CardMemory | undefined, g: Recall, at: string): CardMemory {
  if (!before) return { s: W[g - 1]!, d: initialD(g), at };
  const r = retrievability(before, at);
  const { s, d } = before;
  const nextD = clampD(W[7] * initialD(4) + (1 - W[7]) * (d - W[6] * (g - 3)));
  let nextS: number;
  if (g === 1) {
    nextS = Math.min(s, W[11] * Math.pow(d, -W[12]) * (Math.pow(s + 1, W[13]) - 1) * Math.exp(W[14] * (1 - r)));
  } else {
    const hard = g === 2 ? W[15] : 1;
    nextS = s * (Math.exp(W[8]) * (11 - d) * Math.pow(s, -W[9]) * (Math.exp(W[10] * (1 - r)) - 1) * hard + 1);
  }
  return { s: Math.max(0.01, nextS), d: nextD, at };
}

/** Recall chance below which a card counts as due. */
export const TARGET_RETENTION = 0.9;
