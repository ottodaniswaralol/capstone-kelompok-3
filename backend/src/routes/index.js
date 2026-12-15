'use strict';
const express = require('express');
const config = require('../config/env');
const { requireAuth } = require('../middleware/auth');
const { requireRole, loadMerchant } = require('../middleware/role');
const rateLimit = require('../middleware/rateLimit');
const HttpError = require('../utils/httpError');

const auth = require('../controllers/auth.controller');
const listings = require('../controllers/listings.controller');
const merchant = require('../controllers/merchant.controller');
const admin = require('../controllers/admin.controller');
const system = require('../controllers/system.controller');
const reservations = require('../controllers/reservations.controller');

// membungkus handler async agar error masuk ke middleware error
const h = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const router = express.Router();

/* ---- publik ---- */
router.get('/health', h(system.health));
router.get('/time', system.time);
router.get('/listings', h(listings.listPublic));
router.get('/listings/:id', h(listings.getPublic));
router.get('/listings/:id/image', h(listings.getImage));

/* ---- reservasi pembeli dan notifikasi Midtrans ---- */
router.get('/payments/config', reservations.paymentConfig);
router.post('/payments/midtrans/notification', h(reservations.notification));

const consumer = express.Router();

consumer.use(requireAuth, requireRole('consumer'));

consumer.post('/', h(reservations.create));
consumer.get('/', h(reservations.listMine));
consumer.get('/:id', h(reservations.getMine));
consumer.post('/:id/check', h(reservations.check));
consumer.post('/:id/rating', h(reservations.rate));

router.use('/reservations', consumer);


/* ---- auth ---- */
const limiter = rateLimit({ max: 30, windowMs: 60000 });
router.post('/auth/login', limiter, h(auth.login));
router.post('/auth/register/consumer', limiter, h(auth.registerConsumer));
router.post('/auth/register/merchant', limiter, h(auth.registerMerchant));
router.get('/auth/me', requireAuth, h(auth.me));
router.patch('/auth/me', requireAuth, h(auth.updateMe));
router.post('/auth/change-password', requireAuth, limiter, h(auth.changePassword));

/* ---- merchant ---- */
const m = express.Router();
m.use(requireAuth, requireRole('merchant'), h(loadMerchant));
m.get('/listings', h(listings.listMine));
m.post('/listings', h(listings.createMine));
m.patch('/listings/:id', h(listings.updateMine));
m.delete('/listings/:id', h(listings.removeMine));
m.put('/listings/:id/image', express.raw({ type: ['image/png', 'image/jpeg'], limit: '3mb' }), h(listings.putImage));
m.delete('/listings/:id/image', h(listings.deleteImage));
m.patch('/profile', h(merchant.updateProfile));
m.get('/reservations', h(reservations.merchantList));
m.post('/vouchers/check', h(reservations.voucherCheck));
m.post('/vouchers/redeem', h(reservations.voucherRedeem));
router.use('/merchant', m);

/* ---- admin ---- */
const a = express.Router();
a.use(requireAuth, requireRole('admin'));
a.get('/merchants', h(admin.listMerchants));
a.patch('/merchants/:id/address', h(admin.reviewAddress));
a.patch('/merchants/:id/status', h(admin.setStatus));
a.get('/scheduler/logs', h(admin.schedulerLogs));
a.get('/users', h(admin.listUsers));
a.patch('/users/:id/status', h(admin.setUserActive));
a.get('/reservations', h(admin.listReservations));
a.get('/activity', h(admin.listActivity));
a.get('/finance', h(admin.finance));
router.use('/admin', a);

/* ---- alat demo ---- */
if (config.devTools) {
  router.post('/dev/clock', h(system.devClock));
  router.post('/dev/scheduler/run', h(system.devSchedulerRun));
  router.post('/dev/reset', h(system.devReset));
}

module.exports = router;
