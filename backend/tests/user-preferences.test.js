/**
 * v0.6: the user's interface language, kept with the account. Only the
 * owner reads or writes it; the later choice wins.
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
  const routePath = require.resolve('../routes/preferences');
  delete require.cache[routePath];
  const router = require('../routes/preferences');
  delete require.cache[routePath];

  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use((req, res, next) => {
    const id = req.headers['x-test-user'];
    if (!id) return res.status(401).end();
    req.user = { id };
    next();
  });
  app.use('/api/me/preferences', router);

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

test('the language follows the account: only the owner sees it, the later choice wins', async () => {
  const { call } = setup();
  assert.deepEqual((await call('GET', '/api/me/preferences', 'u1')).body, { preferences: {} });

  const first = await call('PUT', '/api/me/preferences/language', 'u1', { value: 'zh-CN', updatedAt: '2026-12-07T10:00:00.000Z' });
  assert.equal(first.status, 200);
  assert.deepEqual(first.body, { kept: true, value: 'zh-CN', updatedAt: '2026-12-07T10:00:00.000Z' });

  // An older choice from a device that was offline does not undo it.
  const stale = await call('PUT', '/api/me/preferences/language', 'u1', { value: 'en-GB', updatedAt: '2026-12-07T09:00:00.000Z' });
  assert.deepEqual(stale.body, { kept: false, value: 'zh-CN', updatedAt: '2026-12-07T10:00:00.000Z' });

  const later = await call('PUT', '/api/me/preferences/language', 'u1', { value: 'system', updatedAt: '2026-12-07T11:00:00.000Z' });
  assert.equal(later.body.kept, true);
  assert.deepEqual((await call('GET', '/api/me/preferences', 'u1')).body, {
    preferences: { language: { value: 'system', updatedAt: '2026-12-07T11:00:00.000Z' } },
  });
  assert.deepEqual((await call('GET', '/api/me/preferences', 'u2')).body, { preferences: {} });
});

test('only known preferences and values are kept', async () => {
  const { call } = setup();
  assert.equal((await call('PUT', '/api/me/preferences/theme', 'u1', { value: 'dark', updatedAt: '2026-12-07T10:00:00.000Z' })).status, 404);
  assert.equal((await call('PUT', '/api/me/preferences/__proto__', 'u1', { value: 'x', updatedAt: '2026-12-07T10:00:00.000Z' })).status, 404);
  assert.equal((await call('PUT', '/api/me/preferences/language', 'u1', { value: 'fr-FR', updatedAt: '2026-12-07T10:00:00.000Z' })).status, 400);
  assert.equal((await call('PUT', '/api/me/preferences/language', 'u1', { value: 'zh-CN', updatedAt: 'yesterday' })).status, 400);
});
