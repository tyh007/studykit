import { describe, expect, it } from 'vitest';
import { itemIdFor } from '../../domain/board';
import { freeRef, knowledgeRef } from '../../domain/canvas';
import { personalContainer, userActor, type Actor } from '../../domain/entityMeta';
import { readText } from '../../domain/text';
import { projectContainer } from '../../domain/workspace';
import type { RecordedWrite } from '../../repositories/board';
import { createBoardRepository, createInMemoryBoardRecordStore } from '../../repositories/boardRepository';
import {
  addFreeCard,
  addGroup,
  bringToFront,
  itemsInside,
  moveGroup,
  removeGroup,
  renameGroup,
  setGroupBounds,
  connect,
  editFreeCardText,
  moveItems,
  openBoard,
  placeObject,
  removeItems,
  replaceFreeCard,
  setLens,
  setViewport,
  type BoardDeps,
} from './boardUseCases';

const P = projectContainer(null, 'p1');

function setup(actor: Actor = userActor('u-me')) {
  const recorded: RecordedWrite[] = [];
  const repository = createBoardRepository(createInMemoryBoardRecordStore(), { recorder: { recordWrite: (w) => recorded.push(w) } });
  let n = 0;
  let tick = 0;
  const deps: BoardDeps = {
    repository,
    actor,
    newId: (prefix) => `${prefix}_${++n}`,
    now: () => new Date(Date.UTC(2026, 11, 2, 10, 0, tick++)).toISOString(),
  };
  return { deps, repository, recorded };
}

describe('board use cases', () => {
  it('opening a board creates it once, with defaults', async () => {
    const { deps, recorded } = setup();
    const first = await openBoard(deps, P);
    await openBoard(deps, P);
    expect(first.board).toMatchObject({ lens: 'board', viewport: { x: 0, y: 0, zoom: 1 }, visibility: 'shared' });
    expect(recorded.filter((w) => w.type === 'board')).toHaveLength(1);
  });

  it('double-click writes a card where you clicked, on top of the others, signed by you', async () => {
    const { deps, repository } = setup();
    await addFreeCard(deps, P, { x: 10, y: 20, text: 'first' });
    const { item } = await addFreeCard(deps, P, { x: 300, y: 20, text: 'second' });
    const state = await repository.load(P);
    expect(state.items.map((i) => [i.x, i.z])).toEqual([[10, 1], [300, 2]]);
    expect(item.createdBy).toEqual(userActor('u-me'));
    expect(state.freeCards.map((c) => readText(c.text))).toEqual(['first', 'second']);
  });

  it('cards in a personal container are private', async () => {
    const { deps } = setup();
    const { card, item } = await addFreeCard(deps, personalContainer(null, 'me'), { x: 0, y: 0 });
    expect([card.visibility, item.visibility]).toEqual(['private', 'private']);
  });

  it('placing an object already on the board returns its card instead of adding a second', async () => {
    const { deps, repository } = setup();
    const claim = knowledgeRef('claim-1', 'claim');
    const a = await placeObject(deps, P, claim, { x: 0, y: 0 });
    const b = await placeObject(deps, P, claim, { x: 500, y: 500 });
    expect(b.id).toBe(a.id);
    expect((await repository.load(P)).items).toHaveLength(1);
  });

  it('a drag lands every moved card at once, and an unmoved card is not rewritten', async () => {
    const { deps, repository, recorded } = setup();
    const a = await addFreeCard(deps, P, { x: 0, y: 0 });
    const b = await addFreeCard(deps, P, { x: 100, y: 0 });
    const before = recorded.length;
    await moveItems(deps, P, [
      { itemId: a.item.id, x: 50, y: 50 },
      { itemId: b.item.id, x: 100, y: 0 },
      { itemId: 'not-there', x: 1, y: 1 },
    ]);
    expect(recorded.slice(before).map((w) => w.id)).toEqual([a.item.id]);
    expect((await repository.load(P)).items.find((i) => i.id === a.item.id)).toMatchObject({ x: 50, y: 50 });
  });

  it('editing text records who changed it and keeps who wrote it', async () => {
    const { deps, repository } = setup();
    const { card } = await addFreeCard(deps, P, { x: 0, y: 0, text: 'draft' });
    const other: BoardDeps = { ...deps, actor: userActor('u-other') };
    await editFreeCardText(other, P, card.id, 'better');
    await editFreeCardText(other, P, card.id, 'better'); // no change, no write
    const saved = (await repository.load(P)).freeCards[0]!;
    expect(readText(saved.text)).toBe('better');
    expect(saved.createdBy).toEqual(userActor('u-me'));
    expect(saved.updatedBy).toEqual(userActor('u-other'));
  });

  it('removing a card takes its lines and free text with it, but never the object it showed', async () => {
    const { deps, repository } = setup();
    const a = await addFreeCard(deps, P, { x: 0, y: 0 });
    const claim = knowledgeRef('claim-1', 'claim');
    const c = await placeObject(deps, P, claim, { x: 300, y: 0 });
    await connect(deps, P, { from: freeRef(a.card.id), to: claim });
    await removeItems(deps, P, [a.item.id]);
    const state = await repository.load(P);
    expect(state.items.map((i) => i.id)).toEqual([c.id]);
    expect(state.freeCards).toEqual([]);
    expect(state.links).toEqual([]);
  });

  it('one line per pair of cards; a later research link upgrades it', async () => {
    const { deps, repository } = setup();
    const claim = knowledgeRef('claim-1', 'claim');
    const ev = knowledgeRef('ev-1', 'evidence');
    await placeObject(deps, P, claim, { x: 0, y: 0 });
    await placeObject(deps, P, ev, { x: 300, y: 0 });
    const first = await connect(deps, P, { from: claim, to: ev });
    const reverse = await connect(deps, P, { from: ev, to: claim, semanticRef: { type: 'link', id: 'rl-1' } });
    expect(reverse.id).toBe(first.id);
    expect((await repository.load(P)).links).toEqual([expect.objectContaining({ semanticRef: { type: 'link', id: 'rl-1' } })]);
  });

  it('a line to a card that is not on the board is refused', async () => {
    const { deps } = setup();
    await placeObject(deps, P, knowledgeRef('claim-1', 'claim'), { x: 0, y: 0 });
    await expect(connect(deps, P, { from: knowledgeRef('claim-1', 'claim'), to: knowledgeRef('elsewhere', 'claim') }))
      .rejects.toThrow(/not on the board/);
  });

  it('viewport, lens and stacking change only when they really change', async () => {
    const { deps, repository, recorded } = setup();
    const a = await addFreeCard(deps, P, { x: 0, y: 0 });
    await addFreeCard(deps, P, { x: 0, y: 0 });
    const before = recorded.length;
    await setViewport(deps, P, { x: 0, y: 0, zoom: 1 });
    await setLens(deps, P, 'board');
    expect(recorded.length).toBe(before);
    await setLens(deps, P, 'outline');
    await bringToFront(deps, P, a.item.id);
    const state = await repository.load(P);
    expect(state.board?.lens).toBe('outline');
    expect(state.items.at(-1)?.id).toBe(itemIdFor(P, freeRef(a.card.id)));
  });

  it('records each write with the actor who made it — the AI as well as people', async () => {
    const ai: Actor = { kind: 'ai', userId: 'u-me', provider: 'anthropic', model: 'claude' };
    const { deps, recorded } = setup(ai);
    await addFreeCard(deps, P, { x: 0, y: 0, text: 'suggested' });
    expect(recorded.every((w) => w.actor.kind === 'ai')).toBe(true);
  });

  describe('groups', () => {
    it('a group is a named outline; renaming trims and an unchanged name writes nothing', async () => {
      const { deps, repository, recorded } = setup();
      const group = await addGroup(deps, P, { name: '  Methods ', bounds: { x: 0, y: 0, w: 400, h: 300 } });
      expect(group).toMatchObject({ name: 'Methods', visibility: 'shared', createdBy: userActor('u-me') });
      const before = recorded.length;
      await renameGroup(deps, P, group.id, 'Methods');
      expect(recorded).toHaveLength(before);
      await renameGroup(deps, P, group.id, 'Findings');
      expect((await repository.load(P)).groups.map((g) => g.name)).toEqual(['Findings']);
    });

    it('moving a group takes the given cards with it in one write; others stay', async () => {
      const { deps, repository } = setup();
      const inside = await addFreeCard(deps, P, { x: 20, y: 40 });
      const outside = await addFreeCard(deps, P, { x: 900, y: 0 });
      const group = await addGroup(deps, P, { bounds: { x: 0, y: 0, w: 400, h: 300 } });
      const state = await repository.load(P);
      const ids = itemsInside(group.bounds, state.items);
      expect(ids).toEqual([inside.item.id]);
      const revision = state.revision;
      await moveGroup(deps, P, group.id, { dx: 100, dy: 50 }, ids);
      const after = await repository.load(P);
      expect(after.revision).toBe(revision + 1);
      expect(after.groups[0]!.bounds).toEqual({ x: 100, y: 50, w: 400, h: 300 });
      expect(after.items.find((i) => i.id === inside.item.id)).toMatchObject({ x: 120, y: 90 });
      expect(after.items.find((i) => i.id === outside.item.id)).toMatchObject({ x: 900, y: 0 });
    });

    it('resizing changes only the outline; removing a group leaves its cards', async () => {
      const { deps, repository } = setup();
      const card = await addFreeCard(deps, P, { x: 20, y: 40 });
      const group = await addGroup(deps, P, { bounds: { x: 0, y: 0, w: 400, h: 300 } });
      await setGroupBounds(deps, P, group.id, { x: 0, y: 0, w: 600, h: 320 });
      expect((await repository.load(P)).groups[0]!.bounds).toEqual({ x: 0, y: 0, w: 600, h: 320 });
      await removeGroup(deps, P, group.id);
      const state = await repository.load(P);
      expect(state.groups).toHaveLength(0);
      expect(state.items.map((i) => i.id)).toEqual([card.item.id]);
    });

    it('a card belongs to the group its centre is in', () => {
      const item = (id: string, x: number, y: number) => ({ id, x, y, w: 100, h: 100 }) as Parameters<typeof itemsInside>[1][number];
      expect(itemsInside({ x: 0, y: 0, w: 200, h: 200 }, [item('a', 120, 120), item('b', 160, 0)])).toEqual(['a']);
    });
  });

  it('a written card becomes a point in its place; its lines move over to the point', async () => {
    const { deps, repository } = setup();
    const { card } = await addFreeCard(deps, P, { x: 40, y: 60, text: 'Naps help memory' });
    const { card: other } = await addFreeCard(deps, P, { x: 400, y: 60, text: 'Why?' });
    const point = knowledgeRef('c1', 'claim');
    await placeObject(deps, P, knowledgeRef('e1', 'evidence'), { x: 0, y: 300 });
    await connect(deps, P, { from: freeRef(card.id), to: freeRef(other.id) });
    await connect(deps, P, { from: knowledgeRef('e1', 'evidence'), to: freeRef(card.id) });

    const item = await replaceFreeCard(deps, P, { freeCardId: card.id, ref: point });
    expect(item).toMatchObject({ id: itemIdFor(P, point), x: 40, y: 60, w: 240, h: 120 });
    const state = await repository.load(P);
    expect(state.freeCards.map((c) => c.id)).toEqual([other.id]);
    expect(state.items.some((i) => i.id === itemIdFor(P, freeRef(card.id)))).toBe(false);
    expect(state.links.map((l) => [l.from.id, l.to.id])).toEqual([['c1', other.id], ['e1', 'c1']]);
  });
});
