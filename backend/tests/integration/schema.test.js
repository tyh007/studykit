// Real Postgres: the schema builds from nothing, and an existing database
// from before the server-sequence change upgrades cleanly.
// Run with `npm run test:integration` (needs Docker).

const test = require('node:test');
const assert = require('node:assert/strict');
const { startPostgres, stopPostgres, runInitDb } = require('./harness');

let pg;
test.before(async () => { pg = await startPostgres(); });
test.after(() => stopPostgres(pg));

const WS1 = '00000000-0000-0000-0000-0000000000b1';
const WS2 = '00000000-0000-0000-0000-0000000000b2';

// Turns a freshly built database back into one from before the
// server-sequence change, with data in it.
const LEGACY = `
DROP INDEX IF EXISTS idx_sync_operations_workspace_seq;
DROP INDEX IF EXISTS idx_collab_op_log_project_seq;
ALTER TABLE sync_operations DROP COLUMN server_seq;
ALTER TABLE workspaces DROP COLUMN sync_next_seq;
ALTER TABLE collab_op_log DROP COLUMN seq;
ALTER TABLE collab_op_log DROP COLUMN IF EXISTS received_at;
ALTER TABLE collab_op_log DROP COLUMN IF EXISTS client_created_at;
ALTER TABLE collab_projects DROP COLUMN next_seq;

INSERT INTO users (id, email, password_hash) VALUES ('00000000-0000-0000-0000-0000000000a1', 'legacy@integration.test', 'x');
INSERT INTO workspaces (id, owner_user_id) VALUES
  ('${WS1}', '00000000-0000-0000-0000-0000000000a1'),
  ('${WS2}', '00000000-0000-0000-0000-0000000000a1');
INSERT INTO device_clients (id, user_id) VALUES
  ('00000000-0000-0000-0000-0000000000d1', '00000000-0000-0000-0000-0000000000a1'),
  ('00000000-0000-0000-0000-0000000000d2', '00000000-0000-0000-0000-0000000000a1');
-- Device d1 counts high, d2 low; stored in this time order.
INSERT INTO sync_operations (id, workspace_id, device_id, sequence_number, target_table, target_id, operation_type, created_at) VALUES
  ('00000000-0000-0000-0000-000000000101', '${WS1}', '00000000-0000-0000-0000-0000000000d1', 50, 'note_blocks', '00000000-0000-0000-0000-00000000aa01', 'update', '2026-01-01T10:00:00Z'),
  ('00000000-0000-0000-0000-000000000102', '${WS1}', '00000000-0000-0000-0000-0000000000d2',  1, 'note_blocks', '00000000-0000-0000-0000-00000000aa02', 'update', '2026-01-01T10:05:00Z'),
  ('00000000-0000-0000-0000-000000000103', '${WS1}', '00000000-0000-0000-0000-0000000000d1', 51, 'note_blocks', '00000000-0000-0000-0000-00000000aa01', 'update', '2026-01-01T10:10:00Z'),
  ('00000000-0000-0000-0000-000000000201', '${WS2}', '00000000-0000-0000-0000-0000000000d1',  7, 'annotations', '00000000-0000-0000-0000-00000000aa03', 'update', '2026-01-02T09:00:00Z');
INSERT INTO collab_projects (id, workspace_id, name, owner_user_id) VALUES ('proj-1', '${WS1}', 'P', '00000000-0000-0000-0000-0000000000a1');
INSERT INTO collab_op_log (id, project_id, client_id, kind, payload_json, created_at) VALUES
  ('op-2', 'proj-1', 'c1', 'activity-logged', '{}', '2026-01-01T11:00:00Z'),
  ('op-1', 'proj-1', 'c2', 'activity-logged', '{}', '2026-01-01T10:00:00Z'),
  ('op-3', 'proj-1', 'c1', 'activity-logged', '{}', '2026-01-01T12:00:00Z');
`;

const SEQ_COLUMNS = `
  SELECT table_name || '.' || column_name || ' ' || is_nullable
    FROM information_schema.columns
   WHERE (table_name, column_name) IN (('sync_operations','server_seq'), ('workspaces','sync_next_seq'),
                                       ('collab_projects','next_seq'), ('collab_op_log','seq'))
   ORDER BY 1`;

// init-db.js logs migration problems as warnings and carries on.
function assertClean(output) {
  assert.doesNotMatch(output, /failed|warning/i, output);
}

test('schema.sql builds an empty database in file order (as docker-compose does)', () => {
  pg.createFromSchema('fresh');
  assert.deepEqual(pg.sql('fresh', SEQ_COLUMNS).split('\n'), [
    'collab_op_log.seq NO',
    'collab_projects.next_seq NO',
    'sync_operations.server_seq NO',
    'workspaces.sync_next_seq NO',
  ]);
  assert.equal(
    pg.sql('fresh', "SELECT string_agg(indexname, ',' ORDER BY indexname) FROM pg_indexes WHERE indexname IN ('idx_sync_operations_workspace_seq', 'idx_collab_op_log_project_seq')"),
    'idx_collab_op_log_project_seq,idx_sync_operations_workspace_seq',
  );
});

test('start-up migrations run on a current database and can run again', () => {
  pg.createFromSchema('rerun');
  for (let i = 0; i < 2; i++) {
    const out = runInitDb(pg, 'rerun');
    assert.match(out, /Sync operation server sequence applied/);
    assertClean(out);
  }
});

test('an existing database upgrades: stored ops are numbered in the order they arrived', () => {
  pg.createFromSchema('upgrade');
  pg.sql('upgrade', LEGACY);

  const out = runInitDb(pg, 'upgrade');
  assertClean(out);
  assert.match(out, /Sync operation server sequence applied/);

  // Device d2's op (counter 1) lands between d1's 50 and 51 — the ones
  // the old device-counter cursor skipped.
  assert.equal(
    pg.sql('upgrade', "SELECT string_agg(right(workspace_id::text, 2) || ':' || sequence_number || '=' || server_seq, ' ' ORDER BY workspace_id, server_seq) FROM sync_operations"),
    'b1:50=1 b1:1=2 b1:51=3 b2:7=1',
  );
  assert.equal(pg.sql('upgrade', "SELECT string_agg(right(id::text, 2) || '=' || sync_next_seq, ' ' ORDER BY id) FROM workspaces"), 'b1=3 b2=1');
  assert.equal(pg.sql('upgrade', "SELECT string_agg(id || '=' || seq, ' ' ORDER BY seq) FROM collab_op_log"), 'op-1=1 op-2=2 op-3=3');
  assert.equal(pg.sql('upgrade', 'SELECT next_seq FROM collab_projects'), '3');
  assert.equal(pg.sql('upgrade', SEQ_COLUMNS).split('\n').every((line) => line.endsWith(' NO')), true);

  // v0.6 W3: ops from before the chain get an inferred actor (the owner)
  // and are chained; integrity is only claimed from the next op on.
  assert.equal(
    pg.sql('upgrade', "SELECT string_agg(id || '=' || right(actor_user_id::text, 2) || ':' || actor_inferred, ' ' ORDER BY seq) FROM collab_op_log"),
    'op-1=a1:true op-2=a1:true op-3=a1:true',
  );
  assert.equal(pg.sql('upgrade', 'SELECT chain_verified_from FROM collab_projects'), '4');
  const rows = JSON.parse(pg.sql('upgrade', `SELECT json_agg(json_build_object(
      'projectId', project_id, 'seq', seq, 'prevHash', prev_hash, 'kind', kind, 'entityType', entity_type, 'entityId', entity_id,
      'payloadSha256', payload_sha256, 'payloadJson', payload_json, 'actorUserId', actor_user_id, 'clientId', client_id,
      'receivedAt', received_at, 'hash', hash) ORDER BY seq) FROM collab_op_log`));
  const { genesisHash, verifyEntries } = require('../../lib/hash-chain');
  const createdAt = pg.sql('upgrade', `SELECT to_json(created_at) #>> '{}' FROM collab_projects`);
  const checked = verifyEntries(rows, genesisHash('proj-1', createdAt), 1);
  assert.equal(checked.ok, true, JSON.stringify(checked));
  assert.equal(pg.sql('upgrade', 'SELECT chain_head FROM collab_projects'), checked.head.hash);

  // A second start changes nothing.
  const headBefore = pg.sql('upgrade', 'SELECT chain_head FROM collab_projects');
  assertClean(runInitDb(pg, 'upgrade'));
  assert.equal(pg.sql('upgrade', 'SELECT chain_head FROM collab_projects'), headBefore);
  assert.equal(pg.sql('upgrade', 'SELECT max(server_seq) || ' + "'/'" + ' || count(*) FROM sync_operations'), '3/4');
  assert.equal(pg.sql('upgrade', "SELECT string_agg(right(id::text, 2) || '=' || sync_next_seq, ' ' ORDER BY id) FROM workspaces"), 'b1=3 b2=1');
});
