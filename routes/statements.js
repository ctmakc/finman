// routes/statements.js — Statement Agent (PDF / photo statement -> proven rows -> import).
//
//   POST   /api/statements              multipart file (PDF, JPG, PNG, WEBP) -> task view (AI reads it, Finman proves it)
//   GET    /api/statements              recent tasks
//   GET    /api/statements/:id          task view (?accountId= marks rows the account already holds)
//   POST   /api/statements/:id/balances { opening_balance?, closing_balance? } typed by the person -> proved again, no AI
//   POST   /api/statements/:id/commit   { accountId, categories?, unchecked? } -> when the proof holds,
//                                        or unchecked: true for the readable rows of a reading that did not prove
//   DELETE /api/statements/:id
//   POST   /api/statements/read         Finman Vault, server side, consent=1 required: multipart file ->
//                                       the reading itself (rows, proof). Nothing is stored on the server.
//   POST   /api/statements/from-reading Finman Vault, inside the browser engine: { reading } -> task view
'use strict';

const express = require('express');
const passport = require('passport');
const multer = require('multer');
const svc = require('../services/statement/service');
const logger = require('../lib/logger');
const tracker = require('../services/tracker');

const router = express.Router();
const authenticate = passport.authenticate('jwt', { session: false });
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024, files: 1 } });

// Upload errors in words a person can act on. «Unexpected end of form» means the file
// did not arrive in full (iPhone Safari through the service worker, 06.12); the raw busboy
// text was shown on screen. Every such failure is journalled as statement_read_failed.
function uploadFail(req, res, err, route) {
  const tooBig = err && err.code === 'LIMIT_FILE_SIZE';
  const cut = !tooBig && /unexpected end of form|part terminated|request aborted/i.test(String((err && err.message) || ''));
  const code = tooBig ? 'TOO_LARGE' : cut ? 'UPLOAD_CUT' : (err ? 'UPLOAD' : 'NO_FILE');
  try {
    tracker.track('statement_read_failed', { userId: req.user && req.user.id, req, test: tracker.isTestEmail(req.user && req.user.email), props: { code, route } });
  } catch (_) { /* the journal never blocks the answer */ }
  const message = tooBig ? 'The file is larger than 15 MB'
    : cut ? 'The file did not arrive in full. Choose it again and press Read statement; nothing was written.'
      : err ? (err.message || 'Upload failed') : 'No file uploaded';
  return res.status(400).json({ error: true, code: 'UPLOAD', reason: code, message });
}

function fail(res, e) {
  const status = e.status && e.status >= 400 && e.status < 600 ? e.status : 500;
  if (status >= 500 && !e.code) logger.error(`[statements] ${e && e.message}`);
  const message = status >= 500 && !e.code ? 'The statement could not be read; nothing was written' : e.message;
  return res.status(status).json({ error: true, code: e.code || 'STATEMENT_ERROR', message, ...(e.retryAt ? { retry_at: e.retryAt } : {}) });
}

router.get('/', authenticate, async (req, res) => {
  try { res.json({ statements: await svc.list(req.user.id), ai: { shared: svc.platformReady() } }); } catch (e) { fail(res, e); }
});

router.post('/', authenticate, (req, res) => {
  upload.single('file')(req, res, async (err) => {
    if (err || !req.file) return uploadFail(req, res, err, 'upload');
    try {
      const id = await svc.create(req.user.id, { buffer: req.file.buffer, mime: req.file.mimetype, fileName: req.file.originalname });
      res.status(201).json(await svc.view(req.user.id, id, { accountId: req.body && req.body.accountId ? req.body.accountId : undefined }));
    } catch (e) { fail(res, e); }
  });
});

// Consent is per file: the browser sends consent=1 only after the person pressed
// "Read with Finman AI" under the text that says where the file goes.
router.post('/read', authenticate, (req, res) => {
  upload.single('file')(req, res, async (err) => {
    if (err || !req.file) return uploadFail(req, res, err, 'read');
    if (String((req.body && req.body.consent) || '') !== '1') {
      return res.status(400).json({ error: true, code: 'STATEMENT_CONSENT', message: 'Reading a statement with Finman AI needs your consent for this file' });
    }
    const t0 = Date.now();
    try {
      const reading = await svc.readForVault(req.user.id, { buffer: req.file.buffer, mime: req.file.mimetype, fileName: req.file.originalname });
      tracker.track('statement_read', { userId: req.user.id, req, test: tracker.isTestEmail(req.user.email),
        props: { mode: reading.mode, pages: reading.pages, status: reading.proof.status, ms: Date.now() - t0 } });
      res.json({ reading });
    } catch (e) {
      tracker.track('statement_read_failed', { userId: req.user.id, req, test: tracker.isTestEmail(req.user.email), props: { code: e.code || 'ERROR' } });
      fail(res, e);
    }
  });
});

router.post('/from-reading', authenticate, async (req, res) => {
  try {
    const b = req.body || {};
    const id = await svc.createFromReading(req.user.id, b.reading);
    res.status(201).json(await svc.view(req.user.id, id, { accountId: b.accountId || undefined }));
  } catch (e) { fail(res, e); }
});

router.get('/:id', authenticate, async (req, res) => {
  try { res.json(await svc.view(req.user.id, req.params.id, { accountId: req.query.accountId || undefined })); } catch (e) { fail(res, e); }
});

router.post('/:id/balances', authenticate, async (req, res) => {
  try {
    const id = await svc.setBalances(req.user.id, req.params.id, req.body || {});
    res.json(await svc.view(req.user.id, id, { accountId: (req.body && req.body.accountId) || undefined }));
  } catch (e) { fail(res, e); }
});

router.post('/:id/commit', authenticate, async (req, res) => {
  try {
    const b = req.body || {};
    res.json({ success: true, ...(await svc.commit(req.user.id, req.params.id, { accountId: b.accountId, categories: b.categories, allowCurrencyMismatch: b.allowCurrencyMismatch === true, unchecked: b.unchecked === true })) });
  } catch (e) { fail(res, e); }
});

router.delete('/:id', authenticate, async (req, res) => {
  try { res.json(await svc.remove(req.user.id, req.params.id)); } catch (e) { fail(res, e); }
});

module.exports = router;
