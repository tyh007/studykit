// Real Postgres + the real server over HTTP: personal device sync,
// project collaboration and annotation sync.
// Run with `npm run test:integration` (needs Docker).

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID: uuid } = require('node:crypto');
const { startPostgres, stopPostgres, startServer } = require('./harness');

const DB = 'api';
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
const op = (sequenceNumber, extra = {}) => ({
  id: uuid(),
  sequence_number: sequenceNumber,
  target_table: 'note_blocks',
  target_id: uuid(),
  operation_type: 'update',
  patch_json: { n: sequenceNumber },
  ...extra,
});

async function device(user) {
  const id = uuid();
  const res = await call('POST', '/sync/devices', user.token, { device_id: id, label: 'integration' });
  assert.equal(res.status < 300, true, JSON.stringify(res));
  return res.body.device_id || id;
}

async function pullAll(user, workspaceId, limit) {
  let cursor = 's:0';
  const seqs = [];
  for (let page = 0; page < 100; page++) {
    const res = await call('GET', `/sync/pull?workspaceId=${workspaceId}&since=${cursor}${limit ? `&limit=${limit}` : ''}`, user.token);
    assert.equal(res.status, 200, JSON.stringify(res));
    seqs.push(...res.body.operations.map((o) => o.server_seq));
    cursor = res.body.server_cursor;
    if (!res.body.has_more) return seqs;
  }
  throw new Error('pull did not finish');
}

const isGapFree = (seqs) => seqs.every((s, i) => s === i + 1);

test('personal sync', async (t) => {
  const alice = await server.register('alice');
  const bob = await server.register('bob');
  const ws = alice.workspace_id;
  const laptop = await device(alice);
  const phone = await device(alice);

  await t.test('an op from a device with a low counter is not skipped by the cursor', async () => {
    const first = await call('POST', '/sync/push', alice.token, { workspace_id: ws, device_id: laptop, operations: [op(100), op(101)] });
    assert.equal(first.body.applied, 2);
    assert.equal('server_cursor' in first.body, false, 'push does not hand out a cursor');

    const pulled = await call('GET', `/sync/pull?workspaceId=${ws}&since=s:0`, alice.token);
    assert.equal(pulled.body.server_cursor, 's:2');

    await call('POST', '/sync/push', alice.token, { workspace_id: ws, device_id: phone, operations: [op(1), op(2)] });
    const next = await call('GET', `/sync/pull?workspaceId=${ws}&since=${pulled.body.server_cursor}`, alice.token);
    assert.deepEqual(next.body.operations.map((o) => o.sequence_number), [1, 2]);
    assert.deepEqual(next.body.operations.map((o) => o.server_seq), [3, 4]);
    assert.equal(next.body.server_cursor, 's:4');
  });

  await t.test('a resent op is a duplicate; its id cannot be taken into another workspace', async () => {
    const sent = op(3);
    await call('POST', '/sync/push', alice.token, { workspace_id: ws, device_id: phone, operations: [sent] });
    const again = await call('POST', '/sync/push', alice.token, { workspace_id: ws, device_id: phone, operations: [sent] });
    assert.equal(again.body.results[0].status, 'duplicate');

    const bobDevice = await device(bob);
    const taken = await call('POST', '/sync/push', bob.token, { workspace_id: bob.workspace_id, device_id: bobDevice, operations: [{ ...op(1), id: sent.id }] });
    assert.equal(taken.body.results[0].status, 'rejected');
  });

  await t.test('an unknown table name never reaches SQL', async () => {
    const res = await call('POST', '/sync/push', alice.token, { workspace_id: ws, device_id: phone, operations: [op(4, { target_table: 'users; drop table users' })] });
    assert.equal(res.body.results[0].status, 'rejected');
  });

  await t.test('paged pulls return every op once, in order', async () => {
    await call('POST', '/sync/push', alice.token, { workspace_id: ws, device_id: laptop, operations: Array.from({ length: 7 }, (_, i) => op(200 + i)) });
    const seqs = await pullAll(alice, ws, 3);
    assert.equal(seqs.length, 12);
    assert.equal(isGapFree(seqs), true, seqs.join());
  });

  await t.test('cursors: an old numeric cursor restarts from the beginning, junk is refused', async () => {
    const legacy = await call('GET', `/sync/pull?workspaceId=${ws}&since=1735689600000`, alice.token);
    assert.equal(legacy.status, 200);
    assert.equal(legacy.body.operations[0].server_seq, 1);
    assert.equal(typeof legacy.body.operations[0].server_seq, 'number');
    const junk = await call('GET', `/sync/pull?workspaceId=${ws}&since=s:abc`, alice.token);
    assert.equal(junk.status, 400);
  });

  await t.test("another user can neither read nor write the workspace", async () => {
    const bobDevice = await device(bob);
    assert.equal((await call('GET', `/sync/pull?workspaceId=${ws}&since=s:0`, bob.token)).status, 404);
    assert.equal((await call('POST', '/sync/push', bob.token, { workspace_id: ws, device_id: bobDevice, operations: [op(1)] })).status, 404);
  });

  await t.test('parallel pushes from two devices get distinct, gap-free numbers', async () => {
    const before = (await pullAll(alice, ws)).length;
    const responses = await Promise.all([
      ...Array.from({ length: 10 }, (_, i) => call('POST', '/sync/push', alice.token, { workspace_id: ws, device_id: laptop, operations: [op(300 + i)] })),
      ...Array.from({ length: 10 }, (_, i) => call('POST', '/sync/push', alice.token, { workspace_id: ws, device_id: phone, operations: [op(400 + i)] })),
    ]);
    assert.equal(responses.every((r) => r.body.applied === 1), true);
    const seqs = await pullAll(alice, ws);
    assert.equal(seqs.length, before + 20);
    assert.equal(isGapFree(seqs), true, seqs.join());
  });
});

test('project collaboration', async (t) => {
  const owner = await server.register('owner');
  const editor = await server.register('editor');
  const outsider = await server.register('outsider');
  const projectId = `proj-${uuid()}`;

  const created = await call('POST', '/collab/projects', owner.token, { id: projectId, name: 'Integration', kind: 'empirical', owner_user_id: owner.user.id });
  assert.equal(created.status < 300, true, JSON.stringify(created));
  const added = await call('POST', `/collab/projects/${projectId}/memberships`, owner.token, { user_id: editor.user.id, role: 'editor', display_name: 'editor' });
  assert.equal(added.status < 300, true, JSON.stringify(added));

  let n = 0;
  const collabOp = (clientId, createdAt) => ({ id: `${clientId}-${++n}`, clientId, projectId, kind: 'activity-logged', payload: JSON.stringify({ n }), createdAt });
  const pull = (user, clientId, since) => call('GET', `/collab/projects/${projectId}/pull?client_id=${clientId}&since=${since}&limit=500`, user.token);

  await t.test("an op from a writer whose clock is behind still arrives after the reader's cursor", async () => {
    const pushed = await call('POST', `/collab/projects/${projectId}/push`, owner.token, { client_id: 'owner-1', ops: [collabOp('owner-1', '2026-12-02T12:00:00Z')] });
    assert.equal(pushed.body.accepted.length, 1, JSON.stringify(pushed.body));
    const first = await pull(editor, 'editor-1', '');
    assert.equal(first.body.ops.length, 1);
    assert.equal(first.body.cursor, 's:1');

    await call('POST', `/collab/projects/${projectId}/push`, editor.token, { client_id: 'editor-1', ops: [collabOp('editor-1', '2020-01-01T00:00:00Z')] });
    const later = await pull(owner, 'owner-1', 's:1');
    assert.deepEqual(later.body.ops.map((o) => o.seq), [2]);
  });

  await t.test('parallel pushes from two members get distinct, gap-free numbers', async () => {
    const responses = await Promise.all(Array.from({ length: 10 }, (_, i) => {
      const [user, clientId] = i % 2 ? [owner, 'owner-1'] : [editor, 'editor-1'];
      return call('POST', `/collab/projects/${projectId}/push`, user.token, { client_id: clientId, ops: [collabOp(clientId)] });
    }));
    assert.equal(responses.every((r) => r.status === 200 && r.body.accepted.length === 1), true);
    const seqs = (await pull(owner, 'nobody', 's:0')).body.ops.map((o) => o.seq);
    assert.equal(seqs.length, 12);
    assert.equal(isGapFree(seqs), true, seqs.join());
  });

  await t.test('someone outside the project cannot pull', async () => {
    const res = await pull(outsider, 'outsider-1', 's:0');
    assert.equal([403, 404].includes(res.status), true, JSON.stringify(res));
  });
});

test('annotation sync', async (t) => {
  async function lectureFor(tag) {
    const user = await server.register(tag);
    const mod = await call('POST', '/modules', user.token, { title: 'Module' });
    const moduleId = mod.body.id ?? mod.body.module?.id;
    const lecture = await call('POST', '/lectures', user.token, { module_id: moduleId, title: 'Lecture' });
    const lectureId = lecture.body.id ?? lecture.body.lecture?.id;
    assert.ok(lectureId, JSON.stringify(lecture));
    const doc = uuid();
    const page = uuid();
    pg.sql(DB, `
      INSERT INTO source_documents (id, lecture_id, original_filename, storage_key, mime_type, file_size_bytes)
        VALUES ('${doc}', '${lectureId}', 'a.pdf', 'k', 'application/pdf', 1);
      INSERT INTO source_pages (id, source_document_id, page_number, width, height)
        VALUES ('${page}', '${doc}', 1, 100, 100);`);
    return { token: user.token, lectureId, page };
  }
  const alice = await lectureFor('anno-alice');
  const bob = await lectureFor('anno-bob');
  const annotation = (who, id, version, text) => ({
    id, lecture_id: who.lectureId, source_page_id: who.page, annotation_type: 'highlight', text_content: text, version,
  });
  const stored = (id) => pg.sql(DB, `SELECT text_content || '|' || lecture_id FROM annotations WHERE id = '${id}'`);
  const id = uuid();

  await t.test('a newer version replaces the stored one; an older one does not', async () => {
    assert.equal((await call('POST', '/sync/annotations', alice.token, annotation(alice, id, 1, 'v1'))).body[0].status, 'saved');
    assert.equal((await call('POST', '/sync/annotations', alice.token, annotation(alice, id, 2, 'v2'))).body[0].status, 'saved');
    assert.equal((await call('POST', '/sync/annotations', alice.token, annotation(alice, id, 1, 'old'))).body[0].status, 'stale');
    assert.equal(stored(id), `v2|${alice.lectureId}`);
  });

  await t.test("reusing someone else's annotation id on your own lecture is refused", async () => {
    const res = await call('POST', '/sync/annotations', bob.token, annotation(bob, id, 99, 'hijack'));
    assert.equal(res.status, 409);
    assert.equal(stored(id), `v2|${alice.lectureId}`);
  });

  await t.test("another user's lecture can be neither written nor read", async () => {
    assert.equal((await call('POST', '/sync/annotations', bob.token, annotation(alice, uuid(), 1, 'x'))).status, 404);
    assert.equal((await call('GET', `/sync/annotations?lecture_id=${alice.lectureId}`, bob.token)).status, 404);
    const own = await call('GET', `/sync/annotations?lecture_id=${alice.lectureId}`, alice.token);
    assert.equal(own.body.length, 1);
  });
});
