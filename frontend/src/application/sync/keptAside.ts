/**
 * v0.6 W4 (plan §7.6): a paragraph this device changed from an old
 * version while someone else changed it too. The server keeps the
 * version that reached it first; this device's text waits here until
 * the writer chooses (theirs, mine, or a mix of the two). Nothing is
 * overwritten without that choice, and nothing is lost on a reload:
 * the list is kept on this device.
 *
 * Board cards keep their W3 behaviour (the other text becomes a card of
 * its own beside the original): on a board two cards side by side are
 * natural, in a piece of writing two copies of a paragraph are not.
 */

export interface KeptAside {
  /** The op that was kept aside; one entry per op. */
  readonly id: string;
  readonly projectId: string;
  readonly type: string;
  readonly entityId: string;
  /** What this device tried to save. */
  readonly mine: Record<string, unknown>;
  /** What the server kept. */
  readonly theirs: Record<string, unknown>;
  /** Who wrote the version that stayed, when the server said. */
  readonly theirsBy: string | null;
  /** The server's revision of the version that stayed. */
  readonly rev: number;
  readonly at: string;
}

const KEY = 'studykit.keptAside.v1';
const MAX = 200;

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export class KeptAsideStore {
  private entries: KeptAside[] | null = null;
  private readonly listeners = new Set<() => void>();
  private version = 0;

  constructor(private readonly key: string = KEY) {}

  private load(): KeptAside[] {
    if (this.entries) return this.entries;
    try {
      const raw = storage()?.getItem(this.key);
      const parsed = raw ? (JSON.parse(raw) as unknown) : [];
      this.entries = Array.isArray(parsed) ? (parsed as KeptAside[]).filter((e) => e && typeof e.id === 'string') : [];
    } catch {
      this.entries = [];
    }
    return this.entries;
  }

  private save(next: KeptAside[]): void {
    this.entries = next.slice(-MAX);
    this.version += 1;
    try {
      storage()?.setItem(this.key, JSON.stringify(this.entries));
    } catch {
      // Full or unavailable: still kept for this session.
    }
    for (const l of this.listeners) l();
  }

  list(projectId: string): readonly KeptAside[] {
    return this.load().filter((e) => e.projectId === projectId);
  }

  /** The latest kept-aside version of one record, if any. */
  forEntity(projectId: string, type: string, entityId: string): KeptAside | null {
    const all = this.load().filter((e) => e.projectId === projectId && e.type === type && e.entityId === entityId);
    return all.at(-1) ?? null;
  }

  add(entry: KeptAside): void {
    // A newer one for the same record replaces the older: the latest text is what the writer meant.
    const rest = this.load().filter((e) => e.id !== entry.id && !(e.projectId === entry.projectId && e.type === entry.type && e.entityId === entry.entityId));
    this.save([...rest, entry]);
  }

  /** Chosen: drop every kept-aside version of this record. */
  resolve(projectId: string, type: string, entityId: string): void {
    const all = this.load();
    const rest = all.filter((e) => !(e.projectId === projectId && e.type === type && e.entityId === entityId));
    if (rest.length !== all.length) this.save(rest);
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Changes whenever the list does (for `useSyncExternalStore`). */
  snapshotVersion(): number {
    return this.version;
  }

  /** Tests only. */
  reset(): void {
    this.entries = [];
    storage()?.removeItem(this.key);
    this.version += 1;
    for (const l of this.listeners) l();
  }
}

export const keptAside = new KeptAsideStore();
