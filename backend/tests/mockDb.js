/**
 * StudyKit v0.4 — `backend/tests/mockDb`
 *
 * In-memory implementation of the SQL fragments
 * the WP-08 Round 3 collab routes use. The
 * mock lets the round-3 smoke (and the unit
 * tests) run without a live Postgres. The mock
 * is **strict**: any SQL the routes execute
 * that the mock does not implement throws
 * (the error message lists the unhandled SQL),
 * so missing coverage surfaces immediately.
 *
 * The shape mirrors the real `db.js` (a
 * `query(text, params)` and a `getClient()`);
 * the routes are unchanged.
 */

function makeMockDb() {
  // Per-table in-memory store. The mock
  // implements the SQL the routes need; it
  // does NOT implement a full SQL parser.
  const tables = {
    users: new Map(),
    workspaces: new Map(),
    collab_projects: new Map(),
    collab_memberships: new Map(),
    collab_activities: new Map(),
    collab_op_log: new Map(),
    collab_entities: new Map(),
    personal_shelf: new Map(),
    user_preferences: new Map(),
    device_clients: new Map(),
    sync_operations: new Map(),
    // Test shortcut: a lecture row carries its owner
    // directly instead of lecture → module → workspace.
    lectures: new Map(),
    annotations: new Map(),
  };

  // Undo log of the transaction currently running through getClient().
  // Only the op-log path writes inside transactions; ROLLBACK replays it.
  let activeUndo = null;
  let shelfSeq = 0;

  const membershipKey = (pid, uid) => `${pid}|${uid}`;
  const opKey = (cid, oid) => `${cid}|${oid}`;

  function membershipRows() {
    return Array.from(tables.collab_memberships.values());
  }
  function projectRows() {
    return Array.from(tables.collab_projects.values());
  }
  function activityRows() {
    return Array.from(tables.collab_activities.values());
  }
  function opLogRows() {
    return Array.from(tables.collab_op_log.values());
  }
  function userRows() {
    return Array.from(tables.users.values());
  }
  function workspaceRows() {
    return Array.from(tables.workspaces.values());
  }

  async function query(text, params = []) {
    const sql = text.replace(/\s+/g, ' ').trim();
    if (process.env.MOCK_DB_DEBUG) {
      // eslint-disable-next-line no-console
      console.log(`[mockDb] query: ${sql.slice(0, 100)}`);
    }

    if (/^SELECT id FROM workspaces WHERE id = \$1 AND owner_user_id = \$2 AND deleted_at IS NULL$/i.test(sql)) {
      const w = tables.workspaces.get(params[0]);
      return { rows: w && w.owner_user_id === params[1] && w.deleted_at == null ? [{ id: w.id }] : [] };
    }

    if (/^UPDATE workspaces SET sync_next_seq = sync_next_seq \+ 1 WHERE id = \$1 RETURNING sync_next_seq$/i.test(sql)) {
      const w = tables.workspaces.get(params[0]);
      if (!w) return { rows: [] };
      w.sync_next_seq = (w.sync_next_seq || 0) + 1;
      if (activeUndo) activeUndo.push(() => { w.sync_next_seq -= 1; });
      return { rows: [{ sync_next_seq: String(w.sync_next_seq) }] }; // BIGINT comes back as a string
    }

    // Conflict check in /api/sync/push; tests seed `tables.note_blocks`.
    const versionRead = /^SELECT version FROM (note_blocks|annotations) WHERE id = \$1$/i.exec(sql);
    if (versionRead) {
      const row = (tables[versionRead[1]] || new Map()).get(params[0]);
      return { rows: row ? [{ version: row.version }] : [] };
    }

    if (/^SELECT workspace_id FROM sync_operations WHERE id = \$1$/i.test(sql)) {
      const row = tables.sync_operations.get(params[0]);
      return { rows: row ? [{ workspace_id: row.workspace_id }] : [] };
    }

    if (/^INSERT INTO sync_operations \(id, workspace_id, device_id, sequence_number, server_seq, target_table, target_id, operation_type, patch_json, base_version, applied_at\)/i.test(sql)) {
      const [id, wsId, deviceId, sequenceNumber, serverSeq, targetTable, targetId, opType, patchJson, baseVersion] = params;
      if (tables.sync_operations.has(id)) {
        throw new Error('duplicate key value violates unique constraint "sync_operations_pkey"');
      }
      const now = new Date();
      tables.sync_operations.set(id, {
        id, workspace_id: wsId, device_id: deviceId, sequence_number: sequenceNumber,
        server_seq: String(serverSeq), target_table: targetTable, target_id: targetId,
        operation_type: opType, patch_json: JSON.parse(patchJson), base_version: baseVersion,
        created_at: now, applied_at: now,
      });
      if (activeUndo) activeUndo.push(() => { tables.sync_operations.delete(id); });
      return { rows: [] };
    }

    if (/^SELECT id, workspace_id, device_id, sequence_number, server_seq, target_table, target_id, operation_type, patch_json, base_version, created_at, applied_at FROM sync_operations WHERE workspace_id = \$1 AND server_seq > \$2 ORDER BY server_seq ASC LIMIT \$3$/i.test(sql)) {
      const [wsId, sinceSeq, limit] = params;
      const rows = Array.from(tables.sync_operations.values())
        .filter((o) => o.workspace_id === wsId && Number(o.server_seq) > sinceSeq)
        .sort((a, b) => Number(a.server_seq) - Number(b.server_seq))
        .slice(0, limit)
        .map((o) => ({ ...o }));
      return { rows };
    }

    if (/^SELECT l\.id FROM lectures l JOIN modules m ON m\.id = l\.module_id JOIN workspaces w ON w\.id = m\.workspace_id WHERE l\.id = \$1 AND w\.owner_user_id = \$2 AND l\.deleted_at IS NULL$/i.test(sql)) {
      const l = tables.lectures.get(params[0]);
      return { rows: l && l.owner_user_id === params[1] ? [{ id: l.id }] : [] };
    }

    if (/^INSERT INTO annotations .* ON CONFLICT \(id\) DO UPDATE SET .* WHERE annotations\.version <= EXCLUDED\.version AND annotations\.lecture_id = EXCLUDED\.lecture_id RETURNING id$/i.test(sql)) {
      const [id, lectureId, pageId, type, geometry, style, text, layer, deviceId, version] = params;
      const existing = tables.annotations.get(id);
      if (existing) {
        if (!(existing.version <= version && existing.lecture_id === lectureId)) return { rows: [] };
        Object.assign(existing, { geometry_json: JSON.parse(geometry), style_json: JSON.parse(style), text_content: text, version, updated_at: new Date() });
        return { rows: [{ id }] };
      }
      const now = new Date();
      tables.annotations.set(id, {
        id, lecture_id: lectureId, source_page_id: pageId, annotation_type: type,
        geometry_json: JSON.parse(geometry), style_json: JSON.parse(style), text_content: text,
        layer, created_by_device_id: deviceId, version, created_at: now, updated_at: now, deleted_at: null,
      });
      return { rows: [{ id }] };
    }

    if (/^SELECT lecture_id FROM annotations WHERE id = \$1$/i.test(sql)) {
      const a = tables.annotations.get(params[0]);
      return { rows: a ? [{ lecture_id: a.lecture_id }] : [] };
    }

    if (/^SELECT \* FROM annotations WHERE lecture_id = \$1 AND deleted_at IS NULL ORDER BY created_at$/i.test(sql)) {
      const rows = Array.from(tables.annotations.values())
        .filter((a) => a.lecture_id === params[0] && a.deleted_at == null)
        .sort((a, b) => a.created_at - b.created_at)
        .map((a) => ({ ...a }));
      return { rows };
    }

    if (/^SELECT id FROM workspaces/i.test(sql)) {
      const [userId] = params;
      const ws = workspaceRows().filter(
        (w) => w.owner_user_id === userId && w.deleted_at == null,
      );
      return { rows: ws.map((w) => ({ id: w.id })) };
    }

    if (/^SELECT id, user_id FROM device_clients WHERE id = \$/i.test(sql)) {
      const row = tables.device_clients.get(params[0]);
      return { rows: row ? [{ id: row.id, user_id: row.user_id }] : [] };
    }

    if (/^SELECT id FROM device_clients WHERE id = \$1 AND user_id = \$2/i.test(sql)) {
      const row = tables.device_clients.get(params[0]);
      return { rows: row && row.user_id === params[1] ? [{ id: row.id }] : [] };
    }

    if (/^INSERT INTO device_clients/i.test(sql)) {
      const [id, userId, label] = params;
      tables.device_clients.set(id, {
        id,
        user_id: userId,
        label,
        last_seen_at: new Date(),
      });
      return { rows: [] };
    }

    if (/^UPDATE device_clients/i.test(sql)) {
      const id = params.length > 1 ? params[1] : params[0];
      const row = tables.device_clients.get(id);
      if (row) {
        tables.device_clients.set(id, { ...row, last_seen_at: new Date() });
      }
      return { rows: [] };
    }

    if (/^SELECT id, workspace_id, title, code, academic_term, colour, sort_order/i.test(sql)) {
      return { rows: [] };
    }

    if (/^SELECT id, workspace_id, name, description, created_at, updated_at FROM literature_projects/i.test(sql)) {
      return { rows: [] };
    }

    if (/^SELECT id, auth_status, provider_user_id, provider_display_name, created_at, disconnected_at FROM external_accounts/i.test(sql)) {
      return { rows: [] };
    }

    if (/^SELECT id, email, display_name FROM users WHERE (id|email) = \$/i.test(sql)) {
      const [key] = params;
      const byEmail = /WHERE email/i.test(sql);
      const u = byEmail ? userRows().find((x) => x.email === key) : tables.users.get(key);
      return { rows: u ? [{ id: u.id, email: u.email, display_name: u.display_name }] : [] };
    }
    if (/^SELECT id FROM users WHERE id = \$/i.test(sql)) {
      const [id] = params;
      const u = tables.users.get(id);
      return { rows: u ? [{ id: u.id }] : [] };
    }

    if (/^SELECT project_id, user_id, role, display_name FROM collab_memberships/i.test(sql)) {
      const [pid, uid] = params;
      const row = tables.collab_memberships.get(membershipKey(pid, uid));
      return { rows: row ? [row] : [] };
    }

    if (/^SELECT p\.id, p\.workspace_id, p\.name, p\.kind, p\.owner_user_id/i.test(sql)) {
      const [userId] = params;
      const myMemberships = membershipRows().filter((m) => m.user_id === userId);
      const projects = myMemberships
        .map((m) => tables.collab_projects.get(m.project_id))
        .filter((p) => p && p.deleted_at == null)
        .map((p) => {
          const m = tables.collab_memberships.get(membershipKey(p.id, userId));
          return { ...p, role: m.role };
        });
      return { rows: projects };
    }

    if (/^SELECT id, workspace_id, name, kind, owner_user_id, created_at, updated_at FROM collab_projects WHERE id = \$/i.test(sql)) {
      const [id] = params;
      const p = tables.collab_projects.get(id);
      return { rows: p ? [p] : [] };
    }

    if (/^INSERT INTO collab_projects/i.test(sql)) {
      const [id, workspaceId, name, kind, ownerUserId] = params;
      if (tables.collab_projects.has(id)) {
        return { rows: [tables.collab_projects.get(id)] };
      }
      const now = new Date();
      const row = {
        id, workspace_id: workspaceId, name, kind,
        owner_user_id: ownerUserId,
        created_at: now, updated_at: now, deleted_at: null,
        next_seq: 0,
        chain_head: null,
        chain_verified_from: null,
      };
      tables.collab_projects.set(id, row);
      return { rows: [row] };
    }

    if (/^INSERT INTO collab_memberships/i.test(sql)) {
      const [pid, uid, role, addedBy, displayName] = params;
      const key = membershipKey(pid, uid);
      if (tables.collab_memberships.has(key)) {
        return { rows: [] };
      }
      const row = {
        project_id: pid, user_id: uid, role,
        added_by: addedBy, display_name: displayName,
        added_at: new Date(),
      };
      tables.collab_memberships.set(key, row);
      return { rows: [row] };
    }

    if (/^SELECT project_id, user_id, role, display_name, (?:added_by, )?added_at FROM collab_memberships WHERE project_id = \$/i.test(sql)) {
      const [pid] = params;
      const rows = membershipRows()
        .filter((m) => m.project_id === pid)
        .sort((a, b) => a.added_at - b.added_at);
      return { rows };
    }

    if (/^UPDATE collab_memberships SET role = \$3/i.test(sql)) {
      const [pid, uid, role] = params;
      const key = membershipKey(pid, uid);
      const row = tables.collab_memberships.get(key);
      if (!row || row.role === 'owner') return { rows: [] };
      const next = { ...row, role };
      tables.collab_memberships.set(key, next);
      return { rows: [next] };
    }

    if (/^DELETE FROM collab_memberships WHERE project_id = \$1/i.test(sql)) {
      const [pid, uid] = params;
      const key = membershipKey(pid, uid);
      const row = tables.collab_memberships.get(key);
      if (!row || row.role === 'owner') return { rows: [] };
      tables.collab_memberships.delete(key);
      return { rows: [{ user_id: uid }] };
    }

    if (/^SELECT id, project_id, actor_user_id, actor_name, actor_type, kind/i.test(sql)) {
      const [pid, sinceMs, sinceId, limit] = params;
      let rows = activityRows().filter((a) => a.project_id === pid);
      rows = rows.filter((a) => {
        const ms = Date.parse(a.created_at.toISOString());
        if (ms > sinceMs) return true;
        if (ms === sinceMs && sinceId && a.id > sinceId) return true;
        return false;
      });
      rows = rows.sort((a, b) => a.created_at - b.created_at).slice(0, limit);
      return { rows };
    }

    if (/^INSERT INTO collab_activities/i.test(sql)) {
      const [id, pid, actorUserId, actorName, actorType, kind,
        targetKind, targetId, summary, body, payloadJson] = params;
      if (tables.collab_activities.has(id)) {
        return { rows: [] };
      }
      const row = {
        id, project_id: pid,
        actor_user_id: actorUserId, actor_name: actorName,
        actor_type: actorType, kind,
        target_kind: targetKind, target_id: targetId,
        summary, body, payload_json: payloadJson,
        created_at: new Date(),
      };
      tables.collab_activities.set(id, row);
      return { rows: [row] };
    }

    if (/^UPDATE collab_projects SET next_seq = next_seq \+ 1 WHERE id = \$1 RETURNING next_seq/i.test(sql)) {
      const p = tables.collab_projects.get(params[0]);
      if (!p) return { rows: [] };
      p.next_seq = (p.next_seq || 0) + 1;
      if (activeUndo) activeUndo.push(() => { p.next_seq -= 1; });
      // pg returns BIGINT as a string
      return { rows: [{ next_seq: String(p.next_seq), chain_head: p.chain_head ?? null, created_at: p.created_at }] };
    }

    if (/^UPDATE collab_projects SET chain_head = \$2, chain_verified_from = COALESCE\(chain_verified_from, \$3\) WHERE id = \$1$/i.test(sql)) {
      const p = tables.collab_projects.get(params[0]);
      const before = { chain_head: p.chain_head, chain_verified_from: p.chain_verified_from };
      p.chain_head = params[1];
      if (p.chain_verified_from === null || p.chain_verified_from === undefined) p.chain_verified_from = String(params[2]);
      if (activeUndo) activeUndo.push(() => Object.assign(p, before));
      return { rows: [] };
    }

    if (/^SELECT next_seq, chain_head, chain_verified_from, created_at FROM collab_projects WHERE id = \$1$/i.test(sql)) {
      const p = tables.collab_projects.get(params[0]);
      return { rows: p ? [{ next_seq: String(p.next_seq || 0), chain_head: p.chain_head ?? null, chain_verified_from: p.chain_verified_from ?? null, created_at: p.created_at }] : [] };
    }

    // v0.6 W7: the user's own shelf.
    if (/^SELECT entity_type, entity_id, payload_json, updated_at, seq, deleted FROM personal_shelf WHERE user_id = \$1 AND seq > \$2 ORDER BY seq ASC LIMIT \d+$/i.test(sql)) {
      const limit = Number(sql.match(/LIMIT (\d+)$/i)[1]);
      const rows = Array.from(tables.personal_shelf.values())
        .filter((r) => r.user_id === params[0] && r.seq > params[1])
        .sort((a, b) => a.seq - b.seq)
        .slice(0, limit)
        .map((r) => ({ ...r }));
      return { rows };
    }
    if (/^INSERT INTO personal_shelf .* ON CONFLICT \(user_id, entity_type, entity_id\) DO UPDATE SET .* WHERE personal_shelf.updated_at <= EXCLUDED.updated_at RETURNING seq$/i.test(sql)) {
      const [user_id, entity_type, entity_id, payload_json, updated_at, deleted] = params;
      const key = `${user_id}|${entity_type}|${entity_id}`;
      shelfSeq += 1;
      const before = tables.personal_shelf.get(key);
      if (before && before.updated_at > updated_at) return { rows: [] };
      const row = { user_id, entity_type, entity_id, payload_json, updated_at, seq: shelfSeq, deleted };
      tables.personal_shelf.set(key, row);
      return { rows: [{ seq: row.seq }] };
    }

    // v0.6: the user's interface choices.
    if (/^SELECT pref_key, value, updated_at FROM user_preferences WHERE user_id = \$1$/i.test(sql)) {
      const rows = Array.from(tables.user_preferences.values()).filter((r) => r.user_id === params[0]).map((r) => ({ ...r }));
      return { rows };
    }
    if (/^INSERT INTO user_preferences .* ON CONFLICT \(user_id, pref_key\) DO UPDATE SET .* WHERE user_preferences.updated_at <= EXCLUDED.updated_at RETURNING value$/i.test(sql)) {
      const [user_id, pref_key, value, updated_at] = params;
      const key = `${user_id}|${pref_key}`;
      const before = tables.user_preferences.get(key);
      if (before && before.updated_at > updated_at) return { rows: [] };
      tables.user_preferences.set(key, { user_id, pref_key, value, updated_at });
      return { rows: [{ value }] };
    }

    if (/^SELECT payload_json, created_by_user_id, last_actor_user_id, last_seq, deleted FROM collab_entities WHERE project_id = \$1 AND entity_type = \$2 AND entity_id = \$3$/i.test(sql)) {
      const row = tables.collab_entities.get(params.join('|'));
      return { rows: row ? [{ ...row, last_seq: String(row.last_seq) }] : [] };
    }

    if (/^INSERT INTO collab_entities .* ON CONFLICT \(project_id, entity_type, entity_id\) DO UPDATE SET/i.test(sql)) {
      const [pid, type, eid, payloadJson, actor, seq, deleted] = params;
      const key = [pid, type, eid].join('|');
      const before = tables.collab_entities.get(key);
      const row = before
        ? { ...before, payload_json: payloadJson, created_by_user_id: before.deleted ? actor : before.created_by_user_id, last_actor_user_id: actor, last_seq: seq, deleted }
        : { project_id: pid, entity_type: type, entity_id: eid, payload_json: payloadJson, created_by_user_id: actor, last_actor_user_id: actor, last_seq: seq, deleted };
      tables.collab_entities.set(key, row);
      if (activeUndo) activeUndo.push(() => (before ? tables.collab_entities.set(key, before) : tables.collab_entities.delete(key)));
      return { rows: [] };
    }

    if (/^SELECT entity_type, entity_id, payload_json, created_by_user_id, last_actor_user_id, last_seq, deleted FROM collab_entities WHERE project_id = \$1 ORDER BY last_seq ASC$/i.test(sql)) {
      const rows = Array.from(tables.collab_entities.values())
        .filter((r) => r.project_id === params[0])
        .sort((a, b) => Number(a.last_seq) - Number(b.last_seq))
        .map((r) => ({ ...r, last_seq: String(r.last_seq) }));
      return { rows };
    }

    if (/^SELECT id, client_id, kind, payload_json, seq, received_at, actor_user_id, entity_type, entity_id, payload_sha256, prev_hash, hash FROM collab_op_log WHERE project_id = \$1 ORDER BY seq ASC$/i.test(sql)) {
      return { rows: opLogRows().filter((o) => o.project_id === params[0]).sort((a, b) => Number(a.seq) - Number(b.seq)) };
    }

    if (/^SELECT seq FROM collab_op_log WHERE client_id = \$1 AND id = \$2/i.test(sql)) {
      const row = tables.collab_op_log.get(opKey(params[0], params[1]));
      return { rows: row ? [{ seq: String(row.seq) }] : [] };
    }

    if (/^INSERT INTO collab_op_log/i.test(sql)) {
      const [id, pid, clientId, kind, payloadJson, baseVersion, seq, receivedAt, clientCreatedAt,
        actorUserId, entityType, entityId, payloadSha256, prevHash, hash] = params;
      // `id` is the primary key on its own, as in schema.sql.
      if (opLogRows().some((o) => o.id === id)) {
        throw new Error('duplicate key value violates unique constraint "collab_op_log_pkey"');
      }
      const key = opKey(clientId, id);
      const at = new Date(receivedAt);
      const row = {
        id, project_id: pid, client_id: clientId,
        kind, payload_json: payloadJson,
        base_version: baseVersion,
        seq: String(seq),
        created_at: at,
        received_at: at,
        client_created_at: clientCreatedAt ? new Date(clientCreatedAt) : null,
        actor_user_id: actorUserId ?? null,
        entity_type: entityType ?? null,
        entity_id: entityId ?? null,
        payload_sha256: payloadSha256 ?? null,
        prev_hash: prevHash ?? null,
        hash: hash ?? null,
      };
      tables.collab_op_log.set(key, row);
      if (activeUndo) activeUndo.push(() => { tables.collab_op_log.delete(key); });
      return { rows: [] };
    }

    if (/^SELECT payload_json FROM collab_op_log WHERE project_id = \$1 AND kind = \$2/i.test(sql)) {
      const [pid, kind] = params;
      return { rows: opLogRows().filter((o) => o.project_id === pid && o.kind === kind).sort((a, b) => Number(a.seq) - Number(b.seq)) };
    }

    if (/^SELECT payload_json FROM collab_op_log WHERE project_id = \$1 AND kind = 'ai-thread-created'/i.test(sql)) {
      const [pid] = params;
      return { rows: opLogRows().filter((o) => o.project_id === pid && o.kind === 'ai-thread-created') };
    }

    if (/^SELECT id, project_id, client_id, kind, payload_json, base_version, seq, received_at, client_created_at, actor_user_id, entity_type, entity_id, payload_sha256, prev_hash, hash FROM collab_op_log WHERE project_id = \$1 AND \(\$2::text IS NULL OR client_id <> \$2::text\) AND seq > \$3 ORDER BY seq ASC LIMIT \$4$/i.test(sql)) {
      const [pid, clientId, sinceSeq, limit] = params;
      const rows = opLogRows()
        .filter((o) => o.project_id === pid && (clientId === null || o.client_id !== clientId) && Number(o.seq) > sinceSeq)
        .sort((a, b) => Number(a.seq) - Number(b.seq))
        .slice(0, limit);
      return { rows };
    }

    // Auth-related queries (for the smoke's
    // /api/auth/register + login flow).
    if (/^INSERT INTO users/i.test(sql)) {
      const [id, email, passwordHash, displayName, createdAt] = params;
      if (tables.users.has(id)) {
        return { rows: [] };
      }
      const row = { id, email, password_hash: passwordHash, display_name: displayName, created_at: createdAt };
      tables.users.set(id, row);
      return { rows: [row] };
    }
    if (/^INSERT INTO workspaces/i.test(sql)) {
      const [id, ownerUserId, name, settingsJson] = params;
      if (tables.workspaces.has(id)) {
        return { rows: [] };
      }
      const row = {
        id, owner_user_id: ownerUserId, name,
        settings_json: typeof settingsJson === 'string' ? JSON.parse(settingsJson) : settingsJson,
        created_at: new Date(), updated_at: new Date(), deleted_at: null,
      };
      tables.workspaces.set(id, row);
      return { rows: [row] };
    }
    if (/^SELECT \* FROM users WHERE email = \$/i.test(sql) || /^SELECT id, email, password_hash, display_name, created_at FROM users WHERE email = \$/i.test(sql) || /^SELECT id FROM users WHERE email = \$/i.test(sql)) {
      const [email] = params;
      const u = userRows().find((u) => u.email === email);
      return { rows: u ? [u] : [] };
    }
    if (/^SELECT id, email, display_name, created_at FROM users WHERE id = \$/i.test(sql)) {
      const [id] = params;
      const u = tables.users.get(id);
      return { rows: u ? [{ id: u.id, email: u.email, display_name: u.display_name, created_at: u.created_at }] : [] };
    }

    // Unhandled SQL — fail loudly so the
    // test suite surfaces missing mock
    // coverage.
    throw new Error(`mock db: unhandled SQL: ${sql}`);
  }

  async function getClient() {
    const state = { inTxn: false, undo: [] };
    const client = {
      query: async (text, params) => {
        const sql = text.replace(/\s+/g, ' ').trim();
        if (sql === 'BEGIN' || sql === 'BEGIN ISOLATION LEVEL REPEATABLE READ') { state.inTxn = true; state.undo = []; return { rows: [] }; }
        if (sql === 'COMMIT') { state.inTxn = false; state.undo = []; return { rows: [] }; }
        if (sql === 'ROLLBACK') {
          state.inTxn = false;
          state.undo.reverse().forEach((fn) => fn());
          state.undo = [];
          return { rows: [] };
        }
        // query() is synchronous up to its return, so this cannot leak
        // into another caller's statement.
        activeUndo = state.inTxn ? state.undo : null;
        try {
          return await query(text, params);
        } finally {
          activeUndo = null;
        }
      },
      release: () => undefined,
    };
    return client;
  }

  // Auto-seed a workspace for a new user
  // (matches the real backend's behaviour on
  // register).
  function seedWorkspaceForUser(userId) {
    const wsId = `ws_${userId}`;
    if (!tables.workspaces.has(wsId)) {
      tables.workspaces.set(wsId, {
        id: wsId,
        owner_user_id: userId,
        name: 'Default',
        settings_json: {},
        created_at: new Date(),
        updated_at: new Date(),
        deleted_at: null,
      });
    }
    return wsId;
  }

  return { query, getClient, _tables: tables, seedWorkspaceForUser };
}

module.exports = { makeMockDb };
