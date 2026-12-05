/**
 * v0.6 W3 (ADR-005 §6, §7, §9): generic entity sync, the recorded actor,
 * the hash chain, the current-state table and the supervisor role.
 * Runs against the in-memory mock; tests/integration runs the same
 * routes against a real Postgres.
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
  const collabPath = require.resolve('../routes/collab');
  delete require.cache[collabPath];
  const router = require('../routes/collab');
  delete require.cache[collabPath];

  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use((req, res, next) => {
    const id = req.headers['x-test-user'];
    if (!id) return res.status(401).end();
    req.user = { id, email: `${id}@example.test`, display_name: id };
    next();
  });
  app.use('/api/collab', router);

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

  for (const id of ['u-own', 'u-ed', 'u-com', 'u-view', 'u-sup']) {
    mockDb._tables.users.set(id, { id, email: `${id}@example.test`, display_name: id });
  }
  mockDb._tables.workspaces.set('ws', { id: 'ws', owner_user_id: 'u-own', name: 'W', settings_json: {}, created_at: new Date(), updated_at: new Date(), deleted_at: null });

  let n = 0;
  const op = (kind, payload, extra = {}) => ({ id: `op-${++n}`, clientId: extra.clientId || 'c-1', kind, payload: JSON.stringify(payload), ...extra });
  const push = (user, ops, clientId = 'c-1') =>
    call('POST', '/api/collab/projects/p1/push', user, { client_id: clientId, ops: ops.map((o) => ({ ...o, clientId })) });

  return { mockDb, call, op, push };
}

async function project(t) {
  await t.call('POST', '/api/collab/projects', 'u-own', { id: 'p1', name: 'P', kind: 'empirical', owner_user_id: 'u-own' });
  for (const [user, role] of [['u-ed', 'editor'], ['u-com', 'commenter'], ['u-view', 'viewer'], ['u-sup', 'supervisor']]) {
    const r = await t.call('POST', '/api/collab/projects/p1/memberships', 'u-own', { user_id: user, role, display_name: user });
    assert.equal(r.status, 200, JSON.stringify(r.body));
  }
}

const C = { workspaceId: null, mode: 'research', kind: 'project', id: 'p1' };
const user = (id) => ({ kind: 'user', userId: id });
function card(id, by, extra = {}) {
  return {
    id,
    container: C,
    createdBy: user(by),
    updatedBy: user(by),
    createdAt: '2026-12-04T10:00:00.000Z',
    updatedAt: '2026-12-04T10:00:00.000Z',
    visibility: 'shared',
    text: { kind: 'plain', text: 'idea' },
    hintRole: 'free',
    ...extra,
  };
}
const save = (type, entity) => ({ type, entity });

test('W3: a member saves a shared record; the server records who did it', async () => {
  const t = setup();
  await project(t);
  const r = await t.push('u-com', [t.op('entity-saved', save('board/free_card', card('fc1', 'u-com')))]);
  assert.deepEqual(r.body.rejected, []);
  assert.equal(r.body.accepted.length, 1);
  const row = Array.from(t.mockDb._tables.collab_op_log.values())[0];
  assert.equal(row.actor_user_id, 'u-com');
  assert.equal(row.entity_type, 'board/free_card');
  const state = t.mockDb._tables.collab_entities.get('p1|board/free_card|fc1');
  assert.equal(state.created_by_user_id, 'u-com');
});

test('W3: the payload cannot claim someone else, a private record never syncs, a record of another project is refused', async () => {
  const t = setup();
  await project(t);
  const r = await t.push('u-com', [
    t.op('entity-saved', save('board/free_card', card('fc1', 'u-ed'))),
    t.op('entity-saved', save('board/free_card', card('fc2', 'u-com', { visibility: 'private' }))),
    t.op('entity-saved', save('board/free_card', card('fc3', 'u-com', { container: { ...C, id: 'p2' } }))),
    t.op('entity-saved', save('board/board', card('b1', 'u-com'))),
  ]);
  assert.deepEqual(
    r.body.rejected.map((x) => x.reason),
    ['the record must name you as its last writer', 'private records are not synced', 'payload belongs to another project', 'board/board does not sync'],
  );
});

test('W3: commenters change their own cards only; editors may change anyone’s; supervisors and viewers change nothing', async () => {
  const t = setup();
  await project(t);
  await t.push('u-own', [t.op('entity-saved', save('board/free_card', card('fc1', 'u-own')))]);
  const moved = (by) => card('fc1', 'u-own', { updatedBy: user(by), text: { kind: 'plain', text: `edited by ${by}` } });

  const com = await t.push('u-com', [t.op('entity-saved', save('board/free_card', moved('u-com')))], 'c-com');
  assert.match(com.body.rejected[0].reason, /role commenter cannot change someone else's/);
  const sup = await t.push('u-sup', [t.op('entity-saved', save('board/free_card', moved('u-sup')))], 'c-sup');
  assert.match(sup.body.rejected[0].reason, /role supervisor cannot change someone else's/);
  const view = await t.push('u-view', [t.op('entity-saved', save('board/free_card', card('fc9', 'u-view')))], 'c-view');
  assert.match(view.body.rejected[0].reason, /role viewer cannot add/);
  const ed = await t.push('u-ed', [t.op('entity-saved', save('board/free_card', moved('u-ed')))], 'c-ed');
  assert.deepEqual(ed.body.rejected, []);

  // The author stays the author.
  assert.equal(t.mockDb._tables.collab_entities.get('p1|board/free_card|fc1').created_by_user_id, 'u-own');
  // Supervisors post in the conversation.
  const msg = card('m1', 'u-sup', { body: { kind: 'plain', text: 'Have you checked the sample?' } });
  const posted = await t.push('u-sup', [t.op('entity-saved', save('board/message', msg))], 'c-sup');
  assert.deepEqual(posted.body.rejected, []);
});

test('W3: a message never changes; re-sending the same one changes nothing', async () => {
  const t = setup();
  await project(t);
  const msg = card('m1', 'u-ed', { body: { kind: 'plain', text: 'hi' } });
  await t.push('u-ed', [t.op('entity-saved', save('board/message', msg))]);
  const again = await t.push('u-ed', [t.op('entity-saved', save('board/message', msg))]);
  assert.deepEqual(again.body.rejected, []);
  const changed = await t.push('u-ed', [t.op('entity-saved', save('board/message', { ...msg, body: { kind: 'plain', text: 'edited' } }))]);
  assert.match(changed.body.rejected[0].reason, /cannot be changed once written/);
  assert.equal(t.mockDb._tables.collab_op_log.size, 1);
});

test('W3: an overturned decision stays overturned; fixed fields stay fixed', async () => {
  const t = setup();
  await project(t);
  const d = card('d1', 'u-ed', { statement: { kind: 'plain', text: 'Use method A' }, status: 'active' });
  await t.push('u-ed', [t.op('entity-saved', save('board/decision', d))]);
  await t.push('u-ed', [t.op('entity-saved', save('board/decision', { ...d, status: 'overturned', supersededBy: 'd2' }))]);
  const back = await t.push('u-ed', [t.op('entity-saved', save('board/decision', { ...d, status: 'active' }))]);
  assert.match(back.body.rejected[0].reason, /status cannot go back from overturned/);
  const moved = await t.push('u-ed', [t.op('entity-saved', save('board/decision', { ...d, status: 'overturned', supersededBy: 'd2', createdAt: '2020-01-01T00:00:00.000Z' }))]);
  assert.match(moved.body.rejected[0].reason, /createdAt cannot change/);
});

test('W3: card text changed by someone else since you last saw it is kept aside, not overwritten', async () => {
  const t = setup();
  await project(t);
  const first = await t.push('u-own', [t.op('entity-saved', save('board/free_card', card('fc1', 'u-own')))]);
  const rev = first.body.revs[0].seq;
  await t.push('u-ed', [t.op('entity-saved', save('board/free_card', card('fc1', 'u-own', { updatedBy: user('u-ed'), text: { kind: 'plain', text: 'Editor version' } })), { baseVersion: String(rev) })], 'c-ed');
  const stale = await t.push(
    'u-own',
    [t.op('entity-saved', save('board/free_card', card('fc1', 'u-own', { text: { kind: 'plain', text: 'Owner version' } })), { baseVersion: String(rev) })],
  );
  assert.equal(stale.body.conflicts.length, 1);
  assert.equal(stale.body.conflicts[0].current.text.text, 'Editor version');
  assert.equal(stale.body.conflicts[0].lastActorUserId, 'u-ed');
  const state = JSON.parse(t.mockDb._tables.collab_entities.get('p1|board/free_card|fc1').payload_json);
  assert.equal(state.text.text, 'Editor version');
  const kinds = Array.from(t.mockDb._tables.collab_op_log.values()).map((o) => o.kind);
  assert.deepEqual(kinds, ['entity-saved', 'entity-saved', 'entity-conflict']);
});

test('W3: removing someone else’s card needs board.edit', async () => {
  const t = setup();
  await project(t);
  await t.push('u-own', [t.op('entity-saved', save('board/free_card', card('fc1', 'u-own')))]);
  const com = await t.push('u-com', [t.op('entity-removed', { type: 'board/free_card', id: 'fc1' })], 'c-com');
  assert.match(com.body.rejected[0].reason, /role commenter cannot remove someone else's/);
  const ed = await t.push('u-ed', [t.op('entity-removed', { type: 'board/free_card', id: 'fc1' })], 'c-ed');
  assert.deepEqual(ed.body.rejected, []);
  assert.equal(t.mockDb._tables.collab_entities.get('p1|board/free_card|fc1').deleted, true);
  // Added again later, it belongs to whoever adds it.
  await t.push('u-com', [t.op('entity-saved', save('board/free_card', card('fc1', 'u-com')))], 'c-com');
  assert.equal(t.mockDb._tables.collab_entities.get('p1|board/free_card|fc1').created_by_user_id, 'u-com');
});

test('W3: every op is chained; the chain check finds any change, but not an erased payload', async () => {
  const t = setup();
  await project(t);
  await t.push('u-own', [
    t.op('entity-saved', save('board/free_card', card('fc1', 'u-own'))),
    t.op('entity-saved', save('board/free_card', card('fc2', 'u-own'))),
    t.op('entity-saved', save('board/free_card', card('fc3', 'u-own'))),
  ]);
  const ok = await t.call('GET', '/api/collab/projects/p1/chain', 'u-sup');
  assert.equal(ok.body.ok, true);
  assert.equal(ok.body.entries, 3);
  assert.equal(ok.body.verifiedFrom, 1);

  const rows = Array.from(t.mockDb._tables.collab_op_log.values()).sort((a, b) => Number(a.seq) - Number(b.seq));
  const erased = rows[0].payload_json;
  rows[0].payload_json = null; // a deletion request
  assert.equal((await t.call('GET', '/api/collab/projects/p1/chain', 'u-own')).body.ok, true);
  rows[0].payload_json = erased;

  rows[1].payload_json = rows[1].payload_json.replace('idea', 'IDEA');
  const content = await t.call('GET', '/api/collab/projects/p1/chain', 'u-own');
  assert.deepEqual([content.body.ok, content.body.brokenAt, content.body.problem], [false, 2, 'the content was changed']);
  rows[1].payload_json = rows[1].payload_json.replace('IDEA', 'idea');

  rows[1].actor_user_id = 'u-ed';
  const actor = await t.call('GET', '/api/collab/projects/p1/chain', 'u-own');
  assert.deepEqual([actor.body.ok, actor.body.brokenAt], [false, 2]);
  rows[1].actor_user_id = 'u-own';

  t.mockDb._tables.collab_op_log.delete(`${rows[1].client_id}|${rows[1].id}`);
  const gap = await t.call('GET', '/api/collab/projects/p1/chain', 'u-own');
  assert.deepEqual([gap.body.ok, gap.body.problem], [false, 'an entry is missing']);
});

test('W3: a new member starts from the current state, then pulls only what came after', async () => {
  const t = setup();
  await project(t);
  await t.push('u-own', [
    t.op('entity-saved', save('board/free_card', card('fc1', 'u-own'))),
    t.op('entity-saved', save('board/free_card', card('fc2', 'u-own'))),
    t.op('entity-removed', { type: 'board/free_card', id: 'fc2' }),
  ]);
  const snap = await t.call('GET', '/api/collab/projects/p1/entities', 'u-view');
  assert.deepEqual(snap.body.entities.map((e) => e.id), ['fc1']);
  assert.deepEqual(snap.body.removed, [{ type: 'board/free_card', id: 'fc2', rev: 3 }]);
  assert.equal(snap.body.cursor, 's:3');
  await t.push('u-ed', [t.op('entity-saved', save('board/free_card', card('fc4', 'u-ed')))], 'c-ed');
  const pulled = await t.call('GET', `/api/collab/projects/p1/pull?client_id=c-view&since=${snap.body.cursor}&include_own=1`, 'u-view');
  assert.deepEqual(pulled.body.ops.map((o) => o.entityId), ['fc4']);
  const [o] = pulled.body.ops;
  assert.equal(o.actorUserId, 'u-ed');
  assert.equal(o.prevHash, snap.body.head.hash);
  assert.deepEqual(pulled.body.head.seq, 4);
  assert.equal(pulled.body.head.hash, o.hash);
});

test('W3: the old op kinds are chained too, with the caller as actor', async () => {
  const t = setup();
  await project(t);
  const r = await t.push('u-com', [t.op('comment-posted', { id: 'c1', projectId: 'p1', authorId: 'u-com', body: 'hi' })]);
  assert.deepEqual(r.body.rejected, []);
  const row = Array.from(t.mockDb._tables.collab_op_log.values())[0];
  assert.equal(row.actor_user_id, 'u-com');
  assert.ok(row.hash && row.prev_hash);
  assert.equal((await t.call('GET', '/api/collab/projects/p1/chain', 'u-own')).body.ok, true);
});

test('W3: an accepted push tells open sockets the new head; a rejected one says nothing', async () => {
  const t = setup();
  await project(t);
  const { collabEvents } = require('../lib/collab-events');
  const heads = [];
  const on = (e) => heads.push(e);
  collabEvents.on('head', on);
  try {
    await t.push('u-view', [t.op('entity-saved', save('board/free_card', card('fc1', 'u-view')))], 'c-view');
    assert.equal(heads.length, 0);
    await t.push('u-own', [t.op('entity-saved', save('board/free_card', card('fc1', 'u-own')))]);
    assert.equal(heads.length, 1);
    assert.equal(heads[0].projectId, 'p1');
    assert.equal(heads[0].head.seq, 1);
    assert.equal(heads[0].head.hash, Array.from(t.mockDb._tables.collab_op_log.values())[0].hash);
  } finally {
    collabEvents.off('head', on);
  }
});

// v0.6 W4 (plan §7.6): writing — documents, sections and paragraphs.
function paragraph(id, by, extra = {}) {
  return {
    id,
    projectId: 'p1',
    outputId: 'out1',
    sectionId: 'sec1',
    body: 'A first paragraph.',
    order: 0,
    authorType: 'user',
    status: 'draft',
    createdAt: '2026-12-04T10:00:00.000Z',
    updatedAt: '2026-12-04T10:00:00.000Z',
    origin: { kind: 'written' },
    createdBy: by,
    updatedBy: by,
    visibility: 'shared',
    ...extra,
  };
}

test('W4: editors write and change any paragraph; commenters, supervisors and viewers write none', async () => {
  const t = setup();
  await project(t);
  const own = await t.push('u-own', [t.op('entity-saved', save('research/output_statement', paragraph('st1', 'u-own')))]);
  assert.deepEqual(own.body.rejected, []);
  for (const u of ['u-com', 'u-sup', 'u-view']) {
    const r = await t.push(u, [t.op('entity-saved', save('research/output_statement', paragraph(`st-${u}`, u)))], `c-${u}`);
    assert.match(r.body.rejected[0].reason, /cannot add/, u);
  }
  const ed = await t.push('u-ed', [t.op('entity-saved', save('research/output_statement', paragraph('st1', 'u-own', { updatedBy: 'u-ed', body: 'Edited by the editor.' })))], 'c-ed');
  assert.deepEqual(ed.body.rejected, []);
});

test('W4: where a paragraph came from is fixed once written', async () => {
  const t = setup();
  await project(t);
  await t.push('u-own', [t.op('entity-saved', save('research/output_statement', paragraph('st1', 'u-own', { origin: { kind: 'ai', provider: 'x', draftedAt: 'a', acceptedAt: 'b', aiText: 'AI text.' } })))]);
  const r = await t.push('u-ed', [t.op('entity-saved', save('research/output_statement', paragraph('st1', 'u-own', { updatedBy: 'u-ed', origin: { kind: 'written' } })))], 'c-ed');
  assert.match(r.body.rejected[0].reason, /origin cannot change/);
});

test('W4: a paragraph changed meanwhile by someone else is kept aside, with the version that stays', async () => {
  const t = setup();
  await project(t);
  const first = await t.push('u-own', [t.op('entity-saved', save('research/output_statement', paragraph('st1', 'u-own')))]);
  const rev = first.body.revs[0].seq;
  await t.push('u-ed', [t.op('entity-saved', save('research/output_statement', paragraph('st1', 'u-own', { updatedBy: 'u-ed', body: 'Editor version.' })), { baseVersion: String(rev) })], 'c-ed');
  const stale = await t.push('u-own', [t.op('entity-saved', save('research/output_statement', paragraph('st1', 'u-own', { body: 'Owner version, written offline.' })), { baseVersion: String(rev) })]);
  assert.equal(stale.body.conflicts.length, 1);
  assert.equal(stale.body.conflicts[0].current.body, 'Editor version.');
  assert.equal(stale.body.conflicts[0].lastActorUserId, 'u-ed');
  // Choosing "mine" afterwards, from the version that stayed, goes through.
  const chosen = await t.push('u-own', [t.op('entity-saved', save('research/output_statement', paragraph('st1', 'u-own', { body: 'Owner version, written offline.' })), { baseVersion: String(stale.body.conflicts[0].rev) })]);
  assert.deepEqual([chosen.body.rejected, chosen.body.conflicts], [[], []]);
});

test('W5: a writing-alone area keeps who started it; a reveal is never undone; a card stays in its area', async () => {
  const t = setup();
  await project(t);
  const zone = card('bg1', 'u-ed', { name: 'Methods', bounds: { x: 0, y: 0, w: 880, h: 560 }, aloneBy: 'u-ed' });
  delete zone.text;
  delete zone.hintRole;
  const started = await t.push('u-ed', [t.op('entity-saved', save('board/group', zone))]);
  assert.deepEqual(started.body.rejected, []);
  const revealed = { ...zone, revealedAt: '2026-12-04T11:00:00.000Z' };
  assert.deepEqual((await t.push('u-ed', [t.op('entity-saved', save('board/group', revealed))])).body.rejected, []);
  const hidden = await t.push('u-ed', [t.op('entity-saved', save('board/group', { ...zone, revealedAt: null }))]);
  assert.match(hidden.body.rejected[0].reason, /revealedAt cannot change once set/);
  const taken = await t.push('u-ed', [t.op('entity-saved', save('board/group', { ...revealed, aloneBy: 'u-own' }))]);
  assert.match(taken.body.rejected[0].reason, /aloneBy cannot change/);

  const written = card('fc1', 'u-com', { aloneIn: 'bg1' });
  assert.deepEqual((await t.push('u-com', [t.op('entity-saved', save('board/free_card', written))], 'c-com')).body.rejected, []);
  const moved = await t.push('u-com', [t.op('entity-saved', save('board/free_card', { ...written, aloneIn: 'bg2' }))], 'c-com');
  assert.match(moved.body.rejected[0].reason, /aloneIn cannot change/);
});
