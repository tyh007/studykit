/**
 * v0.6 W2 (plan §7.3, §7.5): bring a project's old canvases (v0.4) and
 * brainstorms (v0.5) onto its board, once.
 *
 *   canvas view   a named group, laid out beside what is already on the
 *                 board, keeping each card's position within the view
 *   free node     a free card (same text and hint)
 *   placed object the same object on the board, unless it is already
 *                 there (then it stays where it is)
 *   relation      accepted ones become plain lines; a canvas relation
 *                 was never a verified research link, so it does not
 *                 become one now
 *   brainstorm    a named group; its idea groups become columns
 *   idea          a free card, credited to whoever wrote it
 *
 * A brainwriting session that has not been revealed yet is left where
 * it is (and counted as `waiting`): the board has no private cards yet,
 * so moving it would show everyone's ideas early. It comes over on the
 * first run after it is revealed.
 *
 * Nothing old is deleted or changed: the old data stays readable. Ids
 * are derived from the old ids, so running this twice (or on two
 * devices) adds nothing the second time. Imported records are marked
 * `import` with the original author, so their origin stays visible.
 */

import { itemIdFor, type BoardGroup, type BoardItem, type BoardLink, type FreeCard } from '../../domain/board';
import type { Brainstorm, Idea } from '../../domain/brainstorm';
import { freeRef, type CanvasObjectRef, type CanvasView, type CanvasViewSnapshot } from '../../domain/canvas';
import { newEntityMeta, type Actor, type EntityContainer } from '../../domain/entityMeta';
import { plainText } from '../../domain/text';
import type { ContainerRef } from '../../domain/workspace';
import type { BoardTransaction } from '../../repositories/board';
import { DEFAULT_CARD_SIZE, ensureBoardIn, now, topZ, type BoardDeps } from './boardUseCases';

export interface LegacyCanvasSource {
  listViewsForContainer(container: ContainerRef): Promise<CanvasView[]>;
  getViewSnapshot(viewId: string): Promise<CanvasViewSnapshot>;
}

export interface LegacyBrainstormSource {
  listBrainstorms(query: { readonly projectId: string }): Promise<Brainstorm[]>;
  listIdeas(query: { readonly brainstormId: string }): Promise<Idea[]>;
}

export interface MigrationReport {
  readonly cards: number;
  readonly groups: number;
  readonly links: number;
  /** Brainwriting sessions not revealed yet, left in place for now. */
  readonly waiting: number;
}

const GAP = 200;
const PAD = 24;
const HEAD = 40;
const COLUMN = DEFAULT_CARD_SIZE.w + 24;
const ROW = DEFAULT_CARD_SIZE.h + 16;

const importActor = (userId: string, source: string): Actor => ({ kind: 'import', userId: userId || 'unknown', source });

interface Block {
  /** `canvas:<viewId>` or `brainstorm:<id>`, recorded on the board once brought over. */
  readonly key: string;
  readonly group: Omit<BoardGroup, 'bounds'>;
  readonly cards: { ref: CanvasObjectRef; free?: FreeCard; x: number; y: number; w: number; h: number; actor: Actor; createdAt: string; by?: Actor }[];
  readonly links: BoardLink[];
  readonly w: number;
  readonly h: number;
}

function canvasBlock(container: EntityContainer, deps: BoardDeps, snapshot: CanvasViewSnapshot, stamp: string): Block | null {
  const actor = importActor(deps.actor.userId, 'v04-canvas');
  const placements = snapshot.placements.filter((p) => !p.missing);
  if (placements.length === 0) return null;
  const minX = Math.min(...placements.map((p) => p.x));
  const minY = Math.min(...placements.map((p) => p.y));
  const free = new Map(snapshot.freeNodes.map((n) => [n.id, n]));
  const idFor = new Map<string, CanvasObjectRef>();
  const cards: Block['cards'] = [];
  for (const p of placements) {
    const w = Math.max(120, p.width || DEFAULT_CARD_SIZE.w);
    const h = Math.max(60, p.height || DEFAULT_CARD_SIZE.h);
    const x = PAD + (p.x - minX);
    const y = HEAD + (p.y - minY);
    if (p.ref.kind === 'free') {
      const node = free.get(p.ref.id);
      if (!node) continue;
      const card: FreeCard = {
        ...newEntityMeta({ id: `fc_canvas_${node.id}`, container, actor, now: node.createdAt || stamp }),
        updatedAt: node.updatedAt || stamp,
        text: plainText(node.body),
        hintRole: node.hintRole,
      };
      const ref = freeRef(card.id);
      idFor.set(`free:${node.id}`, ref);
      cards.push({ ref, free: card, x, y, w, h, actor, createdAt: card.createdAt });
    } else if (p.ref.kind === 'knowledge') {
      idFor.set(`knowledge:${p.ref.id}`, p.ref);
      cards.push({ ref: p.ref, x, y, w, h, actor, createdAt: stamp });
    }
  }
  if (cards.length === 0) return null;
  const links = snapshot.relations
    .filter((r) => r.status === 'accepted')
    .flatMap((r): BoardLink[] => {
      const from = idFor.get(`${r.from.kind}:${r.from.id}`);
      const to = idFor.get(`${r.to.kind}:${r.to.id}`);
      if (!from || !to) return [];
      return [{ ...newEntityMeta({ id: `bl_canvas_${r.id}`, container, actor, now: r.createdAt || stamp }), from, to, style: 'arrow' }];
    });
  const w = Math.max(...cards.map((c) => c.x + c.w)) + PAD;
  const h = Math.max(...cards.map((c) => c.y + c.h)) + PAD;
  return {
    key: `canvas:${snapshot.view.id}`,
    group: { ...newEntityMeta({ id: `bg_canvas_${snapshot.view.id}`, container, actor, now: snapshot.view.createdAt || stamp }), name: snapshot.view.title.slice(0, 200) },
    cards,
    links,
    w,
    h,
  };
}

function brainstormBlock(container: EntityContainer, deps: BoardDeps, brainstorm: Brainstorm, ideas: readonly Idea[], stamp: string): Block | null {
  if (ideas.length === 0) return null;
  const columns = [...brainstorm.groups].sort((a, b) => a.order - b.order).map((g) => g.id);
  const columnOf = (idea: Idea) => (idea.groupId && columns.includes(idea.groupId) ? columns.indexOf(idea.groupId) : columns.length);
  const rows = new Map<number, number>();
  const cards: Block['cards'] = [...ideas]
    .sort((a, b) => columnOf(a) - columnOf(b) || a.order - b.order)
    .map((idea) => {
      const column = columnOf(idea);
      const row = rows.get(column) ?? 0;
      rows.set(column, row + 1);
      const source = idea.authorType === 'ai' ? 'v05-brainstorm-ai' : 'v05-brainstorm';
      const actor = importActor(idea.authorId || deps.actor.userId, source);
      // The idea keeps its author; the last writer is whoever moved it here
      // (the server only accepts writes that name the caller, ADR-005 §7).
      const by = importActor(deps.actor.userId, source);
      const card: FreeCard = {
        ...newEntityMeta({ id: `fc_idea_${idea.id}`, container, actor, now: idea.createdAt || stamp }),
        updatedBy: by,
        updatedAt: idea.updatedAt || stamp,
        text: plainText(idea.text),
        hintRole: 'free',
      };
      return { ref: freeRef(card.id), free: card, x: PAD + column * COLUMN, y: HEAD + row * ROW, ...DEFAULT_CARD_SIZE, actor, by, createdAt: card.createdAt };
    });
  const used = new Set(cards.map((c) => Math.round((c.x - PAD) / COLUMN)));
  const w = PAD * 2 + Math.max(1, used.size === 0 ? 1 : Math.max(...used) + 1) * COLUMN;
  const h = HEAD + Math.max(1, ...rows.values()) * ROW + PAD;
  const actor = importActor(brainstorm.createdBy || deps.actor.userId, 'v05-brainstorm');
  return {
    key: `brainstorm:${brainstorm.id}`,
    group: { ...newEntityMeta({ id: `bg_brainstorm_${brainstorm.id}`, container, actor, now: brainstorm.createdAt || stamp }), updatedBy: importActor(deps.actor.userId, 'v05-brainstorm'), name: (brainstorm.prompt || 'Brainstorm').slice(0, 200) },
    cards,
    links: [],
    w,
    h,
  };
}

function place(tx: BoardTransaction, container: EntityContainer, block: Block, origin: { x: number; y: number }, report: { cards: number; groups: number; links: number; waiting: number }): void {
  tx.save('group', { ...block.group, bounds: { x: origin.x, y: origin.y, w: block.w, h: block.h } });
  report.groups += 1;
  let z = topZ(tx);
  const placed = new Set<string>();
  for (const c of block.cards) {
    const id = itemIdFor(container, c.ref);
    if (tx.get('item', id)) {
      placed.add(id);
      continue;
    }
    if (c.free) tx.save('free_card', c.free);
    const item: BoardItem = {
      ...newEntityMeta({ id, container, actor: c.actor, now: c.createdAt }),
      ...(c.by ? { updatedBy: c.by } : {}),
      ref: c.ref,
      x: origin.x + c.x,
      y: origin.y + c.y,
      w: c.w,
      h: c.h,
      z: (z += 1),
      collapsed: false,
      excerptsDocked: true,
    };
    tx.save('item', item);
    placed.add(id);
    report.cards += 1;
  }
  for (const link of block.links) {
    if (tx.get('link', link.id)) continue;
    if (!placed.has(itemIdFor(container, link.from)) || !placed.has(itemIdFor(container, link.to))) continue;
    tx.save('link', link);
    report.links += 1;
  }
}

/**
 * Bring the project's canvases and brainstorms onto its board. Safe to
 * run again: what is already there is left alone.
 */
export async function migrateToBoard(
  deps: BoardDeps,
  container: ContainerRef,
  sources: { readonly canvas?: LegacyCanvasSource | null; readonly research?: LegacyBrainstormSource | null },
): Promise<MigrationReport> {
  const stamp = now(deps);
  const blocks: Block[] = [];
  let waiting = 0;
  if (sources.canvas) {
    const views = await sources.canvas.listViewsForContainer(container);
    for (const view of [...views].sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1))) {
      const block = canvasBlock(container, deps, await sources.canvas.getViewSnapshot(view.id), stamp);
      if (block) blocks.push(block);
    }
  }
  if (sources.research && container.kind === 'project') {
    const brainstorms = await sources.research.listBrainstorms({ projectId: container.id });
    for (const b of [...brainstorms].sort((a, c) => (a.createdAt < c.createdAt ? -1 : 1))) {
      if (b.mode === 'group' && !b.revealedAt) {
        waiting += 1;
        continue;
      }
      const block = brainstormBlock(container, deps, b, await sources.research.listIdeas({ brainstormId: b.id }), stamp);
      if (block) blocks.push(block);
    }
  }
  const report = { cards: 0, groups: 0, links: 0, waiting };
  if (blocks.length === 0) return report;
  await deps.repository.transact(container, (tx) => {
    const board = ensureBoardIn(tx, deps, container);
    const done = new Set(board.imported ?? []);
    // Also skip a group that is there without the record (an older run).
    const fresh = blocks.filter((b) => !done.has(b.key) && !tx.get('group', b.group.id));
    if (fresh.length === 0) return;
    // To the right of everything already on the board, side by side.
    const items = tx.list('item');
    const groups = tx.list('group');
    let x = Math.max(0, ...items.map((i) => i.x + i.w), ...groups.map((g) => g.bounds.x + g.bounds.w)) + (items.length + groups.length > 0 ? GAP : 0);
    const y = items.length > 0 ? Math.min(...items.map((i) => i.y)) : 0;
    for (const block of fresh) {
      place(tx, container, block, { x, y }, report);
      x += block.w + GAP;
    }
    tx.save('board', { ...board, imported: [...done, ...fresh.map((b) => b.key)], updatedAt: now(deps) });
  });
  return report;
}
