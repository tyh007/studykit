/**
 * StudyKit v0.6 — `backend/routes/preferences`
 *
 * The signed-in user's own interface choices, kept with the account so
 * they follow the user to other devices. For now only the interface
 * language. Every query is scoped to `req.user.id`.
 *
 *   GET /api/me/preferences
 *     { preferences: { language?: { value, updatedAt } } }
 *
 *   PUT /api/me/preferences/:key
 *     Body: { value, updatedAt }. Kept only if updatedAt is not older
 *     than the stored choice (the later choice wins), so a device that
 *     was offline cannot undo a newer one.
 *     Reply: { kept, value, updatedAt } — what the account now holds.
 */

const express = require('express');
const db = require('../db');

const router = express.Router();

const ALLOWED = {
  language: new Set(['system', 'en-GB', 'zh-CN']),
};
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/;

async function readAll(userId) {
  const { rows } = await db.query('SELECT pref_key, value, updated_at FROM user_preferences WHERE user_id = $1', [userId]);
  const preferences = {};
  for (const r of rows) {
    if (ALLOWED[r.pref_key]) preferences[r.pref_key] = { value: r.value, updatedAt: r.updated_at };
  }
  return preferences;
}

router.get('/', async (req, res) => {
  try {
    res.json({ preferences: await readAll(req.user.id) });
  } catch (err) {
    console.error('GET /api/me/preferences failed:', err);
    res.status(500).json({ error: 'could not read the preferences' });
  }
});

router.put('/:key', async (req, res) => {
  const key = req.params.key;
  const allowed = Object.prototype.hasOwnProperty.call(ALLOWED, key) ? ALLOWED[key] : null;
  if (!allowed) return res.status(404).json({ error: 'unknown preference' });
  const { value, updatedAt } = req.body ?? {};
  if (typeof value !== 'string' || !allowed.has(value)) return res.status(400).json({ error: 'value is not allowed' });
  if (typeof updatedAt !== 'string' || !ISO.test(updatedAt)) return res.status(400).json({ error: 'updatedAt must be an ISO time in UTC' });
  try {
    const { rows } = await db.query(
      `INSERT INTO user_preferences (user_id, pref_key, value, updated_at)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id, pref_key) DO UPDATE
          SET value = EXCLUDED.value,
              updated_at = EXCLUDED.updated_at
        WHERE user_preferences.updated_at <= EXCLUDED.updated_at
       RETURNING value`,
      [req.user.id, key, value, updatedAt],
    );
    const now = (await readAll(req.user.id))[key];
    res.json({ kept: rows.length > 0, value: now?.value ?? value, updatedAt: now?.updatedAt ?? updatedAt });
  } catch (err) {
    console.error('PUT /api/me/preferences failed:', err);
    res.status(500).json({ error: 'could not keep the preference' });
  }
});

module.exports = router;
