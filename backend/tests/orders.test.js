'use strict';
const crypto = require('crypto');
const { api, resetDb, login, bearer, close, db, config, clock } = require('./helpers/setup');
const { runDiscountJob } = require('../src/jobs/discount.job');
const { test, describe, beforeEach, afterEach, after } = require('node:test');
const assert = require('node:assert/strict');

const KEY = 'SB-Mid-server-TEST';
const realFetch = global.fetch;
function stubMidtrans() {
  global.fetch = async () => new Response(JSON.stringify({ token: 'tok', redirect_url: 'https://x/y' }), { status: 201 });
}
const notif = (orderId) => {
  const b = { order_id: orderId, status_code: '200', gross_amount: '2000.00', transaction_status: 'settlement', fraud_status: 'accept' };
  b.signature_key = crypto.createHash('sha512').update(b.order_id + b.status_code + b.gross_amount + KEY).digest('hex');
  return b;
};
const stockOf = async (name) => (await db.query('SELECT stock FROM listings WHERE name = ?', [name]))[0].stock;

/** Reservasi Paket Nasi Ayam (Warteg Bahari) x2 yang sudah lunas; mengembalikan id reservasi dan kode voucher */
async function paidReservation(token) {
  const [l] = await db.query("SELECT id FROM listings WHERE name = 'Paket Nasi Ayam'");
  const r = await api().post('/api/reservations').set(bearer(token)).send({ listingId: l.id, qty: 2 });
  const n = await api().post('/api/payments/midtrans/notification').send(notif(r.body.orderId));
  return { id: r.body.reservationId, code: n.body.voucherCode };
}

describe('validasi voucher, kedaluwarsa, rating, dan admin (FR-11 s.d. FR-14)', () => {
  let buyer, bahari, sari;
  beforeEach(async () => {
    await resetDb();
    config.midtrans.serverKey = KEY;
    stubMidtrans();
    [buyer, bahari, sari] = await Promise.all([login('ghefa@gmail.com'), login('bahari@merchant.com'), login('sari@merchant.com')]);
  });
  afterEach(() => { global.fetch = realFetch; });
  after(close);

  test('merchant melihat pesanan lunas miliknya, tanpa token pembayaran', async () => {
    const { code } = await paidReservation(buyer);
    const r = await api().get('/api/merchant/reservations').set(bearer(bahari));
    assert.equal(r.status, 200);
    assert.equal(r.body.items.length, 1);
    assert.equal(r.body.items[0].voucherCode, code);
    assert.equal(r.body.items[0].buyerName, 'Ghefari Marva');
    assert.equal(r.body.items[0].paymentToken, undefined);
    const other = await api().get('/api/merchant/reservations').set(bearer(sari));
    assert.equal(other.body.items.length, 0);
  });

  test('cek lalu validasi voucher: pickup selesai; dipakai ulang ditolak 409', async () => {
    const { code } = await paidReservation(buyer);
    const c = await api().post('/api/merchant/vouchers/check').set(bearer(bahari)).send({ code: code.toLowerCase() });
    assert.equal(c.status, 200);
    assert.equal(c.body.item.remainingAtMerchant, 33000);
    const q = await api().post('/api/merchant/vouchers/check').set(bearer(bahari)).send({ code: 'NGEWARTEG:' + code });
    assert.equal(q.status, 200, 'isi QR (NGEWARTEG:kode) juga diterima');
    const r = await api().post('/api/merchant/vouchers/redeem').set(bearer(bahari)).send({ code });
    assert.equal(r.status, 200);
    assert.equal(r.body.item.voucherStatus, 'used');
    assert.equal(r.body.item.transactionStatus, 'completed');
    const again = await api().post('/api/merchant/vouchers/redeem').set(bearer(bahari)).send({ code });
    assert.equal(again.status, 409);
    assert.equal(again.body.error.code, 'VOUCHER_USED');
  });

  test('voucher merchant lain 403, kode tidak ada 404, pembeli tidak boleh validasi', async () => {
    const { code } = await paidReservation(buyer);
    assert.equal((await api().post('/api/merchant/vouchers/redeem').set(bearer(sari)).send({ code })).status, 403);
    assert.equal((await api().post('/api/merchant/vouchers/check').set(bearer(bahari)).send({ code: 'NWT-TIDAKADA' })).status, 404);
    assert.equal((await api().post('/api/merchant/vouchers/redeem').set(bearer(buyer)).send({ code })).status, 403);
  });

  test('voucher tidak diambil lewat 30 menit: kedaluwarsa, porsi kembali ke stok, tidak bisa divalidasi', async () => {
    const before = await stockOf('Paket Nasi Ayam');
    const { code } = await paidReservation(buyer);
    assert.equal(await stockOf('Paket Nasi Ayam'), before - 2);
    clock.pin('2026-10-22T20:16:00+07:00');
    const job = await runDiscountJob();
    assert.equal(job.expiredVouchers, 1);
    assert.equal(await stockOf('Paket Nasi Ayam'), before);
    const r = await api().post('/api/merchant/vouchers/redeem').set(bearer(bahari)).send({ code });
    assert.equal(r.status, 409);
    assert.equal(r.body.error.code, 'VOUCHER_EXPIRED');
  });

  test('rating: ditolak sebelum pickup, diterima setelahnya, tidak bisa dua kali', async () => {
    const { id, code } = await paidReservation(buyer);
    const early = await api().post('/api/reservations/' + id + '/rating').set(bearer(buyer)).send({ score: 5 });
    assert.equal(early.status, 409);
    await api().post('/api/merchant/vouchers/redeem').set(bearer(bahari)).send({ code });
    const bad = await api().post('/api/reservations/' + id + '/rating').set(bearer(buyer)).send({ score: 7 });
    assert.equal(bad.status, 400);
    const ok = await api().post('/api/reservations/' + id + '/rating').set(bearer(buyer)).send({ score: 4, feedback: 'Enak, porsi pas' });
    assert.equal(ok.status, 201);
    assert.equal(ok.body.item.ratingScore, 4);
    assert.equal(ok.body.item.ratingText, 'Enak, porsi pas');
    const twice = await api().post('/api/reservations/' + id + '/rating').set(bearer(buyer)).send({ score: 5 });
    assert.equal(twice.status, 409);
    const m = await api().get('/api/merchant/reservations').set(bearer(bahari));
    assert.equal(m.body.items[0].ratingScore, 4, 'merchant melihat rating');
  });

  test('admin: daftar pengguna, nonaktifkan akun (login ditolak), transaksi, dan log aktivitas', async () => {
    const admin = await login('ghefa@admin.com');
    const { code } = await paidReservation(buyer);
    await api().post('/api/merchant/vouchers/redeem').set(bearer(bahari)).send({ code });
    const users = await api().get('/api/admin/users').set(bearer(admin));
    assert.equal(users.status, 200);
    const rafli = users.body.items.find((u) => u.email === 'rafli@gmail.com');
    const off = await api().patch('/api/admin/users/' + rafli.id + '/status').set(bearer(admin)).send({ isActive: false });
    assert.equal(off.body.item.isActive, false);
    const lg = await api().post('/api/auth/login').send({ email: 'rafli@gmail.com', password: '12345678' });
    assert.equal(lg.status, 403);
    const adm = users.body.items.find((u) => u.role === 'admin');
    assert.equal((await api().patch('/api/admin/users/' + adm.id + '/status').set(bearer(admin)).send({ isActive: false })).status, 409);
    const trx = await api().get('/api/admin/reservations').set(bearer(admin));
    assert.equal(trx.body.items.length, 1);
    assert.equal(trx.body.items[0].transactionStatus, 'completed');
    const act = await api().get('/api/admin/activity').set(bearer(admin));
    const texts = act.body.items.map((a) => a.action).join(' | ');
    assert.match(texts, /Reservasi #\d+ dibuat/);
    assert.match(texts, /lunas, voucher NWT-/);
    assert.match(texts, /divalidasi, pickup/);
    assert.match(texts, /menonaktifkan akun Rafli/);
    assert.equal((await api().get('/api/admin/users').set(bearer(buyer))).status, 403);
  });

  test('admin mengisi koordinat Google Maps saat validasi alamat; format salah ditolak', async () => {
    const admin = await login('ghefa@admin.com');
    const [maya] = await db.query("SELECT m.id FROM merchants m JOIN users u ON u.id = m.user_id WHERE u.email = 'maya@merchant.com'");
    const url = '/api/admin/merchants/' + maya.id + '/address';
    const bad = await api().patch(url).set(bearer(admin)).send({ result: 'verified', coordinates: 'Tebet Raya' });
    assert.equal(bad.status, 400);
    const out = await api().patch(url).set(bearer(admin)).send({ result: 'verified', lat: 200, lng: 106.8 });
    assert.equal(out.status, 400);
    const [still] = await db.query('SELECT address_status FROM merchants WHERE id = ?', [maya.id]);
    assert.equal(still.address_status, 'pending', 'input salah tidak mengubah apa pun');
    const ok = await api().patch(url).set(bearer(admin)).send({ result: 'verified', coordinates: '-6.226300, 106.853000' });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.merchant.lat, -6.2263);
    assert.equal(ok.body.merchant.lng, 106.853);
    const act = await api().get('/api/admin/activity').set(bearer(admin));
    assert.match(act.body.items[0].action, /koordinat -6.2263, 106.853/);
  });

  test('keuangan booking fee: hangus -> pendapatan platform, pickup -> diteruskan ke merchant, aktif -> ditahan', async () => {
    const admin = await login('ghefa@admin.com');
    const [l] = await db.query("SELECT id FROM listings WHERE name = 'Paket Nasi Ayam'");
    const pay = async () => {
      const r = await api().post('/api/reservations').set(bearer(buyer)).send({ listingId: l.id, qty: 1 });
      const n = await api().post('/api/payments/midtrans/notification').send(notif(r.body.orderId));
      return n.body.voucherCode;
    };
    const done = await pay();
    await api().post('/api/merchant/vouchers/redeem').set(bearer(bahari)).send({ code: done });
    await pay(); // tidak diambil
    clock.pin('2026-10-22T20:16:00+07:00');
    await runDiscountJob(); // voucher kedua kedaluwarsa
    await pay(); // masih aktif
    let f = (await api().get('/api/admin/finance').set(bearer(admin))).body;
    assert.deepEqual(f.platformRevenue, { count: 1, amount: 2000 });
    assert.deepEqual(f.toMerchant, { count: 1, amount: 2000 });
    assert.deepEqual(f.held, { count: 1, amount: 2000 });
    assert.equal(f.toMerchantByMerchant[0].merchantName, 'Warteg Bahari');
    assert.match(f.policy, /hangus dan menjadi pendapatan platform/);
    // reset 00.00: voucher yang masih aktif ikut hangus ke platform
    clock.pin('2026-10-23T00:05:00+07:00');
    await runDiscountJob();
    f = (await api().get('/api/admin/finance').set(bearer(admin))).body;
    assert.deepEqual(f.platformRevenue, { count: 2, amount: 4000 });
    assert.deepEqual(f.held, { count: 0, amount: 0 });
    const act = (await api().get('/api/admin/activity').set(bearer(admin))).body.items.map((a) => a.action).join(' | ');
    assert.match(act, /Reset 00\.00: 1 voucher aktif berakhir, booking fee Rp2\.000 hangus menjadi pendapatan platform/);
    assert.match(act, /kedaluwarsa \(tidak diambil\): booking fee hangus menjadi pendapatan platform/);
    assert.equal((await api().get('/api/admin/finance').set(bearer(buyer))).status, 403);
  });
});
