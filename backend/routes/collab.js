/**
 * StudyKit v0.4 — `backend/routes/collab`
 *
 * The Collaboration Foundation HTTP API
 * (WP-08 Round 3). The collab slice is
 * server-authoritative: membership,
 * activity, and the cross-user op log
 * live in Postgres. The client never reads
 * or writes these tables directly; it
 * always goes through this router.
 *
 * Contract surface
 * ---------------
 *
 *   GET    /api/collab/projects
 *     Lists the projects the caller is a
 *     member of. The response includes
 *     minimal metadata (name, kind, owner,
 *     role) so the client can render the
 *     Research Home project list.
 *
 *   POST   /api/collab/projects
 *     Body: { id, name, kind, owner_user_id }
 *     Creates a project + the creator's
 *     `owner` membership row in one
 *     transaction. The caller MUST be the
 *     `owner_user_id`; the server checks
 *     `req.user.id === owner_user_id`. The
 *     `id` is the client-generated project
 *     id; the server enforces the (id,
 *     workspace_id) uniqueness.
 *
 *   POST   /api/collab/projects/:id/memberships
 *     Body: { user_id, role, display_name }
 *     Invites a user to a project. Only the
 *     project's `owner` may invite. The
 *     (project_id, user_id) pair is unique;
 *     a duplicate invite is a 200 OK no-op
 *     (the existing row is returned). The
 *     role MUST be one of
 *     `editor|commenter|viewer` — the
 *     `owner` role is reserved for the
 *     atomic create-time assignment.
 *
 *   GET    /api/collab/projects/:id/memberships
 *     Lists the project's members. The
 *     caller MUST be a member. Non-members
 *     get 403.
 *
 *   GET    /api/collab/projects/:id/activities?since=...
 *     Returns the cross-user activity feed.
 *     Pagination is `(created_at, id) > since`
 *     (the client passes the `cursor` string
 *     the server returned on the previous
 *     pull; the server splits the cursor on
 *     `:` to get the millisecond + id
 *     pair).
 *
 *   POST   /api/collab/projects/:id/activities
 *     Body: { id, actor_name, actor_type,
 *             kind, target_kind, target_id,
 *             summary, body, payload_json }
 *     Appends a single activity row. The
 *     client uses this to publish a
 *     cross-user event (member-added,
 *     comment-posted, task-shared, etc.)
 *     atomically with the canonical write.
 *     The (id) is the client-generated op
 *     id; the server enforces uniqueness.
 *
 *   POST   /api/collab/projects/:id/push
 *     Body: { client_id, ops: CollabOp[] }
 *     Pushes a batch of ops to the server-side
 *     op log. Idempotent on (client_id, id):
 *     a re-sent op is a no-op. The server
 *     inserts each op in a transaction and
 *     returns `{ accepted: string[],
 *     rejected: { id, reason }[] }`. The
 *     client uses the response to mark its
 *     outbox rows `syncedAt`.
 *
 *   GET    /api/collab/projects/:id/pull?client_id=...&since=...
 *     Returns the project's op log since
 *     the caller's cursor. Self-writes
 *     (ops with `client_id === self`) are
 *     filtered out. Ops are ordered by the
 *     server sequence `seq`; the response
 *     cursor is `s:<seq>` of the last
 *     returned op (or the caller's `since`
 *     if none). A legacy `<ms>:<id>` cursor
 *     restarts from the beginning.
 *
 * Authorization
 * -------------
 *
 * Every endpoint requires a valid JWT
 * (`authenticateToken`). The caller is
 * `req.user`. Membership / project
 * authorization is enforced per endpoint:
 * a non-member calling a project-scoped
 * endpoint gets 403. The server never trusts
 * `role`, `actorId`, or `projectId` from
 * the request body — it looks them up from
 * the database using `req.user.id`.
 */

const express = require('express');
const db = require('../db');
const { chainHash, genesisHash, payloadSha256, verifyEntries } = require('../lib/hash-chain');
const { checkSave, checkRemove } = require('../lib/sync-engine');
const { collabEvents } = require('../lib/collab-events');

const router = express.Router();

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const VALID_ROLES = new Set(['owner', 'editor', 'commenter', 'viewer', 'supervisor']);
const INVITABLE_ROLES = new Set(['editor', 'commenter', 'viewer', 'supervisor']);
// v0.6 W3 (ADR-005 §6): generic entity sync. Any member may push these;
// the rule table (lib/sync-registry.json) decides per type and role.
// `entity-conflict` is written by the server only.
const ENTITY_OPS = ['entity-saved', 'entity-removed'];
// v0.5 P4b: shared project AI threads (ADR-003 §5). Only owners and
// editors post; commenters and viewers read them through pull.
const AI_THREAD_OPS = ['ai-thread-created', 'ai-thread-updated', 'ai-message-appended', 'ai-draft-decided'];
const AI_OP_MAX_BYTES = 256 * 1024;

/**
 * The shared thread `threadId` in `projectId`, as first published, or
 * null. A thread exists on the server only once an `ai-thread-created`
 * op for it was accepted; private threads are never pushed.
 */
async function findSharedThread(projectId, threadId) {
  const result = await db.query(
    "SELECT payload_json FROM collab_op_log WHERE project_id = $1 AND kind = 'ai-thread-created'",
    [projectId],
  );
  for (const row of result.rows) {
    try {
      const t = JSON.parse(row.payload_json);
      if (t && t.id === threadId) return t;
    } catch {
      /* ignore malformed rows */
    }
  }
  return null;
}

/**
 * Validate an AI thread op against the caller. Returns a rejection
 * reason, or null when the op may be stored. AI never posts as itself
 * or as someone else: every record names the member who wrote or
 * requested it, and that must be the caller.
 */
async function checkAiThreadOp(kind, parsed, rawPayload, projectId, userId) {
  if (Buffer.byteLength(rawPayload, 'utf8') > AI_OP_MAX_BYTES) return 'payload exceeds 256 KiB';
  if (!parsed || typeof parsed !== 'object') return 'invalid payload';
  if (parsed.projectId !== projectId) return 'payload projectId mismatch';
  switch (kind) {
    case 'ai-thread-created':
    case 'ai-thread-updated': {
      if (typeof parsed.id !== 'string' || !parsed.id) return 'thread id missing';
      if (parsed.visibility !== 'shared') return 'only shared threads are synced';
      const existing = await findSharedThread(projectId, parsed.id);
      if (kind === 'ai-thread-created') {
        if (parsed.createdBy !== userId) return 'thread creator mismatch';
        if (existing && existing.createdBy !== userId) return 'thread id already taken';
        return null;
      }
      if (!existing) return 'unknown thread';
      if (parsed.createdBy !== existing.createdBy) return 'thread creator cannot change';
      return null;
    }
    case 'ai-message-appended': {
      if (parsed.authorId !== userId) return 'message author mismatch';
      if (parsed.role !== 'user' && parsed.role !== 'assistant') return 'invalid message role';
      if (!(await findSharedThread(projectId, parsed.threadId))) return 'thread is not shared in this project';
      return null;
    }
    case 'ai-draft-decided': {
      if (parsed.decidedBy !== userId) return 'decision author mismatch';
      if (parsed.decision !== 'applied' && parsed.decision !== 'rejected') return 'invalid decision';
      if (!(await findSharedThread(projectId, parsed.threadId))) return 'thread is not shared in this project';
      return null;
    }
    default:
      return 'unknown AI op';
  }
}

// v0.5 P5b: shared brainstorms (brainwriting) and disagreements.
// Owners and editors run them; commenters add and change their own ideas
// and views; viewers read. Nobody writes as someone else.
const THINKING_OPS = ['brainstorm-saved', 'idea-saved', 'idea-removed', 'disagreement-saved', 'disagreement-position-saved'];
const THINKING_CONTRIBUTOR_OPS = ['idea-saved', 'idea-removed', 'disagreement-position-saved'];
const THINKING_MANAGERS = new Set(['owner', 'editor']);

/** The latest payload pushed for row `id` with op `kind`, or null. */
async function findLatestPayload(projectId, kind, id) {
  const result = await db.query(
    'SELECT payload_json FROM collab_op_log WHERE project_id = $1 AND kind = $2 ORDER BY seq ASC',
    [projectId, kind],
  );
  let latest = null;
  for (const row of result.rows) {
    try {
      const p = JSON.parse(row.payload_json);
      if (p && p.id === id) latest = p;
    } catch {
      /* ignore malformed rows */
    }
  }
  return latest;
}

/**
 * Validate a brainstorm or disagreement op against the caller. Returns a
 * rejection reason, or null when the op may be stored. A member may
 * change someone else's row only as an owner or editor, and only a row
 * that already exists with that author (grouping an idea, backing a view).
 */
async function checkThinkingOp(kind, parsed, rawPayload, projectId, userId, role) {
  if (Buffer.byteLength(rawPayload, 'utf8') > AI_OP_MAX_BYTES) return 'payload exceeds 256 KiB';
  if (!parsed || typeof parsed !== 'object') return 'invalid payload';
  if (parsed.projectId !== projectId) return 'payload projectId mismatch';
  if (typeof parsed.id !== 'string' || !parsed.id) return 'id missing';
  const manager = THINKING_MANAGERS.has(role);
  switch (kind) {
    case 'brainstorm-saved': {
      if (parsed.mode !== 'group') return 'only group brainstorms are synced';
      if (parsed.createdBy !== userId) return 'only the person who started a brainstorm can change it';
      const existing = await findLatestPayload(projectId, 'brainstorm-saved', parsed.id);
      if (existing && existing.createdBy !== userId) return 'brainstorm id already taken';
      if (existing && existing.revealedAt && !parsed.revealedAt) return 'a reveal cannot be undone';
      return null;
    }
    case 'idea-saved':
    case 'idea-removed': {
      if (typeof parsed.brainstormId !== 'string') return 'brainstormId missing';
      if (!(await findLatestPayload(projectId, 'brainstorm-saved', parsed.brainstormId))) return 'not a group brainstorm in this project';
      if (parsed.authorId === userId) return null;
      if (!manager) return 'you can only change your own ideas';
      const existing = await findLatestPayload(projectId, 'idea-saved', parsed.id);
      if (!existing || existing.authorId !== parsed.authorId) return 'idea author mismatch';
      return null;
    }
    case 'disagreement-saved': {
      const existing = await findLatestPayload(projectId, 'disagreement-saved', parsed.id);
      if (!existing) {
        if (parsed.createdBy !== userId) return 'disagreement creator mismatch';
        return null;
      }
      if (existing.createdBy !== parsed.createdBy) return 'disagreement creator cannot change';
      if (existing.status === 'settled' && parsed.status !== 'settled') return 'a settled disagreement cannot be reopened';
      if (existing.status !== 'settled' && parsed.status === 'settled' && parsed.outcome?.settledBy !== userId) {
        return 'outcome must name the member who settled it';
      }
      return null;
    }
    case 'disagreement-position-saved': {
      if (typeof parsed.disagreementId !== 'string') return 'disagreementId missing';
      const d = await findLatestPayload(projectId, 'disagreement-saved', parsed.disagreementId);
      if (!d) return 'unknown disagreement';
      if (parsed.authorId === userId) return null;
      if (!manager) return 'you can only change your own views';
      const existing = await findLatestPayload(projectId, 'disagreement-position-saved', parsed.id);
      if (!existing || existing.authorId !== parsed.authorId) return 'view author mismatch';
      return null;
    }
    default:
      return 'unknown op';
  }
}

const ROLE_ALLOWED_OPS = {
  owner: new Set([
    'member-added', 'member-role-changed', 'member-removed',
    'comment-posted', 'comment-resolved', 'activity-logged',
    'task-shared', 'task-assigned', 'task-status-changed',
    'conflict-detected',
    ...AI_THREAD_OPS,
    ...THINKING_OPS,
  ]),
  editor: new Set([
    'comment-posted', 'comment-resolved', 'activity-logged',
    'task-shared', 'task-assigned', 'task-status-changed',
    'conflict-detected',
    ...AI_THREAD_OPS,
    ...THINKING_OPS,
  ]),
  commenter: new Set(['comment-posted', 'activity-logged', ...THINKING_CONTRIBUTOR_OPS]),
  viewer: new Set(),
  // ADR-005 §9: comments and posts; never changes anyone's work.
  supervisor: new Set(['comment-posted', 'activity-logged']),
};
for (const role of Object.keys(ROLE_ALLOWED_OPS)) for (const kind of ENTITY_OPS) ROLE_ALLOWED_OPS[role].add(kind);

/**
 * Verify the caller is a member of `projectId`.
 * Returns the membership row on success; throws
 * a tagged error (`{ status, code }`) on
 * failure. The error is caught by the route and
 * turned into a JSON response.
 */
async function requireMembership(req, projectId) {
  const result = await db.query(
    'SELECT project_id, user_id, role, display_name FROM collab_memberships WHERE project_id = $1 AND user_id = $2',
    [projectId, req.user.id],
  );
  if (result.rows.length === 0) {
    const e = new Error('forbidden');
    e.status = 403;
    e.code = 'NOT_A_MEMBER';
    throw e;
  }
  return result.rows[0];
}

/**
 * Require the caller has the `owner` role on
 * `projectId`. Throws 403 on failure.
 */
async function requireOwner(req, projectId) {
  const membership = await requireMembership(req, projectId);
  if (membership.role !== 'owner') {
    const e = new Error('forbidden');
    e.status = 403;
    e.code = 'NOT_OWNER';
    throw e;
  }
  return membership;
}

/**
 * Convert a tagged error to a JSON response.
 * The `asyncHandler` wrapper calls this.
 */
function sendError(res, err) {
  if (err.status === 403) {
    return res.status(403).json({ error: err.message, code: err.code });
  }
  if (err.status === 400) {
    return res.status(400).json({ error: err.message, code: err.code });
  }
  if (err.status === 404) {
    return res.status(404).json({ error: err.message, code: err.code });
  }
  if (err.status === 409) {
    return res.status(409).json({ error: err.message, code: err.code });
  }
  return res.status(500).json({ error: 'Internal server error' });
}

function asyncHandler(fn) {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch((err) => {
      console.error('collab route error:', err);
      if (err.status) return sendError(res, err);
      return res.status(500).json({ error: 'Internal server error' });
    });
  };
}

// ---------------------------------------------------------------------------
// Projects
// ---------------------------------------------------------------------------

// GET /api/collab/projects — list projects the caller is a member of.
router.get('/projects', asyncHandler(async (req, res) => {
  const result = await db.query(
    `SELECT p.id, p.workspace_id, p.name, p.kind, p.owner_user_id,
            p.created_at, p.updated_at,
            m.role
       FROM collab_projects p
       JOIN collab_memberships m
         ON m.project_id = p.id
        AND m.user_id = $1
      WHERE p.deleted_at IS NULL
      ORDER BY p.created_at DESC`,
    [req.user.id],
  );
  res.json({ projects: result.rows });
}));

// POST /api/collab/projects — atomic create + owner membership.
// The caller MUST be `req.user.id`. The server
// uses a single transaction; either both rows
// commit or neither does.
router.post('/projects', asyncHandler(async (req, res) => {
  const { id, name, kind, owner_user_id } = req.body;
  if (!id || !name || !kind || !owner_user_id) {
    return res.status(400).json({ error: 'id, name, kind, owner_user_id are required' });
  }
  if (owner_user_id !== req.user.id) {
    return res.status(403).json({ error: 'owner_user_id must match the authenticated user', code: 'OWNER_MISMATCH' });
  }
  if (name.length > 200) {
    return res.status(400).json({ error: 'name is too long' });
  }

  // The caller's workspace is the auto-bound
  // workspace (every user has exactly one
  // non-deleted workspace per the existing
  // auth model).
  const ws = await db.query(
    'SELECT id FROM workspaces WHERE owner_user_id = $1 AND deleted_at IS NULL LIMIT 1',
    [req.user.id],
  );
  if (ws.rows.length === 0) {
    return res.status(400).json({ error: 'no workspace for user' });
  }
  const workspaceId = ws.rows[0].id;

  const client = await db.getClient();
  try {
    await client.query('BEGIN');
    // Idempotent: if a project with this id
    // already exists, return it. The server
    // treats (id) as the source of truth (the
    // id is the client-generated project id).
    const existing = await client.query(
      'SELECT id, workspace_id, name, kind, owner_user_id, created_at, updated_at FROM collab_projects WHERE id = $1',
      [id],
    );
    let project;
    if (existing.rows.length > 0) {
      project = existing.rows[0];
      if (project.owner_user_id !== req.user.id) {
        const e = new Error('project id is already owned by another user');
        e.status = 409;
        e.code = 'PROJECT_ID_CONFLICT';
        throw e;
      }
    } else {
      const inserted = await client.query(
        `INSERT INTO collab_projects (id, workspace_id, name, kind, owner_user_id)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, workspace_id, name, kind, owner_user_id, created_at, updated_at`,
        [id, workspaceId, name, kind, req.user.id],
      );
      project = inserted.rows[0];
    }
    // Atomic owner membership. ON CONFLICT
    // DO NOTHING so a re-create is a no-op.
    // `role` and `added_by` are explicit
    // parameters so the caller-claim surface
    // stays uniform (and the mock DB stays
    // trivial).
    await client.query(
      `INSERT INTO collab_memberships (project_id, user_id, role, added_by, display_name)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (project_id, user_id) DO NOTHING`,
      [id, req.user.id, 'owner', req.user.id, req.user.display_name || req.user.email || 'Owner'],
    );
    await client.query('COMMIT');
    res.status(existing.rows.length > 0 ? 200 : 201).json({ project });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}));

// ---------------------------------------------------------------------------
// Memberships
// ---------------------------------------------------------------------------

// POST /api/collab/projects/:id/memberships — invite a user,
// by `email` (v0.6) or `user_id`; `display_name` is optional
// (defaults to the name they signed up with).
// Only the project's `owner` may invite. The
// role is constrained to a non-owner value
// (the `owner` role is reserved for the
// atomic create-time assignment). A duplicate
// (project, user) is a no-op 200 OK.
router.post('/projects/:id/memberships', asyncHandler(async (req, res) => {
  const projectId = req.params.id;
  await requireOwner(req, projectId);
  const { role } = req.body;
  // v0.6: invite by the email someone signed up with (or, as before, by user id).
  const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  if ((!req.body.user_id && !email) || !role) {
    return res.status(400).json({ error: 'email (or user_id) and role are required' });
  }
  if (!INVITABLE_ROLES.has(role)) {
    return res.status(400).json({ error: `role must be one of ${Array.from(INVITABLE_ROLES).join('|')}`, code: 'INVALID_ROLE' });
  }
  // The invitee must already have an account.
  const userCheck = email
    ? await db.query('SELECT id, email, display_name FROM users WHERE email = $1', [email])
    : await db.query('SELECT id, email, display_name FROM users WHERE id = $1', [req.body.user_id]);
  if (userCheck.rows.length === 0) {
    return res.status(404).json({ error: 'no account with that email', code: 'USER_NOT_FOUND' });
  }
  const invitee = userCheck.rows[0];
  const user_id = invitee.id;
  if (user_id === req.user.id) {
    return res.status(400).json({ error: 'you are already in this project', code: 'ALREADY_MEMBER' });
  }
  const given = typeof req.body.display_name === 'string' ? req.body.display_name.trim().slice(0, 80) : '';
  const display_name = given || invitee.display_name || String(invitee.email || '').split('@')[0] || 'Member';
  // Idempotent: ON CONFLICT DO NOTHING + read
  // back. We use the (project_id, user_id)
  // primary key as the conflict target.
  const inserted = await db.query(
    `INSERT INTO collab_memberships (project_id, user_id, role, added_by, display_name)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (project_id, user_id) DO NOTHING
     RETURNING project_id, user_id, role, display_name, added_at`,
    [projectId, user_id, role, req.user.id, display_name],
  );
  let row;
  if (inserted.rows.length > 0) {
    row = inserted.rows[0];
  } else {
    const existing = await db.query(
      'SELECT project_id, user_id, role, display_name, added_at FROM collab_memberships WHERE project_id = $1 AND user_id = $2',
      [projectId, user_id],
    );
    row = existing.rows[0];
  }
  res.json({ membership: row });
}));

// GET /api/collab/projects/:id/memberships — list members.
// Caller MUST be a member. Non-members get 403.
router.get('/projects/:id/memberships', asyncHandler(async (req, res) => {
  const projectId = req.params.id;
  await requireMembership(req, projectId);
  const result = await db.query(
    `SELECT project_id, user_id, role, display_name, added_by, added_at
       FROM collab_memberships
      WHERE project_id = $1
      ORDER BY added_at ASC`,
    [projectId],
  );
  res.json({ memberships: result.rows });
}));

// PATCH /api/collab/projects/:id/memberships/:userId
// Owner-only role change. Ownership transfer is
// deliberately out of scope; owner cannot be
// assigned through this endpoint.
router.patch('/projects/:id/memberships/:userId', asyncHandler(async (req, res) => {
  const projectId = req.params.id;
  await requireOwner(req, projectId);
  const { role } = req.body;
  if (!INVITABLE_ROLES.has(role)) {
    return res.status(400).json({ error: 'invalid role', code: 'INVALID_ROLE' });
  }
  const updated = await db.query(
    `UPDATE collab_memberships
        SET role = $3
      WHERE project_id = $1 AND user_id = $2 AND role <> 'owner'
      RETURNING project_id, user_id, role, display_name, added_by, added_at`,
    [projectId, req.params.userId, role],
  );
  if (updated.rows.length === 0) {
    return res.status(404).json({ error: 'membership not found or is owner', code: 'MEMBERSHIP_NOT_FOUND' });
  }
  collabEvents.emit('membership', { projectId, userId: req.params.userId, role });
  res.json({ membership: updated.rows[0] });
}));

// DELETE /api/collab/projects/:id/memberships/:userId
// Owner-only removal; the project owner cannot be
// removed through this endpoint.
router.delete('/projects/:id/memberships/:userId', asyncHandler(async (req, res) => {
  const projectId = req.params.id;
  await requireOwner(req, projectId);
  const removed = await db.query(
    `DELETE FROM collab_memberships
      WHERE project_id = $1 AND user_id = $2 AND role <> 'owner'
      RETURNING user_id`,
    [projectId, req.params.userId],
  );
  if (removed.rows.length === 0) {
    return res.status(404).json({ error: 'membership not found or is owner', code: 'MEMBERSHIP_NOT_FOUND' });
  }
  collabEvents.emit('membership', { projectId, userId: req.params.userId, role: null });
  res.status(204).end();
}));

// ---------------------------------------------------------------------------
// Activities
// ---------------------------------------------------------------------------

// GET /api/collab/projects/:id/activities?since=...
// The cursor is the (createdAtMs, id) pair
// encoded as `<ms>:<id>`; we filter
// `created_at > ms OR (created_at = ms AND id > uuid)`.
// For the common case (cursor == null or
// "0"), we return the latest 200 rows.
router.get('/projects/:id/activities', asyncHandler(async (req, res) => {
  const projectId = req.params.id;
  await requireMembership(req, projectId);
  const sinceRaw = typeof req.query.since === 'string' ? req.query.since : '';
  let sinceMs = 0;
  let sinceId = null;
  if (sinceRaw && sinceRaw !== '0') {
    const sep = sinceRaw.indexOf(':');
    if (sep > 0) {
      sinceMs = Number(sinceRaw.slice(0, sep)) || 0;
      const idPart = sinceRaw.slice(sep + 1);
      sinceId = idPart || null;
    }
  }
  const limit = Math.min(parseInt(req.query.limit || '200', 10) || 200, 500);
  // We use a (created_at, id) cursor via a
  // simple query: `created_at > ms OR
  // (created_at = ms AND id > uuid)`. UUIDs
  // compare lexicographically in Postgres.
  const result = await db.query(
    `SELECT id, project_id, actor_user_id, actor_name, actor_type, kind,
            target_kind, target_id, summary, body, payload_json, created_at
       FROM collab_activities
      WHERE project_id = $1
        AND (
          (CAST(EXTRACT(EPOCH FROM created_at) * 1000 AS BIGINT) > $2)
          OR (CAST(EXTRACT(EPOCH FROM created_at) * 1000 AS BIGINT) = $2 AND ($3::text IS NULL OR id > $3::text))
        )
      ORDER BY created_at ASC, id ASC
      LIMIT $4`,
    [projectId, sinceMs, sinceId, limit],
  );
  const last = result.rows[result.rows.length - 1];
  const cursor = last
    ? `${Date.parse(last.created_at.toISOString ? last.created_at.toISOString() : last.created_at)}:${last.id}`
    : sinceRaw || '0';
  res.json({ activities: result.rows, cursor });
}));

// POST /api/collab/projects/:id/activities
// Append a single activity row. The id is
// the client-generated op id; the server
// enforces uniqueness. The (id) is the
// dedupe key for retries.
router.post('/projects/:id/activities', asyncHandler(async (req, res) => {
  const projectId = req.params.id;
  await requireMembership(req, projectId);
  const {
    id, actor_name, actor_type, kind,
    target_kind, target_id, summary, body, payload_json,
  } = req.body;
  if (!id || !actor_name || !actor_type || !kind || !summary || !payload_json) {
    return res.status(400).json({ error: 'id, actor_name, actor_type, kind, summary, payload_json are required' });
  }
  if (actor_type !== 'user') {
    return res.status(400).json({
      error: 'canonical activity must be user-authored',
      code: 'INVALID_ACTOR_TYPE',
    });
  }
  // The actor is always the authenticated
  // user; we never trust an actor_id from
  // the body.
  const inserted = await db.query(
    `INSERT INTO collab_activities
       (id, project_id, actor_user_id, actor_name, actor_type, kind,
        target_kind, target_id, summary, body, payload_json)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     ON CONFLICT (id) DO NOTHING
     RETURNING id, created_at`,
    [
      id, projectId, req.user.id,
      req.user.display_name || req.user.email || actor_name,
      'user', kind,
      target_kind || null, target_id || null,
      summary, body || '', payload_json,
    ],
  );
  // Whether the row was new or a duplicate,
  // we return 200 OK. The client treats the
  // append as a record-only operation; the
  // real-time visibility comes from the
  // inbox pull.
  res.status(inserted.rows.length > 0 ? 201 : 200).json({
    activity: { id, project_id: projectId },
    created: inserted.rows.length > 0,
  });
}));

// ---------------------------------------------------------------------------
// Op log (cross-device sync)
// ---------------------------------------------------------------------------

/** The client's timestamp if it parses, else null. Informational only. */
function validTimestamp(value) {
  if (typeof value !== 'string' || value === '') return null;
  return Number.isNaN(Date.parse(value)) ? null : value;
}

/**
 * Append one op to the log (ADR-005 §7). Under the project row lock
 * (`UPDATE … RETURNING`), so concurrent pushes to one project are
 * serialised and numbers become visible in commit order, it:
 *
 *   - assigns the next `seq`;
 *   - records the authenticated caller as the actor;
 *   - extends the project's hash chain;
 *   - for an entity op, checks it against the record's current state
 *     (`decide`) and updates that state in the same transaction.
 *
 * A re-sent op (same client_id and id), a rejected one and one that
 * changes nothing roll back, so they use no number.
 *
 * Returns { stored: true, seq, kind } | { duplicate: true } |
 *         { unchanged: true } | { rejected: reason }.
 */
async function insertOp({ id, projectId, clientId, kind, payload, baseVersion, clientCreatedAt, actorUserId, entity }) {
  const client = await db.getClient();
  try {
    await client.query('BEGIN');
    const next = await client.query(
      'UPDATE collab_projects SET next_seq = next_seq + 1 WHERE id = $1 RETURNING next_seq, chain_head, created_at',
      [projectId],
    );
    if (next.rows.length === 0) throw new Error('project not found');
    const existing = await client.query(
      'SELECT seq FROM collab_op_log WHERE client_id = $1 AND id = $2',
      [clientId, id],
    );
    if (existing.rows.length > 0) {
      await client.query('ROLLBACK'); // idempotent re-send
      return { duplicate: true };
    }
    let storedKind = kind;
    let state = null;
    let kept = null;
    if (entity) {
      const row = await client.query(
        'SELECT payload_json, created_by_user_id, last_actor_user_id, last_seq, deleted FROM collab_entities WHERE project_id = $1 AND entity_type = $2 AND entity_id = $3',
        [projectId, entity.type, entity.id],
      );
      const r = row.rows[0];
      const current = r
        ? {
            payload: r.payload_json ? JSON.parse(r.payload_json) : null,
            createdByUserId: r.created_by_user_id,
            lastActorUserId: r.last_actor_user_id,
            lastSeq: Number(r.last_seq),
            deleted: r.deleted === true,
          }
        : null;
      const verdict = entity.decide(current);
      if (verdict.reject || verdict.effect === 'unchanged') {
        await client.query('ROLLBACK');
        return verdict.reject ? { rejected: verdict.reject } : { unchanged: true };
      }
      if (verdict.effect === 'conflict') {
        storedKind = 'entity-conflict';
        // The version that stays, so the writer can show both.
        kept = { payload: current.payload, rev: current.lastSeq, lastActorUserId: current.lastActorUserId };
      }
      else state = { removed: kind === 'entity-removed', payload: kind === 'entity-removed' ? null : entity.payloadJson, recreate: !current || current.deleted };
    }
    const seq = Number(next.rows[0].next_seq);
    const prevHash = next.rows[0].chain_head || genesisHash(projectId, next.rows[0].created_at);
    // Milliseconds, so the stored time is exactly the one hashed.
    const receivedAt = new Date().toISOString();
    const payloadHash = payloadSha256(payload);
    const hash = chainHash({
      projectId, seq, prevHash, kind: storedKind,
      entityType: entity ? entity.type : null, entityId: entity ? entity.id : null,
      payloadSha256: payloadHash, actorUserId, clientId, receivedAt,
    });
    await client.query(
      `INSERT INTO collab_op_log
         (id, project_id, client_id, kind, payload_json, base_version, seq, created_at, received_at, client_created_at,
          actor_user_id, entity_type, entity_id, payload_sha256, prev_hash, hash)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::timestamptz, $8::timestamptz, $9::timestamptz, $10, $11, $12, $13, $14, $15)`,
      [id, projectId, clientId, storedKind, payload, baseVersion, seq, receivedAt, clientCreatedAt,
        actorUserId, entity ? entity.type : null, entity ? entity.id : null, payloadHash, prevHash, hash],
    );
    await client.query(
      'UPDATE collab_projects SET chain_head = $2, chain_verified_from = COALESCE(chain_verified_from, $3) WHERE id = $1',
      [projectId, hash, seq],
    );
    if (state) {
      // A record removed earlier and added again belongs to whoever adds it.
      await client.query(
        `INSERT INTO collab_entities
           (project_id, entity_type, entity_id, payload_json, created_by_user_id, last_actor_user_id, last_seq, deleted)
         VALUES ($1, $2, $3, $4, $5, $5, $6, $7)
         ON CONFLICT (project_id, entity_type, entity_id) DO UPDATE SET
           payload_json = EXCLUDED.payload_json,
           created_by_user_id = CASE WHEN collab_entities.deleted THEN EXCLUDED.created_by_user_id ELSE collab_entities.created_by_user_id END,
           last_actor_user_id = EXCLUDED.last_actor_user_id,
           last_seq = EXCLUDED.last_seq,
           deleted = EXCLUDED.deleted`,
        [projectId, entity.type, entity.id, state.payload, actorUserId, seq, state.removed],
      );
    }
    await client.query('COMMIT');
    return { stored: true, seq, kind: storedKind, ...(kept ? { kept } : {}) };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Read a generic entity op's payload: `{ type, entity }` for a save,
 * `{ type, id }` for a removal. Returns the parts or a rejection reason.
 */
function readEntityOp(kind, parsed) {
  if (!parsed || typeof parsed !== 'object' || typeof parsed.type !== 'string') return { reject: 'entity type missing' };
  if (kind === 'entity-saved') {
    const e = parsed.entity;
    if (!e || typeof e !== 'object' || typeof e.id !== 'string') return { reject: 'entity missing' };
    return { type: parsed.type, id: e.id, entity: e, entityJson: JSON.stringify(e) };
  }
  if (typeof parsed.id !== 'string' || !parsed.id) return { reject: 'entity id missing' };
  return { type: parsed.type, id: parsed.id };
}

/**
 * Parse a pull cursor. `s:<seq>` is the current format. `0`, empty and
 * the legacy `<ms>:<id>` format (client clock based) restart from the
 * beginning: re-applying ops is idempotent, skipping them is not.
 * Returns null for anything else.
 */
function parsePullCursor(raw) {
  if (!raw || raw === '0') return 0;
  const m = /^s:(\d{1,15})$/.exec(raw);
  if (m) return Number(m[1]);
  if (/^\d+:.+$/.test(raw)) return 0;
  return null;
}

// POST /api/collab/projects/:id/push
// Idempotent on (client_id, id). A re-sent
// op is a no-op. The client uses the
// `accepted` list to mark its outbox
// `syncedAt`. The server NEVER trusts the
// op's `actorId` or `role` from the body —
// it uses `req.user.id`.
router.post('/projects/:id/push', asyncHandler(async (req, res) => {
  const projectId = req.params.id;
  const membership = await requireMembership(req, projectId);
  const { client_id, ops } = req.body;
  if (!client_id || !Array.isArray(ops)) {
    return res.status(400).json({ error: 'client_id and ops[] are required' });
  }
  const accepted = [];
  const rejected = [];
  // Entity saves kept aside because someone else changed the text first.
  const conflicts = [];
  // The seq each stored entity op got: the writer's next baseRev.
  const revs = [];
  for (const op of ops) {
    const opClientId = op && (op.clientId || op.client_id);
    const payload = op && (op.payload || op.payload_json);
    const baseVersion = op && (op.baseVersion ?? op.base_version);
    const createdAt = op && (op.createdAt || op.created_at);
    if (!op || typeof op.id !== 'string' || typeof op.kind !== 'string' || typeof payload !== 'string') {
      rejected.push({ id: op && op.id, reason: 'invalid op shape' });
      continue;
    }
    if (opClientId !== client_id) {
      rejected.push({ id: op.id, reason: 'client_id mismatch' });
      continue;
    }
    if (op.projectId && op.projectId !== projectId) {
      rejected.push({ id: op.id, reason: 'project_id mismatch' });
      continue;
    }
    if (!ROLE_ALLOWED_OPS[membership.role]?.has(op.kind)) {
      rejected.push({ id: op.id, reason: `role ${membership.role} cannot push ${op.kind}` });
      continue;
    }
    let parsed;
    try {
      parsed = JSON.parse(payload);
    } catch {
      rejected.push({ id: op.id, reason: 'payload is not valid JSON' });
      continue;
    }
    if (ENTITY_OPS.includes(op.kind)) {
      const read = readEntityOp(op.kind, parsed);
      if (read.reject) {
        rejected.push({ id: op.id, reason: read.reject });
        continue;
      }
      const decide = (current) =>
        op.kind === 'entity-saved'
          ? checkSave({
              type: read.type,
              entity: read.entity,
              rawBytes: Buffer.byteLength(read.entityJson, 'utf8'),
              role: membership.role,
              userId: req.user.id,
              projectId,
              current,
              baseRev: baseVersion === undefined || baseVersion === null || baseVersion === '' ? null : Number(baseVersion),
            })
          : checkRemove({ type: read.type, role: membership.role, userId: req.user.id, current });
      try {
        const result = await insertOp({
          id: op.id,
          projectId,
          clientId: client_id,
          kind: op.kind,
          payload,
          baseVersion: baseVersion === undefined || baseVersion === null ? null : String(baseVersion),
          clientCreatedAt: validTimestamp(createdAt),
          actorUserId: req.user.id,
          entity: { type: read.type, id: read.id, payloadJson: read.entityJson ?? null, decide },
        });
        if (result.rejected) rejected.push({ id: op.id, reason: result.rejected });
        else {
          accepted.push(op.id);
          if (result.kind === 'entity-conflict') {
            conflicts.push({ id: op.id, type: read.type, entityId: read.id, current: result.kept.payload, rev: result.kept.rev, lastActorUserId: result.kept.lastActorUserId });
          }
          if (result.seq) revs.push({ id: op.id, type: read.type, entityId: read.id, seq: result.seq });
        }
      } catch (err) {
        rejected.push({ id: op.id, reason: err.message || 'insert failed' });
      }
      continue;
    }
    try {
      if (AI_THREAD_OPS.includes(op.kind)) {
        const reason = await checkAiThreadOp(op.kind, parsed, payload, projectId, req.user.id);
        if (reason) {
          rejected.push({ id: op.id, reason });
          continue;
        }
      }
      if (THINKING_OPS.includes(op.kind)) {
        const reason = await checkThinkingOp(op.kind, parsed, payload, projectId, req.user.id, membership.role);
        if (reason) {
          rejected.push({ id: op.id, reason });
          continue;
        }
      }
      if (parsed && typeof parsed === 'object') {
        const payloadProjectId = parsed.projectId || (parsed.task && parsed.task.projectId);
        if (payloadProjectId && payloadProjectId !== projectId) {
          rejected.push({ id: op.id, reason: 'payload projectId mismatch' });
          continue;
        }
        if (op.kind === 'comment-posted' && parsed.authorId !== req.user.id) {
          rejected.push({ id: op.id, reason: 'comment author mismatch' });
          continue;
        }
        if (op.kind === 'task-assigned' && parsed.assignee?.userId) {
          const assignee = await db.query(
            'SELECT project_id, user_id, role, display_name FROM collab_memberships WHERE project_id = $1 AND user_id = $2',
            [projectId, parsed.assignee.userId],
          );
          if (assignee.rows.length === 0) {
            rejected.push({ id: op.id, reason: 'assignee is not a project member' });
            continue;
          }
        }
      }
    } catch {
      rejected.push({ id: op.id, reason: 'payload could not be checked' });
      continue;
    }
    try {
      await insertOp({
        id: op.id,
        projectId,
        clientId: client_id,
        kind: op.kind,
        payload,
        baseVersion: baseVersion || null,
        clientCreatedAt: validTimestamp(createdAt),
        actorUserId: req.user.id,
      });
      accepted.push(op.id);
    } catch (err) {
      rejected.push({ id: op.id, reason: err.message || 'insert failed' });
    }
  }
  if (accepted.length > 0 || conflicts.length > 0) {
    // Tell open sockets there is something new; they pull over HTTP.
    const head = await readHead(db, projectId).catch(() => null);
    if (head) collabEvents.emit('head', { projectId, head });
  }
  res.json({ accepted, rejected, conflicts, revs });
}));

/** The project's chain head and where integrity is claimed from. */
async function readHead(q, projectId) {
  const r = await q.query('SELECT next_seq, chain_head, chain_verified_from, created_at FROM collab_projects WHERE id = $1', [projectId]);
  const p = r.rows[0];
  if (!p) return null;
  return {
    seq: Number(p.next_seq),
    hash: p.chain_head || genesisHash(projectId, p.created_at),
    verifiedFrom: p.chain_verified_from === null || p.chain_verified_from === undefined ? null : Number(p.chain_verified_from),
    genesis: genesisHash(projectId, p.created_at),
  };
}

const iso = (v) => (v && v.toISOString ? v.toISOString() : v);

function opJson(row) {
  return {
    id: row.id,
    clientId: row.client_id,
    projectId: row.project_id,
    kind: row.kind,
    payload: row.payload_json,
    ...(row.base_version !== null && row.base_version !== undefined ? { baseVersion: row.base_version } : {}),
    seq: Number(row.seq),
    // The writer's own timestamp when it sent one (as before), else
    // the server's. Ordering never uses it.
    createdAt: iso(row.client_created_at || row.received_at),
    receivedAt: iso(row.received_at),
    // v0.6 W3: who the server says wrote it, what it is about, and its
    // place in the hash chain (so a client can check the chain).
    actorUserId: row.actor_user_id ?? null,
    entityType: row.entity_type ?? null,
    entityId: row.entity_id ?? null,
    payloadSha256: row.payload_sha256 ?? null,
    prevHash: row.prev_hash ?? null,
    hash: row.hash ?? null,
  };
}

// GET /api/collab/projects/:id/pull?client_id=...&since=...[&include_own=1]
// Returns ops since the caller's cursor, with the project's chain head.
// Self-writes (ops with client_id === self) are left out unless
// `include_own=1`: a client that checks the hash chain needs every
// entry, and skips its own when applying.
router.get('/projects/:id/pull', asyncHandler(async (req, res) => {
  const projectId = req.params.id;
  await requireMembership(req, projectId);
  const clientId = typeof req.query.client_id === 'string' ? req.query.client_id : '';
  if (!clientId) {
    return res.status(400).json({ error: 'client_id is required' });
  }
  const sinceRaw = typeof req.query.since === 'string' ? req.query.since : '';
  const sinceSeq = parsePullCursor(sinceRaw);
  if (sinceSeq === null) {
    return res.status(400).json({ error: 'invalid cursor' });
  }
  const limit = Math.min(parseInt(req.query.limit || '200', 10) || 200, 500);
  const includeOwn = req.query.include_own === '1';
  const result = await db.query(
    `SELECT id, project_id, client_id, kind, payload_json, base_version, seq, received_at, client_created_at,
            actor_user_id, entity_type, entity_id, payload_sha256, prev_hash, hash
       FROM collab_op_log
      WHERE project_id = $1
        AND ($2::text IS NULL OR client_id <> $2::text)
        AND seq > $3
      ORDER BY seq ASC
      LIMIT $4`,
    [projectId, includeOwn ? null : clientId, sinceSeq, limit],
  );
  const last = result.rows[result.rows.length - 1];
  // pg returns BIGINT as a string; sequence numbers stay far below 2^53.
  const cursor = `s:${last ? Number(last.seq) : sinceSeq}`;
  res.json({ ops: result.rows.map(opJson), cursor, head: await readHead(db, projectId) });
}));

// GET /api/collab/projects/:id/entities
// The current state of every synced record, and the seq it is correct
// at: a new member (or a device starting over) loads this, then pulls
// from that seq. Read in one snapshot so the two agree.
router.get('/projects/:id/entities', asyncHandler(async (req, res) => {
  const projectId = req.params.id;
  await requireMembership(req, projectId);
  const client = await db.getClient();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
    const head = await readHead(client, projectId);
    const rows = await client.query(
      `SELECT entity_type, entity_id, payload_json, created_by_user_id, last_actor_user_id, last_seq, deleted
         FROM collab_entities
        WHERE project_id = $1
        ORDER BY last_seq ASC`,
      [projectId],
    );
    await client.query('COMMIT');
    const live = rows.rows.filter((r) => r.deleted !== true);
    res.json({
      // Removed records are listed (without content) so a device starting
      // over removes them too and never sends them back.
      removed: rows.rows.filter((r) => r.deleted === true).map((r) => ({ type: r.entity_type, id: r.entity_id, rev: Number(r.last_seq) })),
      entities: live.map((r) => ({
        type: r.entity_type,
        id: r.entity_id,
        payload: r.payload_json,
        rev: Number(r.last_seq),
        createdByUserId: r.created_by_user_id,
        lastActorUserId: r.last_actor_user_id,
      })),
      cursor: `s:${head.seq}`,
      head,
    });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}));

// GET /api/collab/projects/:id/chain
// Recompute the whole chain on the server and say whether it holds.
// `verifiedFrom` is the seq from which integrity is claimed (ops stored
// before the chain existed were chained later and prove nothing).
router.get('/projects/:id/chain', asyncHandler(async (req, res) => {
  const projectId = req.params.id;
  await requireMembership(req, projectId);
  const head = await readHead(db, projectId);
  const rows = await db.query(
    `SELECT id, client_id, kind, payload_json, seq, received_at, actor_user_id, entity_type, entity_id, payload_sha256, prev_hash, hash
       FROM collab_op_log WHERE project_id = $1 ORDER BY seq ASC`,
    [projectId],
  );
  const result = verifyEntries(
    rows.rows.map((r) => ({
      projectId,
      seq: r.seq,
      kind: r.kind,
      entityType: r.entity_type,
      entityId: r.entity_id,
      payloadJson: r.payload_json,
      payloadSha256: r.payload_sha256,
      actorUserId: r.actor_user_id,
      clientId: r.client_id,
      receivedAt: r.received_at,
      prevHash: r.prev_hash,
      hash: r.hash,
    })),
    head.genesis,
    1,
  );
  const headMatches = result.ok && (rows.rows.length === 0 ? head.seq === 0 : result.head.seq === head.seq && result.head.hash === head.hash);
  res.json({
    ok: result.ok && headMatches,
    entries: rows.rows.length,
    head: { seq: head.seq, hash: head.hash },
    verifiedFrom: head.verifiedFrom,
    ...(result.ok ? (headMatches ? {} : { problem: 'the head does not match the last entry' }) : { brokenAt: result.seq, problem: result.problem }),
  });
}));

module.exports = router;
module.exports.readHead = readHead;
