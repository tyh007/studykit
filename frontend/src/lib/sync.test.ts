import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The device-sync loop talks to `/api/sync` through `syncApi`;
// the test swaps in a fake server and checks what cursor the
// client sends and keeps.
const api = vi.hoisted(() => ({
  registerDevice: vi.fn(),
  push: vi.fn(),
  pull: vi.fn(),
}));
vi.mock('./api', () => ({
  syncApi: api,
  getAuthToken: () => 'test-token',
}));

import { triggerSync, recordOperation } from './sync';
import { db } from './db';
import { useStore } from '../store/useStore';

const WS = 'ws-1';

beforeEach(async () => {
  localStorage.clear();
  await db.syncOperations.clear();
  useStore.setState({ workspace_id: WS, deviceId: 'dev-1' });
  api.registerDevice.mockResolvedValue({ device_id: 'dev-1', status: 'updated' });
  api.push.mockReset();
  api.pull.mockReset();
});

afterEach(() => {
  vi.clearAllMocks();
});

const remoteOp = (id: string) => ({
  id, workspace_id: WS, device_id: 'dev-2', sequence_number: 1, target_table: 'modules',
  target_id: `t-${id}`, operation_type: 'update', patch_json: {}, base_version: null,
  created_at: '2026-12-02T10:00:00.000Z', applied_at: '2026-12-02T10:00:00.000Z',
});

describe('lib/sync — pull cursor', () => {
  it('keeps pulling while the server says there is more, resuming from its cursor', async () => {
    api.pull
      .mockResolvedValueOnce({ workspace_id: WS, server_cursor: 's:2', has_more: true, operations: [remoteOp('a'), remoteOp('b')], conflicts: [] })
      .mockResolvedValueOnce({ workspace_id: WS, server_cursor: 's:3', has_more: false, operations: [remoteOp('c')], conflicts: [] });

    await triggerSync(WS);

    expect(api.pull.mock.calls.map((c) => c[1])).toEqual(['0', 's:2']);
    expect(localStorage.getItem(`studykit_sync_cursor:${WS}`)).toBe('s:3');
    expect((await db.syncOperations.toArray()).map((o) => o.id).sort()).toEqual(['a', 'b', 'c']);
  });

  it('a push never moves the pull cursor', async () => {
    localStorage.setItem(`studykit_sync_cursor:${WS}`, 's:4');
    await recordOperation('note_blocks', 'nb-1', 'update', { text: 'x' });
    // An older server still answered pushes with its newest number.
    api.push.mockResolvedValue({ applied: 1, conflicts: [], rejected: [], server_cursor: 's:99' });
    api.pull.mockResolvedValue({ workspace_id: WS, server_cursor: 's:5', has_more: false, operations: [remoteOp('d')], conflicts: [] });

    await triggerSync(WS);

    expect(api.push).toHaveBeenCalledTimes(1);
    expect(api.pull).toHaveBeenCalledWith(WS, 's:4');
    expect(localStorage.getItem(`studykit_sync_cursor:${WS}`)).toBe('s:5');
  });

  it('each workspace has its own cursor', async () => {
    localStorage.setItem('studykit_sync_cursor:ws-other', 's:40');
    api.pull.mockResolvedValue({ workspace_id: WS, server_cursor: 's:0', has_more: false, operations: [], conflicts: [] });

    await triggerSync(WS);

    expect(api.pull).toHaveBeenCalledWith(WS, '0');
  });

  it('a page that fails to apply is pulled again rather than skipped', async () => {
    localStorage.setItem(`studykit_sync_cursor:${WS}`, 's:1');
    api.pull.mockResolvedValueOnce({ workspace_id: WS, server_cursor: 's:2', has_more: false, operations: [remoteOp('e')], conflicts: [] });
    const add = vi.spyOn(db.syncOperations, 'add').mockRejectedValueOnce(new Error('disk full'));

    await triggerSync(WS);

    expect(localStorage.getItem(`studykit_sync_cursor:${WS}`)).toBe('s:1');
    add.mockRestore();
  });
});

describe('lib/sync — push outcome', () => {
  async function pending(): Promise<string[]> {
    const ops = await db.syncOperations.toArray();
    return ops.filter((o: any) => !o.applied_at && !o.sync_state).map((o) => o.patch_json.n).sort();
  }

  it('only ops the server accepted are marked pushed; the rest are kept with the reason', async () => {
    for (const n of ['ok', 'dup', 'conflict', 'bad', 'flaky', 'unanswered']) {
      await recordOperation('note_blocks', `nb-${n}`, 'update', { n });
    }
    const ops = await db.syncOperations.toArray();
    const id = (n: string) => ops.find((o) => o.patch_json.n === n)!.id;
    api.push.mockResolvedValue({
      applied: 2,
      conflicts: [{ operation_id: id('conflict'), server_version: 5, client_version: 3 }],
      rejected: [{ operation_id: id('bad'), error: 'invalid target_table' }],
      failed: [{ operation_id: id('flaky'), error: 'connection reset' }],
      results: [
        { operation_id: id('ok'), status: 'applied' },
        { operation_id: id('dup'), status: 'duplicate' },
        { operation_id: id('conflict'), status: 'conflict' },
        { operation_id: id('bad'), status: 'rejected' },
        { operation_id: id('flaky'), status: 'failed' },
      ],
    });
    api.pull.mockResolvedValue({ workspace_id: WS, server_cursor: 's:0', has_more: false, operations: [], conflicts: [] });

    await triggerSync(WS);

    const after = new Map((await db.syncOperations.toArray()).map((o: any) => [o.patch_json.n, o]));
    expect(after.get('ok').applied_at).toBeTruthy();
    expect(after.get('dup').applied_at).toBeTruthy();
    expect(after.get('conflict').applied_at).toBeUndefined();
    expect(after.get('conflict').sync_state).toBe('conflict');
    expect(after.get('conflict').sync_error).toMatch(/version 5/);
    expect(after.get('bad').applied_at).toBeUndefined();
    expect(after.get('bad')).toMatchObject({ sync_state: 'rejected', sync_error: 'invalid target_table' });
    // A server error or no answer at all: try again next round.
    expect(await pending()).toEqual(['flaky', 'unanswered']);
    expect(useStore.getState().syncStatus).toBe('error');

    // Next round only re-sends what is still pending.
    api.push.mockClear();
    await triggerSync(WS);
    const resent = api.push.mock.calls[0][0].operations.map((o: any) => o.patch_json.n).sort();
    expect(resent).toEqual(['flaky', 'unanswered']);
  });
});
