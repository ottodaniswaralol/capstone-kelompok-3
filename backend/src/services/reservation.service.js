'use strict';
const crypto = require('crypto');
const { query, tx } = require('../config/db');
const config = require('../config/env');
const clock = require('./clock.service');
const midtrans = require('./midtrans.service');
const listingService = require('./listing.service');
const HttpError = require('../utils/httpError');

const money = (n) => Number(n);
const code = () => 'NWT-' + crypto.randomBytes(5).toString('hex').toUpperCase();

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
       VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, DATE_ADD(NOW(), INTERVAL ? MINUTE))`,
      [user.id, listingId, qty, unitPrice, listing.normal_price, bookingFee, total, remaining, orderId, config.midtrans.paymentExpiryMinutes]);
    // Stok ditahan saat reservasi dibuat agar dua pembeli tidak mengambil porsi terakhir.
    await conn.query('UPDATE listings SET stock = stock - ? WHERE id = ?', [qty, listingId]);
    await listingService.recomputeOne(listingId, conn);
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
  const orderId = String(body.order_id || '');
  const status = String(body.transaction_status || '');
  const fraud = String(body.fraud_status || '');
  return tx(async (conn) => {
    const [[r]] = await conn.query('SELECT * FROM reservations WHERE payment_order_id = ? FOR UPDATE', [orderId]);
    if (!r) throw new HttpError(404, 'RESERVATION_NOT_FOUND', 'Reservasi tidak ditemukan.');
    const gross = Number(body.gross_amount);
    if (gross !== Number(r.booking_fee)) throw new HttpError(400, 'PAYMENT_AMOUNT_MISMATCH', 'Nominal notifikasi tidak sesuai booking fee.');
    if (r.payment_status === 'paid') return { ok: true, duplicate: true, reservationId: r.id };
    if (status === 'settlement' || (status === 'capture' && fraud === 'accept')) {
      if (r.payment_status !== 'pending') return { ok: true, ignored: true, reservationId: r.id };
      await conn.query("UPDATE reservations SET payment_status = 'paid', paid_at = NOW() WHERE id = ?", [r.id]);
      const voucherCode = code();
      const [[listing]] = await conn.query('SELECT close_time FROM listings WHERE id = ?', [r.listing_id]);
      const closeTime = String(listing.close_time).slice(0, 8);
      const [ins] = await conn.query(
        `INSERT INTO vouchers (reservation_id, code, qr_payload, valid_until, status)
         VALUES (?, ?, ?, TIMESTAMP(CURDATE(), ?), 'active')`,
        [r.id, voucherCode, 'NGEWARTEG:' + voucherCode, closeTime]);
      // conn.query mengembalikan [hasil, fields]; id voucher diambil dari insertId
      await conn.query("INSERT INTO transactions (voucher_id, status) VALUES (?, 'reserved')", [ins.insertId]);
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

async function expirePendingReservations() {
  const due = await query(
    "SELECT id FROM reservations WHERE payment_status = 'pending' AND payment_expires_at IS NOT NULL AND payment_expires_at <= NOW() AND stock_released_at IS NULL LIMIT 100"
  );
  let expired = 0;
  for (const row of due) if (await releaseReservation(row.id, 'expired')) expired += 1;
  return expired;
}

async function listMine(userId) {
  return query(
    `SELECT r.id, r.listing_id AS listingId, l.name AS listingName, r.qty,
      r.unit_price AS unitPrice, r.total_amount AS totalAmount, r.booking_fee AS bookingFee,
      r.remaining_amount AS remainingAtMerchant, r.payment_status AS paymentStatus,
      r.created_at AS createdAt, r.payment_expires_at AS paymentExpiresAt,
      v.code AS voucherCode, v.qr_payload AS qrPayload, v.valid_until AS validUntil, v.status AS voucherStatus
     FROM reservations r JOIN listings l ON l.id = r.listing_id
     LEFT JOIN vouchers v ON v.reservation_id = r.id
     WHERE r.user_id = ? ORDER BY r.id DESC`, [userId]);
}

async function getMine(userId, id) {
  const rows = await query(
    `SELECT r.id, r.listing_id AS listingId, l.name AS listingName, r.qty,
      r.unit_price AS unitPrice, r.total_amount AS totalAmount, r.booking_fee AS bookingFee,
      r.remaining_amount AS remainingAtMerchant, r.payment_status AS paymentStatus,
      r.payment_url AS paymentUrl, r.created_at AS createdAt,
      v.code AS voucherCode, v.qr_payload AS qrPayload, v.valid_until AS validUntil, v.status AS voucherStatus
     FROM reservations r JOIN listings l ON l.id = r.listing_id
     LEFT JOIN vouchers v ON v.reservation_id = r.id
     WHERE r.user_id = ? AND r.id = ?`, [userId, id]);
  if (!rows.length) throw new HttpError(404, 'RESERVATION_NOT_FOUND', 'Reservasi tidak ditemukan.');
  return rows[0];
}

module.exports = { createReservation, releaseReservation, handleNotification, expirePendingReservations, listMine, getMine };
