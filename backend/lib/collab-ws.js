/**
 * v0.6 W3 (ADR-005 §8): the real-time channel, `GET /api/collab/ws`.
 *
 * Data never travels here: writes and reads stay on HTTP (/push, /pull).
 * The socket says "there is something new" (`head`) and carries state
 * nobody stores: who is here, who is typing, who is editing which text,
 * where their pointer is.
 *
 * Client → server
 *   auth { token }                       must be the first message, within 10 s
 *   subscribe / unsubscribe { containerId }
 *   presence { containerId, state: 'active'|'idle', viewing? }
 *   typing { containerId, conversationId? | statementId? }
 *   lock-acquire / lock-renew / lock-release { containerId, resource: { type, id } }
 *   cursor { containerId, boardId, x, y }  at most 10 a second, extra ones dropped
 *   ping
 * Server → client
 *   auth-ok { userId }
 *   subscribed { containerId, role, head, presence: [...], locks: [...] }
 *   unsubscribed { containerId, reason? }
 *   head { containerId, seq, hash }
 *   presence { containerId, userId, displayName, state, viewing? }  state 'gone' when they leave
 *   typing { containerId, userId, displayName, conversationId? | statementId? }
 *   lock-state { containerId, resource, holder?, holderName?, expiresAt? }
 *   cursor { containerId, userId, boardId, x, y }
 *   pong
 *   error { code, message, ref? }
 *
 * The token is sent as a message, not in the URL, so it never reaches
 * access logs. Membership is checked on subscribe and again whenever the
 * HTTP routes say it changed. Everything here lives in memory and is
 * lost on restart; clients re-subscribe and fall back to polling.
 */

const { WebSocketServer } = require('ws');
const { roleCan, ruleFor } = require('./sync-engine');

/**
 * Who may hold the lock on a resource: whoever may change it. A board
 * card needs `board.contribute`; a synced type (a paragraph, W4) the
 * capability its rule gives for changing someone else's; anything else
 * `lock.text`.
 */
function mayLock(role, type) {
  if (roleCan(role, 'lock.text')) return true;
  if (type.startsWith('board/')) return roleCan(role, 'board.contribute');
  const rule = ruleFor(type);
  const cap = rule && (rule.write.updateOthers || rule.write.updateOwn);
  return Boolean(cap && roleCan(role, cap));
}
const { collabEvents } = require('./collab-events');

const DEFAULTS = {
  path: '/api/collab/ws',
  authTimeoutMs: 10_000,
  lockLeaseMs: 30_000,
  cursorPerSecond: 10,
  typingPerSecond: 4,
  heartbeatMs: 30_000,
  maxPayload: 16 * 1024,
  maxSubscriptions: 20,
};

const VIEWING_TYPES = new Set(['board', 'card', 'group', 'conversation', 'message', 'claim', 'evidence', 'decision', 'work']);
const SAFE_ID = /^[A-Za-z0-9_.:\-]{1,200}$/;
const SAFE_TYPE = /^[a-z_]+\/[a-z_]+$/;

/** A window of `perSecond` messages; extra ones are dropped without a reply. */
function rateGate(perSecond) {
  let windowStart = 0;
  let count = 0;
  return (now) => {
    if (now - windowStart >= 1000) {
      windowStart = now;
      count = 0;
    }
    count += 1;
    return count <= perSecond;
  };
}

/**
 * @param {import('http').Server} server
 * @param {{
 *   verifyToken: (token: string) => Promise<{ id: string, display_name?: string } | null>,
 *   lookupMembership: (projectId: string, userId: string) => Promise<{ role: string, display_name?: string } | null>,
 *   readHead: (projectId: string) => Promise<{ seq: number, hash: string } | null>,
 *   events?: import('events').EventEmitter,
 *   now?: () => number,
 * } & Partial<typeof DEFAULTS>} options
 */
function attachCollabSocket(server, options) {
  const opts = { ...DEFAULTS, ...options };
  const events = opts.events || collabEvents;
  const now = opts.now || Date.now;
  const wss = new WebSocketServer({ server, path: opts.path, maxPayload: opts.maxPayload });

  /** containerId → Set<conn> */
  const rooms = new Map();
  /** `${containerId}|${type}|${id}` → { containerId, resource, conn, userId, displayName, expiresAt } */
  const locks = new Map();

  const send = (conn, msg) => {
    if (conn.ws.readyState === conn.ws.OPEN) conn.ws.send(JSON.stringify(msg));
  };
  const error = (conn, code, message, ref) => send(conn, { type: 'error', code, message, ...(ref ? { ref } : {}) });
  const broadcast = (containerId, msg, except) => {
    const room = rooms.get(containerId);
    if (!room) return;
    for (const c of room) if (c !== except) send(c, msg);
  };

  const lockKey = (containerId, r) => `${containerId}|${r.type}|${r.id}`;
  const lockState = (lock, containerId, resource) =>
    lock
      ? { type: 'lock-state', containerId: lock.containerId, resource: lock.resource, holder: lock.userId, holderName: lock.displayName, expiresAt: new Date(lock.expiresAt).toISOString() }
      : { type: 'lock-state', containerId, resource };

  function releaseLock(key) {
    const lock = locks.get(key);
    if (!lock) return;
    locks.delete(key);
    broadcast(lock.containerId, lockState(null, lock.containerId, lock.resource));
  }

  function leave(conn, containerId, reason) {
    const sub = conn.subs.get(containerId);
    if (!sub) return;
    conn.subs.delete(containerId);
    const room = rooms.get(containerId);
    if (room) {
      room.delete(conn);
      if (room.size === 0) rooms.delete(containerId);
    }
    for (const [key, lock] of locks) if (lock.conn === conn && lock.containerId === containerId) releaseLock(key);
    // Another tab of the same person may still be here.
    const stillHere = room && Array.from(room).some((c) => c.user.id === conn.user.id);
    if (!stillHere) broadcast(containerId, { type: 'presence', containerId, userId: conn.user.id, displayName: sub.displayName, state: 'gone' });
    if (reason) send(conn, { type: 'unsubscribed', containerId, reason });
  }

  // Expired locks are released for everyone, so a closed laptop never holds text.
  const sweep = setInterval(() => {
    const t = now();
    for (const [key, lock] of locks) if (lock.expiresAt <= t) releaseLock(key);
  }, Math.min(5000, opts.lockLeaseMs));
  sweep.unref?.();

  // A connection that stops answering pings is closed; its locks and presence go with it.
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.isAlive === false) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
  }, opts.heartbeatMs);
  heartbeat.unref?.();

  const onHead = ({ projectId, head }) => {
    if (head) broadcast(projectId, { type: 'head', containerId: projectId, seq: head.seq, hash: head.hash });
  };
  const onMembership = ({ projectId, userId, role }) => {
    const room = rooms.get(projectId);
    if (!room) return;
    for (const conn of Array.from(room)) {
      if (conn.user.id !== userId) continue;
      if (!role) {
        leave(conn, projectId, 'removed');
      } else {
        conn.subs.get(projectId).role = role;
        // A role that may no longer edit gives up its locks.
        for (const [key, lock] of locks) if (lock.conn === conn && lock.containerId === projectId && !mayLock(role, lock.resource.type)) releaseLock(key);
      }
    }
  };
  events.on('head', onHead);
  events.on('membership', onMembership);

  async function handle(conn, msg) {
    if (msg.type === 'ping') return send(conn, { type: 'pong' });

    if (!conn.user) {
      if (msg.type !== 'auth' || typeof msg.token !== 'string') {
        error(conn, 'AUTH_REQUIRED', 'send auth first');
        return conn.ws.close(4401, 'auth required');
      }
      const user = await opts.verifyToken(msg.token).catch(() => null);
      if (!user) {
        error(conn, 'AUTH_FAILED', 'invalid token');
        return conn.ws.close(4401, 'auth failed');
      }
      clearTimeout(conn.authTimer);
      conn.user = user;
      return send(conn, { type: 'auth-ok', userId: user.id });
    }
    if (msg.type === 'auth') return error(conn, 'ALREADY_AUTHENTICATED', 'already authenticated');

    const containerId = msg.containerId;
    if (typeof containerId !== 'string' || !SAFE_ID.test(containerId)) return error(conn, 'BAD_MESSAGE', 'containerId missing', msg.type);

    if (msg.type === 'subscribe') {
      if (conn.subs.has(containerId)) return;
      if (conn.subs.size >= opts.maxSubscriptions) return error(conn, 'TOO_MANY', 'too many open projects', containerId);
      const membership = await opts.lookupMembership(containerId, conn.user.id).catch(() => null);
      if (!membership) return error(conn, 'NOT_A_MEMBER', 'not a member of this project', containerId);
      if (conn.ws.readyState !== conn.ws.OPEN) return;
      const displayName = membership.display_name || conn.user.display_name || conn.user.id;
      conn.subs.set(containerId, { role: membership.role, displayName, state: 'active', viewing: undefined });
      if (!rooms.has(containerId)) rooms.set(containerId, new Set());
      const room = rooms.get(containerId);
      room.add(conn);
      const head = await opts.readHead(containerId).catch(() => null);
      const presence = [];
      const seen = new Set();
      for (const c of room) {
        if (c === conn || seen.has(c.user.id)) continue;
        seen.add(c.user.id);
        const s = c.subs.get(containerId);
        presence.push({ userId: c.user.id, displayName: s.displayName, state: s.state, ...(s.viewing ? { viewing: s.viewing } : {}) });
      }
      const held = Array.from(locks.values())
        .filter((l) => l.containerId === containerId)
        .map((l) => lockState(l));
      send(conn, { type: 'subscribed', containerId, role: membership.role, head: head ? { seq: head.seq, hash: head.hash } : null, presence, locks: held });
      broadcast(containerId, { type: 'presence', containerId, userId: conn.user.id, displayName, state: 'active' }, conn);
      return;
    }

    const sub = conn.subs.get(containerId);
    if (!sub) return error(conn, 'NOT_SUBSCRIBED', 'subscribe first', containerId);

    switch (msg.type) {
      case 'unsubscribe':
        return leave(conn, containerId);

      case 'presence': {
        if (msg.state !== 'active' && msg.state !== 'idle') return error(conn, 'BAD_MESSAGE', 'state must be active or idle', 'presence');
        let viewing;
        if (msg.viewing !== undefined && msg.viewing !== null) {
          const v = msg.viewing;
          if (!v || !VIEWING_TYPES.has(v.type) || typeof v.id !== 'string' || !SAFE_ID.test(v.id)) return error(conn, 'BAD_MESSAGE', 'viewing must be { type, id }', 'presence');
          viewing = { type: v.type, id: v.id };
        }
        sub.state = msg.state;
        sub.viewing = viewing;
        return broadcast(containerId, { type: 'presence', containerId, userId: conn.user.id, displayName: sub.displayName, state: msg.state, ...(viewing ? { viewing } : {}) }, conn);
      }

      case 'typing': {
        if (!roleCan(sub.role, 'conversation.post') && !roleCan(sub.role, 'board.contribute')) return error(conn, 'FORBIDDEN', 'your role cannot write here', 'typing');
        const where = typeof msg.conversationId === 'string' ? { conversationId: msg.conversationId } : typeof msg.statementId === 'string' ? { statementId: msg.statementId } : null;
        if (!where || !SAFE_ID.test(Object.values(where)[0])) return error(conn, 'BAD_MESSAGE', 'conversationId or statementId required', 'typing');
        if (!conn.typingGate(now())) return;
        return broadcast(containerId, { type: 'typing', containerId, userId: conn.user.id, displayName: sub.displayName, ...where }, conn);
      }

      case 'cursor': {
        if (!conn.cursorGate(now())) return;
        const { x, y, boardId } = msg;
        if (!Number.isFinite(x) || !Number.isFinite(y) || typeof boardId !== 'string' || !SAFE_ID.test(boardId)) return error(conn, 'BAD_MESSAGE', 'cursor needs boardId, x, y', 'cursor');
        return broadcast(containerId, { type: 'cursor', containerId, userId: conn.user.id, boardId, x: Math.round(x), y: Math.round(y) }, conn);
      }

      case 'lock-acquire':
      case 'lock-renew':
      case 'lock-release': {
        const r = msg.resource;
        if (!r || typeof r.type !== 'string' || !SAFE_TYPE.test(r.type) || typeof r.id !== 'string' || !SAFE_ID.test(r.id)) {
          return error(conn, 'BAD_MESSAGE', 'resource must be { type, id }', msg.type);
        }
        const resource = { type: r.type, id: r.id };
        const key = lockKey(containerId, resource);
        const lock = locks.get(key);
        const t = now();
        const live = lock && lock.expiresAt > t ? lock : null;
        if (msg.type === 'lock-release') {
          if (live && live.conn === conn) releaseLock(key);
          return;
        }
        if (!mayLock(sub.role, resource.type)) {
          return error(conn, 'FORBIDDEN', 'your role cannot edit this', msg.type);
        }
        if (live && live.conn !== conn) {
          // Someone else is editing: tell this writer who.
          return send(conn, lockState(live));
        }
        // A renew after the lease ran out takes the lock again if nobody else has.
        const next = { containerId, resource, conn, userId: conn.user.id, displayName: sub.displayName, expiresAt: t + opts.lockLeaseMs };
        locks.set(key, next);
        if (live && msg.type === 'lock-renew') return send(conn, lockState(next));
        return broadcast(containerId, lockState(next));
      }

      default:
        return error(conn, 'UNKNOWN_TYPE', `unknown message type ${String(msg.type).slice(0, 40)}`);
    }
  }

  wss.on('connection', (ws) => {
    ws.isAlive = true;
    ws.on('pong', () => {
      ws.isAlive = true;
    });
    const conn = {
      ws,
      user: null,
      subs: new Map(),
      cursorGate: rateGate(opts.cursorPerSecond),
      typingGate: rateGate(opts.typingPerSecond),
      queue: Promise.resolve(),
      authTimer: setTimeout(() => {
        if (!conn.user) ws.close(4401, 'auth timeout');
      }, opts.authTimeoutMs),
    };
    ws.on('message', (data, isBinary) => {
      let msg;
      try {
        msg = isBinary ? null : JSON.parse(data.toString('utf8'));
      } catch {
        msg = null;
      }
      if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') {
        error(conn, 'BAD_MESSAGE', 'messages are JSON objects with a type');
        return;
      }
      // One message at a time per connection, so subscribe finishes before the next one.
      conn.queue = conn.queue.then(() => handle(conn, msg)).catch(() => error(conn, 'SERVER_ERROR', 'message could not be handled', msg.type));
    });
    ws.on('close', () => {
      clearTimeout(conn.authTimer);
      for (const containerId of Array.from(conn.subs.keys())) leave(conn, containerId);
    });
  });

  return {
    wss,
    close() {
      clearInterval(sweep);
      clearInterval(heartbeat);
      events.off('head', onHead);
      events.off('membership', onMembership);
      for (const ws of wss.clients) ws.terminate();
      return new Promise((resolve) => wss.close(() => resolve()));
    },
    /** For tests. */
    _locks: locks,
    _rooms: rooms,
  };
}

module.exports = { attachCollabSocket, DEFAULTS };
