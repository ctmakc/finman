// routes/userFiles.js — receipt photos (mounted at /api/vault/files, JWT).
//
//   PUT    /:id   raw body ≤ 8 MB. Vault accounts: ciphertext made in the browser with the vault
//                 key ("FMF1" | iv(12) | AES-GCM ct); anything else is refused. Legacy accounts
//                 (no vault): the plain image (JPEG / PNG / WEBP).
//   GET    /:id   the stored bytes (application/octet-stream for ciphertext)
//   DELETE /:id
//   GET    /      [{ id, size, age_s }] of the person's photos (for the browser's orphan sweep)
//
// The server cannot open a vault account's photo: the key never leaves the browser.
'use strict';

const express = require('express');
const passport = require('passport');
const { get, run, query } = require('../db/database');

const router = express.Router();
router.use(passport.authenticate('jwt', { session: false }));
router.use((req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); });

const MAX_FILE = 8 * 1024 * 1024;
const MAX_TOTAL = () => (parseInt(process.env.USER_FILES_QUOTA_MB, 10) || 500) * 1024 * 1024;
const MAGIC = Buffer.from('FMF1');
const ID_RE = /^[A-Za-z0-9_-]{16,64}$/;
const bad = (res, status, code, message) => res.status(status).json({ error: true, code, message });
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function plainImageMime(buf) {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return null;
}

async function hasVault(userId) {
  const v = await get('SELECT 1 AS x FROM user_vaults WHERE user_id = ?', [userId]).catch(() => null);
  return !!v;
}

// The person's photos (ids, size, age) — the browser compares them with the vault and deletes
// the ones nothing points at any more.
router.get('/', wrap(async (req, res) => {
  const rows = await query(
    `SELECT id, size, CAST(strftime('%s', 'now') - strftime('%s', created_at) AS INTEGER) AS age_s
       FROM user_files WHERE user_id = ? ORDER BY created_at`, [req.user.id]);
  return res.json({ files: rows });
}));

router.put('/:id', wrap(async (req, res) => {
  const id = String(req.params.id || '');
  if (!ID_RE.test(id)) return bad(res, 400, 'BAD_ID', 'Bad file id');
  const body = req.body;
  if (!Buffer.isBuffer(body) || !body.length) return bad(res, 400, 'EMPTY_BODY', 'File is empty');
  if (body.length > MAX_FILE) return bad(res, 413, 'TOO_LARGE', 'The photo is larger than 8 MB');
  const encrypted = body.length >= 32 && body.subarray(0, 4).equals(MAGIC);
  let mime = null;
  if (!encrypted) {
    if (await hasVault(req.user.id)) return bad(res, 400, 'NOT_ENCRYPTED', 'Your data is encrypted: the photo must be encrypted in the browser');
    mime = plainImageMime(body);
    if (!mime) return bad(res, 415, 'NOT_IMAGE', 'Only JPEG, PNG or WEBP photos');
  }
  const own = await get('SELECT user_id FROM user_files WHERE id = ?', [id]);
  if (own && own.user_id !== req.user.id) return bad(res, 409, 'ID_TAKEN', 'File id is taken');
  const used = await get('SELECT COALESCE(SUM(size), 0) AS n FROM user_files WHERE user_id = ? AND id <> ?', [req.user.id, id]);
  if (Number(used && used.n) + body.length > MAX_TOTAL()) return bad(res, 413, 'QUOTA', 'Storage for receipt photos is full');
  await run(
    `INSERT INTO user_files (id, user_id, kind, mime, encrypted, size, blob) VALUES (?, ?, 'receipt', ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET blob = excluded.blob, size = excluded.size, mime = excluded.mime, encrypted = excluded.encrypted`,
    [id, req.user.id, mime, encrypted ? 1 : 0, body.length, body],
  );
  return res.status(201).json({ id, size: body.length, encrypted });
}));

router.get('/:id', wrap(async (req, res) => {
  const id = String(req.params.id || '');
  if (!ID_RE.test(id)) return bad(res, 400, 'BAD_ID', 'Bad file id');
  const f = await get('SELECT mime, encrypted, blob FROM user_files WHERE id = ? AND user_id = ?', [id, req.user.id]);
  if (!f) return bad(res, 404, 'NOT_FOUND', 'File not found');
  res.set('Content-Type', f.encrypted ? 'application/octet-stream' : (f.mime || 'application/octet-stream'));
  res.set('X-File-Encrypted', f.encrypted ? '1' : '0');
  res.set('Access-Control-Expose-Headers', 'X-File-Encrypted');
  return res.end(Buffer.from(f.blob));
}));

router.delete('/:id', wrap(async (req, res) => {
  const id = String(req.params.id || '');
  if (!ID_RE.test(id)) return bad(res, 400, 'BAD_ID', 'Bad file id');
  const r = await run('DELETE FROM user_files WHERE id = ? AND user_id = ?', [id, req.user.id]);
  return res.json({ deleted: r.changes > 0 });
}));

module.exports = router;
