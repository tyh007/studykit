/**
 * v0.6 W3: give ops stored before the hash chain existed their place in
 * it, once, on start-up (init-db.js). Each project's unchained ops are
 * chained in seq order from where its chain ends, and the project's
 * `chain_verified_from` is set to the first seq after them: integrity is
 * only claimed from there on, because nothing proves the older ops were
 * never changed before they were chained.
 *
 * Safe to run again: it only touches ops without a hash.
 */

const { chainHash, genesisHash, payloadSha256 } = require('./hash-chain');

async function backfillChains(pool) {
  const projects = await pool.query(
    `SELECT DISTINCT o.project_id, p.created_at, p.chain_head
       FROM collab_op_log o JOIN collab_projects p ON p.id = o.project_id
      WHERE o.hash IS NULL`,
  );
  let chained = 0;
  for (const project of projects.rows) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Lock the project row so no new op is added meanwhile.
      const locked = await client.query('SELECT next_seq, chain_head, created_at FROM collab_projects WHERE id = $1 FOR UPDATE', [project.project_id]);
      const rows = await client.query(
        `SELECT id, client_id, kind, entity_type, entity_id, payload_json, actor_user_id, seq, received_at, hash
           FROM collab_op_log WHERE project_id = $1 ORDER BY seq ASC`,
        [project.project_id],
      );
      let prev = genesisHash(project.project_id, locked.rows[0].created_at);
      let lastLegacy = 0;
      for (const row of rows.rows) {
        if (row.hash) {
          prev = row.hash;
          continue;
        }
        const payloadHash = payloadSha256(row.payload_json ?? '');
        const hash = chainHash({
          projectId: project.project_id,
          seq: row.seq,
          prevHash: prev,
          kind: row.kind,
          entityType: row.entity_type,
          entityId: row.entity_id,
          payloadSha256: payloadHash,
          actorUserId: row.actor_user_id,
          clientId: row.client_id,
          receivedAt: row.received_at,
        });
        // received_at is rounded to milliseconds so the stored time is
        // exactly the one that was hashed.
        await client.query(
          `UPDATE collab_op_log SET payload_sha256 = $2, prev_hash = $3, hash = $4, received_at = $5::timestamptz
            WHERE project_id = $1 AND seq = $6`,
          [project.project_id, payloadHash, prev, hash, new Date(row.received_at).toISOString(), row.seq],
        );
        prev = hash;
        lastLegacy = Number(row.seq);
        chained += 1;
      }
      await client.query(
        'UPDATE collab_projects SET chain_head = $2, chain_verified_from = GREATEST(COALESCE(chain_verified_from, 0), $3) WHERE id = $1',
        [project.project_id, prev, lastLegacy + 1],
      );
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }
  return chained;
}

module.exports = { backfillChains };
