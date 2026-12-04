// Integration test harness: a throwaway Postgres in Docker and the real
// server started against it. Used by `npm run test:integration`.
//
// Nothing here touches the docker-compose database or its volume: each
// run starts its own container (random host port, removed afterwards).

const { execFileSync, spawn, spawnSync } = require('node:child_process');
const net = require('node:net');
const path = require('node:path');
const fs = require('node:fs');

const BACKEND = path.resolve(__dirname, '../..');
const SCHEMA = fs.readFileSync(path.join(BACKEND, 'schema.sql'), 'utf8');
const IMAGE = process.env.STUDYKIT_IT_PG_IMAGE || 'postgres:16-alpine';
const USER = 'studykit';
const PASSWORD = 'studykit_it_pass';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function docker(args, input) {
  return execFileSync('docker', args, { input, stdio: ['pipe', 'pipe', 'pipe'] }).toString();
}

function dockerAvailable() {
  try {
    docker(['info', '--format', '{{.ServerVersion}}']);
    return true;
  } catch {
    return false;
  }
}

async function startPostgres() {
  if (!dockerAvailable()) {
    throw new Error('Docker is not running. Start Docker, then run `npm run test:integration` again.');
  }
  const name = `studykit-it-${process.pid}-${Date.now()}`;
  docker([
    'run', '-d', '--rm', '--name', name,
    '-e', `POSTGRES_USER=${USER}`, '-e', `POSTGRES_PASSWORD=${PASSWORD}`, '-e', 'POSTGRES_DB=postgres',
    '-p', '127.0.0.1::5432',
    IMAGE,
  ]);
  const port = Number(docker(['port', name, '5432']).trim().split('\n')[0].split(':').pop());

  // pg_isready answers during the image's first-start init too; a TCP
  // query only succeeds once the real server is up.
  const deadline = Date.now() + 60_000;
  for (;;) {
    try {
      docker(['exec', name, 'psql', '-h', '127.0.0.1', '-U', USER, '-d', 'postgres', '-Atc', 'select 1']);
      break;
    } catch (err) {
      if (Date.now() > deadline) {
        stopPostgres({ name });
        throw new Error(`Postgres did not start: ${err.message}`);
      }
      await sleep(500);
    }
  }

  const pg = {
    name,
    port,
    /** Runs SQL in a database; returns trimmed, unaligned output. Throws on the first error. */
    sql(database, text) {
      return docker(['exec', '-i', name, 'psql', '-h', '127.0.0.1', '-U', USER, '-d', database, '-v', 'ON_ERROR_STOP=1', '-q', '-At'], text).trim();
    },
    createDatabase(database) {
      docker(['exec', name, 'psql', '-h', '127.0.0.1', '-U', USER, '-d', 'postgres', '-qc', `CREATE DATABASE ${database}`]);
    },
    /** A new database built from schema.sql, in file order, as docker-compose does. */
    createFromSchema(database) {
      pg.createDatabase(database);
      pg.sql(database, SCHEMA);
    },
    env(database) {
      return { DB_HOST: '127.0.0.1', DB_PORT: String(port), DB_NAME: database, DB_USER: USER, DB_PASSWORD: PASSWORD };
    },
  };
  return pg;
}

function stopPostgres(pg) {
  if (!pg) return;
  try {
    docker(['stop', '-t', '1', pg.name]);
  } catch {
    // Already gone.
  }
}

/**
 * Runs `node init-db.js` (start-up schema check and migrations) against a
 * database. init-db logs its failures instead of exiting non-zero, so the
 * caller gets stdout and stderr together and checks them.
 */
function runInitDb(pg, database) {
  const result = spawnSync(process.execPath, ['init-db.js'], {
    cwd: BACKEND,
    env: { ...process.env, ...pg.env(database) },
    encoding: 'utf8',
  });
  return `${result.stdout}${result.stderr}`;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

/** Starts the real server (`node index.js`) against a database and waits until it can reach it. */
async function startServer(pg, database) {
  const port = await freePort();
  const child = spawn(process.execPath, ['index.js'], {
    cwd: BACKEND,
    env: {
      ...process.env,
      ...pg.env(database),
      PORT: String(port),
      NODE_ENV: 'test',
      MOCK_DB: '',
      JWT_SECRET: 'integration-test-secret',
      RATE_LIMIT_WINDOW_MS: '0',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => { log += d; });
  child.stderr.on('data', (d) => { log += d; });

  const base = `http://127.0.0.1:${port}/api`;
  const deadline = Date.now() + 20_000;
  for (;;) {
    if (child.exitCode !== null) throw new Error(`server exited early:\n${log}`);
    try {
      const health = await fetch(`${base}/health`).then((r) => r.json());
      if (health.db === 'connected') break;
    } catch {
      // Not listening yet.
    }
    if (Date.now() > deadline) {
      child.kill();
      throw new Error(`server did not become healthy:\n${log}`);
    }
    await sleep(200);
  }

  async function call(method, urlPath, token, body) {
    const res = await fetch(base + urlPath, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let json = null;
    try {
      json = await res.json();
    } catch {
      // Empty or non-JSON body.
    }
    return { status: res.status, body: json };
  }

  let users = 0;
  async function register(tag) {
    users += 1;
    const res = await call('POST', '/auth/register', null, {
      email: `${tag}-${users}-${Date.now()}@integration.test`,
      password: 'integration-pass-1',
      display_name: tag,
    });
    if (res.status !== 201) throw new Error(`register failed: ${JSON.stringify(res)}`);
    return res.body; // { user, token, workspace_id }
  }

  return {
    call,
    register,
    /** The real-time channel (v0.6 W3). */
    wsUrl: `ws://127.0.0.1:${port}/api/collab/ws`,
    log: () => log,
    stop: () => new Promise((resolve) => {
      if (child.exitCode !== null) return resolve();
      child.once('exit', () => resolve());
      child.kill();
    }),
  };
}

module.exports = { startPostgres, stopPostgres, runInitDb, startServer };
