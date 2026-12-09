/**
 * StudyKit v0.6 memory P2 — taking the tidy-up's changes back, and the
 * feedback gate (memory report §4.4 safeguard 4, §4.5).
 *
 *   - Any change, or a whole run, can be undone by a person who may
 *     change this memory: the memories go back to how they were. A memory
 *     someone changed since is left alone (and counted as skipped).
 *   - For 14 days after the tidy-up changes a memory, "not relevant" on it
 *     takes the change back by itself, and the change's fingerprint is
 *     kept on this device so it is not made again.
 *   - If too many of the last month's changes were taken back, automatic
 *     runs pause (by hand still works) and the memory page says so.
 *   - A daily token budget (on this device) and an on/off switch.
 */

import { standingOf, type MemoryItem, type TidyChange, type TidyRun } from '../../domain/conversation';
import { touchMeta, type EntityContainer } from '../../domain/entityMeta';
import type { BoardTransaction } from '../../repositories/board';
import { now as nowOf, type BoardDeps } from '../board/boardUseCases';
import { fingerprint } from './consolidate';

export const WATCH_DAYS = 14;
const DAY = 24 * 60 * 60 * 1000;
/** Tokens the automatic tidy-up may use per day on this device (about ¥0.02 with a cheap model). */
export const DAILY_TOKENS = 60_000;
const PAUSE_AT = 0.3;
const PAUSE_MIN_CHANGES = 5;

function bump(m: MemoryItem, key: 'notRelevant' | 'undone'): MemoryItem['feedback'] {
  const f = m.feedback ?? { notRelevant: 0, corrected: 0, undone: 0 };
  return { ...f, [key]: f[key] + 1 };
}

function undoIn(
  tx: BoardTransaction,
  deps: BoardDeps,
  run: TidyRun,
  change: TidyChange,
  reason: 'by-hand' | 'feedback',
  stamp: string,
): { skipped: number } {
  let skipped = 0;
  for (const { memoryId, memory: before } of change.before) {
    const current = tx.get('memory', memoryId);
    if (!current) continue;
    // Someone changed it after the run: theirs stands.
    if (current.updatedAt > run.updatedAt && current.updatedBy.kind === 'user') {
      skipped += 1;
      continue;
    }
    const feedback = bump(current, reason === 'feedback' ? 'notRelevant' : 'undone');
    if (before === null) {
      // Made by this change: set aside (the tidy-up's own work; nothing is deleted).
      tx.save('memory', { ...touchMeta(current, deps.actor, stamp), status: 'retired', retiredReason: 'undone', pinned: false, ...(feedback ? { feedback } : {}) });
    } else {
      tx.save('memory', { ...touchMeta(before, deps.actor, stamp), ...(feedback ? { feedback } : {}) });
    }
  }
  return { skipped };
}

function saveUndone(tx: BoardTransaction, deps: BoardDeps, run: TidyRun, changeIds: ReadonlySet<string>, reason: 'by-hand' | 'feedback', stamp: string): void {
  const latest = tx.get('tidy_run', run.id) ?? run;
  tx.save('tidy_run', {
    ...touchMeta(latest, deps.actor, stamp),
    changes: latest.changes.map((c) => (changeIds.has(c.changeId) && !c.undone ? { ...c, undone: { at: stamp, by: deps.actor, reason } } : c)),
  });
}

/** Undo one change of a run. */
export async function undoTidyChange(deps: BoardDeps, container: EntityContainer, runId: string, changeId: string, reason: 'by-hand' | 'feedback' = 'by-hand'): Promise<{ skipped: number }> {
  if (deps.actor.kind !== 'user') throw new Error('Only a person takes a change back.');
  const result = await deps.repository.transact(container, (tx) => {
    const run = tx.get('tidy_run', runId);
    const change = run?.changes.find((c) => c.changeId === changeId);
    if (!run || !change || change.undone) return { skipped: 0 };
    const stamp = nowOf(deps);
    const r = undoIn(tx, deps, run, change, reason, stamp);
    saveUndone(tx, deps, run, new Set([changeId]), reason, stamp);
    return r;
  });
  return result;
}

/** Undo a whole run, newest change first. */
export async function undoTidyRun(deps: BoardDeps, container: EntityContainer, runId: string): Promise<{ skipped: number }> {
  if (deps.actor.kind !== 'user') throw new Error('Only a person takes a run back.');
  return deps.repository.transact(container, (tx) => {
    const run = tx.get('tidy_run', runId);
    if (!run) return { skipped: 0 };
    const stamp = nowOf(deps);
    let skipped = 0;
    const open = run.changes.filter((c) => !c.undone);
    for (const change of [...open].reverse()) skipped += undoIn(tx, deps, run, change, 'by-hand', stamp).skipped;
    saveUndone(tx, deps, run, new Set(open.map((c) => c.changeId)), 'by-hand', stamp);
    return { skipped };
  });
}

/** The latest run's change that made or changed this memory, if any. */
export function changeFor(runs: readonly TidyRun[], memoryId: string): { run: TidyRun; change: TidyChange } | null {
  for (const run of [...runs].reverse()) {
    for (const change of [...run.changes].reverse()) {
      if (!change.undone && change.before.some((b) => b.memoryId === memoryId)) return { run, change };
    }
  }
  return null;
}

/**
 * "Not relevant" on an organised memory, by someone who may change it:
 * within the watch period the change that made it is taken back, and
 * remembered on this device so it is not made again. Returns whether a
 * change was taken back.
 */
export async function notRelevantFeedback(deps: BoardDeps, container: EntityContainer, memoryId: string): Promise<boolean> {
  const state = await deps.repository.load(container);
  const memory = state.memories.find((m) => m.id === memoryId);
  if (!memory || standingOf(memory) !== 'organized') return false;
  const found = changeFor(state.tidyRuns, memoryId);
  const at = Date.parse(nowOf(deps));
  if (!found || at - Date.parse(found.run.createdAt) > WATCH_DAYS * DAY) return false;
  rememberTakenBack(deps.actor.userId, container, fingerprint(found.change.op, found.change.text));
  await undoTidyChange(deps, container, found.run.id, found.change.changeId, 'feedback');
  return true;
}

/** Automatic runs pause when too much of the last month was taken back. */
export function tidyPaused(runs: readonly TidyRun[], now: number): boolean {
  const recent = runs.filter((r) => now - Date.parse(r.createdAt) <= 30 * DAY).flatMap((r) => r.changes);
  if (recent.length < PAUSE_MIN_CHANGES) return false;
  return recent.filter((c) => c.undone).length / recent.length > PAUSE_AT;
}

/** Counts for the line at the top of the memory page. */
export function tidyReadout(memories: readonly MemoryItem[], runs: readonly TidyRun[]): { inUse: number; last: TidyRun | null; merged: number; retired: number; added: number } {
  const done = runs.filter((r) => r.status === 'done');
  const last = done[done.length - 1] ?? null;
  const live = (last?.changes ?? []).filter((c) => !c.undone);
  return {
    inUse: memories.filter((m) => m.status === 'active').length,
    last,
    merged: live.filter((c) => c.op === 'merge').length,
    retired: live.filter((c) => c.op === 'retire' || c.op === 'expire' || c.op === 'supersede').length,
    added: live.filter((c) => c.op === 'add' || c.op === 'promote').length,
  };
}

// ---------------------------------------------------------------------------
// On this device: what was taken back, the daily budget, the switch
// ---------------------------------------------------------------------------

const TAKEN_BACK = 'studykit.memoryTidy.takenBack.v1:';
const SPENT = 'studykit.memoryTidy.spent.v1:';
const OFF = 'studykit.memoryTidy.off.v1:';

const keyFor = (container: EntityContainer) => `${container.kind}/${container.id}`;

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private mode or full: lasts for this page only.
  }
}

export function takenBack(userId: string, container: EntityContainer): ReadonlySet<string> {
  return new Set(readJson<string[]>(TAKEN_BACK + userId, []).filter((k) => k.startsWith(`${keyFor(container)}|`)).map((k) => k.slice(keyFor(container).length + 1)));
}

export function rememberTakenBack(userId: string, container: EntityContainer, print: string): void {
  const list = readJson<string[]>(TAKEN_BACK + userId, []);
  writeJson(TAKEN_BACK + userId, [...list, `${keyFor(container)}|${print}`].slice(-500));
}

export function tokensSpentToday(userId: string, now: number): number {
  const day = new Date(now).toISOString().slice(0, 10);
  const spent = readJson<{ day: string; tokens: number }>(SPENT + userId, { day, tokens: 0 });
  return spent.day === day ? spent.tokens : 0;
}

export function addTokensSpent(userId: string, now: number, tokens: number): void {
  const day = new Date(now).toISOString().slice(0, 10);
  writeJson(SPENT + userId, { day, tokens: tokensSpentToday(userId, now) + tokens });
}

const switchListeners = new Set<() => void>();

export function tidyOn(userId: string): boolean {
  try {
    return localStorage.getItem(OFF + userId) !== 'off';
  } catch {
    return true;
  }
}

export function setTidyOn(userId: string, on: boolean): void {
  try {
    if (on) localStorage.removeItem(OFF + userId);
    else localStorage.setItem(OFF + userId, 'off');
  } catch {
    // Private mode: lasts for this page only.
  }
  for (const l of switchListeners) l();
}

export function subscribeTidyOn(listener: () => void): () => void {
  switchListeners.add(listener);
  return () => switchListeners.delete(listener);
}
