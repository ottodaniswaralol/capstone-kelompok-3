'use strict';
const { api, resetDb, login, bearer, close, db, config } = require('./helpers/setup');
const { setupDb } = require('../scripts/lib/setupDb');
const { test, describe, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');

// PNG 1x1 piksel dan JPEG minimal (cukup untuk pemeriksaan magic bytes)
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1), Buffer.from([0xff, 0xd9])]);

describe('foto makanan listing', () => {
  let bahari, sari, buyer, lid;
  beforeEach(async () => {
    await resetDb();
    [bahari, sari, buyer] = await Promise.all([login('bahari@merchant.com'), login('sari@merchant.com'), login('ghefa@gmail.com')]);
    lid = (await db.query("SELECT id FROM listings WHERE name = 'Paket Nasi Ayam'"))[0].id;
  });
  after(close);

  const upload = (token, id, buf, type = 'image/png') =>
    api().put('/api/merchant/listings/' + id + '/image').set(bearer(token)).set('Content-Type', type).send(buf);

  test('merchant mengunggah PNG: imageUrl muncul di listing publik dan gambar bisa diambil lintas domain', async () => {
    const r = await upload(bahari, lid, PNG);
    assert.equal(r.status, 200);
    assert.match(r.body.item.imageUrl, new RegExp('^/listings/' + lid + '/image\\?v=\\d+$'));
    const pub = await api().get('/api/listings/' + lid);
    assert.equal(pub.body.item.imageUrl, r.body.item.imageUrl);
    const img = await api().get('/api' + r.body.item.imageUrl);
    assert.equal(img.status, 200);
    assert.equal(img.headers['content-type'], 'image/png');
    assert.equal(img.headers['cross-origin-resource-policy'], 'cross-origin');
    assert.ok(Buffer.compare(img.body, PNG) === 0);
  });

  test('mengganti foto dengan JPEG mengubah versi URL', async () => {
    const a = await upload(bahari, lid, PNG);
    const b = await upload(bahari, lid, JPEG, 'image/jpeg');
    assert.equal(b.status, 200);
    assert.notEqual(a.body.item.imageUrl, b.body.item.imageUrl);
    const img = await api().get('/api' + b.body.item.imageUrl);
    assert.equal(img.headers['content-type'], 'image/jpeg');
  });

  test('file bukan gambar ditolak 415 walau Content-Type image/png', async () => {
    const r = await upload(bahari, lid, Buffer.from('<?php echo 1; ?>'));
    assert.equal(r.status, 415);
    assert.equal(r.body.error.code, 'IMAGE_TYPE_NOT_ALLOWED');
  });

  test('tanpa file 400; terlalu besar 413', async () => {
    const none = await api().put('/api/merchant/listings/' + lid + '/image').set(bearer(bahari)).send({});
    assert.equal(none.status, 400);
    const big = Buffer.concat([JPEG.subarray(0, 4), Buffer.alloc(2.5 * 1024 * 1024)]);
    assert.equal((await upload(bahari, lid, big, 'image/jpeg')).status, 413);
    const huge = Buffer.concat([JPEG.subarray(0, 4), Buffer.alloc(4 * 1024 * 1024)]);
    assert.equal((await upload(bahari, lid, huge, 'image/jpeg')).status, 413);
  });

  test('merchant lain 404, pembeli 403', async () => {
    assert.equal((await upload(sari, lid, PNG)).status, 404);
    assert.equal((await upload(buyer, lid, PNG)).status, 403);
  });

  test('hapus foto: imageUrl kosong dan gambar 404; hapus listing ikut menghapus foto', async () => {
    const up = await upload(bahari, lid, PNG);
    const del = await api().delete('/api/merchant/listings/' + lid + '/image').set(bearer(bahari));
    assert.equal(del.status, 200);
    assert.equal(del.body.item.imageUrl, null);
    assert.equal((await api().get('/api' + up.body.item.imageUrl)).status, 404);
    await upload(bahari, lid, PNG);
    await api().delete('/api/merchant/listings/' + lid).set(bearer(bahari));
    assert.equal((await db.query('SELECT COUNT(*) AS n FROM listing_images'))[0].n, 0);
  });

  test('migrasi otomatis: database lama tanpa kolom foto dilengkapi saat backend menyala', async () => {
    await db.query('DROP TABLE listing_images');
    await db.query('ALTER TABLE listings DROP COLUMN image_updated_at');
    await setupDb(config.db);
    const [col] = await db.query("SELECT COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'listings' AND COLUMN_NAME = 'image_updated_at'");
    assert.equal(col.c, 'image_updated_at');
    assert.equal((await upload(bahari, lid, PNG)).status, 200);
  });
});
