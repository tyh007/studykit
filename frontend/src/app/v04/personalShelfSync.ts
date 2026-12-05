/**
 * v0.6 W7 — the user's own memory and skills follow the account
 * (plan §5A.1, ADR-005 §5).
 *
 * The personal container stays out of shared-project sync: it goes to
 * the account's private shelf (`/api/me/shelf`), which only its owner
 * can read or write. Each record is merged on its own `updatedAt` (the
 * later edit wins). To tell "removed here" from "new from another
 * device", the device remembers the version it last agreed on with the
 * server for each record (`base`); a record the server has, this device
 * lacks, and whose server version is not newer than that, was removed
 * here.
 *
 * Loaded on demand, only when signed in to an account.
 */

import type { BoardRepository } from '../../repositories/board';
import type { MemoryItem, Skill } from '../../domain/conversation';
import type { PersonalContainerRef } from '../../domain/entityMeta';

export type ShelfType = 'memory' | 'skill';
type ShelfRecord = MemoryItem | Skill;

export interface ShelfItem {
  readonly type: ShelfType;
  readonly id: string;
  readonly value: ShelfRecord | null;
  readonly updatedAt: string;
  readonly deleted?: boolean;
}

export interface ShelfApi {
  pull(since: number): Promise<{ items: readonly ShelfItem[]; cursor: number; more: boolean }>;
  push(items: readonly ShelfItem[]): Promise<{ kept: readonly string[]; stale: readonly string[] }>;
}

export interface ShelfSyncState {
  cursor: number;
  /** `type:id` → the updatedAt last agreed with the server. */
  base: Record<string, string>;
}

export interface ShelfStateStore {
  read(): ShelfSyncState;
  write(state: ShelfSyncState): void;
}

const PUSH_BATCH = 100;
const key = (type: ShelfType, id: string) => `${type}:${id}`;

export function localShelfStateStore(userId: string): ShelfStateStore {
  const name = `studykit.personalShelf.sync.v1:${userId}`;
  return {
    read() {
      try {
        const raw = localStorage.getItem(name);
        const parsed = raw ? (JSON.parse(raw) as ShelfSyncState) : null;
        if (parsed && typeof parsed.cursor === 'number' && parsed.base && typeof parsed.base === 'object') return parsed;
      } catch {
        // A damaged record starts over: everything is compared again.
      }
      return { cursor: 0, base: {} };
    },
    write(state) {
      try {
        localStorage.setItem(name, JSON.stringify(state));
      } catch {
        // Private mode: the next start compares everything again.
      }
    },
  };
}

export interface ShelfSyncDeps {
  readonly repository: BoardRepository;
  readonly container: PersonalContainerRef;
  readonly api: ShelfApi;
  readonly store: ShelfStateStore;
  readonly now?: () => string;
}

export interface ShelfSyncResult {
  readonly pulled: number;
  readonly pushed: number;
}

function localRecords(state: { memories: readonly MemoryItem[]; skills: readonly Skill[] }): Map<string, { type: ShelfType; value: ShelfRecord }> {
  const out = new Map<string, { type: ShelfType; value: ShelfRecord }>();
  for (const m of state.memories) out.set(key('memory', m.id), { type: 'memory', value: m });
  for (const s of state.skills) out.set(key('skill', s.id), { type: 'skill', value: s });
  return out;
}

/** One round: pull what changed elsewhere, apply it, then push what changed here. */
export async function syncPersonalShelf(deps: ShelfSyncDeps): Promise<ShelfSyncResult> {
  const { repository, container, api, store } = deps;
  const now = deps.now ?? (() => new Date().toISOString());
  const sync = store.read();
  let pulled = 0;

  // 1. Pull.
  for (;;) {
    const page = await api.pull(sync.cursor);
    const local = localRecords(await repository.load(container));
    for (const item of page.items) {
      const k = key(item.type, item.id);
      const mine = local.get(k);
      const base = sync.base[k];
      if (item.deleted || item.value === null) {
        if (mine && mine.value.updatedAt > item.updatedAt) continue; // edited here after: pushed below
        if (mine) {
          await applyRemote(repository, container, item.type, item.id, null);
          pulled += 1;
        }
        delete sync.base[k];
        continue;
      }
      if (!mine) {
        // Removed here since we last agreed, and not changed elsewhere after: pushed as removed below.
        if (base !== undefined && item.updatedAt <= base) continue;
        if (await applyRemote(repository, container, item.type, item.id, item.value)) pulled += 1;
        sync.base[k] = item.updatedAt;
        continue;
      }
      if (mine.value.updatedAt < item.updatedAt) {
        if (await applyRemote(repository, container, item.type, item.id, item.value)) pulled += 1;
        sync.base[k] = item.updatedAt;
      } else if (mine.value.updatedAt === item.updatedAt) {
        sync.base[k] = item.updatedAt;
      }
      // Newer here: pushed below.
    }
    sync.cursor = page.cursor;
    if (!page.more) break;
  }

  // 2. Push.
  const local = localRecords(await repository.load(container));
  const outgoing: ShelfItem[] = [];
  for (const [k, { type, value }] of local) {
    if (sync.base[k] !== value.updatedAt) outgoing.push({ type, id: value.id, value, updatedAt: value.updatedAt });
  }
  for (const k of Object.keys(sync.base)) {
    if (local.has(k)) continue;
    const at = k.indexOf(':');
    outgoing.push({ type: k.slice(0, at) as ShelfType, id: k.slice(at + 1), value: null, updatedAt: now() });
  }
  let pushed = 0;
  for (let i = 0; i < outgoing.length; i += PUSH_BATCH) {
    const batch = outgoing.slice(i, i + PUSH_BATCH);
    const reply = await api.push(batch);
    const kept = new Set(reply.kept);
    for (const item of batch) {
      if (!kept.has(item.id)) continue; // stale: the newer one comes back on the next pull
      const k = key(item.type, item.id);
      if (item.value === null) delete sync.base[k];
      else sync.base[k] = item.updatedAt;
      pushed += 1;
    }
  }
  store.write(sync);
  return { pulled, pushed };
}

async function applyRemote(
  repository: BoardRepository,
  container: PersonalContainerRef,
  type: ShelfType,
  id: string,
  value: ShelfRecord | null,
): Promise<boolean> {
  try {
    await repository.transact(
      container,
      (tx) => {
        if (value === null) {
          const before = tx.get(type, id);
          if (before) tx.remove(type, id, before.updatedBy);
        } else if (type === 'memory') tx.save('memory', { ...(value as MemoryItem), container });
        else tx.save('skill', { ...(value as Skill), container });
      },
      { origin: 'remote' },
    );
    return true;
  } catch (error) {
    // A record this version cannot read stays on the server, untouched.
    console.warn(`Personal shelf: could not apply ${type} ${id}`, error);
    return false;
  }
}

/**
 * Keep the shelf in step: now, shortly after each change here, and
 * every minute for changes made on another device. Returns stop.
 */
export function startPersonalShelfSync(deps: ShelfSyncDeps, options: { debounceMs?: number; pollMs?: number } = {}): () => void {
  const debounceMs = options.debounceMs ?? 1_500;
  const pollMs = options.pollMs ?? 60_000;
  let stopped = false;
  let running: Promise<unknown> | null = null;
  let again = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const run = async (): Promise<void> => {
    if (stopped) return;
    if (running) {
      again = true;
      return;
    }
    running = syncPersonalShelf(deps).catch(() => undefined); // offline: the next round tries again
    await running;
    running = null;
    if (again && !stopped) {
      again = false;
      void run();
    }
  };
  const soon = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      void run();
    }, debounceMs);
  };

  void run();
  const unsubscribe = deps.repository.subscribe(deps.container, soon);
  const poll = setInterval(() => void run(), pollMs);
  return () => {
    stopped = true;
    unsubscribe();
    clearInterval(poll);
    if (timer) clearTimeout(timer);
  };
}

/** The account's shelf over HTTP (`/api/me/shelf`). */
export function httpShelfApi(base: string, token: () => string | null, fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis)): ShelfApi {
  const call = async <T>(path: string, init: RequestInit = {}): Promise<T> => {
    const headers = new Headers(init.headers);
    const t = token();
    if (t) headers.set('authorization', `Bearer ${t}`);
    if (init.body) headers.set('content-type', 'application/json');
    const r = await fetchImpl(`${base}/me/shelf${path}`, { ...init, headers });
    if (!r.ok) throw new Error(`shelf ${init.method ?? 'GET'} returned ${r.status}`);
    return (await r.json()) as T;
  };
  return {
    pull: (since) => call(`?since=${since}`),
    push: (items) => call('', { method: 'POST', body: JSON.stringify({ items }) }),
  };
}
