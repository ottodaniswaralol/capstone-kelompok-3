'use strict';
const reservationService = require('../services/reservation.service');
const { int, fail } = require('../utils/validate');
const HttpError = require('../utils/httpError');

async function create(req, res) {
  const listingId = int(req.body.listingId, { min: 1 });
  const qty = int(req.body.qty, { min: 1, max: 20 });
  fail([
    ...(listingId === null ? ['listingId wajib berupa bilangan bulat positif'] : []),
    ...(qty === null ? ['qty wajib berupa bilangan bulat 1 sampai 20'] : []),
  ]);
  const result = await reservationService.createReservation(req.user, listingId, qty);
  res.status(201).json(result);
}

async function listMine(req, res) {
  res.json({ items: await reservationService.listMine(req.user.id) });
}

async function getMine(req, res) {
  const id = int(req.params.id, { min: 1 });
  if (id === null) throw new HttpError(404, 'RESERVATION_NOT_FOUND', 'Reservasi tidak ditemukan.');
  res.json({ item: await reservationService.getMine(req.user.id, id) });
}

async function check(req, res) {
  const id = int(req.params.id, { min: 1 });
  if (id === null) throw new HttpError(404, 'RESERVATION_NOT_FOUND', 'Reservasi tidak ditemukan.');
  res.json({ item: await reservationService.checkMine(req.user.id, id) });
}

async function rate(req, res) {
  const id = int(req.params.id, { min: 1 });
  if (id === null) throw new HttpError(404, 'RESERVATION_NOT_FOUND', 'Reservasi tidak ditemukan.');
  const score = int(req.body.score, { min: 1, max: 5 });
  const feedback = req.body.feedback == null ? '' : String(req.body.feedback).trim();
  fail([
    ...(score === null ? ['score wajib bilangan bulat 1 sampai 5'] : []),
    ...(feedback.length > 500 ? ['feedback maksimal 500 karakter'] : []),
  ]);
  res.status(201).json({ item: await reservationService.rate(req.user.id, id, score, feedback) });
}

/* ---- merchant ---- */
async function merchantList(req, res) {
  res.json({ items: await reservationService.listForMerchant(req.merchant.id) });
}
function codeOf(req) {
  const code = req.body && req.body.code != null ? String(req.body.code).trim() : '';
  fail(code ? [] : ['code wajib diisi']);
  return code;
}
async function voucherCheck(req, res) {
  res.json({ item: await reservationService.checkVoucher(req.merchant.id, codeOf(req)) });
}
async function voucherRedeem(req, res) {
  res.json({ item: await reservationService.redeemVoucher(req.merchant.id, codeOf(req), req.user.id) });
}

function paymentConfig(req, res) {
  res.json(require('../services/midtrans.service').publicConfig());
}

async function notification(req, res) {
  const result = await reservationService.handleNotification(req.body || {});
  res.status(200).json(result);
}

module.exports = { create, listMine, getMine, check, rate, merchantList, voucherCheck, voucherRedeem, paymentConfig, notification };
