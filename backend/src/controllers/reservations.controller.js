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

async function notification(req, res) {
  const result = await reservationService.handleNotification(req.body || {});
  res.status(200).json(result);
}

module.exports = { create, listMine, getMine, notification };
