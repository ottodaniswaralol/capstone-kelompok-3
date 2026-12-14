'use strict';
const crypto = require('crypto');
const { api, resetDb, login, bearer, close, db, config } = require('./helpers/setup');
const { runDiscountJob } = require('../src/jobs/discount.job');
const { test, describe, beforeEach, afterEach, after } = require('node:test');
const assert = require('node:assert/strict');

const KEY = 'SB-Mid-server-TEST';
const realFetch = global.fetch;
let gatewayStatus = 'pending';

/* Midtrans palsu: Snap mengembalikan token, API status mengembalikan gatewayStatus */
function stubMidtrans() {
  global.fetch = async (url) => {
    const u = String(url);
    if (u.endsWith('/snap/v1/transactions')) {
      return new Response(JSON.stringify({ token: 'tok-123', redirect_url: 'https://app.sandbox.midtrans.com/snap/v4/redirection/tok-123' }), { status: 201 });
    }
    if (u.includes('/v2/') && u.endsWith('/status')) {
      return new Response(JSON.stringify({ status_code: '200', transaction_status: gatewayStatus, fraud_status: 'accept', gross_amount: '2000.00' }), { status: 200 });
    }
    throw new Error('URL tak terduga ' + u);
  };
}
const sign = (b) => crypto.createHash('sha512').update(b.order_id + b.status_code + b.gross_amount + KEY).digest('hex');
const notif = (orderId, status) => {
  const b = { order_id: orderId, status_code: '200', gross_amount: '2000.00', transaction_status: status, fraud_status: 'accept' };
  b.signature_key = sign(b);
  return b;
};
async function nasiAyam() {
  const [l] = await db.query("SELECT id, stock FROM listings WHERE name = 'Paket Nasi Ayam'");
  return l;
}
async function reserve(token, qty = 2) {
  const l = await nasiAyam();
  const r = await api().post('/api/reservations').set(bearer(token)).send({ listingId: l.id, qty });
  return { r, l };
}

describe('reservasi dan booking fee (FR-08, FR-09)', () => {
  let token;
  beforeEach(async () => {
    await resetDb();
    config.midtrans.serverKey = KEY;
    config.midtrans.clientKey = 'SB-Mid-client-TEST';
    gatewayStatus = 'pending';
    stubMidtrans();
    token = await login('ghefa@gmail.com');
  });
  afterEach(() => { global.fetch = realFetch; });
  after(close);

  test('Midtrans belum dikonfigurasi: 503 dan stok tidak berubah', async () => {
    config.midtrans.serverKey = '';
    const { r, l } = await reserve(token);
    assert.equal(r.status, 503);
    assert.equal((await nasiAyam()).stock, l.stock);
  });

  test('membuat reservasi: token Snap, stok ditahan, rincian harga benar', async () => {
    const { r, l } = await reserve(token);
    assert.equal(r.status, 201);
    assert.equal(r.body.payment.token, 'tok-123');
    assert.equal(r.body.paymentStatus, 'pending');
    assert.equal(r.body.pricing.bookingFee, 2000);
    assert.equal(r.body.pricing.remainingAtMerchant, r.body.pricing.total - 2000);
    assert.equal((await nasiAyam()).stock, l.stock - 2);
  });

  test('notifikasi settlement: lunas, voucher dan transaksi terbit, berlaku maks. 30 menit', async () => {
    const { r } = await reserve(token);
    const n = await api().post('/api/payments/midtrans/notification').send(notif(r.body.orderId, 'settlement'));
    assert.equal(n.status, 200);
    assert.equal(n.body.paid, true);
    const d = await api().get('/api/reservations/' + r.body.reservationId).set(bearer(token));
    assert.equal(d.body.item.paymentStatus, 'paid');
    assert.match(d.body.item.voucherCode, /^NWT-[0-9A-F]{10}$/);
    assert.equal(d.body.item.voucherStatus, 'active');
    assert.equal(d.body.item.validUntil, '2026-10-22 20:15:00'); // 19.45 + 30 menit, sebelum tutup 21.00
    const [t] = await db.query('SELECT status FROM transactions');
    assert.equal(t.status, 'reserved');
    // notifikasi ganda tidak membuat voucher kedua
    const n2 = await api().post('/api/payments/midtrans/notification').send(notif(r.body.orderId, 'settlement'));
    assert.equal(n2.body.duplicate, true);
    assert.equal((await db.query('SELECT COUNT(*) AS n FROM vouchers'))[0].n, 1);
  });

  test('signature salah ditolak 401', async () => {
    const { r } = await reserve(token);
    const b = notif(r.body.orderId, 'settlement');
    b.signature_key = 'x'.repeat(128);
    const n = await api().post('/api/payments/midtrans/notification').send(b);
    assert.equal(n.status, 401);
  });

  test('notifikasi expire: stok kembali, tidak ada voucher', async () => {
    const { r, l } = await reserve(token);
    await api().post('/api/payments/midtrans/notification').send(notif(r.body.orderId, 'expire'));
    assert.equal((await nasiAyam()).stock, l.stock);
    const d = await api().get('/api/reservations/' + r.body.reservationId).set(bearer(token));
    assert.equal(d.body.item.paymentStatus, 'expired');
    assert.equal(d.body.item.voucherCode, null);
  });

  test('cek status ke Midtrans (tanpa webhook): pending lalu settlement', async () => {
    const { r } = await reserve(token);
    const url = '/api/reservations/' + r.body.reservationId + '/check';
    let c = await api().post(url).set(bearer(token));
    assert.equal(c.body.item.paymentStatus, 'pending');
    gatewayStatus = 'settlement';
    c = await api().post(url).set(bearer(token));
    assert.equal(c.body.item.paymentStatus, 'paid');
    assert.ok(c.body.item.voucherCode);
  });

  test('batas bayar habis: scheduler membatalkan dan melepas stok', async () => {
    const { r, l } = await reserve(token);
    const [row] = await db.query('SELECT payment_expires_at AS t FROM reservations WHERE id = ?', [r.body.reservationId]);
    assert.equal(row.t, '2026-10-22 20:00:00'); // 19.45 + 15 menit (jam server)
    await db.query("UPDATE reservations SET payment_expires_at = '2026-10-22 19:44:00' WHERE id = ?", [r.body.reservationId]);
    const job = await runDiscountJob();
    assert.equal(job.expiredReservations, 1);
    assert.equal((await nasiAyam()).stock, l.stock);
  });

  test('pembeli lain tidak bisa melihat reservasi; merchant ditolak', async () => {
    const { r } = await reserve(token);
    const other = await login('rafli@gmail.com');
    const d = await api().get('/api/reservations/' + r.body.reservationId).set(bearer(other));
    assert.equal(d.status, 404);
    const m = await login('bahari@merchant.com');
    const x = await api().post('/api/reservations').set(bearer(m)).send({ listingId: 1, qty: 1 });
    assert.equal(x.status, 403);
  });

  test('stok tidak cukup ditolak 409', async () => {
    const l = await nasiAyam();
    const r = await api().post('/api/reservations').set(bearer(token)).send({ listingId: l.id, qty: l.stock + 1 });
    assert.equal(r.status, 409);
  });

  test('konfigurasi pembayaran publik tidak membocorkan server key', async () => {
    const r = await api().get('/api/payments/config');
    assert.equal(r.body.enabled, true);
    assert.equal(r.body.clientKey, 'SB-Mid-client-TEST');
    assert.equal(r.body.snapJsUrl, 'https://app.sandbox.midtrans.com/snap/snap.js');
    assert.ok(!JSON.stringify(r.body).includes(KEY));
  });
});
