'use strict';
const crypto = require('crypto');
const config = require('../config/env');
const HttpError = require('../utils/httpError');

const apiBase = () => config.midtrans.baseUrl.replace(/\/+$/, '') + '/snap/v1';

async function createSnapTransaction({ orderId, amount, customer, item }) {
  const { serverKey } = config.midtrans;
  if (!serverKey) throw new HttpError(503, 'PAYMENT_NOT_CONFIGURED', 'Midtrans Sandbox belum dikonfigurasi. Isi MIDTRANS_SERVER_KEY pada backend/.env.');
  const auth = Buffer.from(serverKey + ':').toString('base64');
  const body = {
    transaction_details: { order_id: orderId, gross_amount: amount },
    credit_card: { secure: true },
    expiry: { unit: 'minutes', duration: config.midtrans.paymentExpiryMinutes },
    customer_details: {
      first_name: String(customer.name || 'Pembeli').slice(0, 50),
      email: customer.email,
    },
    item_details: [{
      id: String(item.id),
      price: amount,
      quantity: 1,
      name: String(item.name || 'Reservasi ngeWARteg').slice(0, 50),
    }],
  };
  let response;
  try {
    response = await fetch(apiBase() + '/transactions', {
      method: 'POST',
      headers: { Authorization: 'Basic ' + auth, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new HttpError(502, 'PAYMENT_GATEWAY_UNAVAILABLE', 'Tidak dapat menghubungi Midtrans Sandbox.');
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.token || !data.redirect_url) {
    throw new HttpError(502, 'PAYMENT_GATEWAY_ERROR', 'Midtrans gagal membuat transaksi pembayaran.');
  }
  return { token: data.token, redirectUrl: data.redirect_url };
}

/** Status transaksi langsung dari Midtrans (cadangan bila webhook belum sampai). */
async function getStatus(orderId) {
  const { serverKey, apiUrl } = config.midtrans;
  if (!serverKey) throw new HttpError(503, 'PAYMENT_NOT_CONFIGURED', 'Midtrans Sandbox belum dikonfigurasi.');
  const auth = Buffer.from(serverKey + ':').toString('base64');
  let response;
  try {
    response = await fetch(apiUrl.replace(/\/+$/, '') + '/v2/' + encodeURIComponent(orderId) + '/status', {
      headers: { Authorization: 'Basic ' + auth, Accept: 'application/json' },
    });
  } catch {
    throw new HttpError(502, 'PAYMENT_GATEWAY_UNAVAILABLE', 'Tidak dapat menghubungi Midtrans Sandbox.');
  }
  const data = await response.json().catch(() => ({}));
  // 404 = pembeli belum memilih metode pembayaran di Snap; anggap masih menunggu
  if (String(data.status_code) === '404') return { transaction_status: 'pending', order_id: orderId };
  if (!response.ok || !data.transaction_status) {
    throw new HttpError(502, 'PAYMENT_GATEWAY_ERROR', 'Gagal membaca status pembayaran dari Midtrans.');
  }
  return data;
}

const publicConfig = () => ({
  enabled: !!(config.midtrans.serverKey && config.midtrans.clientKey),
  clientKey: config.midtrans.clientKey,
  snapJsUrl: config.midtrans.baseUrl.replace(/\/+$/, '') + '/snap/snap.js',
});

function verifyNotification(body) {
  const key = config.midtrans.serverKey;
  if (!key) return false;
  const raw = String(body.order_id || '') + String(body.status_code || '') +
    String(body.gross_amount || '') + key;
  const expected = crypto.createHash('sha512').update(raw).digest('hex');
  const received = String(body.signature_key || '');
  if (received.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(received), Buffer.from(expected));
}

module.exports = { createSnapTransaction, verifyNotification, getStatus, publicConfig };
