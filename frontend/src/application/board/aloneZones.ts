/**
 * v0.6 W5 (plan §5): "writing alone" areas on the board — the board's
 * form of brainwriting (P5b). Inside one, each member sees only their own
 * cards and how many the others have written; the person who started it
 * reveals them all at once, and a reveal is never undone.
 *
 * As in P5b, the point is to think before seeing others' ideas (avoiding
 * anchoring), not secrecy: the cards travel to members' devices like any
 * other and the board hides them. The AI sees what the board shows, so it
 * does not see them either.
 */

import type { Bounds, BoardGroup, FreeCard } from '../../domain/board';
import type { CanvasObjectRef } from '../../domain/canvas';
import { newEntityMeta, touchMeta, type EntityContainer } from '../../domain/entityMeta';
import type { BoardState } from '../../repositories/board';
import { ensureBoardIn, newId, now, type BoardDeps } from './boardUseCases';

export class AloneZoneError extends Error {
  constructor(
    readonly code: 'not-found' | 'not-a-zone' | 'not-starter' | 'revealed',
    message: string,
  ) {
    super(message);
    this.name = 'AloneZoneError';
  }
}

/** The default size of a new area: room for a few cards each. */
export const ALONE_ZONE_SIZE = { w: 880, h: 560 } as const;

export function isAloneZone(group: BoardGroup): boolean {
  return Boolean(group.aloneBy);
}

export function isUnrevealed(group: BoardGroup): boolean {
  return Boolean(group.aloneBy) && !group.revealedAt;
}

/** Start an area where everyone writes alone until it is revealed. */
export async function startAloneZone(
  deps: BoardDeps,
  container: EntityContainer,
  input: { readonly name: string; readonly bounds: Bounds },
): Promise<BoardGroup> {
  return deps.repository.transact(container, (tx) => {
    ensureBoardIn(tx, deps, container);
    const group: BoardGroup = {
      ...newEntityMeta({ id: newId(deps, 'bg'), container, actor: deps.actor, now: now(deps) }),
      name: input.name.trim(),
      bounds: input.bounds,
      aloneBy: deps.actor.userId,
    };
    tx.save('group', group);
    return group;
  });
}

/** Show everyone's cards in the area. Only the person who started it can. */
export async function revealZone(deps: BoardDeps, container: EntityContainer, groupId: string): Promise<BoardGroup> {
  return deps.repository.transact(container, (tx) => {
    const group = tx.get('group', groupId);
    if (!group) throw new AloneZoneError('not-found', 'That area is no longer on the board.');
    if (!group.aloneBy) throw new AloneZoneError('not-a-zone', 'This group is not a writing-alone area.');
    if (group.aloneBy !== deps.actor.userId) throw new AloneZoneError('not-starter', 'Only the person who started this area can reveal it.');
    if (group.revealedAt) return group;
    const at = now(deps);
    const next: BoardGroup = { ...touchMeta(group, deps.actor, at), revealedAt: at };
    tx.save('group', next);
    return next;
  });
}

/** The unrevealed area a point on the board falls in, if any (the topmost: last drawn). */
export function aloneZoneAt(groups: readonly BoardGroup[], point: { readonly x: number; readonly y: number }): BoardGroup | null {
  for (let i = groups.length - 1; i >= 0; i -= 1) {
    const g = groups[i]!;
    if (!isUnrevealed(g)) continue;
    const b = g.bounds;
    if (point.x >= b.x && point.x <= b.x + b.w && point.y >= b.y && point.y <= b.y + b.h) return g;
  }
  return null;
}

/** For each unrevealed area: how many cards each member has written in it (user id → count). */
export type ZoneTallies = ReadonlyMap<string, ReadonlyMap<string, number>>;

export interface HiddenView {
  /** The board as `me` should see it. */
  readonly state: BoardState;
  readonly tallies: ZoneTallies;
}

/**
 * The board as `me` sees it: other members' cards in unrevealed areas
 * left out (with their places and lines), and counted per area. A card
 * whose area was removed is no longer hidden.
 */
export function hideUnrevealed(state: BoardState, me: string): HiddenView {
  const open = new Map(state.groups.filter(isUnrevealed).map((g) => [g.id, g]));
  const tallies = new Map<string, Map<string, number>>();
  for (const id of open.keys()) tallies.set(id, new Map());
  if (open.size === 0) return { state, tallies };
  const hidden: FreeCard[] = [];
  for (const card of state.freeCards) {
    if (!card.aloneIn || !open.has(card.aloneIn)) continue;
    const counts = tallies.get(card.aloneIn)!;
    const author = card.createdBy.userId;
    counts.set(author, (counts.get(author) ?? 0) + 1);
    if (author !== me) hidden.push(card);
  }
  if (hidden.length === 0) return { state, tallies };
  const ids = new Set(hidden.map((c) => c.id));
  const isHidden = (ref: CanvasObjectRef): boolean => ref.kind === 'free' && ids.has(ref.id);
  return {
    state: {
      ...state,
      freeCards: state.freeCards.filter((c) => !ids.has(c.id)),
      items: state.items.filter((i) => !isHidden(i.ref)),
      links: state.links.filter((l) => !isHidden(l.from) && !isHidden(l.to)),
    },
    tallies,
  };
}
