/**
 * v0.6 W5 (plan §5): board snapshots, e.g. one at every group meeting,
 * and "what changed since": which cards came and went, which points
 * were reworded, which disagreements were settled, what was decided and
 * what was overturned.
 *
 * A snapshot keeps each card's place and, since W5, what it said then,
 * so the comparison reads in words even for a card removed since. Cards
 * still hidden in a "writing alone" area are left out, so a snapshot
 * never shows them early. A snapshot is never edited.
 */

import type { BoardSnapshot, SnapshotPosition } from '../../domain/board';
import { refKey, type CanvasObjectRef } from '../../domain/canvas';
import { newEntityMeta, type EntityContainer } from '../../domain/entityMeta';
import { readText } from '../../domain/text';
import type { BoardState } from '../../repositories/board';
import { isUnrevealed } from './aloneZones';
import { ensureBoardIn, newId, now, type BoardDeps } from './boardUseCases';

/** What a card says and what state it is in, for a snapshot; null when unknown. */
export type DescribeCard = (ref: CanvasObjectRef) => { readonly title: string; readonly state?: string } | null;

const TITLE_LIMIT = 300;

/** The board's cards now, as a snapshot would keep them. */
export function currentPositions(state: Pick<BoardState, 'items' | 'freeCards' | 'groups'>, describe: DescribeCard): SnapshotPosition[] {
  const open = new Set(state.groups.filter(isUnrevealed).map((g) => g.id));
  const hidden = new Set(state.freeCards.filter((c) => c.aloneIn && open.has(c.aloneIn)).map((c) => c.id));
  return state.items
    .filter((i) => !(i.ref.kind === 'free' && hidden.has(i.ref.id)))
    .map((i) => {
      const d = describe(i.ref);
      const title = d?.title.replace(/\s+/g, ' ').trim().slice(0, TITLE_LIMIT);
      return { ref: i.ref, x: i.x, y: i.y, ...(title ? { title } : {}), ...(d?.state ? { state: d.state } : {}) };
    });
}

/** Describe the board's own cards (free cards, decisions); `more` the rest. */
export function describeBoardCards(state: BoardState, more: DescribeCard = () => null): DescribeCard {
  const free = new Map(state.freeCards.map((c) => [c.id, c]));
  const decisions = new Map(state.decisions.map((d) => [d.id, d]));
  return (ref) => {
    if (ref.kind === 'free') {
      const c = free.get(ref.id);
      return c ? { title: readText(c.text) } : null;
    }
    if (ref.kind === 'decision') {
      const d = decisions.get(ref.id);
      return d ? { title: readText(d.statement), state: d.status } : null;
    }
    return more(ref);
  };
}

export async function takeSnapshot(
  deps: BoardDeps,
  container: EntityContainer,
  input: { readonly label: string; readonly describe: DescribeCard; readonly headSeq?: number | null },
): Promise<BoardSnapshot> {
  return deps.repository.transact(container, (tx) => {
    ensureBoardIn(tx, deps, container);
    const state = { items: tx.list('item'), freeCards: tx.list('free_card'), groups: tx.list('group') };
    const at = now(deps);
    const snapshot: BoardSnapshot = {
      ...newEntityMeta({ id: newId(deps, 'snap'), container, actor: deps.actor, now: at }),
      takenAt: at,
      label: input.label.trim().slice(0, 200),
      items: currentPositions(state, input.describe),
      decisionIds: tx.list('decision').filter((d) => d.status === 'active').map((d) => d.id),
      headSeq: input.headSeq ?? null,
    };
    tx.save('snapshot', snapshot);
    return snapshot;
  });
}

/** One side of a comparison: a snapshot, or the board now. */
export interface BoardMoment {
  readonly items: readonly SnapshotPosition[];
  /** Decisions in force then. */
  readonly decisionIds: readonly string[];
}

export interface CardChange {
  readonly ref: CanvasObjectRef;
  readonly title: string;
}

export interface SnapshotDiff {
  readonly added: readonly CardChange[];
  readonly removed: readonly CardChange[];
  /** Same card, different words (a point reworded, a card rewritten). */
  readonly reworded: readonly (CardChange & { readonly before: string })[];
  /** Same card, different state (a disagreement settled, a decision overturned). */
  readonly changedState: readonly (CardChange & { readonly before: string; readonly after: string })[];
  /** Decisions in force now that were not then. */
  readonly decided: readonly string[];
  /** Decisions in force then that are not now. */
  readonly overturned: readonly string[];
  /** Cards that only moved. */
  readonly moved: number;
}

/** Moves smaller than this are not moves. */
const MOVE_THRESHOLD = 24;

export function compareMoments(before: BoardMoment, after: BoardMoment): SnapshotDiff {
  const then = new Map(before.items.map((p) => [refKey(p.ref), p]));
  const nowMap = new Map(after.items.map((p) => [refKey(p.ref), p]));
  const added: CardChange[] = [];
  const reworded: (CardChange & { before: string })[] = [];
  const changedState: (CardChange & { before: string; after: string })[] = [];
  let moved = 0;
  for (const [key, p] of nowMap) {
    const old = then.get(key);
    const title = p.title ?? '';
    if (!old) {
      added.push({ ref: p.ref, title });
      continue;
    }
    if (old.title !== undefined && p.title !== undefined && old.title !== p.title) reworded.push({ ref: p.ref, title, before: old.title });
    if (old.state !== undefined && p.state !== undefined && old.state !== p.state) changedState.push({ ref: p.ref, title, before: old.state, after: p.state });
    if (Math.hypot(p.x - old.x, p.y - old.y) >= MOVE_THRESHOLD) moved += 1;
  }
  const removed: CardChange[] = [];
  for (const [key, p] of then) if (!nowMap.has(key)) removed.push({ ref: p.ref, title: p.title ?? '' });
  const thenDecisions = new Set(before.decisionIds);
  const nowDecisions = new Set(after.decisionIds);
  return {
    added,
    removed,
    reworded,
    changedState,
    decided: after.decisionIds.filter((id) => !thenDecisions.has(id)),
    overturned: before.decisionIds.filter((id) => !nowDecisions.has(id)),
    moved,
  };
}

/** The board now, as a moment to compare a snapshot with. */
export function momentNow(state: BoardState, describe: DescribeCard): BoardMoment {
  return { items: currentPositions(state, describe), decisionIds: state.decisions.filter((d) => d.status === 'active').map((d) => d.id) };
}

export function isEmptyDiff(diff: SnapshotDiff): boolean {
  return (
    diff.added.length + diff.removed.length + diff.reworded.length + diff.changedState.length + diff.decided.length + diff.overturned.length + diff.moved ===
    0
  );
}

/** The most recent snapshot, if any (snapshots are stored oldest first). */
export function lastSnapshot(state: BoardState): BoardSnapshot | null {
  return state.snapshots.length > 0 ? state.snapshots[state.snapshots.length - 1]! : null;
}
