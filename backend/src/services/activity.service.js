'use strict';
const { query } = require('../config/db');
const clock = require('./clock.service');

/** Mencatat aktivitas penting ke activity_logs (dipakai dashboard admin). Kegagalan log tidak menggagalkan proses utama. */
async function log(actorId, action, conn) {
  const sql = 'INSERT INTO activity_logs (actor_id, action, created_at) VALUES (?, ?, ?)';
  const params = [actorId || null, String(action).slice(0, 150), clock.dateTimeString()];
  try {
    if (conn) await conn.query(sql, params); else await query(sql, params);
  } catch (e) {
    if (process.env.NODE_ENV !== 'test') console.error('[activity]', e.message);
  }
}

async function recent(limit = 30) {
  return query('SELECT id, actor_id AS actorId, action, created_at AS createdAt FROM activity_logs ORDER BY id DESC LIMIT ?', [limit]);
}

module.exports = { log, recent };
