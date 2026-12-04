/**
 * v0.6 W3 (ADR-005 §8): the real-time channel, with real sockets.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { EventEmitter } = require('events');
const WebSocket = require('ws');
const { attachCollabSocket } = require('../lib/collab-ws');

const USERS = { 'tok-own': 'u-own', 'tok-ed': 'u-ed', 'tok-view': 'u-view', 'tok-sup': 'u-sup', 'tok-out': 'u-out', 'tok-com': 'u-com' };
const ROLES = { 'u-own': 'owner', 'u-ed': 'editor', 'u-view': 'viewer', 'u-sup': 'supervisor', 'u-com': 'commenter' };

async function start(extra = {}) {
  const server = http.createServer();
  const events = new EventEmitter();
  let clock = 1_000_000;
  const roles = { ...ROLES };
  const hub = attachCollabSocket(server, {
    events,
    now: () => clock,
    verifyToken: async (t) => (USERS[t] ? { id: USERS[t], display_name: USERS[t].toUpperCase() } : null),
    lookupMembership: async (p, u) => (p === 'p1' && roles[u] ? { role: roles[u], display_name: u.toUpperCase() } : null),
    readHead: async () => ({ seq: 7, hash: 'abc' }),
    heartbeatMs: 60_000,
    ...extra,
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `ws://127.0.0.1:${server.address().port}/api/collab/ws`;
  const clients = [];

  async function connect(token, { subscribe = true } = {}) {
    const ws = new WebSocket(url);
    const inbox = [];
    const waiters = [];
    ws.on('message', (d) => {
      const msg = JSON.parse(d.toString());
      inbox.push(msg);
      for (const w of waiters.splice(0)) w();
    });
    await new Promise((r, j) => {
      ws.once('open', r);
      ws.once('error', j);
    });
    const c = {
      ws,
      inbox,
      send: (m) => ws.send(JSON.stringify(m)),
      /** The next message matching `pred` (already received or still to come). */
      async next(pred, ms = 1000) {
        const deadline = Date.now() + ms;
        for (;;) {
          const i = inbox.findIndex(pred);
          if (i >= 0) return inbox.splice(i, 1)[0];
          const left = deadline - Date.now();
          if (left <= 0) throw new Error(`no message matched; got ${JSON.stringify(inbox)}`);
          await new Promise((r) => {
            waiters.push(r);
            setTimeout(r, left);
          });
        }
      },
      /** True if nothing matching `pred` arrives within `ms`. */
      async none(pred, ms = 120) {
        await new Promise((r) => setTimeout(r, ms));
        return !inbox.some(pred);
      },
      closed: new Promise((r) => ws.once('close', (code) => r(code))),
    };
    clients.push(c);
    if (token) {
      c.send({ type: 'auth', token });
      await c.next((m) => m.type === 'auth-ok');
      if (subscribe) {
        c.send({ type: 'subscribe', containerId: 'p1' });
        await c.next((m) => m.type === 'subscribed' || m.type === 'error');
      }
    }
    return c;
  }

  return {
    hub,
    events,
    roles,
    connect,
    tick: (ms) => (clock += ms),
    async stop() {
      for (const c of clients) c.ws.terminate();
      await hub.close();
      await new Promise((r) => server.close(r));
    },
  };
}

test('ws: the first message must be auth; a bad token closes the socket', async () => {
  const s = await start();
  try {
    const a = await s.connect(null);
    a.send({ type: 'subscribe', containerId: 'p1' });
    assert.equal((await a.next((m) => m.type === 'error')).code, 'AUTH_REQUIRED');
    assert.equal(await a.closed, 4401);

    const b = await s.connect(null);
    b.send({ type: 'auth', token: 'nope' });
    assert.equal((await b.next((m) => m.type === 'error')).code, 'AUTH_FAILED');
    assert.equal(await b.closed, 4401);

    const c = await s.connect(null);
    c.send({ type: 'ping' });
    assert.equal((await c.next((m) => m.type === 'pong')).type, 'pong');
  } finally {
    await s.stop();
  }
});

test('ws: only members subscribe; they get the head and who else is here', async () => {
  const s = await start();
  try {
    const out = await s.connect('tok-out', { subscribe: false });
    out.send({ type: 'subscribe', containerId: 'p1' });
    assert.equal((await out.next((m) => m.type === 'error')).code, 'NOT_A_MEMBER');

    const own = await s.connect('tok-own');
    const ed = await s.connect('tok-ed', { subscribe: false });
    ed.send({ type: 'subscribe', containerId: 'p1' });
    const sub = await ed.next((m) => m.type === 'subscribed');
    assert.deepEqual(sub.head, { seq: 7, hash: 'abc' });
    assert.equal(sub.role, 'editor');
    assert.deepEqual(sub.presence.map((p) => p.userId), ['u-own']);
    const joined = await own.next((m) => m.type === 'presence');
    assert.deepEqual([joined.userId, joined.state, joined.displayName], ['u-ed', 'active', 'U-ED']);

    ed.send({ type: 'presence', containerId: 'p1', state: 'idle', viewing: { type: 'card', id: 'fc1' } });
    const seen = await own.next((m) => m.type === 'presence');
    assert.deepEqual([seen.state, seen.viewing], ['idle', { type: 'card', id: 'fc1' }]);

    ed.ws.close();
    const gone = await own.next((m) => m.type === 'presence' && m.state === 'gone');
    assert.equal(gone.userId, 'u-ed');
  } finally {
    await s.stop();
  }
});

test('ws: a commit sends head to every subscriber of that project', async () => {
  const s = await start();
  try {
    const own = await s.connect('tok-own');
    const view = await s.connect('tok-view');
    s.events.emit('head', { projectId: 'p1', head: { seq: 8, hash: 'def' } });
    s.events.emit('head', { projectId: 'p2', head: { seq: 1, hash: 'zzz' } });
    for (const c of [own, view]) {
      const h = await c.next((m) => m.type === 'head');
      assert.deepEqual(h, { type: 'head', containerId: 'p1', seq: 8, hash: 'def' });
    }
    assert.ok(await own.none((m) => m.type === 'head'));
  } finally {
    await s.stop();
  }
});

test('ws: typing reaches the others; viewers cannot type', async () => {
  const s = await start();
  try {
    const own = await s.connect('tok-own');
    const ed = await s.connect('tok-ed');
    const view = await s.connect('tok-view');
    ed.send({ type: 'typing', containerId: 'p1', conversationId: 'conv1' });
    const t = await own.next((m) => m.type === 'typing');
    assert.deepEqual([t.userId, t.conversationId], ['u-ed', 'conv1']);
    assert.ok(await ed.none((m) => m.type === 'typing'));
    view.send({ type: 'typing', containerId: 'p1', conversationId: 'conv1' });
    assert.equal((await view.next((m) => m.type === 'error')).code, 'FORBIDDEN');
  } finally {
    await s.stop();
  }
});

test('ws: one writer holds a text lock; others see who; it ends on release, expiry or disconnect', async () => {
  const s = await start();
  try {
    const own = await s.connect('tok-own');
    const ed = await s.connect('tok-ed');
    const sup = await s.connect('tok-sup');
    const resource = { type: 'board/free_card', id: 'fc1' };

    own.send({ type: 'lock-acquire', containerId: 'p1', resource });
    const held = await ed.next((m) => m.type === 'lock-state');
    assert.equal(held.holder, 'u-own');
    await own.next((m) => m.type === 'lock-state');

    ed.send({ type: 'lock-acquire', containerId: 'p1', resource });
    const denied = await ed.next((m) => m.type === 'lock-state');
    assert.deepEqual([denied.holder, denied.holderName], ['u-own', 'U-OWN']);

    sup.send({ type: 'lock-acquire', containerId: 'p1', resource: { type: 'board/free_card', id: 'fc2' } });
    assert.equal((await sup.next((m) => m.type === 'error')).code, 'FORBIDDEN');

    own.send({ type: 'lock-release', containerId: 'p1', resource });
    const freed = await ed.next((m) => m.type === 'lock-state');
    assert.equal(freed.holder, undefined);

    // Expiry: 30 s without a renew frees it for the next writer.
    ed.send({ type: 'lock-acquire', containerId: 'p1', resource });
    assert.equal((await own.next((m) => m.type === 'lock-state' && m.holder)).holder, 'u-ed');
    s.tick(31_000);
    own.send({ type: 'lock-acquire', containerId: 'p1', resource });
    const taken = await ed.next((m) => m.type === 'lock-state' && m.holder === 'u-own');
    assert.ok(Date.parse(taken.expiresAt) > 1_031_000);

    // A late joiner sees the lock.
    const view = await s.connect('tok-view', { subscribe: false });
    view.send({ type: 'subscribe', containerId: 'p1' });
    const sub = await view.next((m) => m.type === 'subscribed');
    assert.deepEqual(sub.locks.map((l) => l.holder), ['u-own']);

    // Disconnect releases it.
    own.ws.close();
    const after = await ed.next((m) => m.type === 'lock-state' && !m.holder);
    assert.deepEqual(after.resource, resource);
    assert.equal(s.hub._locks.size, 0);
  } finally {
    await s.stop();
  }
});

test('ws: a paragraph lock (W4) needs the right to change writing; a commenter may only lock board cards', async () => {
  const s = await start();
  try {
    const ed = await s.connect('tok-ed');
    const com = await s.connect('tok-com');
    const paragraph = { type: 'research/output_statement', id: 'ost_1' };
    com.send({ type: 'lock-acquire', containerId: 'p1', resource: paragraph });
    assert.equal((await com.next((m) => m.type === 'error')).code, 'FORBIDDEN');
    com.send({ type: 'lock-acquire', containerId: 'p1', resource: { type: 'board/free_card', id: 'fc9' } });
    assert.equal((await com.next((m) => m.type === 'lock-state' && m.holder)).holder, 'u-com');
    ed.send({ type: 'lock-acquire', containerId: 'p1', resource: paragraph });
    const held = await com.next((m) => m.type === 'lock-state' && m.resource.type === 'research/output_statement');
    assert.equal(held.holder, 'u-ed');
    // Demoted to commenter: the paragraph goes, nothing else does.
    s.roles['u-ed'] = 'commenter';
    s.events.emit('membership', { projectId: 'p1', userId: 'u-ed', role: 'commenter' });
    const freed = await com.next((m) => m.type === 'lock-state' && m.resource.id === 'ost_1' && !m.holder);
    assert.equal(freed.holder, undefined);
    assert.equal(s.hub._locks.size, 1);
  } finally {
    await s.stop();
  }
});

test('ws: cursors are passed on at most 10 a second', async () => {
  const s = await start();
  try {
    const own = await s.connect('tok-own');
    const ed = await s.connect('tok-ed');
    for (let i = 0; i < 25; i += 1) ed.send({ type: 'cursor', containerId: 'p1', boardId: 'b1', x: i, y: i });
    await own.next((m) => m.type === 'cursor' && m.x === 9);
    assert.ok(await own.none((m) => m.type === 'cursor' && m.x >= 10, 150));
    assert.equal(own.inbox.filter((m) => m.type === 'cursor').length, 9);
    s.tick(1000);
    ed.send({ type: 'cursor', containerId: 'p1', boardId: 'b1', x: 99.6, y: 1 });
    assert.equal((await own.next((m) => m.type === 'cursor' && m.x === 100)).y, 1);
  } finally {
    await s.stop();
  }
});

test('ws: a removed member is dropped at once; a member made viewer loses their locks', async () => {
  const s = await start();
  try {
    const own = await s.connect('tok-own');
    const ed = await s.connect('tok-ed');
    const resource = { type: 'board/free_card', id: 'fc1' };
    ed.send({ type: 'lock-acquire', containerId: 'p1', resource });
    await own.next((m) => m.type === 'lock-state' && m.holder === 'u-ed');

    s.roles['u-ed'] = 'viewer';
    s.events.emit('membership', { projectId: 'p1', userId: 'u-ed', role: 'viewer' });
    await own.next((m) => m.type === 'lock-state' && !m.holder);

    delete s.roles['u-ed'];
    s.events.emit('membership', { projectId: 'p1', userId: 'u-ed', role: null });
    assert.equal((await ed.next((m) => m.type === 'unsubscribed')).reason, 'removed');
    await own.next((m) => m.type === 'presence' && m.state === 'gone');
    s.events.emit('head', { projectId: 'p1', head: { seq: 9, hash: 'x' } });
    assert.ok(await ed.none((m) => m.type === 'head'));
  } finally {
    await s.stop();
  }
});

test('ws: bad messages get an error, not a crash', async () => {
  const s = await start();
  try {
    const own = await s.connect('tok-own');
    own.ws.send('not json');
    assert.equal((await own.next((m) => m.type === 'error')).code, 'BAD_MESSAGE');
    own.send({ type: 'typing', containerId: 'p2', conversationId: 'c' });
    assert.equal((await own.next((m) => m.type === 'error')).code, 'NOT_SUBSCRIBED');
    own.send({ type: 'lock-acquire', containerId: 'p1', resource: { type: 'x', id: 'y' } });
    assert.equal((await own.next((m) => m.type === 'error')).code, 'BAD_MESSAGE');
    own.send({ type: 'teleport', containerId: 'p1' });
    assert.equal((await own.next((m) => m.type === 'error')).code, 'UNKNOWN_TYPE');
    own.send({ type: 'ping' });
    await own.next((m) => m.type === 'pong');
  } finally {
    await s.stop();
  }
});
