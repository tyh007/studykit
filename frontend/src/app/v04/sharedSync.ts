/**
 * v0.6 W3: when shared projects sync.
 *
 *   - shortly after a local write to a shared record (debounced);
 *   - when the server says there is something new (`head` on the socket);
 *   - every 30 s for projects open on screen, as the fallback when the
 *     socket is down (ADR-005 §8: polling stays the safety net).
 *
 * Only projects someone has open are polled, so a long project list
 * costs nothing. The tick itself is the existing drain + pull
 * (`syncService.tick`), installed by the collaboration wiring.
 */

const DEBOUNCE_MS = 400;
const POLL_MS = 30_000;

type Ticker = (projectId: string) => Promise<unknown>;

let ticker: Ticker | null = null;
const open = new Map<string, number>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const running = new Map<string, Promise<unknown>>();
const again = new Set<string>();
const listeners = new Set<(projectId: string) => void>();
let poll: ReturnType<typeof setInterval> | null = null;

async function run(projectId: string): Promise<void> {
  if (!ticker) return;
  if (running.has(projectId)) {
    // One tick at a time per project; one more after it if asked meanwhile.
    again.add(projectId);
    return;
  }
  const p = ticker(projectId).catch(() => undefined);
  running.set(projectId, p);
  await p;
  running.delete(projectId);
  for (const l of listeners) l(projectId);
  if (again.delete(projectId)) void run(projectId);
}

/** Sync a project soon (writes in quick succession share one tick). */
export function requestSync(projectId: string, delayMs = DEBOUNCE_MS): void {
  const t = timers.get(projectId);
  if (t) clearTimeout(t);
  timers.set(
    projectId,
    setTimeout(() => {
      timers.delete(projectId);
      void run(projectId);
    }, delayMs),
  );
}

/** Installed by the collaboration wiring; `null` when sync is off. */
export function setSyncTicker(next: Ticker | null): void {
  ticker = next;
  if (next && !poll) {
    poll = setInterval(() => {
      for (const projectId of open.keys()) void run(projectId);
    }, POLL_MS);
  }
  if (!next && poll) {
    clearInterval(poll);
    poll = null;
  }
}

/** A screen showing the project: keep it current while open. */
export function openSharedProject(projectId: string): () => void {
  open.set(projectId, (open.get(projectId) ?? 0) + 1);
  requestSync(projectId, 0);
  for (const l of openListeners) l();
  return () => {
    const n = (open.get(projectId) ?? 1) - 1;
    if (n <= 0) open.delete(projectId);
    else open.set(projectId, n);
    for (const l of openListeners) l();
  };
}

export function openProjects(): string[] {
  return [...open.keys()];
}

const openListeners = new Set<() => void>();
/** Told when the set of open projects changes (the socket subscribes to them). */
export function onOpenProjectsChange(listener: () => void): () => void {
  openListeners.add(listener);
  return () => openListeners.delete(listener);
}

/** Told after each finished tick. */
export function onSynced(listener: (projectId: string) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function __resetSharedSyncForTests(): void {
  for (const t of timers.values()) clearTimeout(t);
  timers.clear();
  open.clear();
  running.clear();
  again.clear();
  listeners.clear();
  openListeners.clear();
  setSyncTicker(null);
}
