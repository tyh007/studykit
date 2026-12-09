/**
 * StudyKit v0.6 — board history: one undo for people, the AI and agents
 * (AI agent plan §2, §7 "统一的白板动作入口").
 *
 * Every write to the board's own records (cards, their text, groups,
 * lines) goes through a repository that remembers what each record was
 * before and after. Undo writes the "before" back. So every board
 * operation can be taken back without writing an inverse for it, and
 * several writes can be taken back as one step (an AI task, a drag that
 * also draws a line).
 *
 *   - **Steps**: by default one transaction is one step. `begin()` opens
 *     a run whose writes all land in one step (used for an AI task).
 *   - **Someone else's later change wins**: a record changed since the
 *     step (by another member, by sync) is left as it is and counted as
 *     skipped; the rest of the step is still taken back.
 *   - **Not board records**: research relations, points and the
 *     conversation live elsewhere. Their undo is pushed as an `extra`
 *     function (`pushExtra`).
 *   - **Per container, per page**: the history lives in memory, shared by
 *     everything on the page that writes to that board, and is gone after
 *     a reload.
 */

import { itemIdFor } from '../../domain/board';
import type { BoardEntities, BoardEntity, BoardEntityType, BoardItem, BoardLink } from '../../domain/board';
import { containerKey, touchMeta, type Actor, type EntityContainer } from '../../domain/entityMeta';
import type { BoardRepository, BoardTransaction } from '../../repositories/board';
import type { BoardDeps } from './boardUseCases';

/** The records undo covers: what is drawn on the board. */
export const UNDOABLE_TYPES: readonly BoardEntityType[] = ['item', 'free_card', 'group', 'link'];

export const HISTORY_LIMIT = 50;
/** Typing into the same card within this long stays one step. */
export const TEXT_MERGE_MS = 120_000;

export interface BoardChange {
  readonly type: BoardEntityType;
  readonly id: string;
  /** `null`: the record did not exist before. */
  readonly before: BoardEntity | null;
  /** `null`: the record was removed. */
  readonly after: BoardEntity | null;
}

export interface BoardStep {
  readonly id: string;
  readonly container: EntityContainer;
  /** Who made the step (a user, or the AI / an agent acting for one). */
  readonly actor: Actor;
  readonly label?: string;
  readonly at: number;
  readonly changes: readonly BoardChange[];
  /** Undo for records outside the board (research relations …), run first. */
  readonly extra?: () => Promise<unknown>;
}

export interface UndoResult {
  readonly step: BoardStep;
  /** Records left alone because someone changed them after the step. */
  readonly skipped: number;
}

export interface BoardRun {
  /** Deps whose board writes all land in this run's step. */
  readonly deps: BoardDeps;
  /** Also take back something outside the board with this step (a point the AI made). */
  addExtra(undo: () => Promise<unknown>): void;
  /** Close the run; returns the step's id, or null when nothing changed. */
  end(): string | null;
}

// ---------------------------------------------------------------------------
// Comparing records
// ---------------------------------------------------------------------------

function withoutRev(entity: BoardEntity): Record<string, unknown> {
  const { rev: _rev, ...rest } = entity as BoardEntity & { rev?: number };
  return rest;
}

function same(a: BoardEntity | null, b: BoardEntity | null): boolean {
  if (a === null || b === null) return a === b;
  return JSON.stringify(withoutRev(a)) === JSON.stringify(withoutRev(b));
}

/** The record without stacking order and who / when it was last touched. */
function content(entity: BoardEntity): string {
  const { z: _z, updatedAt: _at, updatedBy: _by, ...rest } = withoutRev(entity) as Record<string, unknown>;
  return JSON.stringify(rest);
}

/** Same content: a card brought to the front since a step still counts as unchanged. */
function sameContent(a: BoardEntity | null, b: BoardEntity | null): boolean {
  if (a === null || b === null) return a === b;
  return content(a) === content(b);
}

/** Bringing a card to the front is not a step of its own. */
function onlyStacking(change: BoardChange): boolean {
  return change.type === 'item' && change.before !== null && change.after !== null && sameContent(change.before, change.after);
}

const keyOf = (type: BoardEntityType, id: string): string => `${type}:${id}`;

// ---------------------------------------------------------------------------
// The recording repository
// ---------------------------------------------------------------------------

/**
 * A repository that reports, after each committed local transaction,
 * which undoable records it changed and how.
 */
export function recordingRepository(
  inner: BoardRepository,
  onChanges: (container: EntityContainer, changes: BoardChange[]) => void,
): BoardRepository {
  return {
    load: (container) => inner.load(container),
    subscribe: (container, listener) => inner.subscribe(container, listener),
    async transact(container, fn, options) {
      const seen = new Map<string, { type: BoardEntityType; id: string; before: BoardEntity | null; after: BoardEntity | null }>();
      const touch = (tx: BoardTransaction, type: BoardEntityType, id: string): { after: BoardEntity | null } => {
        const key = keyOf(type, id);
        let entry = seen.get(key);
        if (!entry) {
          entry = { type, id, before: tx.get(type, id), after: null };
          seen.set(key, entry);
        }
        return entry;
      };
      const result = await inner.transact(
        container,
        (tx) => {
          const recording: BoardTransaction = {
            get: (type, id) => tx.get(type, id),
            list: (type) => tx.list(type),
            save(type, entity) {
              if (UNDOABLE_TYPES.includes(type)) touch(tx, type, entity.id).after = entity;
              tx.save(type, entity);
            },
            remove(type, id, actor) {
              if (UNDOABLE_TYPES.includes(type)) touch(tx, type, id).after = null;
              tx.remove(type, id, actor);
            },
          };
          return fn(recording);
        },
        options,
      );
      if (options?.origin !== 'remote') {
        const changes = [...seen.values()].filter((c) => !same(c.before, c.after)).filter((c) => !onlyStacking(c));
        if (changes.length > 0) onChanges(container, changes);
      }
      return result;
    },
  };
}

// ---------------------------------------------------------------------------
// History
// ---------------------------------------------------------------------------

let stepCounter = 0;
const nextStepId = (): string => `step_${++stepCounter}`;

export class BoardHistory {
  private steps: BoardStep[] = [];
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly limit = HISTORY_LIMIT,
    private readonly clock: () => number = () => Date.now(),
  ) {}

  /** Newest last. */
  list(): readonly BoardStep[] {
    return this.steps;
  }

  get size(): number {
    return this.steps.length;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private changed(): void {
    for (const l of this.listeners) l();
  }

  private push(step: BoardStep): string {
    this.steps.push(step);
    if (this.steps.length > this.limit) this.steps.shift();
    this.changed();
    return step.id;
  }

  /**
   * One transaction's changes. Typing into a card that the last step
   * made or typed into (same person, soon after) joins that step, so a
   * new card and its words go back together.
   */
  private recordTransaction(container: EntityContainer, actor: Actor, changes: BoardChange[]): void {
    const last = this.steps[this.steps.length - 1];
    // Exactly undoes the last step (a new card left empty and taken away again): both go.
    if (
      last &&
      !last.extra &&
      containerKey(last.container) === containerKey(container) &&
      last.changes.length === changes.length &&
      changes.every((c) => {
        const p = last.changes.find((x) => x.type === c.type && x.id === c.id);
        return p !== undefined && same(c.before, p.after) && same(c.after, p.before);
      })
    ) {
      this.steps.pop();
      this.changed();
      return;
    }
    const typing =changes.every((c) => c.type === 'free_card' && c.before !== null && c.after !== null);
    if (
      typing &&
      last &&
      !last.extra &&
      containerKey(last.container) === containerKey(container) &&
      JSON.stringify(last.actor) === JSON.stringify(actor) &&
      this.clock() - last.at <= TEXT_MERGE_MS &&
      changes.every((c) => last.changes.some((p) => p.type === c.type && p.id === c.id))
    ) {
      const merged = last.changes.map((p) => {
        const c = changes.find((x) => x.type === p.type && x.id === p.id);
        return c ? { ...p, after: c.after } : p;
      });
      this.steps[this.steps.length - 1] = { ...last, changes: merged, at: this.clock() };
      this.changed();
      return;
    }
    this.push({ id: nextStepId(), container, actor, at: this.clock(), changes });
  }

  /** Deps whose every board transaction becomes a step (or joins a typing step). */
  wrap(deps: BoardDeps): BoardDeps {
    return {
      ...deps,
      repository: recordingRepository(deps.repository, (container, changes) => this.recordTransaction(container, deps.actor, changes)),
    };
  }

  /** Several writes as one step: an AI task, a card placed with its line. */
  begin(deps: BoardDeps, container: EntityContainer, label?: string): BoardRun {
    const collected = new Map<string, BoardChange>();
    const order: string[] = [];
    const extras: (() => Promise<unknown>)[] = [];
    let open = true;
    const runDeps: BoardDeps = {
      ...deps,
      repository: recordingRepository(deps.repository, (_container, changes) => {
        for (const c of changes) {
          const key = keyOf(c.type, c.id);
          const prev = collected.get(key);
          if (prev) collected.set(key, { ...prev, after: c.after });
          else {
            collected.set(key, c);
            order.push(key);
          }
        }
      }),
    };
    return {
      deps: runDeps,
      addExtra: (undo) => {
        extras.push(undo);
      },
      end: () => {
        if (!open) return null;
        open = false;
        const changes = order.map((k) => collected.get(k)!).filter((c) => !same(c.before, c.after));
        if (changes.length === 0 && extras.length === 0) return null;
        // Outside records go back newest first, before the board.
        const extra = extras.length
          ? async () => {
              for (const undo of [...extras].reverse()) await undo();
            }
          : undefined;
        return this.push({ id: nextStepId(), container, actor: deps.actor, at: this.clock(), changes, ...(extra ? { extra } : {}), ...(label ? { label } : {}) });
      },
    };
  }

  /** A step whose undo is outside the board (a research relation …). */
  pushExtra(container: EntityContainer, actor: Actor, extra: () => Promise<unknown>, label?: string): string {
    return this.push({ id: nextStepId(), container, actor, at: this.clock(), changes: [], extra, ...(label ? { label } : {}) });
  }

  /** Forget a step (it was taken back some other way). */
  remove(stepId: string): void {
    const before = this.steps.length;
    this.steps = this.steps.filter((s) => s.id !== stepId);
    if (this.steps.length !== before) this.changed();
  }

  /** Take back the newest step. `deps` must not record (use the plain deps). */
  async undoLast(deps: BoardDeps): Promise<UndoResult | null> {
    const step = this.steps[this.steps.length - 1];
    if (!step) return null;
    return this.undoStep(step.id, deps);
  }

  async undoStep(stepId: string, deps: BoardDeps): Promise<UndoResult | null> {
    const step = this.steps.find((s) => s.id === stepId);
    if (!step) return null;
    this.remove(stepId);
    if (step.extra) await step.extra();
    const skipped = step.changes.length > 0 ? await revert(deps, step) : 0;
    return { step, skipped };
  }
}

/** Write each record's "before" back, newest change first, unless it changed since. */
async function revert(deps: BoardDeps, step: BoardStep): Promise<number> {
  let skipped = 0;
  await deps.repository.transact(step.container, (tx) => {
    const now = deps.now?.() ?? new Date().toISOString();
    const lines: BoardLink[] = [];
    for (const change of [...step.changes].reverse()) {
      const current = tx.get(change.type, change.id);
      if (!sameContent(current, change.after)) {
        skipped++;
        continue;
      }
      if (change.before === null) {
        tx.remove(change.type, change.id, deps.actor);
      } else if (change.type === 'link') {
        lines.push(change.before as BoardLink);
      } else {
        // A card keeps its current place in the stack.
        const before = change.type === 'item' && current ? { ...(change.before as BoardItem), z: (current as BoardItem).z } : change.before;
        tx.save(change.type, touchMeta(before, deps.actor, now) as BoardEntities[typeof change.type]);
      }
    }
    // A line comes back only if both its cards are on the board.
    for (const line of lines) {
      const ends = [line.from, line.to].every((ref) => tx.get('item', itemIdFor(step.container, ref)));
      if (ends) tx.save('link', touchMeta(line, deps.actor, now));
      else skipped++;
    }
  });
  return skipped;
}

// ---------------------------------------------------------------------------
// One history per board on the page
// ---------------------------------------------------------------------------

const histories = new WeakMap<BoardRepository, Map<string, BoardHistory>>();

/**
 * The history of this container's board in this storage, shared by the
 * board, the conversation and the AI on the page.
 */
export function boardHistoryFor(repository: BoardRepository, container: EntityContainer): BoardHistory {
  let byContainer = histories.get(repository);
  if (!byContainer) {
    byContainer = new Map();
    histories.set(repository, byContainer);
  }
  const key = containerKey(container);
  let history = byContainer.get(key);
  if (!history) {
    history = new BoardHistory();
    byContainer.set(key, history);
  }
  return history;
}
