/**
 * StudyKit v0.6 — the board repository, written once for every platform.
 *
 * Holds each loaded container's board in memory, checks every
 * transaction, stores it through a `BoardRecordStore`, and only then
 * updates memory and tells subscribers. A failed check or a failed
 * store leaves memory and storage exactly as they were.
 *
 * Stored records are checked when loaded. A record that fails is left
 * in storage untouched, kept off the board, and reported through
 * `onRejectedRecord` — one damaged record never hides the whole board.
 * Whole-board rules (`checkBoardConsistency`) block a write only for
 * problems the write itself would introduce, so a board loaded with an
 * existing problem can still be edited and repaired.
 */

import {
  BOARD_ENTITY_TYPES,
  checkBoardConsistency,
  checkBoardEntity,
  isBoardEntityType,
  type Board,
  type BoardEntities,
  type BoardEntityType,
  type BoardRecords,
} from '../domain/board';
import { APPEND_ONLY_TYPES } from '../domain/conversation';
import {
  IMMUTABLE_META_FIELDS,
  containerKey,
  sameContainer,
  type Actor,
  type EntityContainer,
  type EntityMeta,
} from '../domain/entityMeta';
import {
  BoardWriteError,
  NO_WRITE_RECORDER,
  type BoardListener,
  type BoardRecordStore,
  type BoardRepository,
  type BoardState,
  type BoardStoreOp,
  type BoardTransaction,
  type RecordedWrite,
  type TransactOptions,
  type WriteOrigin,
  type RejectedBoardRecord,
  type StoredBoardRecord,
  type Unsubscribe,
  type WriteRecorder,
} from './board';

type Tables = { [T in BoardEntityType]: Map<string, BoardEntities[T]> };

interface LoadedBoard {
  readonly container: EntityContainer;
  tables: Tables;
  revision: number;
}

function emptyTables(): Tables {
  return {
    board: new Map(),
    item: new Map(),
    free_card: new Map(),
    group: new Map(),
    link: new Map(),
    snapshot: new Map(),
    conversation: new Map(),
    message: new Map(),
    mark: new Map(),
    draft_outcome: new Map(),
    verdict: new Map(),
    decision: new Map(),
    skill: new Map(),
    memory: new Map(),
    tidy_run: new Map(),
    course_setting: new Map(),
  };
}

function toRecords(tables: Tables): BoardRecords {
  return {
    board: (tables.board.values().next().value as Board | undefined) ?? null,
    items: tables.item,
    freeCards: tables.free_card,
    groups: tables.group,
    links: tables.link,
    snapshots: tables.snapshot,
    conversation: tables.conversation.values().next().value ?? null,
    messages: tables.message,
    marks: tables.mark,
    draftOutcomes: tables.draft_outcome,
    decisions: tables.decision,
  };
}

const byCreated = (a: EntityMeta, b: EntityMeta): number =>
  a.createdAt === b.createdAt ? (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) : a.createdAt < b.createdAt ? -1 : 1;

function toState(loaded: LoadedBoard): BoardState {
  const { tables } = loaded;
  return {
    container: loaded.container,
    board: toRecords(tables).board,
    items: [...tables.item.values()].sort((a, b) => a.z - b.z || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    freeCards: [...tables.free_card.values()].sort(byCreated),
    groups: [...tables.group.values()].sort(byCreated),
    links: [...tables.link.values()].sort(byCreated),
    snapshots: [...tables.snapshot.values()].sort((a, b) => (a.takenAt < b.takenAt ? -1 : a.takenAt > b.takenAt ? 1 : byCreated(a, b))),
    conversation: tables.conversation.values().next().value ?? null,
    messages: [...tables.message.values()].sort(byCreated),
    marks: [...tables.mark.values()].sort(byCreated),
    draftOutcomes: [...tables.draft_outcome.values()].sort(byCreated),
    verdicts: [...tables.verdict.values()].sort(byCreated),
    decisions: [...tables.decision.values()].sort(byCreated),
    skills: [...tables.skill.values()].sort(byCreated),
    memories: [...tables.memory.values()].sort(byCreated),
    tidyRuns: [...tables.tidy_run.values()].sort(byCreated),
    courseSetting: tables.course_setting.values().next().value ?? null,
    revision: loaded.revision,
  };
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export interface BoardRepositoryOptions {
  readonly recorder?: WriteRecorder;
  readonly onRejectedRecord?: (record: RejectedBoardRecord) => void;
}

export class StoredBoardRepository implements BoardRepository {
  private readonly loaded = new Map<string, Promise<LoadedBoard>>();
  private readonly queues = new Map<string, Promise<unknown>>();
  private readonly listeners = new Map<string, Set<BoardListener>>();
  private readonly recorder: WriteRecorder;

  constructor(
    private readonly store: BoardRecordStore,
    private readonly options: BoardRepositoryOptions = {},
  ) {
    this.recorder = options.recorder ?? NO_WRITE_RECORDER;
  }

  async load(container: EntityContainer): Promise<BoardState> {
    return toState(await this.ready(container));
  }

  subscribe(container: EntityContainer, listener: BoardListener): Unsubscribe {
    const key = containerKey(container);
    let set = this.listeners.get(key);
    if (!set) {
      set = new Set();
      this.listeners.set(key, set);
    }
    set.add(listener);
    return () => {
      set!.delete(listener);
    };
  }

  transact<R>(container: EntityContainer, fn: (tx: BoardTransaction) => R | Promise<R>, options?: TransactOptions): Promise<R> {
    const key = containerKey(container);
    const previous = this.queues.get(key) ?? Promise.resolve();
    const origin = options?.origin ?? 'local';
    const run = previous.then(
      () => this.commit(container, fn, origin),
      () => this.commit(container, fn, origin),
    );
    // Keep the queue alive whatever this transaction's outcome.
    this.queues.set(key, run.catch(() => undefined));
    return run;
  }

  // -------------------------------------------------------------------------

  private ready(container: EntityContainer): Promise<LoadedBoard> {
    const key = containerKey(container);
    let pending = this.loaded.get(key);
    if (!pending) {
      pending = this.read(container, key);
      this.loaded.set(key, pending);
      // A failed read is retried on the next call rather than cached.
      pending.catch(() => this.loaded.delete(key));
    }
    return pending;
  }

  private async read(container: EntityContainer, key: string): Promise<LoadedBoard> {
    const rows = await this.store.readContainer(key);
    const tables = emptyTables();
    const reject = (row: StoredBoardRecord, problems: string[]): void => {
      this.options.onRejectedRecord?.({ containerKey: key, type: String(row.type), id: String(row.id), problems });
    };
    for (const row of rows) {
      if (!isBoardEntityType(row.type)) {
        reject(row, ['unknown record type']);
        continue;
      }
      const problems = checkBoardEntity(row.type, row.value);
      const value = row.value as EntityMeta;
      if (problems.length === 0 && value.id !== row.id) problems.push('stored id does not match the record');
      if (problems.length === 0 && !sameContainer(value.container, container)) problems.push('record belongs to another container');
      if (problems.length > 0) {
        reject(row, problems);
        continue;
      }
      (tables[row.type] as Map<string, unknown>).set(row.id, structuredClone(row.value));
    }
    return { container, tables, revision: 0 };
  }

  private async commit<R>(container: EntityContainer, fn: (tx: BoardTransaction) => R | Promise<R>, origin: WriteOrigin): Promise<R> {
    const key = containerKey(container);
    const current = await this.ready(container);
    const staged = new Map<BoardEntityType, Map<string, BoardEntities[BoardEntityType] | null>>();
    const removedBy = new Map<string, Actor>();
    const stagedFor = (type: BoardEntityType) => {
      let m = staged.get(type);
      if (!m) {
        m = new Map();
        staged.set(type, m);
      }
      return m;
    };
    const lookup = <T extends BoardEntityType>(type: T, id: string): BoardEntities[T] | null => {
      const m = staged.get(type);
      if (m?.has(id)) return (m.get(id) ?? null) as BoardEntities[T] | null;
      return (current.tables[type].get(id) ?? null) as BoardEntities[T] | null;
    };

    const tx: BoardTransaction = {
      get: lookup,
      list: <T extends BoardEntityType>(type: T) => {
        const ids = new Set([...current.tables[type].keys(), ...(staged.get(type)?.keys() ?? [])]);
        return [...ids].map((id) => lookup(type, id)).filter((v): v is BoardEntities[T] => v !== null);
      },
      save: (type, entity) => {
        const problems = checkBoardEntity(type, entity);
        if (problems.length === 0 && !sameContainer(entity.container, container)) {
          problems.push('record belongs to another container');
        }
        const before = current.tables[type].get(entity.id) as EntityMeta | undefined;
        if (problems.length === 0 && before) {
          for (const field of IMMUTABLE_META_FIELDS) {
            if (!sameJson(before[field], entity[field])) problems.push(`${field} cannot change`);
          }
          if ((APPEND_ONLY_TYPES as readonly string[]).includes(type) && !sameJson(before, entity)) {
            problems.push(`a ${type.replace('_', ' ')} is a record of what happened and cannot be changed`);
          }
        }
        if (problems.length > 0) throw new BoardWriteError(problems.map((p) => `${type} ${entity.id}: ${p}`));
        stagedFor(type).set(entity.id, structuredClone(entity));
      },
      remove: (type, id, actor) => {
        stagedFor(type).set(id, null);
        removedBy.set(`${type}:${id}`, actor);
      },
    };

    const result = await fn(tx);

    // Turn staged writes into store ops, skipping no-ops.
    const ops: BoardStoreOp[] = [];
    const recorded: RecordedWrite[] = [];
    const next = emptyTables();
    for (const type of BOARD_ENTITY_TYPES) {
      const target = next[type] as Map<string, unknown>;
      for (const [id, value] of current.tables[type]) target.set(id, value);
      for (const [id, value] of staged.get(type) ?? []) {
        const existed = current.tables[type].has(id);
        if (value === null) {
          if (!existed) continue;
          target.delete(id);
          ops.push({ op: 'delete', type, id });
          recorded.push({ op: 'remove', type, id, container, actor: removedBy.get(`${type}:${id}`)!, origin });
        } else {
          if (existed && sameJson(current.tables[type].get(id), value)) continue;
          target.set(id, value);
          ops.push({ op: 'put', type, id, value });
          recorded.push({ op: 'save', type, id, container, entity: value, actor: value.updatedBy, origin });
        }
      }
    }
    if (ops.length === 0) return result;

    if (next.board.size > 1) throw new BoardWriteError(['a container has exactly one board']);
    if (next.conversation.size > 1) throw new BoardWriteError(['a container has exactly one conversation']);
    const before = new Set(checkBoardConsistency(container, toRecords(current.tables)));
    const introduced = checkBoardConsistency(container, toRecords(next)).filter((p) => !before.has(p));
    if (introduced.length > 0) throw new BoardWriteError(introduced);

    await this.store.write(key, ops);

    current.tables = next;
    current.revision += 1;
    const state = toState(current);
    for (const listener of this.listeners.get(key) ?? []) {
      try {
        listener(state);
      } catch (error) {
        console.error('Board listener failed:', error);
      }
    }
    for (const write of recorded) {
      try {
        this.recorder.recordWrite(write);
      } catch (error) {
        // Recording must never undo a stored write.
        console.error('Board write recorder failed:', error);
      }
    }
    return result;
  }
}

export function createBoardRepository(store: BoardRecordStore, options?: BoardRepositoryOptions): BoardRepository {
  return new StoredBoardRepository(store, options);
}

// ---------------------------------------------------------------------------
// In-memory store (tests, and runs without persistence)
// ---------------------------------------------------------------------------

export interface InMemoryBoardRecordStore extends BoardRecordStore {
  /** Make the next `write` throw, as a full disk or closed database would. */
  failNextWrite(error?: Error): void;
  /** Put a raw record in storage, bypassing every check (for damage tests). */
  seed(containerKey: string, record: StoredBoardRecord): void;
  dump(containerKey: string): StoredBoardRecord[];
}

export function createInMemoryBoardRecordStore(): InMemoryBoardRecordStore {
  const data = new Map<string, Map<string, StoredBoardRecord>>();
  let failure: Error | null = null;
  const bucket = (key: string) => {
    let m = data.get(key);
    if (!m) {
      m = new Map();
      data.set(key, m);
    }
    return m;
  };
  return {
    async readContainer(key) {
      return [...bucket(key).values()].map((r) => ({ ...r, value: structuredClone(r.value) }));
    },
    async write(key, ops) {
      if (failure) {
        const error = failure;
        failure = null;
        throw error;
      }
      const m = bucket(key);
      for (const op of ops) {
        if (op.op === 'put') m.set(`${op.type}:${op.id}`, { type: op.type, id: op.id, value: structuredClone(op.value) });
        else m.delete(`${op.type}:${op.id}`);
      }
    },
    failNextWrite(error = new Error('storage unavailable')) {
      failure = error;
    },
    seed(key, record) {
      bucket(key).set(`${String(record.type)}:${record.id}`, record);
    },
    dump(key) {
      return [...bucket(key).values()];
    },
  };
}
