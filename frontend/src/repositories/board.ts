/**
 * StudyKit v0.6 — `repositories/board` (ADR-005 §4, §6; plan §7.5)
 *
 * The board's contract. The repository is the only source of truth for
 * the board: the board engine draws from it and writes through it, and
 * keeps no state of its own that outlives a gesture.
 *
 * Everything is scoped to one container. A transaction stages writes
 * against that container's board, checks them together, stores them,
 * and only then makes them visible; if any check or the store fails,
 * nothing changes.
 *
 * Storage is behind `BoardRecordStore`: one small interface the web
 * (IndexedDB) and desktop (SQLite `domain_records`) adapters implement.
 * The board logic itself exists once, in `boardRepository.ts`.
 */

import type {
  Board,
  BoardEntities,
  BoardEntityType,
  BoardGroup,
  BoardItem,
  BoardLink,
  BoardSnapshot,
  FreeCard,
} from '../domain/board';
import type {
  Conversation,
  ConversationMessage,
  Decision,
  DraftOutcome,
  MemoryItem, TidyRun, CourseSetting,
  MessageMark,
  Skill,
  StatusVerdict,
} from '../domain/conversation';
import type { Actor, EntityContainer } from '../domain/entityMeta';

// ---------------------------------------------------------------------------
// Read model
// ---------------------------------------------------------------------------

/** One container's board as the UI reads it. Lists are in a stable order. */
export interface BoardState {
  readonly container: EntityContainer;
  /** `null` until the board is first saved. */
  readonly board: Board | null;
  /** Bottom to top (`z`, then id). */
  readonly items: readonly BoardItem[];
  readonly freeCards: readonly FreeCard[];
  readonly groups: readonly BoardGroup[];
  readonly links: readonly BoardLink[];
  /** Oldest first. */
  readonly snapshots: readonly BoardSnapshot[];
  /** The container's conversation (`domain/conversation`); all lists oldest first. */
  readonly conversation: Conversation | null;
  readonly messages: readonly ConversationMessage[];
  readonly marks: readonly MessageMark[];
  readonly draftOutcomes: readonly DraftOutcome[];
  readonly verdicts: readonly StatusVerdict[];
  readonly decisions: readonly Decision[];
  readonly skills: readonly Skill[];
  readonly memories: readonly MemoryItem[];
  /** Memory P2: the tidy-up's runs, oldest first. */
  readonly tidyRuns: readonly TidyRun[];
  /** v0.6 S5: a course's answer style default (null elsewhere, or not set). */
  readonly courseSetting: CourseSetting | null;
  /** Increases by one with every committed transaction on this board. */
  readonly revision: number;
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

export interface BoardTransaction {
  /** The record as it would be after the writes staged so far. */
  get<T extends BoardEntityType>(type: T, id: string): BoardEntities[T] | null;
  /** All records of a type as they would be after the staged writes. */
  list<T extends BoardEntityType>(type: T): BoardEntities[T][];
  save<T extends BoardEntityType>(type: T, entity: BoardEntities[T]): void;
  /** `actor` is who removed it; recorded for sync and contribution history. */
  remove(type: BoardEntityType, id: string, actor: Actor): void;
}

export class BoardWriteError extends Error {
  constructor(readonly problems: readonly string[]) {
    super(`Board write rejected: ${problems.join('; ')}`);
    this.name = 'BoardWriteError';
  }
}

// ---------------------------------------------------------------------------
// Write recording (ADR-005 §6)
// ---------------------------------------------------------------------------

/**
 * One committed write. Every write through the repository is reported
 * here, after it is stored. In W1 nothing listens but tests and local
 * diagnostics; in W3 the sync outbox does, which is why it receives the
 * full entity rather than a diff.
 */
export type RecordedWrite = (
  | {
      readonly op: 'save';
      readonly type: BoardEntityType;
      readonly id: string;
      readonly container: EntityContainer;
      readonly entity: BoardEntities[BoardEntityType];
      readonly actor: Actor;
    }
  | {
      readonly op: 'remove';
      readonly type: BoardEntityType;
      readonly id: string;
      readonly container: EntityContainer;
      readonly actor: Actor;
    }
) & {
  /** `remote`: another member's write being applied here (W3); the outbox must not send it back. */
  readonly origin: WriteOrigin;
};

export type WriteOrigin = 'local' | 'remote';

export interface TransactOptions {
  readonly origin?: WriteOrigin;
}

export interface WriteRecorder {
  recordWrite(write: RecordedWrite): void;
}

export const NO_WRITE_RECORDER: WriteRecorder = { recordWrite: () => {} };

// ---------------------------------------------------------------------------
// Contract
// ---------------------------------------------------------------------------

export type BoardListener = (state: BoardState) => void;
export type Unsubscribe = () => void;

export interface BoardRepository {
  load(container: EntityContainer): Promise<BoardState>;
  /**
   * Stage writes with `fn`, check them, store them, then publish. Writes
   * to the same container run one after another, never interleaved.
   */
  transact<R>(container: EntityContainer, fn: (tx: BoardTransaction) => R | Promise<R>, options?: TransactOptions): Promise<R>;
  /** Called with the new state after every commit on this container. */
  subscribe(container: EntityContainer, listener: BoardListener): Unsubscribe;
}

// ---------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------

export interface StoredBoardRecord {
  readonly type: BoardEntityType;
  readonly id: string;
  /** As stored; checked by the repository before use. */
  readonly value: unknown;
}

export type BoardStoreOp =
  | { readonly op: 'put'; readonly type: BoardEntityType; readonly id: string; readonly value: BoardEntities[BoardEntityType] }
  | { readonly op: 'delete'; readonly type: BoardEntityType; readonly id: string };

export interface BoardRecordStore {
  /** Every board record of one container (see `containerKey`). */
  readContainer(containerKey: string): Promise<StoredBoardRecord[]>;
  /** Apply all ops for one container atomically, or throw and apply none. */
  write(containerKey: string, ops: readonly BoardStoreOp[]): Promise<void>;
}

/** A stored record that failed its checks on load. It is left in storage
 *  untouched and kept off the board, and reported so it can be repaired. */
export interface RejectedBoardRecord {
  readonly containerKey: string;
  readonly type: string;
  readonly id: string;
  readonly problems: readonly string[];
}
