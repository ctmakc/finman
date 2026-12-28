// routes/bankFeed.js — the vault side of the bank feed (services/bankFeed.js). Mounted ONLY in the
// vault engine (engine/routes.js): the server has no such address, bank rows cannot reach its database.
//
//   GET  /api/bank-feed          connected banks with their accounts and cursor
//   POST /api/bank-feed/setup    { link, name, accounts: [{ ext, …, create | accountId }] }
//   POST /api/bank-feed/apply    { link, from, cursor, added, modified, removed, accounts }
//   POST /api/bank-feed/remove   { link }
'use strict';

const express = require('express');
const passport = require('passport');
const feed = require('../services/bankFeed');

const router = express.Router();
router.use(passport.authenticate('jwt', { session: false }));
const wrap = (fn) => async (req, res, next) => {
  try { res.json(await fn(req.user.id, req.body || {})); } catch (e) {
    if (!(e instanceof feed.FeedError)) return next(e);
    res.status(e.status).json({ error: true, code: e.code, message: e.message });
  }
};
router.get('/', wrap(async (userId) => ({ feeds: await feed.feeds(userId) })));
router.post('/setup', wrap(feed.setup));
router.post('/apply', wrap(feed.apply));
router.post('/remove', wrap((userId, body) => feed.remove(userId, body.link)));

module.exports = router;
