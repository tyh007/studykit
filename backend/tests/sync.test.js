/**
 * StudyKit — `backend/tests/sync.test.js`
 *
 * The personal device-sync routes (`/api/sync`). Each
 * user's devices push their own changes and pull
 * everyone else's in the order the server received
 * them. The device's own `sequence_number` is only a
 * per-device counter; it is never the pull cursor.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const express = require('express');
const { makeMockDb } = require('./mockDb');

function harness() {
  const mockDb = makeMockDb();
  const dbPath = require.resolve('../db');
  require.cache[dbPath] = { exports: mockDb, loaded: true, id: dbPath, filename: dbPath };
  const routePath = require.resolve('../routes/sync');
  delete require.cache[routePath];
  const router = require('../routes/sync');
  delete require.cache[routePath];

  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    const id = req.headers['x-test-user'];
    if (!id) return res.status(401).json({ error: 'unauthenticated' });
    req.user = { id };
    next();
  });
  app.use('/api/sync', router);

  const ws = {
    'u-a': mockDb.seedWorkspaceForUser('u-a'),
    'u-b': mockDb.seedWorkspaceForUser('u-b'),
  };
  for (const [dev, user] of [['dev-laptop', 'u-a'], ['dev-phone', 'u-a'], ['dev-tablet', 'u-a'], ['dev-b', 'u-b']]) {
    mockDb._tables.device_clients.set(dev, { id: dev, user_id: user, label: dev, last_seen_at: null });
  }
  return { app, mockDb, ws };
}

function call(app, method, path, user, body) {
  return new Promise((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const data = body === undefined ? '' : JSON.stringify(body);
      const req = http.request({
        host: '127.0.0.1', port: server.address().port, path, method,
        headers: {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(data),
          ...(user ? { 'x-test-user': user } : {}),
        },
      }, (res) => {
        let chunks = '';
        res.on('data', (c) => { chunks += c; });
        res.on('end', () => {
          server.close();
          let parsed = chunks;
          try { parsed = JSON.parse(chunks || '{}'); } catch { /* keep text */ }
          resolve({ status: res.statusCode, body: parsed });
        });
      });
      req.on('error', (err) => { server.close(); reject(err); });
      req.end(data);
    });
  });
}

const op = (id, seq, extra = {}) => ({
  id, sequence_number: seq, target_table: 'note_blocks', target_id: `t-${id}`,
  operation_type: 'update', patch_json: { id }, ...extra,
});

function push(app, ws, device, ops, user = 'u-a') {
  return call(app, 'POST', '/api/sync/push', user, { workspace_id: ws, device_id: device, operations: ops });
}
function pull(app, ws, since, user = 'u-a', limit) {
  const q = new URLSearchParams({ workspaceId: ws });
  if (since !== undefined) q.set('since', since);
  if (limit !== undefined) q.set('limit', String(limit));
  return call(app, 'GET', `/api/sync/pull?${q}`, user);
}

test('sync: an op made offline earlier but pushed later is still pulled', async () => {
  const { app, ws } = harness();
  // The laptop has been busy: its own counter is at 50.
  assert.equal((await push(app, ws['u-a'], 'dev-laptop', [op('op-laptop', 50)])).status, 200);
  const first = await pull(app, ws['u-a'], undefined);
  assert.deepEqual(first.body.operations.map((o) => o.id), ['op-laptop']);

  // The phone was offline; its counter is only at 3.
  await push(app, ws['u-a'], 'dev-phone', [op('op-phone', 3)]);
  const next = await pull(app, ws['u-a'], first.body.server_cursor);
  assert.deepEqual(next.body.operations.map((o) => o.id), ['op-phone']);
});

test('sync: the push response carries no pull cursor', async () => {
  // A cursor taken from a push would skip whatever other
  // devices pushed since this device last pulled.
  const { app, ws } = harness();
  await push(app, ws['u-a'], 'dev-phone', [op('op-phone', 1)]);
  const r = await push(app, ws['u-a'], 'dev-laptop', [op('op-laptop', 1)]);
  assert.equal(r.status, 200);
  assert.equal(r.body.applied, 1);
  assert.equal(r.body.server_cursor, undefined);
  const pulled = await pull(app, ws['u-a'], '0');
  assert.deepEqual(pulled.body.operations.map((o) => o.id), ['op-phone', 'op-laptop']);
});

test('sync: pulls page through everything; the cursor never jumps past unsent ops', async () => {
  const { app, ws } = harness();
  await push(app, ws['u-a'], 'dev-laptop', [op('o1', 1), op('o2', 2), op('o3', 3)]);
  const p1 = await pull(app, ws['u-a'], '0', 'u-a', 2);
  assert.deepEqual(p1.body.operations.map((o) => o.id), ['o1', 'o2']);
  assert.equal(p1.body.has_more, true);
  assert.equal(p1.body.server_cursor, 's:2');
  const p2 = await pull(app, ws['u-a'], p1.body.server_cursor, 'u-a', 2);
  assert.deepEqual(p2.body.operations.map((o) => o.id), ['o3']);
  assert.equal(p2.body.has_more, false);
  assert.equal(p2.body.server_cursor, 's:3');
  const p3 = await pull(app, ws['u-a'], p2.body.server_cursor);
  assert.deepEqual(p3.body.operations, []);
  assert.equal(p3.body.server_cursor, 's:3');
});

test('sync: numbering has no gaps and a re-sent op does not use a number', async () => {
  const { app, ws } = harness();
  await push(app, ws['u-a'], 'dev-laptop', [op('o1', 1)]);
  const again = await push(app, ws['u-a'], 'dev-laptop', [op('o1', 1)]);
  assert.equal(again.status, 200);
  await push(app, ws['u-a'], 'dev-laptop', [op('o2', 2)]);
  const r = await pull(app, ws['u-a'], '0');
  assert.deepEqual(r.body.operations.map((o) => [o.id, o.server_seq]), [['o1', 1], ['o2', 2]]);
});

test('sync: an old numeric cursor re-pulls from the start; garbage is rejected', async () => {
  const { app, ws } = harness();
  await push(app, ws['u-a'], 'dev-laptop', [op('o1', 40), op('o2', 41)]);
  // The old server handed out device counters as cursors.
  const legacy = await pull(app, ws['u-a'], '41');
  assert.deepEqual(legacy.body.operations.map((o) => o.id), ['o1', 'o2']);
  assert.equal((await pull(app, ws['u-a'], 's:x')).status, 400);
});

test('sync: nobody can push to or pull from someone else\'s workspace', async () => {
  const { app, ws } = harness();
  await push(app, ws['u-a'], 'dev-laptop', [op('o1', 1)]);
  assert.equal((await pull(app, ws['u-a'], '0', 'u-b')).status, 404);
  const r = await push(app, ws['u-a'], 'dev-b', [op('o-b', 1)], 'u-b');
  assert.equal(r.status, 404);
  const own = await pull(app, ws['u-a'], '0');
  assert.deepEqual(own.body.operations.map((o) => o.id), ['o1']);
});

test('sync: an op id already used in another workspace is not reported as applied', async () => {
  const { app, ws } = harness();
  await push(app, ws['u-b'], 'dev-b', [op('shared-id', 1)], 'u-b');
  const r = await push(app, ws['u-a'], 'dev-laptop', [op('shared-id', 1)]);
  assert.equal(r.body.applied, 0);
  assert.deepEqual(r.body.rejected.map((x) => x.operation_id), ['shared-id']);
  assert.deepEqual((await pull(app, ws['u-a'], '0')).body.operations, []);
});

test('sync: target_table never reaches SQL unchecked', async () => {
  const { app, ws } = harness();
  const evil = op('o-evil', 1, { target_table: 'note_blocks; DROP TABLE users; --', base_version: 1 });
  const r = await push(app, ws['u-a'], 'dev-laptop', [evil, op('o-ok', 2)]);
  assert.equal(r.status, 200);
  assert.equal(r.body.applied, 1);
  assert.deepEqual(r.body.rejected.map((x) => x.operation_id), ['o-evil']);
});

test('sync: annotations are only readable and writable on your own lectures', async () => {
  const { app, mockDb } = harness();
  mockDb._tables.lectures.set('lec-a', { id: 'lec-a', owner_user_id: 'u-a' });
  mockDb._tables.lectures.set('lec-b', { id: 'lec-b', owner_user_id: 'u-b' });
  const ann = (id, lecture, text) => ({
    id, lecture_id: lecture, source_page_id: 'pg-1', annotation_type: 'highlight', text_content: text, version: 1,
  });

  assert.equal((await call(app, 'POST', '/api/sync/annotations', 'u-a', [ann('an-a', 'lec-a', 'mine')])).status, 201);
  assert.equal((await call(app, 'POST', '/api/sync/annotations', 'u-b', [ann('an-b', 'lec-b', 'theirs')])).status, 201);

  // Reading or writing on someone else's lecture looks like a missing lecture.
  assert.equal((await call(app, 'GET', '/api/sync/annotations?lecture_id=lec-a', 'u-b')).status, 404);
  assert.equal((await call(app, 'POST', '/api/sync/annotations', 'u-b', [ann('an-x', 'lec-a', 'x')])).status, 404);

  // Re-using another user's annotation id on your own lecture cannot overwrite it.
  const hijack = await call(app, 'POST', '/api/sync/annotations', 'u-b', [{ ...ann('an-a', 'lec-b', 'hijacked'), version: 9 }]);
  assert.equal(hijack.status, 409);
  const mine = await call(app, 'GET', '/api/sync/annotations?lecture_id=lec-a', 'u-a');
  assert.deepEqual(mine.body.map((a) => [a.id, a.text_content]), [['an-a', 'mine']]);
});

test('sync: push reports an outcome for every op, keeping server errors apart from conflicts', async () => {
  const { app, ws, mockDb } = harness();
  mockDb._tables.note_blocks = new Map([['t-stale', { id: 't-stale', version: 5 }]]);
  // Simulate the database failing on one insert.
  const realQuery = mockDb.getClient;
  mockDb.getClient = async () => {
    const c = await realQuery();
    const q = c.query;
    c.query = async (text, params) => {
      if (/INSERT INTO sync_operations/.test(text) && params[0] === 'o-flaky') throw new Error('connection reset');
      return q(text, params);
    };
    return c;
  };
  const r = await push(app, ws['u-a'], 'dev-laptop', [
    op('o-ok', 1),
    op('o-stale', 2, { target_id: 't-stale', base_version: 3 }),
    op('o-bad', 3, { target_table: 'x; --' }),
    op('o-flaky', 4),
  ]);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.results.map((x) => [x.operation_id, x.status]), [
    ['o-ok', 'applied'],
    ['o-stale', 'conflict'],
    ['o-bad', 'rejected'],
    ['o-flaky', 'failed'],
  ]);
  assert.deepEqual(r.body.conflicts.map((x) => x.operation_id), ['o-stale']);
  assert.deepEqual(r.body.failed.map((x) => x.operation_id), ['o-flaky']);
});
