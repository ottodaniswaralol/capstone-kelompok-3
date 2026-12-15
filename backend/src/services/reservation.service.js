'use strict';
const crypto = require('crypto');
const { query, tx } = require('../config/db');
const config = require('../config/env');
const clock = require('./clock.service');
const midtrans = require('./midtrans.service');
const listingService = require('./listing.service');
const HttpError = require('../utils/httpError');
const activity = require('./activity.service');

const money = (n) => Number(n);
const code = () => 'NWT-' + crypto.randomBytes(5).toString('hex').toUpperCase();

// Batas bayar mengikuti jam server aplikasi (sama dengan jam simulasi saat demo)
const payDeadline = () => clock.dateTimeString(new Date(clock.now().getTime() + config.midtrans.paymentExpiryMinutes * 60000));

async function createReservation(user, listingId, qty) {
  if (!Number.isInteger(listingId) || listingId < 1 || !Number.isInteger(qty) || qty < 1 || qty > 20) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'listingId dan qty harus bilangan bulat positif (qty maksimal 20).');
  }
  const reservation = await tx(async (conn) => {
    const [[listing]] = await conn.query(
      `SELECT l.*, m.status AS merchant_status, m.name AS merchant_name
       FROM listings l JOIN merchants m ON m.id = l.merchant_id
       WHERE l.id = ? FOR UPDATE`, [listingId]);
    if (!listing || listing.merchant_status !== 'active') throw new HttpError(404, 'LISTING_NOT_FOUND', 'Listing tidak tersedia.');
    const nowMin = clock.minuteOfDay();
    const closeMin = clock.parseHHMM(String(listing.close_time).slice(0, 5));
    if (!listing.is_active || listing.state !== 'live' || closeMin <= nowMin) {
      throw new HttpError(409, 'LISTING_NOT_AVAILABLE', 'Listing tidak sedang tersedia untuk reservasi.');
    }
    if (listing.stock < qty) throw new HttpError(409, 'INSUFFICIENT_STOCK', 'Stok makanan tidak mencukupi.');
    const unitPrice = Number(listing.discount_price || listing.normal_price);
    const total = unitPrice * qty;
    const bookingFee = 2000;
    if (total < bookingFee) throw new HttpError(400, 'BOOKING_TOTAL_TOO_LOW', 'Total harga makanan harus minimal Rp2.000.');
    const remaining = total - bookingFee;
    const orderId = 'NWT-' + Date.now() + '-' + crypto.randomBytes(4).toString('hex');
    const [insert] = await conn.query(
      `INSERT INTO reservations
       (user_id, listing_id, qty, unit_price, normal_price, booking_fee, payment_status,
        total_amount, remaining_amount, payment_order_id, payment_expires_at)
       VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)`,
      [user.id, listingId, qty, unitPrice, listing.normal_price, bookingFee, total, remaining, orderId, payDeadline()]);
    // Stok ditahan saat reservasi dibuat agar dua pembeli tidak mengambil porsi terakhir.
    await conn.query('UPDATE listings SET stock = stock - ? WHERE id = ?', [qty, listingId]);
    await listingService.recomputeOne(listingId, conn);
    await activity.log(user.id, 'Reservasi #' + insert.insertId + ' dibuat oleh ' + user.name + ': ' + listing.name + ' x' + qty + ' (' + listing.merchant_name + ')', conn);
    return { id: insert.insertId, orderId, total, remaining, bookingFee, unitPrice, listingName: listing.name };
  });

  try {
    const payment = await midtrans.createSnapTransaction({
      orderId: reservation.orderId,
      amount: reservation.bookingFee,
      customer: user,
      item: { id: reservation.id, name: 'Booking fee ngeWARteg - ' + reservation.listingName },
    });
    await query('UPDATE reservations SET payment_token = ?, payment_url = ? WHERE id = ?',
      [payment.token, payment.redirectUrl, reservation.id]);
    return {
      reservationId: reservation.id,
      orderId: reservation.orderId,
      payment: { provider: 'midtrans', token: payment.token, redirectUrl: payment.redirectUrl, amount: reservation.bookingFee },
      pricing: { unitPrice: reservation.unitPrice, qty, total: reservation.total, bookingFee: reservation.bookingFee, remainingAtMerchant: reservation.remaining },
      paymentStatus: 'pending',
    };
  } catch (err) {
    // Jika gateway gagal membuat payment, batalkan reservasi dan lepaskan stok.
    await releaseReservation(reservation.id, 'failed');
    throw err;
  }
}

async function releaseReservation(id, status) {
  return tx(async (conn) => {
    const [[r]] = await conn.query('SELECT * FROM reservations WHERE id = ? FOR UPDATE', [id]);
    if (!r || r.payment_status !== 'pending' || r.stock_released_at) return false;
    await conn.query('UPDATE reservations SET payment_status = ?, stock_released_at = NOW() WHERE id = ?', [status, id]);
    await conn.query('UPDATE listings SET stock = stock + ? WHERE id = ?', [r.qty, r.listing_id]);
    await listingService.recomputeOne(r.listing_id, conn);
    return true;
  });
}

async function handleNotification(body) {
  if (!midtrans.verifyNotification(body)) throw new HttpError(401, 'INVALID_PAYMENT_SIGNATURE', 'Signature notifikasi pembayaran tidak valid.');
  return applyPaymentStatus(body);
}

/** Batas voucher: 30 menit setelah dibayar, tetapi tidak melewati jam tutup listing (dan tidak melewati 23.59). */
function voucherValidUntil(closeTime) {
  const nowMin = clock.minuteOfDay();
  const closeMin = clock.parseHHMM(String(closeTime).slice(0, 5));
  let until = nowMin + 30;
  if (closeMin > nowMin) until = Math.min(until, closeMin);
  until = Math.min(until, 23 * 60 + 59);
  return clock.dateString() + ' ' + clock.formatHHMM(until) + ':00';
}

/** Menerapkan status pembayaran (dari webhook terverifikasi atau dari API status Midtrans). */
async function applyPaymentStatus(body) {
  const orderId = String(body.order_id || '');
  const status = String(body.transaction_status || '');
  const fraud = String(body.fraud_status || '');
  return tx(async (conn) => {
    const [[r]] = await conn.query('SELECT * FROM reservations WHERE payment_order_id = ? FOR UPDATE', [orderId]);
    if (!r) throw new HttpError(404, 'RESERVATION_NOT_FOUND', 'Reservasi tidak ditemukan.');
    if (body.gross_amount !== undefined && Number(body.gross_amount) !== Number(r.booking_fee)) {
      throw new HttpError(400, 'PAYMENT_AMOUNT_MISMATCH', 'Nominal notifikasi tidak sesuai booking fee.');
    }
    if (r.payment_status === 'paid') return { ok: true, duplicate: true, reservationId: r.id };
    if (status === 'settlement' || (status === 'capture' && fraud === 'accept')) {
      if (r.payment_status !== 'pending') return { ok: true, ignored: true, reservationId: r.id };
      await conn.query("UPDATE reservations SET payment_status = 'paid', paid_at = NOW() WHERE id = ?", [r.id]);
      const voucherCode = code();
      const [[listing]] = await conn.query('SELECT close_time FROM listings WHERE id = ?', [r.listing_id]);
      const [ins] = await conn.query(
        `INSERT INTO vouchers (reservation_id, code, qr_payload, valid_until, status)
         VALUES (?, ?, ?, ?, 'active')`,
        [r.id, voucherCode, 'NGEWARTEG:' + voucherCode, voucherValidUntil(listing.close_time)]);
      // conn.query mengembalikan [hasil, fields]; id voucher diambil dari insertId
      await conn.query("INSERT INTO transactions (voucher_id, status) VALUES (?, 'reserved')", [ins.insertId]);
      await activity.log(r.user_id, 'Booking fee reservasi #' + r.id + ' lunas, voucher ' + voucherCode + ' terbit', conn);
      return { ok: true, paid: true, reservationId: r.id, voucherCode };
    }
    if (['deny', 'cancel', 'expire', 'failure'].includes(status)) {
      if (!r.stock_released_at) {
        await conn.query("UPDATE reservations SET payment_status = ?, stock_released_at = NOW() WHERE id = ?", [status === 'expire' ? 'expired' : 'failed', r.id]);
        await conn.query('UPDATE listings SET stock = stock + ? WHERE id = ?', [r.qty, r.listing_id]);
        await listingService.recomputeOne(r.listing_id, conn);
      }
      return { ok: true, released: true, reservationId: r.id };
    }
    return { ok: true, pending: true, reservationId: r.id };
  });
}

/** Pembeli meminta server mengecek status ke Midtrans (cadangan bila webhook terlambat/belum diatur). */
async function checkMine(userId, id) {
  const [r] = await query('SELECT id, payment_status, payment_order_id FROM reservations WHERE id = ? AND user_id = ?', [id, userId]);
  if (!r) throw new HttpError(404, 'RESERVATION_NOT_FOUND', 'Reservasi tidak ditemukan.');
  if (r.payment_status === 'pending' && r.payment_order_id) {
    const s = await midtrans.getStatus(r.payment_order_id);
    await applyPaymentStatus({ order_id: r.payment_order_id, transaction_status: s.transaction_status, fraud_status: s.fraud_status, gross_amount: s.gross_amount });
  }
  return getMine(userId, id);
}

async function expirePendingReservations() {
  const due = await query(
    "SELECT id FROM reservations WHERE payment_status = 'pending' AND payment_expires_at IS NOT NULL AND payment_expires_at <= ? AND stock_released_at IS NULL LIMIT 100",
    [clock.dateTimeString()]);
  let expired = 0;
  for (const row of due) if (await releaseReservation(row.id, 'expired')) expired += 1;
  return expired;
}

const VIEW = `SELECT r.id, r.user_id AS userId, u.name AS buyerName, r.listing_id AS listingId, l.name AS listingName, r.qty,
      r.unit_price AS unitPrice, r.normal_price AS normalPrice, r.total_amount AS totalAmount, r.booking_fee AS bookingFee,
      r.remaining_amount AS remainingAtMerchant, r.payment_status AS paymentStatus,
      r.created_at AS createdAt, r.payment_expires_at AS paymentExpiresAt, r.paid_at AS paidAt,
      r.payment_token AS paymentToken, r.payment_url AS paymentUrl,
      l.emoji, l.merchant_id AS merchantId, m.name AS merchantName, m.address AS merchantAddress,
      v.code AS voucherCode, v.qr_payload AS qrPayload, v.valid_until AS validUntil, v.status AS voucherStatus,
      t.status AS transactionStatus, t.completed_at AS completedAt, rt.score AS ratingScore, rt.feedback AS ratingText
     FROM reservations r
     JOIN users u ON u.id = r.user_id
     JOIN listings l ON l.id = r.listing_id
     JOIN merchants m ON m.id = l.merchant_id
     LEFT JOIN vouchers v ON v.reservation_id = r.id
     LEFT JOIN transactions t ON t.voucher_id = v.id
     LEFT JOIN ratings rt ON rt.transaction_id = t.id`;
// token pembayaran hanya untuk pemilik reservasi
const forOthers = (row) => { const { paymentToken, paymentUrl, ...rest } = row; return rest; };

async function listMine(userId) {
  return query(VIEW + ' WHERE r.user_id = ? ORDER BY r.id DESC LIMIT 300', [userId]);
}

async function getMine(userId, id) {
  const rows = await query(VIEW + ' WHERE r.user_id = ? AND r.id = ?', [userId, id]);
  if (!rows.length) throw new HttpError(404, 'RESERVATION_NOT_FOUND', 'Reservasi tidak ditemukan.');
  return rows[0];
}

/* ---------- merchant: pesanan dan validasi voucher (FR-11, FR-12) ---------- */
async function listForMerchant(merchantId) {
  const rows = await query(VIEW + " WHERE l.merchant_id = ? AND r.payment_status = 'paid' ORDER BY r.id DESC LIMIT 300", [merchantId]);
  return rows.map(forOthers);
}

const normCode = (c) => String(c || '').trim().toUpperCase().replace(/^NGEWARTEG:/, '');

function assertRedeemable(row, merchantId) {
  if (!row) throw new HttpError(404, 'VOUCHER_NOT_FOUND', 'Kode voucher tidak ditemukan.');
  if (Number(row.merchantId) !== Number(merchantId)) throw new HttpError(403, 'VOUCHER_OTHER_MERCHANT', 'Voucher ini milik merchant lain.');
  if (row.voucherStatus === 'used') throw new HttpError(409, 'VOUCHER_USED', 'Voucher sudah dipakai.');
  if (row.voucherStatus === 'expired' || String(row.validUntil) <= clock.dateTimeString()) {
    throw new HttpError(409, 'VOUCHER_EXPIRED', 'Voucher sudah kedaluwarsa.');
  }
}

async function checkVoucher(merchantId, code) {
  const [row] = await query(VIEW + ' WHERE v.code = ?', [normCode(code)]);
  assertRedeemable(row, merchantId);
  return forOthers(row);
}

async function redeemVoucher(merchantId, code, actorId) {
  const c = normCode(code);
  const resId = await tx(async (conn) => {
    const [[v]] = await conn.query(
      `SELECT v.id, v.reservation_id, v.status AS voucherStatus, v.valid_until AS validUntil, l.merchant_id AS merchantId, r.user_id
       FROM vouchers v JOIN reservations r ON r.id = v.reservation_id JOIN listings l ON l.id = r.listing_id
       WHERE v.code = ? FOR UPDATE`, [c]);
    assertRedeemable(v, merchantId);
    await conn.query("UPDATE vouchers SET status = 'used' WHERE id = ?", [v.id]);
    await conn.query("UPDATE transactions SET status = 'completed', completed_at = ? WHERE voucher_id = ?", [clock.dateTimeString(), v.id]);
    await activity.log(actorId, 'Voucher ' + c + ' divalidasi, pickup reservasi #' + v.reservation_id + ' selesai', conn);
    return v.reservation_id;
  });
  const [row] = await query(VIEW + ' WHERE r.id = ?', [resId]);
  return forOthers(row);
}

/** Voucher aktif yang lewat batas berlaku: kedaluwarsa, transaksi diakhiri, porsi kembali ke stok (booking fee hangus). */
async function expireVouchers() {
  const due = await query("SELECT id FROM vouchers WHERE status = 'active' AND valid_until <= ? LIMIT 200", [clock.dateTimeString()]);
  let expired = 0;
  for (const { id } of due) {
    const done = await tx(async (conn) => {
      const [[v]] = await conn.query(
        'SELECT v.id, v.code, v.status, r.id AS rid, r.qty, r.listing_id FROM vouchers v JOIN reservations r ON r.id = v.reservation_id WHERE v.id = ? FOR UPDATE', [id]);
      if (!v || v.status !== 'active') return false;
      await conn.query("UPDATE vouchers SET status = 'expired' WHERE id = ?", [v.id]);
      await conn.query("UPDATE transactions SET status = 'expired' WHERE voucher_id = ? AND status = 'reserved'", [v.id]);
      await conn.query('UPDATE listings SET stock = stock + ? WHERE id = ?', [v.qty, v.listing_id]);
      await listingService.recomputeOne(v.listing_id, conn);
      await activity.log(null, 'Voucher ' + v.code + ' kedaluwarsa (tidak diambil): booking fee hangus menjadi pendapatan platform, ' + v.qty + ' porsi kembali ke stok', conn);
      return true;
    });
    if (done) expired += 1;
  }
  return expired;
}

/* ---------- rating (FR-13) ---------- */
async function rate(userId, id, score, feedback) {
  const rows = await query(
    `SELECT t.id AS tid, t.status, l.merchant_id AS merchantId, rt.id AS rated
     FROM reservations r JOIN listings l ON l.id = r.listing_id
     JOIN vouchers v ON v.reservation_id = r.id JOIN transactions t ON t.voucher_id = v.id
     LEFT JOIN ratings rt ON rt.transaction_id = t.id
     WHERE r.id = ? AND r.user_id = ?`, [id, userId]);
  const t = rows[0];
  if (!t) throw new HttpError(404, 'RESERVATION_NOT_FOUND', 'Reservasi tidak ditemukan.');
  if (t.status !== 'completed') throw new HttpError(409, 'TRANSACTION_NOT_COMPLETED', 'Rating hanya bisa diberikan setelah pickup selesai.');
  if (t.rated) throw new HttpError(409, 'ALREADY_RATED', 'Transaksi ini sudah diberi rating.');
  await query('INSERT INTO ratings (transaction_id, user_id, merchant_id, score, feedback, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    [t.tid, userId, t.merchantId, score, feedback || null, clock.dateTimeString()]);
  await activity.log(userId, 'Rating ' + score + ' bintang untuk reservasi #' + id);
  return getMine(userId, id);
}

/* ---------- admin ---------- */
/**
 * Ringkasan booking fee (keputusan tim: fee pembeli yang tidak datang hangus menjadi pendapatan platform).
 * - forfeited : voucher kedaluwarsa (tidak diambil / reset 00.00) -> pendapatan platform
 * - toMerchant: pickup selesai -> fee adalah bagian harga makanan, diteruskan ke merchant
 * - held      : voucher masih aktif -> ditahan sampai pickup atau kedaluwarsa
 */
async function feeSummary() {
  const rows = await query(
    `SELECT t.status, COUNT(*) AS n, COALESCE(SUM(r.booking_fee), 0) AS amount
     FROM reservations r JOIN vouchers v ON v.reservation_id = r.id JOIN transactions t ON t.voucher_id = v.id
     WHERE r.payment_status = 'paid' GROUP BY t.status`);
  const by = Object.fromEntries(rows.map((x) => [x.status, { count: Number(x.n), amount: Number(x.amount) }]));
  const zero = { count: 0, amount: 0 };
  const perMerchant = await query(
    `SELECT m.id AS merchantId, m.name AS merchantName, COUNT(*) AS count, COALESCE(SUM(r.booking_fee), 0) AS amount
     FROM reservations r JOIN listings l ON l.id = r.listing_id JOIN merchants m ON m.id = l.merchant_id
     JOIN vouchers v ON v.reservation_id = r.id JOIN transactions t ON t.voucher_id = v.id
     WHERE r.payment_status = 'paid' AND t.status = 'completed'
     GROUP BY m.id, m.name ORDER BY amount DESC`);
  return {
    platformRevenue: by.expired || zero,
    toMerchant: by.completed || zero,
    held: by.reserved || zero,
    toMerchantByMerchant: perMerchant.map((x) => ({ ...x, count: Number(x.count), amount: Number(x.amount) })),
    policy: 'Booking fee pembeli yang tidak mengambil pesanan (voucher kedaluwarsa atau berakhir pukul 00.00) hangus dan menjadi pendapatan platform. Pada pickup yang berhasil, booking fee adalah bagian harga makanan dan diteruskan ke merchant.',
  };
}

async function listAll() {
  const rows = await query(VIEW + ' ORDER BY r.id DESC LIMIT 500');
  return rows.map(forOthers);
}

module.exports = { createReservation, releaseReservation, handleNotification, applyPaymentStatus, checkMine, expirePendingReservations, listMine, getMine, voucherValidUntil,
  listForMerchant, checkVoucher, redeemVoucher, expireVouchers, rate, listAll, feeSummary };
