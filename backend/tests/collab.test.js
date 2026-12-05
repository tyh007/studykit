/**
 * StudyKit v0.4 — `backend/tests/collab.test.js`
 *
 * The collab API is the WP-08 Round 3
 * server-authoritative boundary for
 * cross-user collaboration. The routes
 * are the single source of truth for:
 *   - project metadata (the rows that make
 *     a project visible to its members)
 *   - membership (the (project, user) join
 *     that gates every project-scoped
 *     endpoint)
 *   - activity (the cross-user event log)
 *   - the cross-device op log (the durable
 *     record of every shared write)
 *
 * The tests use a mock `db` so they do not
 * require a live Postgres. The mock is a
 * thin in-memory store that honours the
 * same SQL fragments the routes use (the
 * route code is exercised against the mock
 * without an integration Postgres). A
 * separate integration test (run by the
 * smoke) drives the routes against a real
 * server.
 *
 * The assertions are framed around the
 * Codex Round 3 P0 invariants:
 *   P0-1: the project creator is the only
 *     one who can atomically own the
 *     project; duplicate memberships are
 *     rejected (or idempotent no-ops); a
 *     non-member cannot read or write.
 *   P0-2: the server validates every
 *     caller-claim against the database;
 *     it never trusts role / actor_id /
 *     project_id from the body alone.
 *   P0-4: op log inserts are idempotent on
 *     (client_id, id); cursors are stable
 *     across re-pulls.
 *   P0-6: the activity feed returns the
 *     writer's events to the other members
 *     in order.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

// Mock the `db` module before requiring the
// routes. The shared `mockDb` factory is
// `backend/tests/mockDb.js`; the smoke and
// the unit tests both use it.
const { makeMockDb } = require('./mockDb');

function makeMockApp() {
  // Build a minimal Express-shaped app that
  // wires `authenticateToken` (a passthrough
  // that sets `req.user` from the test's
  // auth header) and the collab router.
  const express = require('express');
  const app = express();
  // Same body limit as backend/index.js.
  app.use(express.json({ limit: '10mb' }));
  app.use((req, res, next) => {
    // Auth simulation: every test passes a
    // header `x-test-user: <userId>` and
    // `x-test-user-name: <name>`. The mock
    // auth middleware converts this into
    // `req.user` so the real
    // `authenticateToken` is not needed.
    const userId = req.headers['x-test-user'];
    if (!userId) {
      return res.status(401).json({ error: 'unauthenticated' });
    }
    req.user = {
      id: userId,
      email: req.headers['x-test-user-email'] || `${userId}@example.test`,
      display_name: req.headers['x-test-user-name'] || userId,
    };
    next();
  });
  return app;
}

function makeHarness() {
  // Replace the `db` module the routes
  // require so the test sees the mock.
  const mockDb = makeMockDb();
  const Module = require('module');
  const originalResolve = Module._resolveFilename;
  const originalLoad = Module._load;
  // We register the mock at the right path
  // so the route's `require('../db')` returns
  // it.
  const dbPath = require.resolve('../db');
  require.cache[dbPath] = { exports: mockDb, loaded: true, id: dbPath, filename: dbPath };
  // Also override the path the routes
  // require (one level up).
  const collabPath = require.resolve('../routes/collab');
  delete require.cache[collabPath];
  const router = require('../routes/collab');
  // Clean up require.cache so subsequent
  // tests get fresh routes.
  delete require.cache[collabPath];
  return { mockDb, router };
}

function seedUsers(mockDb, users) {
  for (const u of users) {
    mockDb._tables.users.set(u.id, {
      id: u.id,
      email: u.email || `${u.id}@example.test`,
      display_name: u.display_name || u.id,
    });
  }
}

function seedWorkspace(mockDb, ownerId) {
  const wsId = `ws_${ownerId}`;
  mockDb._tables.workspaces.set(wsId, {
    id: wsId,
    owner_user_id: ownerId,
    name: 'Test',
    settings_json: {},
    created_at: new Date(),
    updated_at: new Date(),
    deleted_at: null,
  });
  return wsId;
}

// ---------------------------------------------------------------------------
// P0-1: membership
// ---------------------------------------------------------------------------

test('P0-1: POST /projects creates the project + atomic owner membership in one transaction', async () => {
  const { mockDb, router } = makeHarness();
  seedUsers(mockDb, [{ id: 'u-a', display_name: 'A' }]);
  seedWorkspace(mockDb, 'u-a');
  const app = makeMockApp();
  app.use('/api/collab', router);

  const res = await postJson(app, '/api/collab/projects', {
    id: 'p-1', name: 'P1', kind: 'empirical', owner_user_id: 'u-a',
  }, { 'x-test-user': 'u-a', 'x-test-user-name': 'A' });

  assert.equal(res.status, 201, JSON.stringify(res.body));
  assert.equal(res.body.project.id, 'p-1');
  assert.equal(res.body.project.owner_user_id, 'u-a');

  // The owner membership row exists.
  const m = mockDb._tables.collab_memberships.get('p-1|u-a');
  assert.ok(m, 'owner membership must exist');
  assert.equal(m.role, 'owner');
  assert.equal(m.added_by, 'u-a');
});

test('P0-1: POST /projects refuses when owner_user_id does not match the caller', async () => {
  const { router } = makeHarness();
  const app = makeMockApp();
  app.use('/api/collab', router);
  const res = await postJson(app, '/api/collab/projects', {
    id: 'p-1', name: 'P1', kind: 'empirical', owner_user_id: 'u-other',
  }, { 'x-test-user': 'u-a' });
  assert.equal(res.status, 403);
  assert.equal(res.body.code, 'OWNER_MISMATCH');
});

test('P0-1: POST /projects/:id/memberships allows the owner to invite, but only with a non-owner role', async () => {
  const { mockDb, router } = makeHarness();
  seedUsers(mockDb, [
    { id: 'u-a', display_name: 'A' },
    { id: 'u-b', display_name: 'B' },
  ]);
  seedWorkspace(mockDb, 'u-a');
  const app = makeMockApp();
  app.use('/api/collab', router);
  // Owner creates the project.
  await postJson(app, '/api/collab/projects', {
    id: 'p-1', name: 'P1', kind: 'empirical', owner_user_id: 'u-a',
  }, { 'x-test-user': 'u-a' });

  // Owner invites B as commenter.
  const invite = await postJson(app, '/api/collab/projects/p-1/memberships', {
    user_id: 'u-b', role: 'commenter', display_name: 'B',
  }, { 'x-test-user': 'u-a' });
  assert.equal(invite.status, 200);
  assert.equal(invite.body.membership.role, 'commenter');
  assert.equal(invite.body.membership.user_id, 'u-b');

  // Owner attempts to grant `owner` — refused.
  const bad = await postJson(app, '/api/collab/projects/p-1/memberships', {
    user_id: 'u-b', role: 'owner', display_name: 'B',
  }, { 'x-test-user': 'u-a' });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.code, 'INVALID_ROLE');
});

test('v0.6: the owner invites by email; the name defaults to the one they signed up with', async () => {
  const { mockDb, router } = makeHarness();
  seedUsers(mockDb, [
    { id: 'u-a', display_name: 'A' },
    { id: 'u-b', display_name: 'Ben', email: 'ben@example.test' },
  ]);
  seedWorkspace(mockDb, 'u-a');
  const app = makeMockApp();
  app.use('/api/collab', router);
  await postJson(app, '/api/collab/projects', {
    id: 'p-1', name: 'P1', kind: 'empirical', owner_user_id: 'u-a',
  }, { 'x-test-user': 'u-a' });

  const invite = await postJson(app, '/api/collab/projects/p-1/memberships', {
    email: '  Ben@Example.TEST ', role: 'editor',
  }, { 'x-test-user': 'u-a' });
  assert.equal(invite.status, 200);
  assert.equal(invite.body.membership.user_id, 'u-b');
  assert.equal(invite.body.membership.display_name, 'Ben');
  assert.equal(invite.body.membership.role, 'editor');

  const nobody = await postJson(app, '/api/collab/projects/p-1/memberships', {
    email: 'nobody@example.test', role: 'commenter',
  }, { 'x-test-user': 'u-a' });
  assert.equal(nobody.status, 404);
  assert.equal(nobody.body.code, 'USER_NOT_FOUND');

  const self = await postJson(app, '/api/collab/projects/p-1/memberships', {
    email: 'u-a@example.test', role: 'commenter',
  }, { 'x-test-user': 'u-a' });
  assert.equal(self.status, 400);
  assert.equal(self.body.code, 'ALREADY_MEMBER');

  // Only the owner may invite.
  const notOwner = await postJson(app, '/api/collab/projects/p-1/memberships', {
    email: 'u-a@example.test', role: 'commenter',
  }, { 'x-test-user': 'u-b' });
  assert.equal(notOwner.status, 403);
});

test('P0-1: a duplicate (project, user) invite is idempotent — no second row is created', async () => {
  const { mockDb, router } = makeHarness();
  seedUsers(mockDb, [
    { id: 'u-a', display_name: 'A' },
    { id: 'u-b', display_name: 'B' },
  ]);
  seedWorkspace(mockDb, 'u-a');
  const app = makeMockApp();
  app.use('/api/collab', router);
  await postJson(app, '/api/collab/projects', {
    id: 'p-1', name: 'P1', kind: 'empirical', owner_user_id: 'u-a',
  }, { 'x-test-user': 'u-a' });

  // Two invites for the same user with
  // different roles: the second is a no-op
  // (the existing row stays).
  await postJson(app, '/api/collab/projects/p-1/memberships', {
    user_id: 'u-b', role: 'commenter', display_name: 'B',
  }, { 'x-test-user': 'u-a' });
  const second = await postJson(app, '/api/collab/projects/p-1/memberships', {
    user_id: 'u-b', role: 'editor', display_name: 'B (renamed)',
  }, { 'x-test-user': 'u-a' });
  assert.equal(second.status, 200);
  // The role did NOT change — the (project,
  // user) pair is unique and the second
  // invite is a no-op.
  const row = mockDb._tables.collab_memberships.get('p-1|u-b');
  assert.equal(row.role, 'commenter');
  assert.equal(row.display_name, 'B');
  // The (project, user) pair exists exactly
  // once.
  const dup = Array.from(mockDb._tables.collab_memberships.values()).filter(
    (m) => m.project_id === 'p-1' && m.user_id === 'u-b',
  );
  assert.equal(dup.length, 1);
});

test('P0-1: a non-member cannot list / pull / push / post activity', async () => {
  const { mockDb, router } = makeHarness();
  seedUsers(mockDb, [
    { id: 'u-a', display_name: 'A' },
    { id: 'u-c', display_name: 'C' }, // C is a user, but NOT invited
  ]);
  seedWorkspace(mockDb, 'u-a');
  const app = makeMockApp();
  app.use('/api/collab', router);
  await postJson(app, '/api/collab/projects', {
    id: 'p-1', name: 'P1', kind: 'empirical', owner_user_id: 'u-a',
  }, { 'x-test-user': 'u-a' });

  // C tries to read members.
  const r1 = await getJson(app, '/api/collab/projects/p-1/memberships', { 'x-test-user': 'u-c' });
  assert.equal(r1.status, 403);
  assert.equal(r1.body.code, 'NOT_A_MEMBER');

  // C tries to pull.
  const r2 = await getJson(app, '/api/collab/projects/p-1/pull?client_id=cli_c', { 'x-test-user': 'u-c' });
  assert.equal(r2.status, 403);

  // C tries to push.
  const r3 = await postJson(app, '/api/collab/projects/p-1/push', {
    client_id: 'cli_c', ops: [{ id: 'op_x', client_id: 'cli_c', kind: 'comment-posted', payload_json: '{}' }],
  }, { 'x-test-user': 'u-c' });
  assert.equal(r3.status, 403);

  // C tries to post an activity.
  const r4 = await postJson(app, '/api/collab/projects/p-1/activities', {
    id: 'a_x', actor_name: 'C', actor_type: 'user', kind: 'comment-posted',
    summary: 'hi', payload_json: '{}',
  }, { 'x-test-user': 'u-c' });
  assert.equal(r4.status, 403);

  // C cannot list the project either
  // (the list filter is "my memberships",
  // so C gets an empty list).
  const r5 = await getJson(app, '/api/collab/projects', { 'x-test-user': 'u-c' });
  assert.equal(r5.status, 200);
  assert.equal(r5.body.projects.length, 0);
});

test('P0-1: GET /projects returns exactly the projects the caller is a member of', async () => {
  const { mockDb, router } = makeHarness();
  seedUsers(mockDb, [
    { id: 'u-a', display_name: 'A' },
    { id: 'u-b', display_name: 'B' },
    { id: 'u-c', display_name: 'C' },
  ]);
  seedWorkspace(mockDb, 'u-a');
  const app = makeMockApp();
  app.use('/api/collab', router);
  // A creates two projects.
  await postJson(app, '/api/collab/projects', {
    id: 'p-1', name: 'P1', kind: 'empirical', owner_user_id: 'u-a',
  }, { 'x-test-user': 'u-a' });
  await postJson(app, '/api/collab/projects', {
    id: 'p-2', name: 'P2', kind: 'theoretical', owner_user_id: 'u-a',
  }, { 'x-test-user': 'u-a' });
  // A invites B to p-1, C to p-2.
  await postJson(app, '/api/collab/projects/p-1/memberships', {
    user_id: 'u-b', role: 'commenter', display_name: 'B',
  }, { 'x-test-user': 'u-a' });
  await postJson(app, '/api/collab/projects/p-2/memberships', {
    user_id: 'u-c', role: 'editor', display_name: 'C',
  }, { 'x-test-user': 'u-a' });

  // A sees both projects.
  const a = await getJson(app, '/api/collab/projects', { 'x-test-user': 'u-a' });
  assert.equal(a.body.projects.length, 2);

  // B sees only p-1.
  const b = await getJson(app, '/api/collab/projects', { 'x-test-user': 'u-b' });
  assert.equal(b.body.projects.length, 1);
  assert.equal(b.body.projects[0].id, 'p-1');
  assert.equal(b.body.projects[0].role, 'commenter');

  // C sees only p-2.
  const c = await getJson(app, '/api/collab/projects', { 'x-test-user': 'u-c' });
  assert.equal(c.body.projects.length, 1);
  assert.equal(c.body.projects[0].id, 'p-2');
  assert.equal(c.body.projects[0].role, 'editor');
});

test('P0-2: only the owner can change a member role or remove a member', async () => {
  const { mockDb, router } = makeHarness();
  seedUsers(mockDb, [
    { id: 'u-a', display_name: 'A' },
    { id: 'u-b', display_name: 'B' },
  ]);
  seedWorkspace(mockDb, 'u-a');
  const app = makeMockApp();
  app.use('/api/collab', router);
  await postJson(app, '/api/collab/projects', {
    id: 'p-1', name: 'P1', kind: 'empirical', owner_user_id: 'u-a',
  }, { 'x-test-user': 'u-a' });
  await postJson(app, '/api/collab/projects/p-1/memberships', {
    user_id: 'u-b', role: 'commenter', display_name: 'B',
  }, { 'x-test-user': 'u-a' });

  const forbidden = await postJson(
    app,
    '/api/collab/projects/p-1/memberships/u-b',
    { role: 'editor' },
    { 'x-test-user': 'u-b' },
    'PATCH',
  );
  assert.equal(forbidden.status, 403);

  const changed = await postJson(
    app,
    '/api/collab/projects/p-1/memberships/u-b',
    { role: 'editor' },
    { 'x-test-user': 'u-a' },
    'PATCH',
  );
  assert.equal(changed.status, 200);
  assert.equal(changed.body.membership.role, 'editor');

  const removed = await postJson(
    app,
    '/api/collab/projects/p-1/memberships/u-b',
    {},
    { 'x-test-user': 'u-a' },
    'DELETE',
  );
  assert.equal(removed.status, 204);
  assert.equal(mockDb._tables.collab_memberships.has('p-1|u-b'), false);
});

// ---------------------------------------------------------------------------
// P0-2 / P0-4: op log push / pull, idempotency, cursor
// ---------------------------------------------------------------------------

test('P0-4: POST /push accepts the op and marks it persisted', async () => {
  const { mockDb, router } = makeHarness();
  seedUsers(mockDb, [{ id: 'u-a', display_name: 'A' }]);
  seedWorkspace(mockDb, 'u-a');
  const app = makeMockApp();
  app.use('/api/collab', router);
  await postJson(app, '/api/collab/projects', {
    id: 'p-1', name: 'P1', kind: 'empirical', owner_user_id: 'u-a',
  }, { 'x-test-user': 'u-a' });

  const res = await postJson(app, '/api/collab/projects/p-1/push', {
    client_id: 'cli_a',
    ops: [{
      id: 'op_1', client_id: 'cli_a', kind: 'comment-posted',
      payload_json: JSON.stringify({ id: 'cmt_1', authorId: 'u-a' }),
    }],
  }, { 'x-test-user': 'u-a' });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.accepted, ['op_1']);
  assert.equal(res.body.rejected.length, 0);
  // The op row is in the log.
  assert.ok(mockDb._tables.collab_op_log.has('cli_a|op_1'));
});

test('P0-4: POST /push is idempotent on (client_id, id) — re-sent op is a no-op', async () => {
  const { mockDb, router } = makeHarness();
  seedUsers(mockDb, [{ id: 'u-a', display_name: 'A' }]);
  seedWorkspace(mockDb, 'u-a');
  const app = makeMockApp();
  app.use('/api/collab', router);
  await postJson(app, '/api/collab/projects', {
    id: 'p-1', name: 'P1', kind: 'empirical', owner_user_id: 'u-a',
  }, { 'x-test-user': 'u-a' });
  // First push.
  await postJson(app, '/api/collab/projects/p-1/push', {
    client_id: 'cli_a',
    ops: [{ id: 'op_1', client_id: 'cli_a', kind: 'comment-posted', payload_json: '{"authorId":"u-a"}' }],
  }, { 'x-test-user': 'u-a' });
  // Re-send: still 200, still accepted (the
  // server returns 200 even on dedup; the
  // client treats the dedup as success).
  const r2 = await postJson(app, '/api/collab/projects/p-1/push', {
    client_id: 'cli_a',
    ops: [{ id: 'op_1', client_id: 'cli_a', kind: 'comment-posted', payload_json: '{"authorId":"u-a"}' }],
  }, { 'x-test-user': 'u-a' });
  assert.deepEqual(r2.body.accepted, ['op_1']);
  // Exactly one row.
  const rows = Array.from(mockDb._tables.collab_op_log.values()).filter(
    (o) => o.project_id === 'p-1',
  );
  assert.equal(rows.length, 1);
});

test('P0-4: POST /push refuses ops with client_id mismatching the request body', async () => {
  const { mockDb, router } = makeHarness();
  seedUsers(mockDb, [{ id: 'u-a', display_name: 'A' }]);
  seedWorkspace(mockDb, 'u-a');
  const app = makeMockApp();
  app.use('/api/collab', router);
  await postJson(app, '/api/collab/projects', {
    id: 'p-1', name: 'P1', kind: 'empirical', owner_user_id: 'u-a',
  }, { 'x-test-user': 'u-a' });
  const res = await postJson(app, '/api/collab/projects/p-1/push', {
    client_id: 'cli_a',
    ops: [{ id: 'op_1', client_id: 'cli_other', kind: 'comment-posted', payload_json: '{}' }],
  }, { 'x-test-user': 'u-a' });
  assert.deepEqual(res.body.accepted, []);
  assert.equal(res.body.rejected.length, 1);
  assert.equal(res.body.rejected[0].reason, 'client_id mismatch');
});

test('P0-4: GET /pull returns remote ops since the cursor; filters out self-writes', async () => {
  const { mockDb, router } = makeHarness();
  seedUsers(mockDb, [
    { id: 'u-a', display_name: 'A' },
    { id: 'u-b', display_name: 'B' },
  ]);
  seedWorkspace(mockDb, 'u-a');
  const app = makeMockApp();
  app.use('/api/collab', router);
  await postJson(app, '/api/collab/projects', {
    id: 'p-1', name: 'P1', kind: 'empirical', owner_user_id: 'u-a',
  }, { 'x-test-user': 'u-a' });
  await postJson(app, '/api/collab/projects/p-1/memberships', {
    user_id: 'u-b', role: 'commenter', display_name: 'B',
  }, { 'x-test-user': 'u-a' });

  // A pushes 2 ops.
  await postJson(app, '/api/collab/projects/p-1/push', {
    client_id: 'cli_a',
    ops: [
      { id: 'op_a1', client_id: 'cli_a', kind: 'comment-posted', payload_json: '{"authorId":"u-a"}' },
      { id: 'op_a2', client_id: 'cli_a', kind: 'comment-posted', payload_json: '{"authorId":"u-a"}' },
    ],
  }, { 'x-test-user': 'u-a' });
  // B pushes 1 op.
  await postJson(app, '/api/collab/projects/p-1/push', {
    client_id: 'cli_b',
    ops: [{ id: 'op_b1', client_id: 'cli_b', kind: 'comment-posted', payload_json: '{"authorId":"u-b"}' }],
  }, { 'x-test-user': 'u-b' });

  // B pulls — sees A's 2 ops, NOT B's own.
  const r1 = await getJson(app, '/api/collab/projects/p-1/pull?client_id=cli_b', { 'x-test-user': 'u-b' });
  assert.equal(r1.status, 200);
  const ids1 = r1.body.ops.map((o) => o.id);
  assert.deepEqual(ids1, ['op_a1', 'op_a2']);

  // A pulls — sees B's 1 op, NOT A's own.
  const r2 = await getJson(app, '/api/collab/projects/p-1/pull?client_id=cli_a', { 'x-test-user': 'u-a' });
  const ids2 = r2.body.ops.map((o) => o.id);
  assert.deepEqual(ids2, ['op_b1']);

  // Cursor advances. B pulls again with
  // since=<cursor>: 0 ops.
  const r3 = await getJson(app, `/api/collab/projects/p-1/pull?client_id=cli_b&since=${r1.body.cursor}`, { 'x-test-user': 'u-b' });
  assert.equal(r3.body.ops.length, 0);
  assert.equal(r3.body.cursor, r1.body.cursor);
});

// ---------------------------------------------------------------------------
// Pull cursor is the server sequence, not the client's clock (ADR-005 §7)
// ---------------------------------------------------------------------------

async function twoMemberProject() {
  const { mockDb, router } = makeHarness();
  seedUsers(mockDb, [
    { id: 'u-a', display_name: 'A' },
    { id: 'u-b', display_name: 'B' },
  ]);
  seedWorkspace(mockDb, 'u-a');
  const app = makeMockApp();
  app.use('/api/collab', router);
  await postJson(app, '/api/collab/projects', {
    id: 'p-1', name: 'P1', kind: 'empirical', owner_user_id: 'u-a',
  }, { 'x-test-user': 'u-a' });
  await postJson(app, '/api/collab/projects/p-1/memberships', {
    user_id: 'u-b', role: 'commenter', display_name: 'B',
  }, { 'x-test-user': 'u-a' });
  const push = (user, clientId, id, createdAt) => postJson(app, '/api/collab/projects/p-1/push', {
    client_id: clientId,
    ops: [{ id, client_id: clientId, kind: 'comment-posted', payload_json: JSON.stringify({ authorId: user }), createdAt }],
  }, { 'x-test-user': user });
  const pull = (user, clientId, since) => getJson(
    app,
    `/api/collab/projects/p-1/pull?client_id=${clientId}${since ? `&since=${encodeURIComponent(since)}` : ''}`,
    { 'x-test-user': user },
  );
  return { mockDb, push, pull };
}

test('sync: an op made offline earlier but pushed later is still pulled', async () => {
  const { push, pull } = await twoMemberProject();
  // A's laptop pushes an op stamped 10:30.
  await push('u-a', 'cli_laptop', 'op_laptop', '2026-12-02T10:30:00.000Z');
  // B pulls and stores the cursor.
  const r1 = await pull('u-b', 'cli_b');
  assert.deepEqual(r1.body.ops.map((o) => o.id), ['op_laptop']);
  // A's phone was offline: its op is stamped 10:00 but only reaches the server now.
  await push('u-a', 'cli_phone', 'op_phone_offline', '2026-12-02T10:00:00.000Z');
  // B pulls from its cursor and must receive the late op.
  const r2 = await pull('u-b', 'cli_b', r1.body.cursor);
  assert.deepEqual(r2.body.ops.map((o) => o.id), ['op_phone_offline']);
  // The client's own timestamp is still reported (informational).
  assert.equal(r2.body.ops[0].createdAt, '2026-12-02T10:00:00.000Z');
});

test('sync: a device with a clock running ahead does not hide later ops', async () => {
  const { push, pull } = await twoMemberProject();
  // A device whose clock is a year ahead pushes first.
  await push('u-a', 'cli_fast_clock', 'op_future', '2027-12-02T10:00:00.000Z');
  const r1 = await pull('u-b', 'cli_b');
  assert.deepEqual(r1.body.ops.map((o) => o.id), ['op_future']);
  // A normal device pushes afterwards.
  await push('u-a', 'cli_normal', 'op_now', '2026-12-02T10:05:00.000Z');
  const r2 = await pull('u-b', 'cli_b', r1.body.cursor);
  assert.deepEqual(r2.body.ops.map((o) => o.id), ['op_now']);
});

test('sync: ops get a gap-free per-project sequence; a re-sent op does not use a number', async () => {
  const { push, pull } = await twoMemberProject();
  await push('u-a', 'cli_a', 'op_1');
  await push('u-a', 'cli_a', 'op_1'); // re-sent: idempotent
  await push('u-a', 'cli_a', 'op_2');
  const r = await pull('u-b', 'cli_b');
  assert.deepEqual(r.body.ops.map((o) => [o.id, o.seq]), [['op_1', 1], ['op_2', 2]]);
  assert.equal(r.body.cursor, 's:2');
});

test('sync: a legacy "<ms>:<id>" cursor re-pulls from the start instead of skipping ops', async () => {
  const { push, pull } = await twoMemberProject();
  await push('u-a', 'cli_a', 'op_old', '2026-12-02T09:00:00.000Z');
  await push('u-a', 'cli_a', 'op_new', '2026-12-02T11:00:00.000Z');
  // A cursor from the old client format, pointing between the two ops.
  const legacy = `${Date.parse('2026-12-02T10:00:00.000Z')}:op_x`;
  const r = await pull('u-b', 'cli_b', legacy);
  assert.deepEqual(r.body.ops.map((o) => o.id), ['op_old', 'op_new']);
  assert.equal(r.body.cursor, 's:2');
});

test('sync: a garbage cursor is rejected with 400', async () => {
  const { pull } = await twoMemberProject();
  const r = await pull('u-b', 'cli_b', 's:abc');
  assert.equal(r.status, 400);
});

// ---------------------------------------------------------------------------
// P0-6: activity
// ---------------------------------------------------------------------------

test('P0-6: activities are visible across members in created_at order', async () => {
  const { mockDb, router } = makeHarness();
  seedUsers(mockDb, [
    { id: 'u-a', display_name: 'A' },
    { id: 'u-b', display_name: 'B' },
  ]);
  seedWorkspace(mockDb, 'u-a');
  const app = makeMockApp();
  app.use('/api/collab', router);
  await postJson(app, '/api/collab/projects', {
    id: 'p-1', name: 'P1', kind: 'empirical', owner_user_id: 'u-a',
  }, { 'x-test-user': 'u-a' });
  await postJson(app, '/api/collab/projects/p-1/memberships', {
    user_id: 'u-b', role: 'commenter', display_name: 'B',
  }, { 'x-test-user': 'u-a' });

  // A posts 2 activities.
  await postJson(app, '/api/collab/projects/p-1/activities', {
    id: 'a_1', actor_name: 'A', actor_type: 'user', kind: 'comment-posted',
    summary: 'A posted', payload_json: '{}',
  }, { 'x-test-user': 'u-a' });
  await postJson(app, '/api/collab/projects/p-1/activities', {
    id: 'a_2', actor_name: 'A', actor_type: 'user', kind: 'task-shared',
    summary: 'A shared a task', payload_json: '{}',
  }, { 'x-test-user': 'u-a' });

  // B pulls the activity feed.
  const r = await getJson(app, '/api/collab/projects/p-1/activities', { 'x-test-user': 'u-b' });
  assert.equal(r.status, 200);
  const ids = r.body.activities.map((a) => a.id);
  assert.deepEqual(ids, ['a_1', 'a_2']);
  // The summary is in the body.
  assert.equal(r.body.activities[0].summary, 'A posted');
  assert.equal(r.body.activities[1].summary, 'A shared a task');
});

test('P0-6: activity actor_user_id is always req.user.id; body claim is ignored', async () => {
  const { mockDb, router } = makeHarness();
  seedUsers(mockDb, [
    { id: 'u-a', display_name: 'A' },
    { id: 'u-b', display_name: 'B' },
  ]);
  seedWorkspace(mockDb, 'u-a');
  const app = makeMockApp();
  app.use('/api/collab', router);
  await postJson(app, '/api/collab/projects', {
    id: 'p-1', name: 'P1', kind: 'empirical', owner_user_id: 'u-a',
  }, { 'x-test-user': 'u-a' });
  await postJson(app, '/api/collab/projects/p-1/memberships', {
    user_id: 'u-b', role: 'commenter', display_name: 'B',
  }, { 'x-test-user': 'u-a' });
  // B tries to claim an activity as A.
  await postJson(app, '/api/collab/projects/p-1/activities', {
    id: 'a_spoof',
    // Attempt to spoof: server must use
    // req.user.id, not the body.
    actor_user_id: 'u-a',
    actor_name: 'A',
    actor_type: 'user',
    kind: 'comment-posted',
    summary: 'spoofed',
    payload_json: '{}',
  }, { 'x-test-user': 'u-b' });
  const row = mockDb._tables.collab_activities.get('a_spoof');
  assert.equal(row.actor_user_id, 'u-b', 'server must not trust body.actor_user_id');
});

test('P0-2: canonical activities cannot claim to be AI-authored', async () => {
  const { mockDb, router } = makeHarness();
  seedUsers(mockDb, [{ id: 'u-a', display_name: 'A' }]);
  seedWorkspace(mockDb, 'u-a');
  const app = makeMockApp();
  app.use('/api/collab', router);
  await postJson(app, '/api/collab/projects', {
    id: 'p-1', name: 'P1', kind: 'empirical', owner_user_id: 'u-a',
  }, { 'x-test-user': 'u-a' });
  const res = await postJson(app, '/api/collab/projects/p-1/activities', {
    id: 'a_ai', actor_name: 'Assistant', actor_type: 'ai',
    kind: 'ai-draft-accepted', summary: 'AI wrote canonical state', payload_json: '{}',
  }, { 'x-test-user': 'u-a' });
  assert.equal(res.status, 400);
  assert.equal(res.body.code, 'INVALID_ACTOR_TYPE');
  assert.equal(mockDb._tables.collab_activities.has('a_ai'), false);
});

test('P0-6: a non-member cannot post an activity', async () => {
  const { mockDb, router } = makeHarness();
  seedUsers(mockDb, [
    { id: 'u-a', display_name: 'A' },
    { id: 'u-c', display_name: 'C' },
  ]);
  seedWorkspace(mockDb, 'u-a');
  const app = makeMockApp();
  app.use('/api/collab', router);
  await postJson(app, '/api/collab/projects', {
    id: 'p-1', name: 'P1', kind: 'empirical', owner_user_id: 'u-a',
  }, { 'x-test-user': 'u-a' });
  const r = await postJson(app, '/api/collab/projects/p-1/activities', {
    id: 'a_1', actor_name: 'C', actor_type: 'user', kind: 'comment-posted',
    summary: 'hi', payload_json: '{}',
  }, { 'x-test-user': 'u-c' });
  assert.equal(r.status, 403);
});

// ---------------------------------------------------------------------------
// HTTP helpers
// ---------------------------------------------------------------------------

function postJson(app, path, body, headers = {}, method = 'POST') {
  return new Promise((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      const data = JSON.stringify(body);
      const req = require('http').request({
        host: '127.0.0.1', port, path, method,
        headers: {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(data),
          ...headers,
        },
      }, (res) => {
        let chunks = '';
        res.on('data', (c) => { chunks += c; });
        res.on('end', () => {
          server.close();
          try { resolve({ status: res.statusCode, body: JSON.parse(chunks || '{}') }); }
          catch (e) { resolve({ status: res.statusCode, body: chunks }); }
        });
      });
      req.on('error', (err) => { server.close(); reject(err); });
      req.write(data);
      req.end();
    });
    server.on('error', reject);
  });
}

function getJson(app, path, headers = {}) {
  return new Promise((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      const req = require('http').request({
        host: '127.0.0.1', port, path, method: 'GET',
        headers: { ...headers },
      }, (res) => {
        let chunks = '';
        res.on('data', (c) => { chunks += c; });
        res.on('end', () => {
          server.close();
          try { resolve({ status: res.statusCode, body: JSON.parse(chunks || '{}') }); }
          catch (e) { resolve({ status: res.statusCode, body: chunks }); }
        });
      });
      req.on('error', (err) => { server.close(); reject(err); });
      req.end();
    });
    server.on('error', reject);
  });
}

// ---------------------------------------------------------------------------
// v0.5 P4b: shared project AI threads (ADR-003 §5)
// ---------------------------------------------------------------------------

async function aiHarness() {
  const { mockDb, router } = makeHarness();
  seedUsers(mockDb, [
    { id: 'u-a', display_name: 'A' },
    { id: 'u-e', display_name: 'E' },
    { id: 'u-c', display_name: 'C' },
    { id: 'u-v', display_name: 'V' },
  ]);
  seedWorkspace(mockDb, 'u-a');
  const app = makeMockApp();
  app.use('/api/collab', router);
  await postJson(app, '/api/collab/projects', { id: 'p-1', name: 'P1', kind: 'empirical', owner_user_id: 'u-a' }, { 'x-test-user': 'u-a' });
  for (const [user, role] of [['u-e', 'editor'], ['u-c', 'commenter'], ['u-v', 'viewer']]) {
    await postJson(app, '/api/collab/projects/p-1/memberships', { user_id: user, role, display_name: user }, { 'x-test-user': 'u-a' });
  }
  let n = 0;
  const push = async (user, kind, payload) => {
    n += 1;
    const client = `cli_${user}`;
    const res = await postJson(app, '/api/collab/projects/p-1/push', {
      client_id: client,
      ops: [{ id: `op_${n}`, client_id: client, kind, payload_json: typeof payload === 'string' ? payload : JSON.stringify(payload) }],
    }, { 'x-test-user': user });
    return res.body.rejected[0]?.reason ?? 'accepted';
  };
  return { push };
}

const thread = (over = {}) => ({ id: 't-1', projectId: 'p-1', title: 'T', visibility: 'shared', createdBy: 'u-a', createdAt: 'x', updatedAt: 'x', archivedAt: null, ...over });
const message = (over = {}) => ({ id: 'm-1', threadId: 't-1', projectId: 'p-1', role: 'user', authorId: 'u-a', body: 'hi', context: [], drafts: [], provider: null, status: 'complete', createdAt: 'x', ...over });

test('P4b: owners and editors post to shared AI threads; commenters and viewers cannot', async () => {
  const { push } = await aiHarness();
  assert.equal(await push('u-a', 'ai-thread-created', thread()), 'accepted');
  assert.equal(await push('u-a', 'ai-message-appended', message()), 'accepted');
  assert.equal(await push('u-e', 'ai-message-appended', message({ id: 'm-2', authorId: 'u-e', role: 'assistant' })), 'accepted');
  assert.match(await push('u-c', 'ai-message-appended', message({ id: 'm-3', authorId: 'u-c' })), /role commenter cannot push/);
  assert.match(await push('u-v', 'ai-thread-created', thread({ id: 't-2', createdBy: 'u-v' })), /role viewer cannot push/);
});

test('P4b: AI records must name the caller — no posting as someone else', async () => {
  const { push } = await aiHarness();
  assert.equal(await push('u-e', 'ai-thread-created', thread({ createdBy: 'u-a' })), 'thread creator mismatch');
  assert.equal(await push('u-a', 'ai-thread-created', thread()), 'accepted');
  assert.equal(await push('u-e', 'ai-message-appended', message({ authorId: 'u-a' })), 'message author mismatch');
  assert.equal(
    await push('u-e', 'ai-draft-decided', { id: 'd-1', projectId: 'p-1', threadId: 't-1', messageId: 'm-1', draftId: 'x', decision: 'applied', decidedBy: 'u-a', decidedAt: 'x', resultRef: null }),
    'decision author mismatch',
  );
  assert.equal(await push('u-e', 'ai-thread-created', thread({ createdBy: 'u-e' })), 'thread id already taken');
});

test('P4b: messages need a shared thread in the same project; private threads never sync', async () => {
  const { push } = await aiHarness();
  assert.equal(await push('u-a', 'ai-message-appended', message()), 'thread is not shared in this project');
  assert.equal(await push('u-a', 'ai-thread-created', thread({ visibility: 'private' })), 'only shared threads are synced');
  assert.equal(await push('u-a', 'ai-thread-created', thread({ projectId: 'p-2' })), 'payload projectId mismatch');
  assert.equal(await push('u-a', 'ai-thread-updated', thread()), 'unknown thread');
  assert.equal(await push('u-a', 'ai-thread-created', thread()), 'accepted');
  assert.equal(await push('u-e', 'ai-thread-updated', thread({ title: 'Renamed' })), 'accepted');
  assert.equal(await push('u-e', 'ai-thread-updated', thread({ createdBy: 'u-e' })), 'thread creator cannot change');
  assert.equal(await push('u-a', 'ai-message-appended', 'null'), 'invalid payload');
  assert.equal(await push('u-a', 'ai-message-appended', message({ body: 'x'.repeat(300 * 1024) })), 'payload exceeds 256 KiB');
});

// ---------------------------------------------------------------------------
// v0.5 P5b: shared brainstorms and disagreements
// ---------------------------------------------------------------------------

const groupBs = (over = {}) => ({ id: 'bs-1', projectId: 'p-1', prompt: 'Why?', groups: [], mode: 'group', createdBy: 'u-a', createdAt: 'x', updatedAt: 'x', ...over });
const idea = (over = {}) => ({ id: 'i-1', projectId: 'p-1', brainstormId: 'bs-1', text: 'Replay', groupId: null, order: 1, authorId: 'u-c', authorType: 'user', createdAt: 'x', updatedAt: 'x', ...over });
const dis = (over = {}) => ({ id: 'd-1', projectId: 'p-1', claimId: null, question: 'Older adults?', status: 'open', createdBy: 'u-e', createdAt: 'x', updatedAt: 'x', ...over });
const view = (over = {}) => ({ id: 'v-1', projectId: 'p-1', disagreementId: 'd-1', stance: 'No', evidenceIds: [], authorId: 'u-c', holder: '', createdAt: 'x', updatedAt: 'x', ...over });

test('P5b: only the person who started a group brainstorm changes it; reveals stick', async () => {
  const { push } = await aiHarness();
  assert.equal(await push('u-a', 'brainstorm-saved', groupBs({ mode: 'solo' })), 'only group brainstorms are synced');
  assert.equal(await push('u-e', 'brainstorm-saved', groupBs()), 'only the person who started a brainstorm can change it');
  assert.equal(await push('u-a', 'brainstorm-saved', groupBs()), 'accepted');
  assert.equal(await push('u-e', 'brainstorm-saved', groupBs({ createdBy: 'u-e' })), 'brainstorm id already taken');
  assert.match(await push('u-c', 'brainstorm-saved', groupBs({ createdBy: 'u-c', id: 'bs-2' })), /role commenter cannot push/);
  assert.equal(await push('u-a', 'brainstorm-saved', groupBs({ revealedAt: 'y' })), 'accepted');
  assert.equal(await push('u-a', 'brainstorm-saved', groupBs()), 'a reveal cannot be undone');
});

test('P5b: commenters write their own ideas and views; editors may group or back them; viewers read', async () => {
  const { push } = await aiHarness();
  assert.equal(await push('u-c', 'idea-saved', idea()), 'not a group brainstorm in this project');
  assert.equal(await push('u-a', 'brainstorm-saved', groupBs()), 'accepted');
  assert.equal(await push('u-c', 'idea-saved', idea()), 'accepted');
  assert.equal(await push('u-c', 'idea-saved', idea({ id: 'i-2', authorId: 'u-a' })), 'you can only change your own ideas');
  assert.equal(await push('u-e', 'idea-saved', idea({ groupId: 'g-1' })), 'accepted');
  assert.equal(await push('u-e', 'idea-saved', idea({ id: 'i-3', authorId: 'u-a' })), 'idea author mismatch');
  assert.match(await push('u-v', 'idea-saved', idea({ id: 'i-4', authorId: 'u-v' })), /role viewer cannot push/);
  assert.equal(await push('u-c', 'idea-removed', { id: 'i-1', projectId: 'p-1', brainstormId: 'bs-1', authorId: 'u-c' }), 'accepted');

  assert.equal(await push('u-c', 'disagreement-position-saved', view()), 'unknown disagreement');
  assert.match(await push('u-c', 'disagreement-saved', dis({ createdBy: 'u-c' })), /role commenter cannot push/);
  assert.equal(await push('u-e', 'disagreement-saved', dis()), 'accepted');
  assert.equal(await push('u-c', 'disagreement-position-saved', view()), 'accepted');
  assert.equal(await push('u-c', 'disagreement-position-saved', view({ id: 'v-2', authorId: 'u-e' })), 'you can only change your own views');
  assert.equal(await push('u-a', 'disagreement-position-saved', view({ evidenceIds: ['e-1'] })), 'accepted');
});

test('P5b: a disagreement keeps its creator, and a settled one stays settled', async () => {
  const { push } = await aiHarness();
  assert.equal(await push('u-a', 'disagreement-saved', dis()), 'disagreement creator mismatch');
  assert.equal(await push('u-e', 'disagreement-saved', dis()), 'accepted');
  assert.equal(await push('u-a', 'disagreement-saved', dis({ createdBy: 'u-a' })), 'disagreement creator cannot change');
  const outcome = { summary: 'Narrow it', positionId: null, settledBy: 'u-e', settledAt: 'y' };
  assert.equal(await push('u-a', 'disagreement-saved', dis({ status: 'settled', outcome })), 'outcome must name the member who settled it');
  assert.equal(await push('u-a', 'disagreement-saved', dis({ status: 'settled', outcome: { ...outcome, settledBy: 'u-a' } })), 'accepted');
  assert.equal(await push('u-e', 'disagreement-saved', dis()), 'a settled disagreement cannot be reopened');
});
