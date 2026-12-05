/**
 * W7: personal memory and skills follow the account — two devices, one
 * private shelf on the server.
 */

import { describe, expect, it } from 'vitest';
import type { BoardDeps } from '../../application/board/boardUseCases';
import { confirmMemory, proposeMemory, saveSkill } from '../../application/conversation/conversationUseCases';
import { personalContainer, userActor } from '../../domain/entityMeta';
import { readText } from '../../domain/text';
import { createBoardRepository, createInMemoryBoardRecordStore } from '../../repositories/boardRepository';
import { syncPersonalShelf, type ShelfApi, type ShelfItem, type ShelfStateStore, type ShelfSyncState } from './personalShelfSync';

const ME = personalContainer(null, 'u-me');

/** The server: later updatedAt wins, removals kept, a sequence for cursors. */
function fakeServer() {
  const rows = new Map<string, ShelfItem & { seq: number }>();
  let seq = 0;
  const api: ShelfApi = {
    async pull(since) {
      const items = [...rows.values()].filter((r) => r.seq > since).sort((a, b) => a.seq - b.seq);
      return {
        items: items.map(({ seq: _s, ...r }) => r),
        cursor: items.length ? items[items.length - 1]!.seq : since,
        more: false,
      };
    },
    async push(items) {
      const kept: string[] = [];
      const stale: string[] = [];
      for (const item of items) {
        const k = `${item.type}:${item.id}`;
        const before = rows.get(k);
        if (before && before.updatedAt > item.updatedAt) {
          stale.push(item.id);
          continue;
        }
        rows.set(k, { ...structuredClone(item), deleted: item.value === null, seq: ++seq });
        kept.push(item.id);
      }
      return { kept, stale };
    },
  };
  return { api, rows };
}

function device(api: ShelfApi, name: string) {
  const repository = createBoardRepository(createInMemoryBoardRecordStore());
  let n = 0;
  let clock = 0;
  const deps: BoardDeps = { repository, actor: userActor('u-me'), newId: (prefix) => `${prefix}_${name}${++n}` };
  let state: ShelfSyncState = { cursor: 0, base: {} };
  const store: ShelfStateStore = { read: () => structuredClone(state), write: (s) => void (state = structuredClone(s)) };
  const sync = () => syncPersonalShelf({ repository, container: ME, api, store, now: () => new Date(Date.UTC(2030, 0, 1, 0, 0, ++clock)).toISOString() });
  return { repository, deps, sync };
}

describe('personal shelf follows the account (W7)', () => {
  it('what I keep on one device appears on the other, and stays private to the personal container', async () => {
    const { api, rows } = fakeServer();
    const laptop = device(api, 'a');
    const desktop = device(api, 'b');
    const m = await proposeMemory(laptop.deps, ME, { content: 'Explain terms simply', layer: 'personal', sources: [{ type: 'message', id: 'x' }] });
    await confirmMemory(laptop.deps, ME, m.id);
    await saveSkill(laptop.deps, ME, { name: 'Sample check', summary: '', instructions: 'Ask about n.', origin: 'own' });

    expect(await laptop.sync()).toEqual({ pulled: 0, pushed: 2 });
    expect([...rows.values()].every((r) => r.value?.container.kind === 'personal')).toBe(true);

    expect(await desktop.sync()).toEqual({ pulled: 2, pushed: 0 });
    const there = await desktop.repository.load(ME);
    expect(there.memories.map((x) => readText(x.content))).toEqual(['Explain terms simply']);
    expect(there.memories[0]!.status).toBe('active');
    expect(there.skills.map((s) => s.name)).toEqual(['Sample check']);

    // Nothing more to do on either side.
    expect(await laptop.sync()).toEqual({ pulled: 0, pushed: 0 });
    expect(await desktop.sync()).toEqual({ pulled: 0, pushed: 0 });
  });

  it('a removal on one device removes it on the other', async () => {
    const { api } = fakeServer();
    const a = device(api, 'a');
    const b = device(api, 'b');
    const m = await proposeMemory(a.deps, ME, { content: 'Short answers', layer: 'personal', sources: [{ type: 'message', id: 'x' }] });
    await a.sync();
    await b.sync();
    await b.repository.transact(ME, (tx) => tx.remove('memory', m.id, userActor('u-me')));
    expect(await b.sync()).toEqual({ pulled: 0, pushed: 1 });
    expect(await a.sync()).toEqual({ pulled: 1, pushed: 0 });
    expect((await a.repository.load(ME)).memories).toEqual([]);
    // And it does not come back.
    expect(await b.sync()).toEqual({ pulled: 0, pushed: 0 });
    expect((await b.repository.load(ME)).memories).toEqual([]);
  });

  it('the later edit wins when both devices changed the same memory', async () => {
    const { api } = fakeServer();
    const a = device(api, 'a');
    const b = device(api, 'b');
    const m = await proposeMemory(a.deps, ME, { content: 'v1', layer: 'personal', sources: [{ type: 'message', id: 'x' }] });
    await a.sync();
    await b.sync();
    const edit = (d: typeof a, text: string, at: string) =>
      d.repository.transact(ME, (tx) => {
        const cur = tx.get('memory', m.id)!;
        tx.save('memory', { ...cur, content: { ...cur.content, text } as typeof cur.content, updatedAt: at });
      });
    await edit(a, 'from laptop', '2031-01-01T00:00:00.000Z');
    await edit(b, 'from desktop, later', '2031-01-02T00:00:00.000Z');
    await b.sync();
    await a.sync(); // pulls the later one, its own older edit is not pushed over it
    await b.sync();
    for (const d of [a, b]) expect(readText((await d.repository.load(ME)).memories[0]!.content)).toBe('from desktop, later');
  });
});
