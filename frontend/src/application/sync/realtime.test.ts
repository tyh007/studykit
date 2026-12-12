import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CollabSocket, collabSocketUrl, type ServerMessage } from '../../lib/collabSocket';
import { RealtimeStore, TYPING_SHOWN_MS } from './realtimeStore';

class FakeSocket {
  static all: FakeSocket[] = [];
  readyState = 0;
  sent: Record<string, unknown>[] = [];
  onopen: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: ((ev: { code: number }) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  constructor(readonly url: string) {
    FakeSocket.all.push(this);
  }
  send(data: string) {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }
  close() {
    this.readyState = 3;
  }
  // server side
  accept() {
    this.readyState = 1;
    this.onopen?.({});
  }
  say(msg: ServerMessage) {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }
  drop(code = 1006) {
    this.readyState = 3;
    this.onclose?.({ code });
  }
}

describe('lib/collabSocket', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeSocket.all = [];
  });
  afterEach(() => vi.useRealTimers());

  it('builds the URL from the API base', () => {
    expect(collabSocketUrl('/api', { protocol: 'https:', host: 'app.example' })).toBe('wss://app.example/api/collab/ws');
    expect(collabSocketUrl('/api', { protocol: 'http:', host: 'localhost:5173' })).toBe('ws://localhost:5173/api/collab/ws');
    expect(collabSocketUrl('https://api.example/api', { protocol: 'http:', host: 'x' })).toBe('wss://api.example/api/collab/ws');
  });

  it('sends the token first, subscribes after auth, and again after reconnecting', () => {
    const reconnects: number[] = [];
    const s = new CollabSocket({ url: 'ws://x', token: () => 'tok', createSocket: (u) => new FakeSocket(u), onReconnect: () => reconnects.push(1), random: () => 0.5 });
    s.start();
    s.subscribe('p1'); // before auth: remembered, sent after
    const first = FakeSocket.all[0]!;
    first.accept();
    expect(first.sent).toEqual([{ type: 'auth', token: 'tok' }]);
    first.say({ type: 'auth-ok', userId: 'u1' });
    expect(first.sent.slice(1)).toEqual([{ type: 'subscribe', containerId: 'p1' }]);
    expect(s.state).toBe('open');

    s.typing('p1', { conversationId: 'c1' });
    expect(first.sent.at(-1)).toEqual({ type: 'typing', containerId: 'p1', conversationId: 'c1' });

    first.drop();
    expect(s.state).toBe('closed');
    s.typing('p1', { conversationId: 'c1' }); // dropped while down
    vi.advanceTimersByTime(1000);
    const second = FakeSocket.all[1]!;
    second.accept();
    second.say({ type: 'auth-ok', userId: 'u1' });
    expect(second.sent).toEqual([{ type: 'auth', token: 'tok' }, { type: 'subscribe', containerId: 'p1' }]);
    expect(reconnects).toHaveLength(2);
    s.stop();
  });

  it('waits longer after each failure, up to 30 s; a refused token stops it', () => {
    const s = new CollabSocket({ url: 'ws://x', token: () => 'tok', createSocket: (u) => new FakeSocket(u), random: () => 0.5 });
    s.start();
    for (const wait of [1000, 2000, 4000, 8000, 16000, 30000, 30000]) {
      FakeSocket.all.at(-1)!.drop();
      const before = FakeSocket.all.length;
      vi.advanceTimersByTime(wait - 1);
      expect(FakeSocket.all.length).toBe(before);
      vi.advanceTimersByTime(1);
      expect(FakeSocket.all.length).toBe(before + 1);
    }
    FakeSocket.all.at(-1)!.drop(4401);
    vi.advanceTimersByTime(60_000);
    expect(s.state).toBe('closed');
    const count = FakeSocket.all.length;
    vi.advanceTimersByTime(60_000);
    expect(FakeSocket.all.length).toBe(count);
  });

  it('pings while open', () => {
    const s = new CollabSocket({ url: 'ws://x', token: () => 'tok', createSocket: (u) => new FakeSocket(u), heartbeatMs: 1000 });
    s.start();
    const f = FakeSocket.all[0]!;
    f.accept();
    f.say({ type: 'auth-ok', userId: 'u1' });
    vi.advanceTimersByTime(2000);
    expect(f.sent.filter((m) => m.type === 'ping')).toHaveLength(2);
    s.stop();
  });
});

describe('application/sync/realtimeStore', () => {
  it('tracks who is here, without oneself', () => {
    const store = new RealtimeStore(() => 0);
    store.setSelf('me');
    store.apply({ type: 'subscribed', containerId: 'p1', role: 'editor', head: null, presence: [{ userId: 'a', displayName: 'A', state: 'active' }, { userId: 'me', displayName: 'Me', state: 'active' }], locks: [] });
    store.apply({ type: 'presence', containerId: 'p1', userId: 'b', displayName: 'B', state: 'idle' });
    expect(store.room('p1').people.map((p) => p.userId)).toEqual(['a', 'b']);
    store.apply({ type: 'presence', containerId: 'p1', userId: 'a', displayName: 'A', state: 'gone' });
    expect(store.room('p1').people.map((p) => p.userId)).toEqual(['b']);
    expect(store.room('p1').live).toBe(true);
    store.offline();
    expect(store.room('p1')).toMatchObject({ live: false, people: [] });
  });

  it('shows typing for a few seconds after the last message', () => {
    let t = 0;
    const store = new RealtimeStore(() => t);
    store.apply({ type: 'typing', containerId: 'p1', userId: 'a', displayName: 'A', conversationId: 'c1' });
    expect(store.room('p1').typing.map((x) => x.displayName)).toEqual(['A']);
    t = TYPING_SHOWN_MS + 1;
    expect(store.room('p1').typing).toEqual([]);
  });

  it('keeps where the others point, by name, and drops them when they leave', () => {
    const store = new RealtimeStore(() => 5);
    store.setSelf('me');
    const calls: number[] = [];
    store.subscribeCursors(() => calls.push(1));
    store.apply({ type: 'subscribed', containerId: 'p1', role: 'editor', head: null, presence: [{ userId: 'a', displayName: 'Ana', state: 'active' }], locks: [] });
    store.apply({ type: 'cursor', containerId: 'p1', userId: 'a', boardId: 'b1', x: 10, y: 20 });
    store.apply({ type: 'cursor', containerId: 'p1', userId: 'me', boardId: 'b1', x: 1, y: 1 });
    expect(store.cursors('p1')).toEqual([{ userId: 'a', displayName: 'Ana', boardId: 'b1', x: 10, y: 20, at: 5 }]);
    expect(calls.length).toBe(1);
    store.apply({ type: 'presence', containerId: 'p1', userId: 'a', displayName: 'Ana', state: 'gone' });
    expect(store.cursors('p1')).toEqual([]);
    store.apply({ type: 'cursor', containerId: 'p1', userId: 'a', boardId: 'b1', x: 3, y: 4 });
    store.offline();
    expect(store.cursors('p1')).toEqual([]);
  });

  it('knows who holds which text, and when it is free again', () => {
    const store = new RealtimeStore();
    const resource = { type: 'board/free_card', id: 'fc1' };
    store.apply({ type: 'lock-state', containerId: 'p1', resource, holder: 'a', holderName: 'A', expiresAt: 'x' });
    expect(store.room('p1').locks.map((l) => l.holderName)).toEqual(['A']);
    store.apply({ type: 'lock-state', containerId: 'p1', resource });
    expect(store.room('p1').locks).toEqual([]);
  });

  it('returns the same view until something changes (for React)', () => {
    const store = new RealtimeStore(() => 0);
    const calls: number[] = [];
    store.subscribe(() => calls.push(1));
    const v1 = store.room('p1');
    store.apply({ type: 'presence', containerId: 'p1', userId: 'a', displayName: 'A', state: 'active' });
    const v2 = store.room('p1');
    expect(v2).not.toBe(v1);
    expect(store.room('p1')).toBe(v2);
    expect(calls).toHaveLength(1);
  });
});
