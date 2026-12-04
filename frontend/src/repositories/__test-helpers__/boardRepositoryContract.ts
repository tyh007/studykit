/**
 * The board repository contract, run against every storage adapter
 * (in memory, IndexedDB, desktop SQLite). Each adapter's test file calls
 * `describeBoardRepositoryContract` with a factory for a fresh store.
 */

import { describe, expect, it } from 'vitest';
import { boardIdFor, itemIdFor, type Board, type BoardItem, type BoardLink, type FreeCard } from '../../domain/board';
import { freeRef, knowledgeRef } from '../../domain/canvas';
import {
  containerKey,
  newEntityMeta,
  personalContainer,
  touchMeta,
  userActor,
  type EntityContainer,
} from '../../domain/entityMeta';
import { plainText, readText } from '../../domain/text';
import { projectContainer } from '../../domain/workspace';
import { BoardWriteError, type BoardRecordStore, type RecordedWrite, type RejectedBoardRecord } from '../board';
import { createBoardRepository } from '../boardRepository';

export interface ContractStore {
  readonly store: BoardRecordStore;
  /** Make the next write fail at the storage layer. */
  failNextWrite(): void;
  /** Store a raw record bypassing every check. */
  seedRaw(containerKey: string, type: string, id: string, value: unknown): Promise<void>;
}

const P = projectContainer(null, 'proj-1');
const OTHER = projectContainer(null, 'proj-2');
const ME = userActor('u-me');
const AT = '2026-12-02T10:00:00.000Z';

function board(container: EntityContainer = P): Board {
  return { ...newEntityMeta({ id: boardIdFor(container), container, actor: ME, now: AT }), viewport: { x: 0, y: 0, zoom: 1 }, lens: 'board', regions: [] };
}

function freeCard(id: string, text = id, container: EntityContainer = P): FreeCard {
  return { ...newEntityMeta({ id, container, actor: ME, now: AT }), text: plainText(text), hintRole: 'free' };
}

function itemFor(ref: ReturnType<typeof freeRef>, x = 0, container: EntityContainer = P): BoardItem {
  return {
    ...newEntityMeta({ id: itemIdFor(container, ref), container, actor: ME, now: AT }),
    ref, x, y: 0, w: 200, h: 100, z: 1, collapsed: false, excerptsDocked: true,
  };
}

export function describeBoardRepositoryContract(name: string, makeStore: () => Promise<ContractStore> | ContractStore): void {
  describe(`board repository contract — ${name}`, () => {
    async function setup(options: { recorded?: RecordedWrite[]; rejected?: RejectedBoardRecord[] } = {}) {
      const s = await makeStore();
      const repo = createBoardRepository(s.store, {
        recorder: { recordWrite: (w) => options.recorded?.push(w) },
        onRejectedRecord: (r) => options.rejected?.push(r),
      });
      return { s, repo };
    }

    it('an empty container has no board and no cards', async () => {
      const { repo } = await setup();
      const state = await repo.load(P);
      expect(state.board).toBeNull();
      expect(state.items).toEqual([]);
      expect(state.revision).toBe(0);
    });

    it('stores a free card with its card on the board, and a fresh repository reads them back', async () => {
      const { s, repo } = await setup();
      await repo.transact(P, (tx) => {
        tx.save('board', board());
        tx.save('free_card', freeCard('fc1', 'first thought'));
        tx.save('item', itemFor(freeRef('fc1'), 40));
      });
      const again = createBoardRepository(s.store);
      const state = await again.load(P);
      expect(state.board?.id).toBe(boardIdFor(P));
      expect(state.items.map((i) => i.x)).toEqual([40]);
      expect(readText(state.freeCards[0]!.text)).toBe('first thought');
    });

    it('keeps containers apart', async () => {
      const { repo } = await setup();
      await repo.transact(P, (tx) => {
        tx.save('free_card', freeCard('fc1'));
        tx.save('item', itemFor(freeRef('fc1')));
      });
      expect((await repo.load(OTHER)).items).toEqual([]);
      await expect(repo.transact(P, (tx) => tx.save('free_card', freeCard('fc2', 'x', OTHER)))).rejects.toThrow(/another container/);
    });

    it('a failed check writes nothing', async () => {
      const recorded: RecordedWrite[] = [];
      const { repo } = await setup({ recorded });
      // A free card without its card on the board breaks a whole-board rule.
      await expect(repo.transact(P, (tx) => tx.save('free_card', freeCard('fc1')))).rejects.toBeInstanceOf(BoardWriteError);
      const state = await repo.load(P);
      expect(state.freeCards).toEqual([]);
      expect(state.revision).toBe(0);
      expect(recorded).toEqual([]);
    });

    it('a failed store write changes nothing in memory either', async () => {
      const recorded: RecordedWrite[] = [];
      const { s, repo } = await setup({ recorded });
      s.failNextWrite();
      await expect(repo.transact(P, (tx) => tx.save('board', board()))).rejects.toThrow();
      expect((await repo.load(P)).board).toBeNull();
      expect(recorded).toEqual([]);
      // And the next write works.
      await repo.transact(P, (tx) => tx.save('board', board()));
      expect((await repo.load(P)).board).not.toBeNull();
    });

    it('an exception inside the transaction writes nothing', async () => {
      const { repo } = await setup();
      await expect(repo.transact(P, (tx) => {
        tx.save('board', board());
        throw new Error('changed my mind');
      })).rejects.toThrow('changed my mind');
      expect((await repo.load(P)).board).toBeNull();
    });

    it('rejects changing who created a record, when, or where it lives', async () => {
      const { repo } = await setup();
      await repo.transact(P, (tx) => tx.save('board', board()));
      const b = (await repo.load(P)).board!;
      await expect(repo.transact(P, (tx) => tx.save('board', { ...b, createdBy: userActor('u-else') }))).rejects.toThrow(/createdBy cannot change/);
      await expect(repo.transact(P, (tx) => tx.save('board', { ...b, createdAt: '2020-01-01T00:00:00.000Z' }))).rejects.toThrow(/createdAt cannot change/);
    });

    it('rejects a public record in a personal container', async () => {
      const mine = personalContainer(null, 'personal-u-me');
      const { repo } = await setup();
      await expect(repo.transact(mine, (tx) => tx.save('board', { ...board(mine), visibility: 'shared' }))).rejects.toThrow(/personal container is private/);
    });

    it('a link needs both its cards on the board, and removing a card without its links is refused', async () => {
      const { repo } = await setup();
      const link: BoardLink = {
        ...newEntityMeta({ id: 'bl1', container: P, actor: ME, now: AT }),
        from: freeRef('a'), to: freeRef('b'), style: 'line',
      };
      await expect(repo.transact(P, (tx) => tx.save('link', link))).rejects.toThrow(/not on the board/);
      await repo.transact(P, (tx) => {
        for (const id of ['a', 'b']) {
          tx.save('free_card', freeCard(id));
          tx.save('item', itemFor(freeRef(id)));
        }
        tx.save('link', link);
      });
      await expect(repo.transact(P, (tx) => {
        tx.remove('item', itemIdFor(P, freeRef('a')), ME);
        tx.remove('free_card', 'a', ME);
      })).rejects.toThrow(/link bl1 points at free:a/);
    });

    it('an object can be on a board only once', async () => {
      const { repo } = await setup();
      const ref = knowledgeRef('claim-1', 'claim');
      const item: BoardItem = { ...itemFor(freeRef('x')), ref, id: itemIdFor(P, ref) };
      await repo.transact(P, (tx) => tx.save('item', item));
      await expect(repo.transact(P, (tx) => tx.save('item', { ...item, id: 'another-id' }))).rejects.toThrow(/twice|must have id/);
    });

    it('a snapshot cannot be edited after it is taken', async () => {
      const { repo } = await setup();
      const snap = {
        ...newEntityMeta({ id: 'snap1', container: P, actor: ME, now: AT }),
        takenAt: AT, label: 'Week 3 meeting', items: [], decisionIds: [], headSeq: null,
      };
      await repo.transact(P, (tx) => tx.save('snapshot', snap));
      await expect(repo.transact(P, (tx) => tx.save('snapshot', { ...snap, label: 'edited' }))).rejects.toThrow(/cannot be changed/);
    });

    it('records every stored write, once, after it is stored — and skips writes that change nothing', async () => {
      const recorded: RecordedWrite[] = [];
      const { repo } = await setup({ recorded });
      await repo.transact(P, (tx) => {
        tx.save('free_card', freeCard('fc1'));
        tx.save('item', itemFor(freeRef('fc1')));
      });
      await repo.transact(P, (tx) => tx.save('free_card', freeCard('fc1'))); // identical
      const card = (await repo.load(P)).freeCards[0]!;
      const someone = userActor('u-other');
      await repo.transact(P, (tx) => tx.save('free_card', { ...touchMeta(card, someone, AT), text: plainText('edited') }));
      await repo.transact(P, (tx) => {
        tx.remove('item', itemIdFor(P, freeRef('fc1')), someone);
        tx.remove('free_card', 'fc1', someone);
        tx.remove('link', 'never-existed', someone);
      });
      expect(recorded.map((w) => `${w.op} ${w.type} ${w.actor.userId}`)).toEqual([
        'save free_card u-me',
        'save item u-me',
        'save free_card u-other',
        'remove free_card u-other',
        'remove item u-other',
      ]);
      expect((await repo.load(P)).revision).toBe(3);
    });

    it('tells subscribers after each commit, and not after a rejected one', async () => {
      const { repo } = await setup();
      const seen: number[] = [];
      const off = repo.subscribe(P, (state) => seen.push(state.revision));
      await repo.transact(P, (tx) => tx.save('board', board()));
      await expect(repo.transact(P, (tx) => tx.save('free_card', freeCard('orphan')))).rejects.toThrow();
      off();
      await repo.transact(P, (tx) => tx.save('board', { ...board(), lens: 'outline' }));
      expect(seen).toEqual([1]);
    });

    it('runs transactions on one board one after another', async () => {
      const { repo } = await setup();
      await repo.transact(P, (tx) => tx.save('board', board()));
      // Two concurrent read-modify-write transactions: neither may lose the other's change.
      const bump = (field: 'x' | 'y') => repo.transact(P, async (tx) => {
        const b = tx.get('board', boardIdFor(P))!;
        await new Promise((r) => setTimeout(r, 5));
        tx.save('board', { ...b, viewport: { ...b.viewport, [field]: b.viewport[field] + 10 } });
      });
      await Promise.all([bump('x'), bump('y')]);
      const vp = (await repo.load(P)).board!.viewport;
      expect([vp.x, vp.y]).toEqual([10, 10]);
    });

    it('keeps a damaged stored record off the board, reports it, and still loads the rest', async () => {
      const rejected: RejectedBoardRecord[] = [];
      const { s, repo } = await setup({ rejected });
      await repo.transact(P, (tx) => tx.save('board', board()));
      await s.seedRaw(containerKey(P), 'item', 'broken', { id: 'broken', container: P, x: 'left' });
      const fresh = createBoardRepository(s.store, { onRejectedRecord: (r) => rejected.push(r) });
      const state = await fresh.load(P);
      expect(state.board).not.toBeNull();
      expect(state.items).toEqual([]);
      expect(rejected.map((r) => r.id)).toEqual(['broken']);
    });
  });
}
