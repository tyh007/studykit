import { describe, expect, it } from 'vitest';
import { createBoardRepository, createInMemoryBoardRecordStore } from '../../repositories/boardRepository';
import { projectContainer } from '../../domain/workspace';
import { userActor, type Actor } from '../../domain/entityMeta';
import { freeRef } from '../../domain/canvas';
import { readText } from '../../domain/text';
import {
  addFreeCard,
  bringToFront,
  connect,
  editFreeCardText,
  moveItems,
  removeItems,
  type BoardDeps,
} from './boardUseCases';
import { BoardHistory, boardHistoryFor } from './boardHistory';
import { runBoardCommands } from './boardCommands';

const P = projectContainer(null, 'p1');
const me = userActor('u-me');
const ai: Actor = { kind: 'ai', userId: 'u-me', provider: 'cloud', model: 'm' };

function setup(clock = { t: 0 }) {
  const repository = createBoardRepository(createInMemoryBoardRecordStore());
  let n = 0;
  const plain: BoardDeps = { repository, actor: me, newId: (prefix) => `${prefix}_${++n}` };
  const history = new BoardHistory(50, () => clock.t);
  const deps = history.wrap(plain);
  return { repository, plain, history, deps, clock };
}

describe('board history', () => {
  it('a new card and the words typed into it go back as one step', async () => {
    const { repository, plain, history, deps } = setup();
    const { card } = await addFreeCard(deps, P, { x: 0, y: 0 });
    await editFreeCardText(deps, P, card.id, 'Naps');
    await editFreeCardText(deps, P, card.id, 'Naps help');
    expect(history.size).toBe(1);

    await history.undoLast(plain);
    const state = await repository.load(P);
    expect(state.items).toHaveLength(0);
    expect(state.freeCards).toHaveLength(0);
    expect(history.size).toBe(0);
  });

  it('typing into an older card is its own step, and goes back to the old words', async () => {
    const { repository, plain, history, deps, clock } = setup();
    const { card } = await addFreeCard(deps, P, { x: 0, y: 0, text: 'Naps' });
    clock.t += 10 * 60_000;
    await editFreeCardText(deps, P, card.id, 'Naps help');
    expect(history.size).toBe(2);
    await history.undoLast(plain);
    expect(readText((await repository.load(P)).freeCards[0]!.text)).toBe('Naps');
  });

  it('takes a move back; bringing a card to the front is not a step', async () => {
    const { repository, plain, history, deps } = setup();
    const { item } = await addFreeCard(deps, P, { x: 0, y: 0, text: 'A' });
    await addFreeCard(deps, P, { x: 300, y: 0, text: 'B' });
    await moveItems(deps, P, [{ itemId: item.id, x: 50, y: 60 }]);
    await bringToFront(deps, P, item.id);
    expect(history.size).toBe(3);
    await history.undoLast(plain);
    const back = (await repository.load(P)).items.find((i) => i.id === item.id)!;
    expect([back.x, back.y]).toEqual([0, 0]);
  });

  it('puts deleted cards back with their text and their lines', async () => {
    const { repository, plain, history, deps } = setup();
    const a = await addFreeCard(deps, P, { x: 0, y: 0, text: 'A' });
    const b = await addFreeCard(deps, P, { x: 300, y: 0, text: 'B' });
    await connect(deps, P, { from: freeRef(a.card.id), to: freeRef(b.card.id) });
    await removeItems(deps, P, [a.item.id, b.item.id]);
    expect((await repository.load(P)).links).toHaveLength(0);

    await history.undoLast(plain);
    const state = await repository.load(P);
    expect(state.items).toHaveLength(2);
    expect(state.freeCards.map((c) => readText(c.text)).sort()).toEqual(['A', 'B']);
    expect(state.links).toHaveLength(1);
  });

  it('leaves alone what someone changed after the step, and says how much', async () => {
    const { repository, plain, history, deps } = setup();
    const { item } = await addFreeCard(deps, P, { x: 0, y: 0, text: 'A' });
    await moveItems(deps, P, [{ itemId: item.id, x: 100, y: 0 }]);
    // Another member moves it again (not through this page's history).
    await moveItems({ ...plain, actor: userActor('u-other') }, P, [{ itemId: item.id, x: 500, y: 500 }]);

    const out = await history.undoLast(plain);
    expect(out?.skipped).toBe(1);
    const now = (await repository.load(P)).items[0]!;
    expect([now.x, now.y]).toEqual([500, 500]);
  });

  it('a card made and taken away again leaves no step', async () => {
    const { history, deps } = setup();
    const { item } = await addFreeCard(deps, P, { x: 0, y: 0 });
    await removeItems(deps, P, [item.id]);
    expect(history.size).toBe(0);
  });

  it('a run is one step; the actor is kept', async () => {
    const { repository, plain, history } = setup();
    const run = history.begin({ ...plain, actor: ai }, P, 'tidy');
    await addFreeCard(run.deps, P, { x: 0, y: 0, text: 'A' });
    await addFreeCard(run.deps, P, { x: 300, y: 0, text: 'B' });
    const id = run.end();
    expect(id).not.toBeNull();
    expect(history.list()).toHaveLength(1);
    expect(history.list()[0]!.actor).toEqual(ai);
    expect(history.list()[0]!.label).toBe('tidy');
    expect((await repository.load(P)).freeCards[0]!.createdBy).toEqual(ai);

    await history.undoLast(plain);
    expect((await repository.load(P)).items).toHaveLength(0);
  });

  it('an empty run adds nothing', () => {
    const { plain, history } = setup();
    expect(history.begin(plain, P).end()).toBeNull();
    expect(history.size).toBe(0);
  });

  it('extra steps run their own undo; a removed step is not undone', async () => {
    const { plain, history } = setup();
    const calls: string[] = [];
    history.pushExtra(P, me, async () => calls.push('first'));
    const second = history.pushExtra(P, me, async () => calls.push('second'));
    history.remove(second);
    await history.undoLast(plain);
    expect(calls).toEqual(['first']);
    expect(await history.undoLast(plain)).toBeNull();
  });

  it('keeps at most the limit', async () => {
    const repository = createBoardRepository(createInMemoryBoardRecordStore());
    const history = new BoardHistory(3);
    const deps = history.wrap({ repository, actor: me });
    for (let i = 0; i < 5; i++) await addFreeCard(deps, P, { x: i * 300, y: 0, text: `${i}` });
    expect(history.size).toBe(3);
  });

  it('writes from another member (sync) are not steps', async () => {
    const { history, deps } = setup();
    await deps.repository.transact(P, () => undefined, { origin: 'remote' });
    expect(history.size).toBe(0);
  });

  it('one history per board and storage', () => {
    const r1 = createBoardRepository(createInMemoryBoardRecordStore());
    const r2 = createBoardRepository(createInMemoryBoardRecordStore());
    expect(boardHistoryFor(r1, P)).toBe(boardHistoryFor(r1, projectContainer(null, 'p1')));
    expect(boardHistoryFor(r1, P)).not.toBe(boardHistoryFor(r1, projectContainer(null, 'p2')));
    expect(boardHistoryFor(r1, P)).not.toBe(boardHistoryFor(r2, P));
  });
});

describe('board commands', () => {
  it('runs a task as one step under the AI, and takes it all back', async () => {
    const { repository, plain, history } = setup();
    const aiDeps = { ...plain, actor: ai };
    const out = await runBoardCommands(
      history,
      aiDeps,
      P,
      [
        { op: 'add_card', x: 0, y: 0, text: 'Sleep' },
        { op: 'add_card', x: 300, y: 0, text: 'Memory' },
        { op: 'add_group', bounds: { x: -20, y: -20, w: 600, h: 200 }, name: 'Sleep and memory' },
      ],
      'group the cards',
    );
    expect(out.error).toBeUndefined();
    expect(out.results.map((r) => r.op)).toEqual(['add_card', 'add_card', 'add_group']);
    let state = await repository.load(P);
    expect(state.items).toHaveLength(2);
    expect(state.groups[0]!.name).toBe('Sleep and memory');
    expect(history.size).toBe(1);

    await history.undoStep(out.stepId!, plain);
    state = await repository.load(P);
    expect(state.items).toHaveLength(0);
    expect(state.groups).toHaveLength(0);
  });

  it('connects cards made earlier in the same task, and moves a group with its cards', async () => {
    const { repository, plain, history } = setup();
    const first = await runBoardCommands(history, plain, P, [
      { op: 'add_card', x: 0, y: 0, text: 'A' },
      { op: 'add_card', x: 300, y: 0, text: 'B' },
      { op: 'add_group', bounds: { x: -20, y: -20, w: 600, h: 200 } },
    ]);
    const [a, b, g] = first.results as unknown as [{ cardId: string }, { cardId: string }, { groupId: string }];
    await runBoardCommands(history, plain, P, [
      { op: 'connect', from: freeRef(a.cardId), to: freeRef(b.cardId) },
      { op: 'move_group', groupId: g.groupId, dx: 100, dy: 50 },
    ]);
    const state = await repository.load(P);
    expect(state.links).toHaveLength(1);
    expect(state.items.map((i) => [i.x, i.y])).toEqual([[100, 50], [400, 50]]);
  });

  it('stops at a failing command; what was done stays and can be undone', async () => {
    const { repository, plain, history } = setup();
    const out = await runBoardCommands(history, plain, P, [
      { op: 'add_card', x: 0, y: 0, text: 'A' },
      { op: 'edit_text', cardId: 'missing', text: 'x' },
      { op: 'add_card', x: 300, y: 0, text: 'never' },
    ]);
    expect(out.error?.index).toBe(1);
    expect((await repository.load(P)).items).toHaveLength(1);
    await history.undoStep(out.stepId!, plain);
    expect((await repository.load(P)).items).toHaveLength(0);
  });
});
