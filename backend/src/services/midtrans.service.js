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

module.exports = { createSnapTransaction, verifyNotification };
