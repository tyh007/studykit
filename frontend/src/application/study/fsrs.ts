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
 *
 * `fitWeights` adjusts the weights to the person's own ratings when they
 * ask for it (FSRS's optimizer does the same, with a fuller method):
 * it replays each card's ratings and lowers the log loss of "would they
 * recall it" by gradient descent within FSRS's bounds, and only keeps
 * the result when it predicts their ratings better than the defaults.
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

/** FSRS-4.5 weights: 17 numbers. */
export type Weights = readonly number[];

/** FSRS-4.5 default weights. */
export const DEFAULT_WEIGHTS: Weights = [0.4872, 1.4003, 3.7145, 13.8206, 5.1618, 1.2298, 0.8975, 0.031, 1.6474, 0.1367, 1.0461, 2.1072, 0.0793, 0.3246, 1.587, 0.2272, 2.8755];
const W = DEFAULT_WEIGHTS;
const DECAY = -0.5;
const FACTOR = 19 / 81;
const DAY = 86_400_000;

/** The chance of recalling the card (0–1) wanting it at `when`. */
export function retrievability(m: CardMemory, when: string | number | Date): number {
  const days = Math.max(0, (new Date(when).getTime() - new Date(m.at).getTime()) / DAY);
  return Math.pow(1 + (FACTOR * days) / m.s, DECAY);
}

const clampD = (d: number): number => Math.min(10, Math.max(1, d));
const initialD = (w: Weights, g: number): number => clampD(w[4]! - (g - 3) * w[5]!);

/** The card's memory after the person rates it at `at`. */
export function rate(before: CardMemory | undefined, g: Recall, at: string, w: Weights = W): CardMemory {
  if (!before) return { s: w[g - 1]!, d: initialD(w, g), at };
  return next(before, g, retrievability(before, at), at, w);
}

function next(before: CardMemory, g: Recall, r: number, at: string, w: Weights): CardMemory {
  const { s, d } = before;
  const nextD = clampD(w[7]! * initialD(w, 4) + (1 - w[7]!) * (d - w[6]! * (g - 3)));
  let nextS: number;
  if (g === 1) {
    nextS = Math.min(s, w[11]! * Math.pow(d, -w[12]!) * (Math.pow(s + 1, w[13]!) - 1) * Math.exp(w[14]! * (1 - r)));
  } else {
    const hard = g === 2 ? w[15]! : 1;
    nextS = s * (Math.exp(w[8]!) * (11 - d) * Math.pow(s, -w[9]!) * (Math.exp(w[10]! * (1 - r)) - 1) * hard + 1);
  }
  return { s: Math.max(0.01, nextS), d: nextD, at };
}

// ---------------------------------------------------------------------------
// Fitting to the person's own ratings
// ---------------------------------------------------------------------------

/** FSRS-4.5's bounds for each weight. */
const BOUNDS: readonly (readonly [number, number])[] = [
  [0.1, 100], [0.1, 100], [0.1, 100], [0.1, 100], [1, 10], [0.1, 5], [0.1, 5], [0, 0.75], [0, 4],
  [0, 0.8], [0.01, 3], [0.5, 5], [0.01, 0.2], [0.01, 0.9], [0.01, 2], [0, 1], [1, 6],
];

/** Ratings that count towards fitting: ones made a day or more after the card's previous rating. */
export const MIN_FIT_REVIEWS = 100;
/** …spread over at least this many cards. */
export const MIN_FIT_CARDS = 10;

export function isWeights(v: unknown): v is Weights {
  return Array.isArray(v) && v.length === BOUNDS.length && v.every((x, i) => typeof x === 'number' && Number.isFinite(x) && x >= BOUNDS[i]![0] && x <= BOUNDS[i]![1]);
}

type Rated = { readonly days: number; readonly g: Recall };

/** Each card's ratings in order, as days since the previous one. */
function sequences(log: readonly (readonly [string, string, Recall])[]): Rated[][] {
  const byCard = new Map<string, { at: number; g: Recall }[]>();
  for (const [id, at, g] of log) {
    const t = new Date(at).getTime();
    if (!Number.isFinite(t)) continue;
    const list = byCard.get(id) ?? [];
    list.push({ at: t, g });
    byCard.set(id, list);
  }
  return [...byCard.values()].map((list) => {
    list.sort((a, b) => a.at - b.at);
    return list.map((x, i) => ({ days: i === 0 ? 0 : (x.at - list[i - 1]!.at) / DAY, g: x.g }));
  });
}

/** How many ratings would count towards fitting, and over how many cards. */
export function fitData(log: readonly (readonly [string, string, Recall])[]): { reviews: number; cards: number } {
  let reviews = 0;
  let cards = 0;
  for (const seq of sequences(log)) {
    const n = seq.filter((x, i) => i > 0 && x.days >= 1).length;
    reviews += n;
    if (n > 0) cards += 1;
  }
  return { reviews, cards };
}

/** Mean log loss of predicting "recalled" (hard or recalled) for later ratings. */
function loss(seqs: readonly Rated[][], w: Weights): number {
  let sum = 0;
  let n = 0;
  for (const seq of seqs) {
    let m: { s: number; d: number } | null = null;
    for (const { days, g } of seq) {
      if (!m) {
        m = { s: w[g - 1]!, d: initialD(w, g) };
        continue;
      }
      const r = Math.pow(1 + (FACTOR * days) / m.s, DECAY);
      if (days >= 1) {
        const p = Math.min(1 - 1e-6, Math.max(1e-6, r));
        sum -= g > 1 ? Math.log(p) : Math.log(1 - p);
        n += 1;
      }
      m = next({ ...m, at: '' }, g, r, '', w);
    }
  }
  return n > 0 ? sum / n : 0;
}

export interface FittedWeights {
  readonly weights: Weights;
  /** Ratings it was fitted on. */
  readonly reviews: number;
  /** Mean log loss with the defaults and with these weights, on those ratings. */
  readonly before: number;
  readonly after: number;
}

/**
 * Weights fitted to the person's ratings, or null when there are too few
 * ratings or the fit predicts them no better than the defaults.
 */
export function fitWeights(log: readonly (readonly [string, string, Recall])[], steps = 120): FittedWeights | null {
  const { reviews, cards } = fitData(log);
  if (reviews < MIN_FIT_REVIEWS || cards < MIN_FIT_CARDS) return null;
  const seqs = sequences(log);
  // Gradient descent (Adam) on each weight scaled to 0–1 within its bounds.
  const toW = (u: readonly number[]): number[] => u.map((x, i) => BOUNDS[i]![0] + Math.min(1, Math.max(0, x)) * (BOUNDS[i]![1] - BOUNDS[i]![0]));
  let u = W.map((x, i) => (x - BOUNDS[i]![0]) / (BOUNDS[i]![1] - BOUNDS[i]![0]));
  const mom = u.map(() => 0);
  const vel = u.map(() => 0);
  const lr = 0.01;
  const eps = 1e-4;
  for (let step = 1; step <= steps; step++) {
    const base = loss(seqs, toW(u));
    const grad = u.map((_, i) => {
      const bumped = [...u];
      bumped[i] = bumped[i]! + eps;
      return (loss(seqs, toW(bumped)) - base) / eps;
    });
    u = u.map((x, i) => {
      mom[i] = 0.9 * mom[i]! + 0.1 * grad[i]!;
      vel[i] = 0.999 * vel[i]! + 0.001 * grad[i]! * grad[i]!;
      const mHat = mom[i]! / (1 - Math.pow(0.9, step));
      const vHat = vel[i]! / (1 - Math.pow(0.999, step));
      return Math.min(1, Math.max(0, x - (lr * mHat) / (Math.sqrt(vHat) + 1e-8)));
    });
  }
  const weights = toW(u);
  const before = loss(seqs, W);
  const after = loss(seqs, weights);
  // Kept only when clearly better on their own ratings.
  if (!(after < before * 0.99)) return null;
  return { weights, reviews, before, after };
}

/** Recall chance below which a card counts as due. */
export const TARGET_RETENTION = 0.9;
