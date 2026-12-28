// routes/plaid.js — bank feed through Plaid, by invitation (services/plaid.js).
//
//   GET  /api/plaid/status                                    limit, places left, my connections
//   POST /api/plaid/link-token   {}                           a new connection (takes a place)
//   POST /api/plaid/link-token   {link, secret}               sign in to a connected bank again
//   POST /api/plaid/cancel       {link}                       Plaid closed without a bank: the place is free
//   POST /api/plaid/exchange     {link, secret, publicToken}
//   POST /api/plaid/accounts     {link, secret}
//   POST /api/plaid/sync         {link, secret, cursor}       one page, nothing stored
//   POST /api/plaid/disconnect   {link, secret, forget}
//
// Everybody outside PLAID_ALLOWED_USER_IDS gets the same 404 as for an address that does not exist.
// A person taken off the list can still disconnect what they connected.
'use strict';

const express = require('express');
const passport = require('passport');
const rateLimit = require('express-rate-limit');
const plaid = require('../services/plaid');
const vaultGrant = require('../services/mcp/vaultGrant');
const { AppError } = require('../middleware/error');

const router = express.Router();
router.use(passport.authenticate('jwt', { session: false }));

const wrap = (fn) => async (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  try { res.json(await fn(req)); } catch (e) {
    if (!(e instanceof plaid.PlaidError)) return next(e);
    res.locals.failCode = e.code;
    res.status(e.status).json({ error: true, code: e.code, message: e.message });
  }
};
const hidden = (req) => new AppError(404, 'NOT_FOUND', `Route not found: ${req.method} ${req.originalUrl}`);

router.use(async (req, res, next) => {
  try {
    if (plaid.isAllowed(req.user)) return next();
    if (req.method === 'POST' && req.path === '/disconnect' && plaid.configured() && await plaid.hasItems(req.user.id)) return next();
    return next(hidden(req));
  } catch (e) { return next(e); }
});
router.use(rateLimit({
  windowMs: 10 * 60 * 1000, max: 120, keyGenerator: (req) => `plaid:${req.user.id}`,
  message: { error: true, code: 'PLAID_RATE', message: 'Too many requests to the bank. Try again in a few minutes.' },
  standardHeaders: true, legacyHeaders: false,
}));
// Without a vault there is no key to wrap the token with, and the rows would be stored readable.
router.use(async (req, res, next) => {
  try {
    if (req.path === '/disconnect' || await vaultGrant.vaultActive(req.user.id)) return next();
    return res.status(409).json({ error: true, code: 'VAULT_REQUIRED', message: 'The bank feed works only with an encrypted account.' });
  } catch (e) { return next(e); }
});

const b = (req) => req.body || {};
router.get('/status', wrap((req) => plaid.status(req.user.id)));
router.post('/link-token', wrap((req) => (b(req).link ? plaid.updateLinkToken(req.user.id, b(req).link, b(req).secret) : plaid.linkToken(req.user.id))));
router.post('/cancel', wrap(async (req) => { await plaid.cancelSlot(req.user.id, b(req).link); return { ok: true }; }));
router.post('/exchange', wrap((req) => plaid.exchange(req.user.id, b(req).link, b(req).secret, b(req).publicToken)));
router.post('/accounts', wrap((req) => plaid.accounts(req.user.id, b(req).link, b(req).secret)));
router.post('/sync', wrap((req) => plaid.sync(req.user.id, b(req).link, b(req).secret, b(req).cursor)));
router.post('/disconnect', wrap((req) => plaid.disconnect(req.user.id, b(req).link, b(req).secret, { forget: b(req).forget === true })));

module.exports = router;
