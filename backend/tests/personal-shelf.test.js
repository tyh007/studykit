/**
 * v0.6 W7 (ADR-005 §5): the user's own memory and skills, kept with the
 * account. Only the owner reads or writes them; the later edit wins.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const express = require('express');
const { makeMockDb } = require('./mockDb');

function setup() {
  const mockDb = makeMockDb();
  const dbPath = require.resolve('../db');
  require.cache[dbPath] = { exports: mockDb, loaded: true, id: dbPath, filename: dbPath };
  const routePath = require.resolve('../routes/shelf');
  delete require.cache[routePath];
  const router = require('../routes/shelf');
  delete require.cache[routePath];

  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use((req, res, next) => {
    const id = req.headers['x-test-user'];
    if (!id) return res.status(401).end();
    req.user = { id };
    next();
  });
  app.use('/api/me/shelf', router);

  const call = (method, path, user, body) =>
    new Promise((resolve, reject) => {
      const server = app.listen(0, '127.0.0.1', () => {
        const data = body === undefined ? null : JSON.stringify(body);
        const req = http.request(
          {
            host: '127.0.0.1',
            port: server.address().port,
            path,
            method,
            headers: { 'x-test-user': user, ...(data ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } : {}) },
          },
          (res) => {
            let chunks = '';
            res.on('data', (c) => (chunks += c));
            res.on('end', () => {
              server.close();
              resolve({ status: res.statusCode, body: chunks ? JSON.parse(chunks) : {} });
            });
          },
        );
        req.on('error', (e) => {
          server.close();
          reject(e);
        });
        if (data) req.write(data);
        req.end();
      });
    });
  return { call, mockDb };
}

const memory = (user, id, text, updatedAt) => ({
  type: 'memory',
  id,
  updatedAt,
  value: { id, container: { workspaceId: null, kind: 'personal', id: user }, updatedAt, content: text },
});

test('a user keeps and reads back their own shelf; another user sees nothing of it', async () => {
  const { call } = setup();
  const put = await call('POST', '/api/me/shelf', 'u-ana', { items: [memory('u-ana', 'm1', 'Explain terms simply', '2026-12-01T10:00:00.000Z')] });
  assert.equal(put.status, 200);
  assert.deepEqual(put.body, { kept: ['m1'], stale: [] });

  const mine = await call('GET', '/api/me/shelf?since=0', 'u-ana');
  assert.equal(mine.status, 200);
  assert.equal(mine.body.items.length, 1);
  assert.equal(mine.body.items[0].value.content, 'Explain terms simply');
  assert.equal(mine.body.more, false);

  const theirs = await call('GET', '/api/me/shelf?since=0', 'u-ben');
  assert.deepEqual(theirs.body.items, []);

  // Nor can they write into it.
  const forged = await call('POST', '/api/me/shelf', 'u-ben', { items: [memory('u-ana', 'm1', 'Overwritten', '2026-12-02T10:00:00.000Z')] });
  assert.equal(forged.status, 403);
  assert.equal((await call('GET', '/api/me/shelf?since=0', 'u-ana')).body.items[0].value.content, 'Explain terms simply');
});

test('the later edit wins; an older one is reported stale', async () => {
  const { call } = setup();
  await call('POST', '/api/me/shelf', 'u-ana', { items: [memory('u-ana', 'm1', 'New', '2026-12-02T10:00:00.000Z')] });
  const old = await call('POST', '/api/me/shelf', 'u-ana', { items: [memory('u-ana', 'm1', 'Old', '2026-12-01T10:00:00.000Z')] });
  assert.deepEqual(old.body, { kept: [], stale: ['m1'] });
  assert.equal((await call('GET', '/api/me/shelf?since=0', 'u-ana')).body.items[0].value.content, 'New');
});

test('a removal is kept as a tombstone and pulled after the cursor', async () => {
  const { call } = setup();
  await call('POST', '/api/me/shelf', 'u-ana', { items: [memory('u-ana', 'm1', 'A', '2026-12-01T10:00:00.000Z'), memory('u-ana', 'm2', 'B', '2026-12-01T10:00:00.000Z')] });
  const first = await call('GET', '/api/me/shelf?since=0', 'u-ana');
  const cursor = first.body.cursor;
  await call('POST', '/api/me/shelf', 'u-ana', { items: [{ type: 'memory', id: 'm1', value: null, updatedAt: '2026-12-03T10:00:00.000Z' }] });
  const next = await call('GET', `/api/me/shelf?since=${cursor}`, 'u-ana');
  assert.deepEqual(next.body.items, [{ type: 'memory', id: 'm1', value: null, updatedAt: '2026-12-03T10:00:00.000Z', deleted: true }]);
  assert.ok(next.body.cursor > cursor);
});

test('only personal memory and skills, well formed, are accepted', async () => {
  const { call } = setup();
  const bad = [
    { items: [] },
    { items: [{ ...memory('u-ana', 'm1', 'x', '2026-12-01T10:00:00.000Z'), type: 'board' }] },
    { items: [{ ...memory('u-ana', 'm1', 'x', '2026-12-01T10:00:00.000Z'), updatedAt: 'yesterday' }] },
    { items: [{ type: 'memory', id: 'm1', updatedAt: '2026-12-01T10:00:00.000Z', value: { id: 'm1', updatedAt: '2026-12-01T10:00:00.000Z', container: { kind: 'project', id: 'p1' } } }] },
  ];
  for (const body of bad) assert.equal((await call('POST', '/api/me/shelf', 'u-ana', body)).status, 400, JSON.stringify(body).slice(0, 80));
  assert.equal((await call('GET', '/api/me/shelf?since=-1', 'u-ana')).status, 400);
});
