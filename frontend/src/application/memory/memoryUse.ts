/**
 * StudyKit v0.6 memory P1 — how memories are used, kept on this device
 * only (memory report §4.2 "派生索引").
 *
 * When a memory was given to the AI, how often the AI said it relied on
 * it, and how often someone said "not relevant". Retrieval ranks with it;
 * it is never synced (it can be rebuilt by using the app), so two devices
 * may rank a little differently. Kept per user in localStorage, which the
 * web app and the desktop app both have.
 */

export interface MemoryUse {
  /** When it was given to the AI (ms), newest last; once per sitting. */
  readonly uses: readonly number[];
  readonly cited: number;
  readonly notRelevant: number;
}

export type MemoryUseMap = ReadonlyMap<string, MemoryUse>;

const PREFIX = 'studykit.memoryUse.v1:';
/** Uses kept per memory. */
export const MAX_USES = 50;
/** Questions within this long of each other count as one sitting. */
export const SITTING_MS = 30 * 60 * 1000;

const listeners = new Set<() => void>();
const cache = new Map<string, Map<string, MemoryUse>>();

function load(userId: string): Map<string, MemoryUse> {
  const hit = cache.get(userId);
  if (hit) return hit;
  let map = new Map<string, MemoryUse>();
  try {
    const raw = JSON.parse(localStorage.getItem(PREFIX + userId) ?? '{}') as Record<string, Partial<MemoryUse>>;
    map = new Map(
      Object.entries(raw).map(([id, u]) => [
        id,
        {
          uses: Array.isArray(u.uses) ? u.uses.filter((n): n is number => typeof n === 'number').slice(-MAX_USES) : [],
          cited: typeof u.cited === 'number' ? u.cited : 0,
          notRelevant: typeof u.notRelevant === 'number' ? u.notRelevant : 0,
        },
      ]),
    );
  } catch {
    // Unreadable: start again; it is only a ranking aid.
  }
  cache.set(userId, map);
  return map;
}

function save(userId: string, map: Map<string, MemoryUse>): void {
  cache.set(userId, new Map(map));
  try {
    localStorage.setItem(PREFIX + userId, JSON.stringify(Object.fromEntries(map)));
  } catch {
    // Private mode or full: kept for this page only.
  }
  for (const l of listeners) l();
}

export function readMemoryUse(userId: string): MemoryUseMap {
  return load(userId);
}

export function subscribeMemoryUse(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** After an answer: the memories it was given, and the ones it said it used. */
export function recordMemoryUse(userId: string, shown: readonly string[], cited: readonly string[], at = Date.now()): void {
  if (shown.length === 0) return;
  const map = new Map(load(userId));
  for (const id of shown) {
    const u = map.get(id) ?? { uses: [], cited: 0, notRelevant: 0 };
    const last = u.uses[u.uses.length - 1];
    const uses = last !== undefined && at - last < SITTING_MS ? u.uses : [...u.uses, at].slice(-MAX_USES);
    map.set(id, { ...u, uses, cited: u.cited + (cited.includes(id) ? 1 : 0) });
  }
  save(userId, map);
}

/** "Not relevant": ranks it lower from now on; the memory itself is not changed. */
export function markNotRelevant(userId: string, memoryId: string): void {
  const map = new Map(load(userId));
  const u = map.get(memoryId) ?? { uses: [], cited: 0, notRelevant: 0 };
  map.set(memoryId, { ...u, notRelevant: u.notRelevant + 1 });
  save(userId, map);
}

/** Tests. */
export function resetMemoryUseCache(): void {
  cache.clear();
}
