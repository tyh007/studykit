/**
 * StudyKit v0.6 memory P3 — how skills get used, on this device only
 * (memory report §4.6 "本地使用信号"). Not synced, never shown as a score.
 *
 * One entry per use of a stored skill: when, in which conversation,
 * which wording (the current one, or an addition being tried), and the
 * question's words. Using the same skill again in the same conversation
 * within a few minutes counts as "asked again" for the earlier use: the
 * one plain sign that it did not do what was wanted.
 */

export type SkillArm = 'current' | 'trying';

export interface SkillUseEntry {
  readonly at: number;
  readonly arm: SkillArm;
  readonly conversation: string;
  /** The question's words (short), to show where an addition came from. */
  readonly words: string;
  readonly messageId: string;
  readonly projectId?: string;
  askedAgain?: boolean;
}

export type SkillUseIndex = Readonly<Record<string, readonly SkillUseEntry[]>>;

const KEY = 'studykit.skillUse.v1:';
export const ASKED_AGAIN_MS = 10 * 60 * 1000;
const KEEP = 60;

const cache = new Map<string, Record<string, SkillUseEntry[]>>();
const listeners = new Set<() => void>();

function load(userId: string): Record<string, SkillUseEntry[]> {
  const hit = cache.get(userId);
  if (hit) return hit;
  let value: Record<string, SkillUseEntry[]> = {};
  try {
    const raw = localStorage.getItem(KEY + userId);
    if (raw) value = JSON.parse(raw) as Record<string, SkillUseEntry[]>;
  } catch {
    value = {};
  }
  cache.set(userId, value);
  return value;
}

function save(userId: string, value: Record<string, SkillUseEntry[]>): void {
  cache.set(userId, value);
  try {
    localStorage.setItem(KEY + userId, JSON.stringify(value));
  } catch {
    // Private mode or full: lasts for this page only.
  }
  for (const l of listeners) l();
}

export function readSkillUse(userId: string): SkillUseIndex {
  return load(userId);
}

export function subscribeSkillUse(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function resetSkillUseCache(): void {
  cache.clear();
}

export function recordSkillUse(userId: string, skillId: string, entry: Omit<SkillUseEntry, 'askedAgain'>): void {
  const all = { ...load(userId) };
  const list = (all[skillId] ?? []).map((e) => ({ ...e }));
  const previous = [...list].reverse().find((e) => e.conversation === entry.conversation);
  if (previous && entry.at - previous.at <= ASKED_AGAIN_MS) previous.askedAgain = true;
  all[skillId] = [...list, { ...entry, words: entry.words.slice(0, 300) }].slice(-KEEP);
  save(userId, all);
}

/** Which wording the next use gets: an addition being tried takes every other turn. */
export function nextArm(uses: readonly SkillUseEntry[], tryingSince: string | null): SkillArm {
  if (!tryingSince) return 'current';
  const since = Date.parse(tryingSince);
  const recent = uses.filter((u) => u.at >= since);
  const trying = recent.filter((u) => u.arm === 'trying').length;
  return trying <= recent.length - trying ? 'trying' : 'current';
}

export function lastUsed(uses: readonly SkillUseEntry[] | undefined): number | null {
  return uses && uses.length > 0 ? uses[uses.length - 1]!.at : null;
}

/** Share of uses that were asked again, among `uses`. */
export function askedAgainRate(uses: readonly SkillUseEntry[]): number {
  return uses.length === 0 ? 0 : uses.filter((u) => u.askedAgain).length / uses.length;
}
