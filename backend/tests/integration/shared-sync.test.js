// v0.6 W3 against a real Postgres and the real server (`node index.js`):
// shared records by role, the recorded actor, the hash chain, the current
// state for a device starting over, and the real-time channel with a real
// token. Run with `npm run test:integration` (needs Docker).

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID: uuid } = require('node:crypto');
const WebSocket = require('ws');
const { startPostgres, stopPostgres, startServer } = require('./harness');

const DB = 'shared';
let pg;
let server;

test.before(async () => {
  pg = await startPostgres();
  pg.createFromSchema(DB);
  server = await startServer(pg, DB);
});
test.after(async () => {
  if (server) await server.stop();
  stopPostgres(pg);
});

const call = (...args) => server.call(...args);

function card(projectId, id, by, extra = {}) {
  return {
    id,
    container: { workspaceId: null, mode: 'research', kind: 'project', id: projectId },
    createdBy: { kind: 'user', userId: by },
    updatedBy: { kind: 'user', userId: by },
    createdAt: '2026-12-04T10:00:00.000Z',
    updatedAt: '2026-12-04T10:00:00.000Z',
    visibility: 'shared',
    text: { kind: 'plain', text: 'idea' },
    hintRole: 'free',
    ...extra,
  };
}

let n = 0;
function push(user, projectId, clientId, ops) {
  return call('POST', `/collab/projects/${projectId}/push`, user.token, {
    client_id: clientId,
    ops: ops.map(([kind, payload, extra]) => ({ id: `op-${++n}`, clientId, kind, payload: JSON.stringify(payload), ...(extra || {}) })),
  });
}

/** A socket that collects what the server sends. */
async function socket(token) {
  const ws = new WebSocket(server.wsUrl);
  const inbox = [];
  const waiters = [];
  ws.on('message', (d) => {
    inbox.push(JSON.parse(d.toString()));
    for (const w of waiters.splice(0)) w();
  });
  await new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
  });
  const next = async (pred, ms = 3000) => {
    const deadline = Date.now() + ms;
    for (;;) {
      const i = inbox.findIndex(pred);
      if (i >= 0) return inbox.splice(i, 1)[0];
      if (Date.now() > deadline) throw new Error(`no message matched; got ${JSON.stringify(inbox)}`);
      await new Promise((r) => {
        waiters.push(r);
        setTimeout(r, 100);
      });
    }
  };
  ws.send(JSON.stringify({ type: 'auth', token }));
  return { ws, next, send: (m) => ws.send(JSON.stringify(m)) };
}

test('shared records between members (W3)', async (t) => {
  const owner = await server.register('owner');
  const editor = await server.register('editor');
  const commenter = await server.register('commenter');
  const supervisor = await server.register('supervisor');
  const projectId = `proj-${uuid()}`;
  const created = await call('POST', '/collab/projects', owner.token, { id: projectId, name: 'W3', kind: 'empirical', owner_user_id: owner.user.id });
  assert.equal(created.status < 300, true, JSON.stringify(created));
  for (const [u, role] of [[editor, 'editor'], [commenter, 'commenter'], [supervisor, 'supervisor']]) {
    const r = await call('POST', `/collab/projects/${projectId}/memberships`, owner.token, { user_id: u.user.id, role, display_name: role });
    assert.equal(r.status < 300, true, JSON.stringify(r));
  }

  await t.test('roles: commenters add their own, editors change anyone’s, supervisors post but change nothing', async () => {
    const own = await push(owner, projectId, 'c-own', [['entity-saved', { type: 'board/free_card', entity: card(projectId, 'fc1', owner.user.id) }]]);
    assert.deepEqual(own.body.rejected, []);
    const mine = await push(commenter, projectId, 'c-com', [['entity-saved', { type: 'board/free_card', entity: card(projectId, 'fc2', commenter.user.id) }]]);
    assert.deepEqual(mine.body.rejected, []);
    const edited = (u) => card(projectId, 'fc1', owner.user.id, { updatedBy: { kind: 'user', userId: u.user.id }, text: { kind: 'plain', text: 'changed' } });
    const com = await push(commenter, projectId, 'c-com', [['entity-saved', { type: 'board/free_card', entity: edited(commenter) }]]);
    assert.match(com.body.rejected[0].reason, /commenter cannot change/);
    const sup = await push(supervisor, projectId, 'c-sup', [
      ['entity-saved', { type: 'board/free_card', entity: edited(supervisor) }],
      ['entity-saved', { type: 'board/message', entity: card(projectId, 'm1', supervisor.user.id, { body: { kind: 'plain', text: 'Check the sample' } }) }],
    ]);
    assert.equal(sup.body.rejected.length, 1);
    assert.match(sup.body.rejected[0].reason, /supervisor cannot change/);
    const ed = await push(editor, projectId, 'c-ed', [['entity-saved', { type: 'board/free_card', entity: edited(editor) }]]);
    assert.deepEqual(ed.body.rejected, []);
    assert.equal(pg.sql(DB, `SELECT created_by_user_id FROM collab_entities WHERE project_id = '${projectId}' AND entity_id = 'fc1'`), owner.user.id);
  });

  await t.test('the server records who wrote each op, and the chain holds', async () => {
    assert.equal(pg.sql(DB, `SELECT count(*) FROM collab_op_log WHERE project_id = '${projectId}' AND (actor_user_id IS NULL OR hash IS NULL)`), '0');
    const chain = await call('GET', `/collab/projects/${projectId}/chain`, supervisor.token);
    assert.equal(chain.body.ok, true, JSON.stringify(chain.body));
    assert.equal(chain.body.verifiedFrom, 1);
    // Someone with database access edits a stored op: the check finds it.
    pg.sql(DB, `UPDATE collab_op_log SET payload_json = replace(payload_json, 'idea', 'IDEA') WHERE project_id = '${projectId}' AND seq = 1`);
    const broken = await call('GET', `/collab/projects/${projectId}/chain`, owner.token);
    assert.deepEqual([broken.body.ok, broken.body.brokenAt], [false, 1]);
    pg.sql(DB, `UPDATE collab_op_log SET payload_json = replace(payload_json, 'IDEA', 'idea') WHERE project_id = '${projectId}' AND seq = 1`);
    assert.equal((await call('GET', `/collab/projects/${projectId}/chain`, owner.token)).body.ok, true);
  });

  await t.test('card text changed meanwhile by someone else is kept aside, both versions returned', async () => {
    const rev = Number(pg.sql(DB, `SELECT last_seq FROM collab_entities WHERE project_id = '${projectId}' AND entity_id = 'fc2'`));
    await push(editor, projectId, 'c-ed', [['entity-saved', { type: 'board/free_card', entity: card(projectId, 'fc2', commenter.user.id, { updatedBy: { kind: 'user', userId: editor.user.id }, text: { kind: 'plain', text: 'editor' } }) }, { baseVersion: rev }]]);
    const stale = await push(commenter, projectId, 'c-com', [['entity-saved', { type: 'board/free_card', entity: card(projectId, 'fc2', commenter.user.id, { text: { kind: 'plain', text: 'commenter' } }) }, { baseVersion: rev }]]);
    assert.equal(stale.body.conflicts.length, 1);
    assert.equal(stale.body.conflicts[0].current.text.text, 'editor');
  });

  await t.test('a device starting over loads the current state and pulls only what came after', async () => {
    await push(owner, projectId, 'c-own', [['entity-removed', { type: 'board/free_card', id: 'fc1' }]]);
    const snap = await call('GET', `/collab/projects/${projectId}/entities`, commenter.token);
    assert.deepEqual(snap.body.entities.map((e) => e.id).sort(), ['fc2', 'm1']);
    assert.deepEqual(snap.body.removed.map((r) => r.id), ['fc1']);
    await push(editor, projectId, 'c-ed', [['entity-saved', { type: 'board/free_card', entity: card(projectId, 'fc9', editor.user.id) }]]);
    const pulled = await call('GET', `/collab/projects/${projectId}/pull?client_id=c-new&since=${snap.body.cursor}`, commenter.token);
    assert.deepEqual(pulled.body.ops.map((o) => o.entityId), ['fc9']);
    assert.equal(pulled.body.ops[0].prevHash, snap.body.head.hash);
  });

  await t.test('real-time: a real token, members only, a push sends head, a removed member is dropped', async () => {
    const bad = await socket('not-a-token');
    assert.equal((await bad.next((m) => m.type === 'error')).code, 'AUTH_FAILED');

    const a = await socket(owner.token);
    await a.next((m) => m.type === 'auth-ok');
    a.send({ type: 'subscribe', containerId: projectId });
    const sub = await a.next((m) => m.type === 'subscribed');
    assert.equal(sub.role, 'owner');

    const b = await socket(commenter.token);
    await b.next((m) => m.type === 'auth-ok');
    b.send({ type: 'subscribe', containerId: projectId });
    await b.next((m) => m.type === 'subscribed');
    assert.equal((await a.next((m) => m.type === 'presence')).userId, commenter.user.id);

    b.send({ type: 'typing', containerId: projectId, conversationId: 'conv1' });
    assert.equal((await a.next((m) => m.type === 'typing')).userId, commenter.user.id);

    const pushed = await push(editor, projectId, 'c-ed', [['entity-saved', { type: 'board/free_card', entity: card(projectId, 'fc10', editor.user.id) }]]);
    const head = await b.next((m) => m.type === 'head');
    assert.equal(head.seq, pushed.body.revs[0].seq);

    const removed = await call('DELETE', `/collab/projects/${projectId}/memberships/${commenter.user.id}`, owner.token);
    assert.equal(removed.status, 204);
    assert.equal((await b.next((m) => m.type === 'unsubscribed')).reason, 'removed');
    await a.next((m) => m.type === 'presence' && m.state === 'gone');

    const outsider = await server.register('outsider');
    const c = await socket(outsider.token);
    await c.next((m) => m.type === 'auth-ok');
    c.send({ type: 'subscribe', containerId: projectId });
    assert.equal((await c.next((m) => m.type === 'error')).code, 'NOT_A_MEMBER');
    for (const s of [a, b, c, bad]) s.ws.terminate();
  });
});
