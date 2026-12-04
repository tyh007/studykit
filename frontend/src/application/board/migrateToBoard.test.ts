import { describe, expect, it } from 'vitest';
import type { Brainstorm, Idea } from '../../domain/brainstorm';
import { freeRef, knowledgeRef, type CanvasObjectRef, type CanvasRelation, type CanvasViewSnapshot, type FreeNode, type ObjectPlacement } from '../../domain/canvas';
import { userActor } from '../../domain/entityMeta';
import { projectContainer } from '../../domain/workspace';
import { createBoardRepository, createInMemoryBoardRecordStore } from '../../repositories/boardRepository';
import { removeGroup, removeItems, type BoardDeps } from './boardUseCases';
import { migrateToBoard, type LegacyBrainstormSource, type LegacyCanvasSource } from './migrateToBoard';

const P = projectContainer(null, 'p1');
const T = '2026-01-01T00:00:00.000Z';

function placement(ref: CanvasObjectRef, x: number, y: number): ObjectPlacement {
  return { id: `v1::${ref.id}`, viewId: 'v1', ref, x, y, width: 200, height: 100, collapsed: false, focus: false, missing: false, updatedAt: T };
}

function canvasSource(): LegacyCanvasSource {
  const node: FreeNode = { id: 'n1', container: P, viewId: 'v1', body: 'Ask the lab about sample size', hintRole: 'question', createdAt: T, updatedAt: T, authorType: 'user' };
  const relation = (id: string, status: CanvasRelation['status']): CanvasRelation =>
    ({ id, viewId: 'v1', from: freeRef('n1'), to: knowledgeRef('c1', 'claim'), kind: 'explains', confidence: 1, authorType: 'user', status, originDraftId: null, createdAt: T, updatedAt: T }) as unknown as CanvasRelation;
  const snapshot = {
    view: { id: 'v1', container: P, title: 'Old map', mode: 'free', viewport: { x: 0, y: 0, zoom: 1 }, createdAt: T, updatedAt: T },
    freeNodes: [node],
    placements: [placement(freeRef('n1'), 500, 300), placement(knowledgeRef('c1', 'claim'), 800, 300)],
    relations: [relation('r1', 'accepted'), relation('r2', 'rejected')],
    nodes: new Map(),
    revision: 1,
  } as unknown as CanvasViewSnapshot;
  return { listViewsForContainer: async () => [snapshot.view], getViewSnapshot: async () => snapshot };
}

function brainstormSource(extra: Partial<Brainstorm> = {}): LegacyBrainstormSource {
  const b: Brainstorm = { id: 'b1', projectId: 'p1', prompt: 'Why sleep?', groups: [{ id: 'g1', title: 'Body', order: 0 }], createdBy: 'u-li', createdAt: T, updatedAt: T, ...extra };
  const idea = (id: string, groupId: string | null, authorId: string): Idea => ({ id, projectId: 'p1', brainstormId: 'b1', text: `idea ${id}`, groupId, order: 0, authorId, authorType: 'user', createdAt: T, updatedAt: T });
  return { listBrainstorms: async () => [b], listIdeas: async () => [idea('i1', 'g1', 'u-li'), idea('i2', null, 'u-wang')] };
}

function setup() {
  const repository = createBoardRepository(createInMemoryBoardRecordStore());
  let n = 0;
  const deps: BoardDeps = { repository, actor: userActor('u-me'), now: () => T, newId: (p) => `${p}_${++n}` };
  return { repository, deps };
}

describe('bringing old canvases and brainstorms onto the board', () => {
  it('a canvas becomes a named group with its cards, keeping their layout; only accepted relations become lines', async () => {
    const { repository, deps } = setup();
    const report = await migrateToBoard(deps, P, { canvas: canvasSource() });
    expect(report).toMatchObject({ groups: 1, cards: 2, links: 1 });
    const state = await repository.load(P);
    expect(state.groups.map((g) => g.name)).toEqual(['Old map']);
    expect(state.freeCards[0]).toMatchObject({ hintRole: 'question', createdBy: { kind: 'import', source: 'v04-canvas' } });
    const [a, b] = [...state.items].sort((x, y) => x.x - y.x);
    expect(b!.x - a!.x).toBe(300);
    expect(b!.y).toBe(a!.y);
    expect(state.links).toHaveLength(1);
  });

  it('ideas become free cards credited to their authors, grouped into columns', async () => {
    const { repository, deps } = setup();
    await migrateToBoard(deps, P, { research: brainstormSource() });
    const state = await repository.load(P);
    expect(state.groups.map((g) => g.name)).toEqual(['Why sleep?']);
    expect(state.freeCards.map((c) => c.createdBy.userId).sort()).toEqual(['u-li', 'u-wang']);
    // Whoever moved them is the last writer (the server accepts only writes naming the caller).
    expect([...state.freeCards, ...state.items, ...state.groups].every((e) => e.updatedBy.kind === 'import' && e.updatedBy.userId === 'u-me')).toBe(true);
    const xs = new Set(state.items.map((i) => i.x));
    expect(xs.size).toBe(2);
  });

  it('a brainwriting session not yet revealed stays where it is', async () => {
    const { repository, deps } = setup();
    const report = await migrateToBoard(deps, P, { research: brainstormSource({ mode: 'group' }) });
    expect(report).toMatchObject({ cards: 0, waiting: 1 });
    expect((await repository.load(P)).freeCards).toEqual([]);
  });

  it('runs once: a second run adds nothing, and removed groups do not come back', async () => {
    const { repository, deps } = setup();
    const sources = { canvas: canvasSource(), research: brainstormSource() };
    await migrateToBoard(deps, P, sources);
    const first = await repository.load(P);
    expect(await migrateToBoard(deps, P, sources)).toMatchObject({ cards: 0, groups: 0 });

    const canvasGroup = first.groups.find((g) => g.name === 'Old map')!;
    await removeGroup(deps, P, canvasGroup.id);
    await removeItems(deps, P, first.items.map((i) => i.id));
    await migrateToBoard(deps, P, sources);
    const after = await repository.load(P);
    expect(after.items).toEqual([]);
    expect(after.groups.map((g) => g.name)).toEqual(['Why sleep?']);
  });

  it('goes beside what is already on the board', async () => {
    const { repository, deps } = setup();
    await migrateToBoard(deps, P, { canvas: canvasSource() });
    await migrateToBoard(deps, P, { research: brainstormSource() });
    const groups = (await repository.load(P)).groups;
    const [first, second] = [...groups].sort((a, b) => a.bounds.x - b.bounds.x);
    expect(second!.bounds.x).toBeGreaterThanOrEqual(first!.bounds.x + first!.bounds.w);
  });
});
