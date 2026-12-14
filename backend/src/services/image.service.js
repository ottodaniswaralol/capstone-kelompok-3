'use strict';
const { query } = require('../config/db');
const HttpError = require('../utils/httpError');
const listingService = require('./listing.service');
const activity = require('./activity.service');

const MAX_BYTES = 2 * 1024 * 1024; // 2 MB (frontend sudah memperkecil foto sebelum diunggah)

/** Jenis file ditentukan dari isi file (magic bytes), bukan dari nama atau header saja. */
function detectMime(buf) {
  if (buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a) return 'image/png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  return null;
}

async function put(merchantId, listingId, body, actorId) {
  const cur = await listingService.getOwned(merchantId, listingId);
  if (!Buffer.isBuffer(body) || !body.length) {
    throw new HttpError(400, 'IMAGE_REQUIRED', 'Kirim file gambar PNG atau JPEG (Content-Type image/png atau image/jpeg).');
  }
  if (body.length > MAX_BYTES) throw new HttpError(413, 'IMAGE_TOO_LARGE', 'Ukuran foto maksimal 2 MB.');
  const mime = detectMime(body);
  if (!mime) throw new HttpError(415, 'IMAGE_TYPE_NOT_ALLOWED', 'Foto harus berformat PNG atau JPEG.');
  await query(
    `INSERT INTO listing_images (listing_id, mime, data, size_bytes, updated_at) VALUES (?, ?, ?, ?, NOW())
     ON DUPLICATE KEY UPDATE mime = VALUES(mime), data = VALUES(data), size_bytes = VALUES(size_bytes), updated_at = NOW()`,
    [listingId, mime, body, body.length]);
  // NOW(3) dipakai agar versi URL selalu berubah walau foto diganti dua kali dalam detik yang sama
  await query('UPDATE listings SET image_updated_at = NOW(3) WHERE id = ?', [listingId]);
  await activity.log(actorId, 'Foto makanan "' + cur.name + '" diunggah (' + Math.round(body.length / 1024) + ' KB)');
  return (await listingService.listByMerchant(merchantId)).find((l) => l.id === listingId);
}

async function remove(merchantId, listingId) {
  await listingService.getOwned(merchantId, listingId);
  await query('DELETE FROM listing_images WHERE listing_id = ?', [listingId]);
  await query('UPDATE listings SET image_updated_at = NULL WHERE id = ?', [listingId]);
  return (await listingService.listByMerchant(merchantId)).find((l) => l.id === listingId);
}

async function get(listingId) {
  const [row] = await query('SELECT mime, data FROM listing_images WHERE listing_id = ?', [listingId]);
  if (!row) throw new HttpError(404, 'IMAGE_NOT_FOUND', 'Foto tidak ditemukan');
  return row;
}

module.exports = { put, remove, get, detectMime, MAX_BYTES };
