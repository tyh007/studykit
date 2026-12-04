const express = require('express');
const { v4: uuidv4 } = require('uuid');
const db = require('../db');

const router = express.Router();

// ===== Device Client Registration =====

// POST /api/sync/devices — register or update a device client
router.post('/devices', async (req, res) => {
  try {
    const { device_id, label } = req.body;
    if (!device_id) {
      return res.status(400).json({ error: 'device_id is required' });
    }

    // Get user's workspace
    const ws = await db.query(
      'SELECT id FROM workspaces WHERE owner_user_id = $1 AND deleted_at IS NULL LIMIT 1',
      [req.user.id]
    );
    if (ws.rows.length === 0) {
      return res.status(400).json({ error: 'No workspace found' });
    }

    // Upsert device client — check user_id ownership to prevent cross-user leakage
    const existing = await db.query(
      'SELECT id, user_id FROM device_clients WHERE id = $1',
      [device_id]
    );

    if (existing.rows.length > 0) {
      if (existing.rows[0].user_id !== req.user.id) {
        // Device ID belongs to another user — generate a new one
        const newDeviceId = require('uuid').v4();
        await db.query(
          'INSERT INTO device_clients (id, user_id, label, last_seen_at) VALUES ($1, $2, $3, NOW())',
          [newDeviceId, req.user.id, label || req.headers['user-agent']?.substring(0, 100) || 'Unknown device']
        );
        return res.json({ device_id: newDeviceId, status: 'registered_new', previous_id_reassigned: true });
      }
      // Update last_seen for same user
      await db.query(
        'UPDATE device_clients SET last_seen_at = NOW(), label = COALESCE($1, label) WHERE id = $2',
        [label || null, device_id]
      );
      return res.json({ device_id, status: 'updated' });
    } else {
      // Register new device
      await db.query(
        'INSERT INTO device_clients (id, user_id, label, last_seen_at) VALUES ($1, $2, $3, NOW())',
        [device_id, req.user.id, label || req.headers['user-agent']?.substring(0, 100) || 'Unknown device']
      );
    }

    res.json({ device_id, status: 'registered' });
  } catch (err) {
    console.error('Device registration error:', err);
    res.status(500).json({ error: 'Failed to register device' });
  }
});

// ===== Sync Operations =====
//
// Ordering: every accepted op gets the workspace's next
// `server_seq` (1, 2, 3 …) in the order the server
// receives it, and pulls page through `server_seq`. The
// device's own `sequence_number` is only a per-device
// counter: a device that was offline, or that simply has
// made fewer edits, has lower numbers than ops other
// devices already pulled, so it can never be the cursor.
//
// Cursor format: `s:<server_seq>`. An old numeric cursor
// (a device counter handed out by the previous version)
// restarts from 0; applying an op twice is harmless.

// Only these tables carry a `version` column the conflict
// check can read. The name is matched before it is put in SQL.
const VERSIONED_TABLES = new Set(['note_blocks', 'annotations']);
const TABLE_NAME = /^[a-z][a-z0-9_]{0,62}$/;
const PULL_LIMIT = 500;

async function ownsWorkspace(workspaceId, userId) {
  const r = await db.query(
    'SELECT id FROM workspaces WHERE id = $1 AND owner_user_id = $2 AND deleted_at IS NULL',
    [workspaceId, userId]
  );
  return r.rows.length > 0;
}

function parseSyncCursor(raw) {
  if (raw === undefined || raw === '' || raw === '0') return 0;
  if (typeof raw !== 'string') return null;
  const m = /^s:(\d{1,15})$/.exec(raw);
  if (m) return Number(m[1]);
  if (/^\d{1,15}$/.test(raw)) return 0; // legacy device-counter cursor
  return null;
}

/**
 * Store one op under the workspace's next server_seq.
 * Returns 'applied', 'duplicate' (already stored for this
 * workspace; no number used) or 'taken' (the id belongs to
 * another workspace).
 */
async function insertSyncOp(workspaceId, deviceId, op) {
  const client = await db.getClient();
  try {
    await client.query('BEGIN');
    // Locks the workspace row, so numbers are handed out
    // one at a time and become visible in order.
    const next = await client.query(
      'UPDATE workspaces SET sync_next_seq = sync_next_seq + 1 WHERE id = $1 RETURNING sync_next_seq',
      [workspaceId]
    );
    if (next.rows.length === 0) throw new Error('workspace not found');
    const existing = await client.query(
      'SELECT workspace_id FROM sync_operations WHERE id = $1',
      [op.id]
    );
    if (existing.rows.length > 0) {
      await client.query('ROLLBACK');
      return existing.rows[0].workspace_id === workspaceId ? 'duplicate' : 'taken';
    }
    await client.query(
      `INSERT INTO sync_operations
         (id, workspace_id, device_id, sequence_number, server_seq, target_table, target_id,
          operation_type, patch_json, base_version, applied_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NOW())`,
      [
        op.id, workspaceId, deviceId, op.sequence_number, next.rows[0].sync_next_seq,
        op.target_table, op.target_id, op.operation_type,
        JSON.stringify(op.patch_json || {}), op.base_version ?? null,
      ]
    );
    await client.query('COMMIT');
    return 'applied';
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

// POST /api/sync/push — push pending operations to server.
// The response deliberately has no cursor: only a pull can
// tell a device what it has seen.
//
// Every op gets one entry in `results`, with a status:
//   applied / duplicate — stored (now or earlier); done.
//   conflict  — made against an older version; not stored.
//   rejected  — malformed; will never be accepted as sent.
//   failed    — server-side error; send it again later.
// An op with no entry (e.g. the request died) counts as
// not received. `conflicts`, `rejected` and `failed` list
// the same ops with their details.
router.post('/push', async (req, res) => {
  try {
    const { workspace_id, device_id, operations } = req.body;

    if (!workspace_id || !device_id || !Array.isArray(operations)) {
      return res.status(400).json({ error: 'workspace_id, device_id, and operations are required' });
    }

    if (!(await ownsWorkspace(workspace_id, req.user.id))) {
      return res.status(404).json({ error: 'Workspace not found' });
    }

    // Verify device is registered
    const deviceCheck = await db.query(
      'SELECT id FROM device_clients WHERE id = $1 AND user_id = $2',
      [device_id, req.user.id]
    );
    if (deviceCheck.rows.length === 0) {
      return res.status(400).json({ error: 'Device not registered. Call POST /api/sync/devices first.' });
    }

    await db.query(
      'UPDATE device_clients SET last_seen_at = NOW() WHERE id = $1',
      [device_id]
    );

    const results = [];
    const conflicts = [];
    const rejected = [];
    const failed = [];
    const reject = (opId, error) => {
      rejected.push({ operation_id: opId, error });
      results.push({ operation_id: opId, status: 'rejected' });
    };

    for (const op of operations) {
      const { id, sequence_number, target_table, target_id, operation_type, base_version } = op || {};

      if (!id || !sequence_number || !target_table || !target_id || !operation_type) {
        reject(id ?? null, 'missing fields');
        continue;
      }
      if (typeof target_table !== 'string' || !TABLE_NAME.test(target_table)) {
        reject(id, 'invalid target_table');
        continue;
      }

      // Conflict check: the op was made against an older version.
      if (base_version !== undefined && base_version !== null && VERSIONED_TABLES.has(target_table)) {
        const current = await db.query(
          `SELECT version FROM ${target_table} WHERE id = $1`,
          [target_id]
        );
        if (current.rows.length > 0 && current.rows[0].version > base_version) {
          conflicts.push({
            operation_id: id,
            target_id,
            target_table,
            server_version: current.rows[0].version,
            client_version: base_version,
          });
          results.push({ operation_id: id, status: 'conflict' });
          continue;
        }
      }

      try {
        const status = await insertSyncOp(workspace_id, device_id, op);
        if (status === 'taken') {
          reject(id, 'operation id already used');
        } else {
          results.push({ operation_id: id, status });
        }
      } catch (e) {
        console.error('Failed to apply sync operation:', e.message);
        // Not the client's fault: it should send this op again.
        failed.push({ operation_id: id, error: 'server error' });
        results.push({ operation_id: id, status: 'failed' });
      }
    }

    res.json({
      applied: results.filter((r) => r.status === 'applied').length,
      results,
      conflicts,
      rejected,
      failed,
    });
  } catch (err) {
    console.error('Sync push error:', err);
    res.status(500).json({ error: 'Failed to push operations' });
  }
});

// GET /api/sync/pull?workspaceId=xxx&since=s:N[&limit=n]
// Returns ops with server_seq > N, oldest first, and the
// cursor of the last one returned. Keep pulling while
// `has_more` is true.
router.get('/pull', async (req, res) => {
  try {
    const { workspaceId, since } = req.query;

    if (!workspaceId) {
      return res.status(400).json({ error: 'workspaceId query parameter is required' });
    }
    const sinceSeq = parseSyncCursor(since);
    if (sinceSeq === null) {
      return res.status(400).json({ error: 'invalid cursor' });
    }
    const requested = parseInt(req.query.limit, 10);
    const limit = Number.isFinite(requested) ? Math.min(Math.max(requested, 1), PULL_LIMIT) : PULL_LIMIT;

    if (!(await ownsWorkspace(workspaceId, req.user.id))) {
      return res.status(404).json({ error: 'Workspace not found' });
    }

    const result = await db.query(
      `SELECT id, workspace_id, device_id, sequence_number, server_seq, target_table, target_id,
              operation_type, patch_json, base_version, created_at, applied_at
       FROM sync_operations
       WHERE workspace_id = $1 AND server_seq > $2
       ORDER BY server_seq ASC
       LIMIT $3`,
      [workspaceId, sinceSeq, limit]
    );
    const operations = result.rows.map((row) => ({ ...row, server_seq: Number(row.server_seq) }));
    const last = operations[operations.length - 1];

    res.json({
      workspace_id: workspaceId,
      server_cursor: `s:${last ? last.server_seq : sinceSeq}`,
      has_more: operations.length === limit,
      operations,
      conflicts: operations.filter((o) => o.operation_type === 'conflict'),
    });
  } catch (err) {
    console.error('Sync pull error:', err);
    res.status(500).json({ error: 'Failed to pull operations' });
  }
});

// ===== Annotations sync =====

async function ownsLecture(lectureId, userId) {
  const r = await db.query(
    `SELECT l.id FROM lectures l
       JOIN modules m ON m.id = l.module_id
       JOIN workspaces w ON w.id = m.workspace_id
      WHERE l.id = $1 AND w.owner_user_id = $2 AND l.deleted_at IS NULL`,
    [lectureId, userId]
  );
  return r.rows.length > 0;
}

// POST /api/sync/annotations — batch save/update annotations (for sync)
router.post('/annotations', async (req, res) => {
  try {
    const annotations = Array.isArray(req.body) ? req.body : [req.body];

    // Check the whole batch before writing any of it.
    const checked = new Set();
    for (const a of annotations) {
      if (!a || !a.id || !a.lecture_id || !a.source_page_id || !a.annotation_type) {
        return res.status(400).json({ error: 'id, lecture_id, source_page_id, and annotation_type are required' });
      }
      if (checked.has(a.lecture_id)) continue;
      if (!(await ownsLecture(a.lecture_id, req.user.id))) {
        return res.status(404).json({ error: 'Lecture not found' });
      }
      checked.add(a.lecture_id);
    }

    const results = [];
    for (const a of annotations) {
      const {
        id, lecture_id, source_page_id, annotation_type,
        geometry_json, style_json, text_content, layer,
        created_by_device_id, version,
      } = a;

      // An existing row is only updated when it is on the same
      // (already checked) lecture, so an id taken from someone
      // else's annotation cannot overwrite it.
      const saved = await db.query(
        `INSERT INTO annotations (id, lecture_id, source_page_id, annotation_type, geometry_json, style_json, text_content, layer, created_by_device_id, version)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (id) DO UPDATE SET
           geometry_json = EXCLUDED.geometry_json,
           style_json = EXCLUDED.style_json,
           text_content = EXCLUDED.text_content,
           version = EXCLUDED.version,
           updated_at = NOW()
         WHERE annotations.version <= EXCLUDED.version
           AND annotations.lecture_id = EXCLUDED.lecture_id
         RETURNING id`,
        [
          id, lecture_id, source_page_id, annotation_type,
          JSON.stringify(geometry_json || {}), JSON.stringify(style_json || {}),
          text_content || null, layer || 'student',
          created_by_device_id || '00000000-0000-0000-0000-000000000000',
          version ?? 1,
        ]
      );

      if (saved.rows.length > 0) {
        results.push({ id, status: 'saved' });
        continue;
      }
      // Nothing written: either a newer version is already
      // stored (fine) or the id belongs to another lecture.
      const owner = await db.query('SELECT lecture_id FROM annotations WHERE id = $1', [id]);
      if (owner.rows.length > 0 && owner.rows[0].lecture_id !== lecture_id) {
        return res.status(409).json({ error: 'Annotation id already in use', id, results });
      }
      results.push({ id, status: 'stale' });
    }

    res.status(201).json(results);
  } catch (err) {
    console.error('Sync annotations error:', err);
    res.status(500).json({ error: 'Failed to sync annotations' });
  }
});

// GET /api/sync/annotations?lecture_id=xxx — get all annotations for a lecture
router.get('/annotations', async (req, res) => {
  try {
    const { lecture_id } = req.query;
    if (!lecture_id) {
      return res.status(400).json({ error: 'lecture_id query parameter is required' });
    }
    if (!(await ownsLecture(lecture_id, req.user.id))) {
      return res.status(404).json({ error: 'Lecture not found' });
    }

    const result = await db.query(
      'SELECT * FROM annotations WHERE lecture_id = $1 AND deleted_at IS NULL ORDER BY created_at',
      [lecture_id]
    );
    res.json(result.rows);
  } catch (err) {
    console.error('Get annotations error:', err);
    res.status(500).json({ error: 'Failed to get annotations' });
  }
});

module.exports = router;
