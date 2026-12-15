'use strict';
const { query } = require('../config/db');
const HttpError = require('../utils/httpError');
const { str, int, fail } = require('../utils/validate');
const { merchantDto } = require('./auth.controller');
const activity = require('../services/activity.service');
const reservationService = require('../services/reservation.service');

/* Admin minimal untuk Minggu 7 agar alur registrasi merchant dapat dipakai.
   Dashboard admin penuh (FR-14) dikerjakan pada Minggu 12. */
async function listMerchants(req, res) {
  const rows = await query('SELECT m.*, u.name AS owner_name, u.email AS owner_email FROM merchants m JOIN users u ON u.id = m.user_id ORDER BY m.id');
  res.json({ items: rows.map((r) => ({ ...merchantDto(r), ownerName: r.owner_name, ownerEmail: r.owner_email, userId: r.user_id })) });
}

async function findMerchant(req) {
  const id = int(req.params.id, { min: 1 });
  const [m] = id ? await query('SELECT * FROM merchants WHERE id = ?', [id]) : [];
  if (!m) throw new HttpError(404, 'MERCHANT_NOT_FOUND', 'Merchant tidak ditemukan');
  return m;
}

/** Koordinat dari Google Maps (opsional): { lat, lng } angka, atau { coordinates: "-6.2615, 106.8106" } */
function coordsOf(b) {
  let lat = b.lat, lng = b.lng;
  if ((lat === undefined || lat === null || lat === '') && typeof b.coordinates === 'string' && b.coordinates.trim()) {
    const parts = b.coordinates.split(',').map((x) => x.trim());
    if (parts.length !== 2) fail(['coordinates harus berformat "lat, lng"']);
    [lat, lng] = parts;
  }
  if ((lat === undefined || lat === null || lat === '') && (lng === undefined || lng === null || lng === '')) return null;
  const la = Number(lat), lo = Number(lng);
  const errs = [];
  if (!Number.isFinite(la) || la < -90 || la > 90) errs.push('lat harus angka antara -90 dan 90');
  if (!Number.isFinite(lo) || lo < -180 || lo > 180) errs.push('lng harus angka antara -180 dan 180');
  fail(errs);
  return { lat: +la.toFixed(6), lng: +lo.toFixed(6) };
}

async function reviewAddress(req, res) {
  const m = await findMerchant(req);
  const { result } = req.body;
  fail(['verified', 'needs_revision'].includes(result) ? [] : ['result harus verified atau needs_revision']);
  if (result === 'verified') {
    const corrected = str(req.body.verifiedAddress, { max: 255 }) || m.submitted_address;
    const coord = coordsOf(req.body);
    await query("UPDATE merchants SET verified_address = ?, address = ?, address_status = 'verified', map_checked = 1 WHERE id = ?", [corrected, corrected, m.id]);
    if (coord) await query('UPDATE merchants SET lat = ?, lng = ? WHERE id = ?', [coord.lat, coord.lng, m.id]);
    await activity.log(req.user.id, 'Admin memvalidasi alamat ' + m.name + ' lewat Google Maps' + (coord ? ' (koordinat ' + coord.lat + ', ' + coord.lng + ')' : ''));
  } else {
    await query("UPDATE merchants SET address_status = 'needs_revision', map_checked = 1 WHERE id = ?", [m.id]);
  }
  const [row] = await query('SELECT * FROM merchants WHERE id = ?', [m.id]);
  res.json({ merchant: merchantDto(row) });
}

async function setStatus(req, res) {
  const m = await findMerchant(req);
  const { status } = req.body;
  fail(['active', 'rejected'].includes(status) ? [] : ['status harus active atau rejected']);
  if (status === 'active' && m.status === 'review' && m.address_status !== 'verified') {
    throw new HttpError(409, 'ADDRESS_NOT_VERIFIED', 'Validasi alamat merchant melalui Google Maps terlebih dahulu');
  }
  await query('UPDATE merchants SET status = ? WHERE id = ?', [status, m.id]);
  await activity.log(req.user.id, 'Admin ' + (status === 'active' ? 'menyetujui/mengaktifkan' : 'menolak') + ' merchant ' + m.name);
  const [row] = await query('SELECT * FROM merchants WHERE id = ?', [m.id]);
  res.json({ merchant: merchantDto(row) });
}

async function schedulerLogs(req, res) {
  const limit = int(req.query.limit, { min: 1, max: 200 }) || 30;
  const rows = await query('SELECT * FROM scheduler_logs ORDER BY id DESC LIMIT ?', [limit]);
  res.json({ items: rows.map((r) => ({ id: r.id, job: r.job, startedAt: r.started_at, finishedAt: r.finished_at, status: r.status, attempts: r.attempts, checked: r.listings_checked, updated: r.listings_updated, message: r.message })) });
}

/* ---- pengguna, transaksi, aktivitas (FR-14) ---- */
const userDto = (u) => ({ id: u.id, name: u.name, email: u.email, role: u.role, area: u.area, isActive: !!u.is_active, createdAt: u.created_at });

async function listUsers(req, res) {
  const rows = await query('SELECT id, name, email, role, area, is_active, created_at FROM users ORDER BY id');
  res.json({ items: rows.map(userDto) });
}

async function setUserActive(req, res) {
  const id = int(req.params.id, { min: 1 });
  const [u] = id ? await query('SELECT * FROM users WHERE id = ?', [id]) : [];
  if (!u) throw new HttpError(404, 'USER_NOT_FOUND', 'Pengguna tidak ditemukan');
  if (u.role === 'admin') throw new HttpError(409, 'CANNOT_DISABLE_ADMIN', 'Akun admin tidak dapat dinonaktifkan');
  fail(typeof req.body.isActive === 'boolean' ? [] : ['isActive harus true atau false']);
  await query('UPDATE users SET is_active = ? WHERE id = ?', [req.body.isActive ? 1 : 0, id]);
  await activity.log(req.user.id, 'Admin ' + (req.body.isActive ? 'mengaktifkan' : 'menonaktifkan') + ' akun ' + u.name);
  const [row] = await query('SELECT id, name, email, role, area, is_active, created_at FROM users WHERE id = ?', [id]);
  res.json({ item: userDto(row) });
}

async function listReservations(req, res) {
  res.json({ items: await reservationService.listAll() });
}

async function finance(req, res) {
  res.json(await reservationService.feeSummary());
}

async function listActivity(req, res) {
  const limit = int(req.query.limit, { min: 1, max: 200 }) || 30;
  res.json({ items: await activity.recent(limit) });
}

module.exports = { listMerchants, reviewAddress, setStatus, schedulerLogs, listUsers, setUserActive, listReservations, listActivity, finance };
