/**
 * StudyKit v0.6 W7 — `backend/routes/shelf`
 *
 * The signed-in user's own memory and skills, kept with the account so
 * they follow the user across devices (ADR-005 §5). Every query is
 * scoped to `req.user.id`: there is no way to name another user, a
 * project, or a supervisor here.
 *
 *   GET  /api/me/shelf?since=<seq>
 *     What changed after `since` (0 for everything), oldest first, at
 *     most PAGE rows: { items: [{ type, id, value, updatedAt, deleted }],
 *     cursor, more }.
 *
 *   POST /api/me/shelf
 *     Body: { items: [{ type, id, value | null, updatedAt }] }
 *     `value: null` removes. Each record is kept only if its updatedAt
 *     is not older than the stored one (the later edit wins), so a
 *     device that was offline cannot undo a newer change.
 *     Reply: { kept, stale } — ids the server already had newer.
 */

const express = require('express');
const db = require('../db');

const router = express.Router();

const TYPES = new Set(['memory', 'skill']);
const PAGE = 500;
const MAX_ITEMS = 200;
const MAX_ID = 200;
const MAX_PAYLOAD = 64 * 1024;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/;

function problem(item) {
  if (!item || typeof item !== 'object') return 'item must be an object';
  if (!TYPES.has(item.type)) return 'type must be memory or skill';
  if (typeof item.id !== 'string' || item.id.length === 0 || item.id.length > MAX_ID) return 'id is required';
  if (typeof item.updatedAt !== 'string' || !ISO.test(item.updatedAt)) return 'updatedAt must be an ISO time in UTC';
  if (item.value === null) return null;
  if (!item.value || typeof item.value !== 'object' || Array.isArray(item.value)) return 'value must be an object or null';
  if (item.value.id !== item.id) return 'value.id must match id';
  if (item.value.updatedAt !== item.updatedAt) return 'value.updatedAt must match updatedAt';
  const container = item.value.container;
  if (!container || container.kind !== 'personal') return 'only personal records can be kept here';
  return null;
}

router.get('/', async (req, res) => {
  const since = Number.parseInt(String(req.query.since ?? '0'), 10);
  if (!Number.isFinite(since) || since < 0) return res.status(400).json({ error: 'since must be a whole number' });
  try {
    const { rows } = await db.query(
      `SELECT entity_type, entity_id, payload_json, updated_at, seq, deleted
         FROM personal_shelf
        WHERE user_id = $1 AND seq > $2
        ORDER BY seq ASC
        LIMIT ${PAGE + 1}`,
      [req.user.id, since],
    );
    const more = rows.length > PAGE;
    const page = more ? rows.slice(0, PAGE) : rows;
    const items = page.map((r) => ({
      type: r.entity_type,
      id: r.entity_id,
      value: r.deleted || r.payload_json == null ? null : JSON.parse(r.payload_json),
      updatedAt: r.updated_at,
      deleted: Boolean(r.deleted),
    }));
    const cursor = page.length > 0 ? Number(page[page.length - 1].seq) : since;
    res.json({ items, cursor, more });
  } catch (err) {
    console.error('GET /api/me/shelf failed:', err);
    res.status(500).json({ error: 'could not read the shelf' });
  }
});

router.post('/', async (req, res) => {
  const items = req.body?.items;
  if (!Array.isArray(items) || items.length === 0) return res.status(400).json({ error: 'items is required' });
  if (items.length > MAX_ITEMS) return res.status(400).json({ error: `at most ${MAX_ITEMS} items at a time` });
  const prepared = [];
  for (const item of items) {
    const p = problem(item);
    if (p) return res.status(400).json({ error: `${item?.type ?? '?'} ${item?.id ?? '?'}: ${p}` });
    if (item.value !== null && item.value.container.id !== req.user.id) {
      return res.status(403).json({ error: `${item.type} ${item.id}: belongs to another user` });
    }
    const payload = item.value === null ? null : JSON.stringify(item.value);
    if (payload && payload.length > MAX_PAYLOAD) return res.status(413).json({ error: `${item.type} ${item.id}: too large` });
    prepared.push({ ...item, payload });
  }
  try {
    const kept = [];
    const stale = [];
    for (const item of prepared) {
      const { rows } = await db.query(
        `INSERT INTO personal_shelf (user_id, entity_type, entity_id, payload_json, updated_at, seq, deleted)
         VALUES ($1, $2, $3, $4, $5, nextval('personal_shelf_seq'), $6)
         ON CONFLICT (user_id, entity_type, entity_id) DO UPDATE
            SET payload_json = EXCLUDED.payload_json,
                updated_at = EXCLUDED.updated_at,
                seq = EXCLUDED.seq,
                deleted = EXCLUDED.deleted
          WHERE personal_shelf.updated_at <= EXCLUDED.updated_at
         RETURNING seq`,
        [req.user.id, item.type, item.id, item.payload, item.updatedAt, item.value === null],
      );
      (rows.length > 0 ? kept : stale).push(item.id);
    }
    res.json({ kept, stale });
  } catch (err) {
    console.error('POST /api/me/shelf failed:', err);
    res.status(500).json({ error: 'could not keep the shelf' });
  }
});

module.exports = router;
