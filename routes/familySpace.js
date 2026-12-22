// routes/familySpace.js — /api/family-space (server only, JWT). See services/familySpace.js.
//   GET    /                  my family: members, open invites, my wrapped key ({ space: null } if none)
//   POST   /                  create { wrapped_key }
//   POST   /invites           { id, wrapped_key }      DELETE /invites/:id   cancel
//   GET    /invites/:id       look at an invite before joining
//   POST   /join              { invite, wrapped_key }
//   GET    /docs              every member's encrypted document      PUT /doc  { doc, version }  mine only
//   PUT    /key               { dh_key } once, or { wrapped_key, epoch } after opening a key box
//   POST   /rotate  (owner)   { epoch, members, former }: a new family key, everything sealed again
//   POST   /leave             DELETE /members/:userId  (owner)   both { ledger }: shared costs that stay
'use strict';

const express = require('express');
const passport = require('passport');
const family = require('../services/familySpace');
const tracker = require('../services/tracker');

const router = express.Router();
router.use(passport.authenticate('jwt', { session: false }));
router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

const wrap = (fn) => async (req, res) => {
  try { res.json(await fn(req, res)); } catch (e) {
    if (e instanceof family.FamilyError) return res.status(e.status).json({ error: true, code: e.code, message: e.message });
    console.error('family-space:', e && e.message);
    return res.status(500).json({ error: true, message: 'Family request failed' });
  }
};
const track = (req, event) => { try { tracker.track(event, { userId: req.user.id, req, test: tracker.isTestEmail(req.user.email) }); } catch (_) { /* never breaks */ } };

router.get('/', wrap((req) => family.state(req.user.id)));
router.post('/', wrap(async (req, res) => { const r = await family.create(req.user.id, req.body && req.body.wrapped_key); track(req, 'family_created'); res.status(201); return r; }));
router.post('/invites', wrap(async (req, res) => { const r = await family.invite(req.user.id, req.body); res.status(201); return r; }));
router.get('/invites/:id', wrap((req) => family.peekInvite(req.user.id, req.params.id)));
router.delete('/invites/:id', wrap((req) => family.cancelInvite(req.user.id, req.params.id)));
router.post('/join', wrap(async (req) => { const r = await family.join(req.user.id, req.body); track(req, 'family_joined'); return r; }));
router.get('/docs', wrap((req) => family.docs(req.user.id)));
router.put('/doc', wrap((req) => family.putDoc(req.user.id, req.body)));
router.put('/key', wrap((req) => family.setKey(req.user.id, req.body)));
router.post('/rotate', wrap((req) => family.rotate(req.user.id, req.body)));
router.post('/leave', wrap((req) => family.leave(req.user.id, req.body)));
router.delete('/members/:userId', wrap((req) => family.removeMember(req.user.id, req.params.userId, req.body)));

module.exports = router;
