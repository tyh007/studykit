/**
 * StudyKit v0.6 — board use cases (plan §3, §7.5; ADR-005 §4)
 *
 * The operations the board interface calls. Each is one repository
 * transaction, so a gesture either lands whole or not at all. The
 * envelope (who, when, visibility) is filled in here, once, so the UI
 * never builds records by hand.
 *
 * What these deliberately do not do: create points, excerpts or
 * research links. Those have their own use cases; the board only
 * places them (`placeObject`) and points at them (`semanticRef`).
 */

import {
  boardIdFor,
  itemIdFor,
  sameRef,
  type Board,
  type BoardGroup,
  type BoardItem,
  type BoardLens,
  type BoardLink,
  type BoardLinkStyle,
  type BoardSemanticRef,
  type BoardViewport,
  type Bounds,
  type FreeCard,
  type FreeCardMark,
} from '../../domain/board';
import { freeRef, type CanvasObjectRef, type CognitiveRole } from '../../domain/canvas';
import {
  newEntityMeta,
  touchMeta,
  type Actor,
  type EntityContainer,
  type Visibility,
} from '../../domain/entityMeta';
import { readText, writeText, plainText } from '../../domain/text';
import type { BoardRepository, BoardState, BoardTransaction } from '../../repositories/board';

export interface BoardDeps {
  readonly repository: BoardRepository;
  /** Who is acting (the signed-in or local user, the AI, an agent). */
  readonly actor: Actor;
  readonly now?: () => string;
  readonly newId?: (prefix: string) => string;
}

/** Default card size for a new card, in board units. */
export const DEFAULT_CARD_SIZE = { w: 240, h: 120 } as const;

export function now(deps: BoardDeps): string {
  return deps.now?.() ?? new Date().toISOString();
}

export function newId(deps: BoardDeps, prefix: string): string {
  if (deps.newId) return deps.newId(prefix);
  const random = typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  return `${prefix}_${random}`;
}

export function topZ(tx: BoardTransaction): number {
  return tx.list('item').reduce((max, item) => Math.max(max, item.z), 0);
}

/** The container's board, created with defaults the first time. */
export function ensureBoardIn(tx: BoardTransaction, deps: BoardDeps, container: EntityContainer): Board {
  const id = boardIdFor(container);
  const existing = tx.get('board', id);
  if (existing) return existing;
  const board: Board = {
    ...newEntityMeta({ id, container, actor: deps.actor, now: now(deps) }),
    viewport: { x: 0, y: 0, zoom: 1 },
    lens: 'board',
    regions: [],
  };
  tx.save('board', board);
  return board;
}

export async function openBoard(deps: BoardDeps, container: EntityContainer): Promise<BoardState> {
  await deps.repository.transact(container, (tx) => {
    ensureBoardIn(tx, deps, container);
  });
  return deps.repository.load(container);
}

export interface AddFreeCardInput {
  readonly x: number;
  readonly y: number;
  readonly text?: string;
  readonly hintRole?: CognitiveRole;
  /** A question or to-do card. */
  readonly mark?: FreeCardMark;
  /** Defaults to shared (private in a personal container). */
  readonly visibility?: Visibility;
  /** W5: written in this "writing alone" area (must be one, not yet revealed). */
  readonly aloneIn?: string;
}

/** Double-click on the board: a new card with text, where you clicked. */
export async function addFreeCard(
  deps: BoardDeps,
  container: EntityContainer,
  input: AddFreeCardInput,
): Promise<{ readonly card: FreeCard; readonly item: BoardItem }> {
  return deps.repository.transact(container, (tx) => {
    ensureBoardIn(tx, deps, container);
    const at = now(deps);
    let aloneIn: string | undefined;
    if (input.aloneIn) {
      const zone = tx.get('group', input.aloneIn);
      // Revealed (or gone) by the time the card was made: it is simply a card.
      if (zone?.aloneBy && !zone.revealedAt) aloneIn = zone.id;
    }
    const card: FreeCard = {
      ...newEntityMeta({ id: newId(deps, 'fc'), container, actor: deps.actor, now: at, visibility: input.visibility }),
      text: plainText(input.text ?? ''),
      hintRole: input.hintRole ?? (input.mark === 'question' ? 'question' : input.mark === 'todo' ? 'task' : 'free'),
      ...(input.mark ? { mark: input.mark } : {}),
      ...(aloneIn ? { aloneIn } : {}),
    };
    const ref = freeRef(card.id);
    const item: BoardItem = {
      ...newEntityMeta({ id: itemIdFor(container, ref), container, actor: deps.actor, now: at, visibility: card.visibility }),
      ref,
      x: input.x,
      y: input.y,
      ...DEFAULT_CARD_SIZE,
      z: topZ(tx) + 1,
      collapsed: false,
      excerptsDocked: true,
    };
    tx.save('free_card', card);
    tx.save('item', item);
    return { card, item };
  });
}

/**
 * Put an existing object (a point, excerpt, source, question …) on the
 * board. An object already on the board is not duplicated: its card is
 * returned and left where it is.
 */
export async function placeObject(
  deps: BoardDeps,
  container: EntityContainer,
  ref: CanvasObjectRef,
  at: { readonly x: number; readonly y: number; readonly w?: number; readonly h?: number },
): Promise<BoardItem> {
  if (ref.kind === 'free') throw new Error('Free cards are created with addFreeCard');
  return deps.repository.transact(container, (tx) => {
    ensureBoardIn(tx, deps, container);
    const id = itemIdFor(container, ref);
    const existing = tx.get('item', id);
    if (existing) return existing;
    const item: BoardItem = {
      ...newEntityMeta({ id, container, actor: deps.actor, now: now(deps) }),
      ref,
      x: at.x,
      y: at.y,
      w: at.w ?? DEFAULT_CARD_SIZE.w,
      h: at.h ?? DEFAULT_CARD_SIZE.h,
      z: topZ(tx) + 1,
      collapsed: false,
      excerptsDocked: true,
    };
    tx.save('item', item);
    return item;
  });
}

export interface ItemMove {
  readonly itemId: string;
  readonly x: number;
  readonly y: number;
}

/** End of a drag: every moved card lands together. Unknown ids are ignored. */
export async function moveItems(deps: BoardDeps, container: EntityContainer, moves: readonly ItemMove[]): Promise<void> {
  await deps.repository.transact(container, (tx) => {
    const at = now(deps);
    for (const move of moves) {
      const item = tx.get('item', move.itemId);
      if (!item || (item.x === move.x && item.y === move.y)) continue;
      tx.save('item', { ...touchMeta(item, deps.actor, at), x: move.x, y: move.y });
    }
  });
}

export async function resizeItem(
  deps: BoardDeps,
  container: EntityContainer,
  itemId: string,
  size: { readonly w: number; readonly h: number },
): Promise<void> {
  await deps.repository.transact(container, (tx) => {
    const item = tx.get('item', itemId);
    if (!item || (item.w === size.w && item.h === size.h)) return;
    tx.save('item', { ...touchMeta(item, deps.actor, now(deps)), w: size.w, h: size.h });
  });
}

export async function bringToFront(deps: BoardDeps, container: EntityContainer, itemId: string): Promise<void> {
  await deps.repository.transact(container, (tx) => {
    const item = tx.get('item', itemId);
    if (!item) return;
    const top = topZ(tx);
    if (item.z === top && tx.list('item').filter((i) => i.z === top).length === 1) return;
    tx.save('item', { ...touchMeta(item, deps.actor, now(deps)), z: top + 1 });
  });
}

export async function setItemCollapsed(
  deps: BoardDeps,
  container: EntityContainer,
  itemId: string,
  collapsed: boolean,
): Promise<void> {
  await deps.repository.transact(container, (tx) => {
    const item = tx.get('item', itemId);
    if (!item || item.collapsed === collapsed) return;
    tx.save('item', { ...touchMeta(item, deps.actor, now(deps)), collapsed });
  });
}

/** Typing in a free card. Saving the same text again writes nothing. */
export async function editFreeCardText(
  deps: BoardDeps,
  container: EntityContainer,
  cardId: string,
  text: string,
): Promise<void> {
  await deps.repository.transact(container, (tx) => {
    const card = tx.get('free_card', cardId);
    if (!card) throw new Error(`Free card ${cardId} is not on this board`);
    if (readText(card.text) === text) return;
    tx.save('free_card', {
      ...touchMeta(card, deps.actor, now(deps)),
      text: writeText(card.text, text, deps.actor),
    });
  });
}

/** Marks a person may put on their own cards (the rest come from messages and meetings). */
export const PERSON_MARKS = ['question', 'todo', 'parked'] as const satisfies readonly FreeCardMark[];

/** A person marks free cards as a question, a to-do or parked, or takes the mark off (null). */
export async function setFreeCardMark(
  deps: BoardDeps,
  container: EntityContainer,
  cardIds: readonly string[],
  mark: (typeof PERSON_MARKS)[number] | null,
): Promise<void> {
  await deps.repository.transact(container, (tx) => {
    const at = now(deps);
    for (const id of cardIds) {
      const card = tx.get('free_card', id);
      if (!card) throw new Error(`Free card ${id} is not on this board`);
      if ((card.mark ?? null) === mark) continue;
      const { mark: _old, ...rest } = card;
      void _old;
      tx.save('free_card', { ...touchMeta(rest, deps.actor, at), ...(mark ? { mark } : {}) });
    }
  });
}

/**
 * Take cards off the board. Lines touching them go too, and a free
 * card's text is deleted with its card (it exists only on the board).
 * Points, excerpts and sources themselves are never deleted here.
 */
export async function removeItems(deps: BoardDeps, container: EntityContainer, itemIds: readonly string[]): Promise<void> {
  await deps.repository.transact(container, (tx) => {
    const gone: CanvasObjectRef[] = [];
    for (const id of itemIds) {
      const item = tx.get('item', id);
      if (!item) continue;
      tx.remove('item', id, deps.actor);
      if (item.ref.kind === 'free') tx.remove('free_card', item.ref.id, deps.actor);
      gone.push(item.ref);
    }
    for (const link of tx.list('link')) {
      if (gone.some((ref) => sameRef(ref, link.from) || sameRef(ref, link.to))) {
        tx.remove('link', link.id, deps.actor);
      }
    }
  });
}

export interface ConnectInput {
  readonly from: CanvasObjectRef;
  readonly to: CanvasObjectRef;
  readonly style?: BoardLinkStyle;
  /** Set when the line stands for a research link or disagreement. */
  readonly semanticRef?: BoardSemanticRef;
}

/** Draw a line between two cards. One line per pair, in either direction. */
export async function connect(deps: BoardDeps, container: EntityContainer, input: ConnectInput): Promise<BoardLink> {
  return deps.repository.transact(container, (tx) => {
    const existing = tx.list('link').find(
      (l) => (sameRef(l.from, input.from) && sameRef(l.to, input.to)) || (sameRef(l.from, input.to) && sameRef(l.to, input.from)),
    );
    if (existing) {
      if (!input.semanticRef || existing.semanticRef) return existing;
      const upgraded: BoardLink = { ...touchMeta(existing, deps.actor, now(deps)), semanticRef: input.semanticRef };
      tx.save('link', upgraded);
      return upgraded;
    }
    const link: BoardLink = {
      ...newEntityMeta({ id: newId(deps, 'bl'), container, actor: deps.actor, now: now(deps) }),
      from: input.from,
      to: input.to,
      style: input.style ?? 'line',
      ...(input.semanticRef ? { semanticRef: input.semanticRef } : {}),
    };
    tx.save('link', link);
    return link;
  });
}

export async function disconnect(deps: BoardDeps, container: EntityContainer, linkId: string): Promise<void> {
  await deps.repository.transact(container, (tx) => {
    if (tx.get('link', linkId)) tx.remove('link', linkId, deps.actor);
  });
}

/** Records taken off the board, kept so the step can be taken back (⌘Z). */
export interface RemovedRecords {
  readonly items: readonly BoardItem[];
  readonly freeCards: readonly FreeCard[];
  readonly links: readonly BoardLink[];
}

/** What `removeItems` would take off for these cards: the cards, their text, the lines touching them. */
export function recordsToRemove(state: Pick<BoardState, 'items' | 'freeCards' | 'links'>, itemIds: readonly string[]): RemovedRecords {
  const ids = new Set(itemIds);
  const items = state.items.filter((i) => ids.has(i.id));
  const freeIds = new Set(items.flatMap((i) => (i.ref.kind === 'free' ? [i.ref.id] : [])));
  const links = state.links.filter((l) => items.some((i) => sameRef(i.ref, l.from) || sameRef(i.ref, l.to)));
  return { items, freeCards: state.freeCards.filter((c) => freeIds.has(c.id)), links };
}

/**
 * Put removed records back (undo). A line comes back only if both its
 * cards are on the board again.
 */
export async function restoreRecords(deps: BoardDeps, container: EntityContainer, records: RemovedRecords): Promise<void> {
  await deps.repository.transact(container, (tx) => {
    const at = now(deps);
    for (const card of records.freeCards) if (!tx.get('free_card', card.id)) tx.save('free_card', touchMeta(card, deps.actor, at));
    for (const item of records.items) if (!tx.get('item', item.id)) tx.save('item', touchMeta(item, deps.actor, at));
    const onBoard = new Set(tx.list('item').map((i) => i.id));
    for (const link of records.links) {
      if (tx.get('link', link.id)) continue;
      if (!onBoard.has(itemIdFor(container, link.from)) || !onBoard.has(itemIdFor(container, link.to))) continue;
      tx.save('link', touchMeta(link, deps.actor, at));
    }
  });
}

/**
 * A written card becomes an object (plan §3.1 "升级为观点"): the object's
 * card takes the free card's place and size, the lines move over to it,
 * and the free card goes (its words now live in the object). The object
 * itself is made by its own use case first.
 */
export async function replaceFreeCard(
  deps: BoardDeps,
  container: EntityContainer,
  input: { readonly freeCardId: string; readonly ref: CanvasObjectRef },
): Promise<BoardItem> {
  if (input.ref.kind === 'free') throw new Error('A free card is replaced by an object, not another free card');
  return deps.repository.transact(container, (tx) => {
    const old = freeRef(input.freeCardId);
    const oldId = itemIdFor(container, old);
    const before = tx.get('item', oldId);
    if (!before) throw new Error(`Free card ${input.freeCardId} is not on this board`);
    const id = itemIdFor(container, input.ref);
    const item: BoardItem = tx.get('item', id) ?? {
      ...newEntityMeta({ id, container, actor: deps.actor, now: now(deps), visibility: before.visibility }),
      ref: input.ref,
      x: before.x,
      y: before.y,
      w: before.w,
      h: before.h,
      z: before.z,
      collapsed: false,
      excerptsDocked: true,
    };
    tx.save('item', item);
    tx.remove('item', oldId, deps.actor);
    tx.remove('free_card', input.freeCardId, deps.actor);
    const kept: BoardLink[] = [];
    for (const link of tx.list('link')) {
      const from = sameRef(link.from, old) ? input.ref : link.from;
      const to = sameRef(link.to, old) ? input.ref : link.to;
      if (from === link.from && to === link.to) {
        kept.push(link);
        continue;
      }
      const twin = kept.find((l) => (sameRef(l.from, from) && sameRef(l.to, to)) || (sameRef(l.from, to) && sameRef(l.to, from)));
      if (sameRef(from, to) || twin) {
        tx.remove('link', link.id, deps.actor);
        continue;
      }
      const moved: BoardLink = { ...touchMeta(link, deps.actor, now(deps)), from, to };
      tx.save('link', moved);
      kept.push(moved);
    }
    return item;
  });
}

export async function setViewport(deps: BoardDeps, container: EntityContainer, viewport: BoardViewport): Promise<void> {
  await deps.repository.transact(container, (tx) => {
    const board = ensureBoardIn(tx, deps, container);
    const v = board.viewport;
    if (v.x === viewport.x && v.y === viewport.y && v.zoom === viewport.zoom) return;
    tx.save('board', { ...touchMeta(board, deps.actor, now(deps)), viewport });
  });
}

export async function setLens(deps: BoardDeps, container: EntityContainer, lens: BoardLens): Promise<void> {
  await deps.repository.transact(container, (tx) => {
    const board = ensureBoardIn(tx, deps, container);
    if (board.lens === lens) return;
    tx.save('board', { ...touchMeta(board, deps.actor, now(deps)), lens });
  });
}

// ---------------------------------------------------------------------------
// Groups: a named area drawn around cards. Visual only: a card inside a
// group is not owned by it, and removing a group leaves its cards.
// ---------------------------------------------------------------------------

export interface AddGroupInput {
  readonly name?: string;
  readonly bounds: Bounds;
}

export async function addGroup(deps: BoardDeps, container: EntityContainer, input: AddGroupInput): Promise<BoardGroup> {
  return deps.repository.transact(container, (tx) => {
    ensureBoardIn(tx, deps, container);
    const group: BoardGroup = {
      ...newEntityMeta({ id: newId(deps, 'bg'), container, actor: deps.actor, now: now(deps) }),
      name: (input.name ?? '').trim(),
      bounds: input.bounds,
    };
    tx.save('group', group);
    return group;
  });
}

export async function renameGroup(deps: BoardDeps, container: EntityContainer, groupId: string, name: string): Promise<void> {
  await deps.repository.transact(container, (tx) => {
    const group = tx.get('group', groupId);
    const next = name.trim();
    if (!group || group.name === next) return;
    tx.save('group', { ...touchMeta(group, deps.actor, now(deps)), name: next });
  });
}

/** Resize: a new outline for the group. Cards are not touched. */
export async function setGroupBounds(deps: BoardDeps, container: EntityContainer, groupId: string, bounds: Bounds): Promise<void> {
  await deps.repository.transact(container, (tx) => {
    const group = tx.get('group', groupId);
    if (!group) return;
    const b = group.bounds;
    if (b.x === bounds.x && b.y === bounds.y && b.w === bounds.w && b.h === bounds.h) return;
    tx.save('group', { ...touchMeta(group, deps.actor, now(deps)), bounds });
  });
}

/**
 * Move a group with the cards that sit in it (`itemIds`, decided when the
 * drag starts), together, in one write.
 */
export async function moveGroup(
  deps: BoardDeps,
  container: EntityContainer,
  groupId: string,
  by: { readonly dx: number; readonly dy: number },
  itemIds: readonly string[],
): Promise<void> {
  if (by.dx === 0 && by.dy === 0) return;
  await deps.repository.transact(container, (tx) => {
    const group = tx.get('group', groupId);
    if (!group) return;
    const at = now(deps);
    tx.save('group', {
      ...touchMeta(group, deps.actor, at),
      bounds: { ...group.bounds, x: group.bounds.x + by.dx, y: group.bounds.y + by.dy },
    });
    for (const id of itemIds) {
      const item = tx.get('item', id);
      if (item) tx.save('item', { ...touchMeta(item, deps.actor, at), x: item.x + by.dx, y: item.y + by.dy });
    }
  });
}

/** Remove the group only; its cards stay where they are. */
export async function removeGroup(deps: BoardDeps, container: EntityContainer, groupId: string): Promise<void> {
  await deps.repository.transact(container, (tx) => {
    if (tx.get('group', groupId)) tx.remove('group', groupId, deps.actor);
  });
}

/** The cards that sit in `bounds`: those whose centre is inside it. */
export function itemsInside(bounds: Bounds, items: readonly BoardItem[]): string[] {
  return items
    .filter((i) => {
      const cx = i.x + i.w / 2;
      const cy = i.y + i.h / 2;
      return cx >= bounds.x && cx <= bounds.x + bounds.w && cy >= bounds.y && cy <= bounds.y + bounds.h;
    })
    .map((i) => i.id);
}
