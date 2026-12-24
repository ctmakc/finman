// services/passwordReset.js — «Forgot password?» (docs/E2E-ENCRYPTION.md, «Password reset»).
//
//   requestResetLater({ email, lang })  the route answers before any of this runs, so neither the
//                                       answer nor its timing depends on whether the account exists.
//   checkToken(token)                   what the browser needs to derive the new password, or null.
//   resetPassword({ token, password, kdfSalt, kdfParams })  one use; ends every earlier sign-in.
//
// Finman Vault: the browser derives the new password exactly as at sign-up, the raw one never gets
// here. A reset changes the SIGN-IN only. The vault key stays wrapped by the old password until the
// person opens the vault (recovery key, or a device that still has it open) and the browser wraps
// it again (public/js/vault/vault.js rewrapAfterReset). The salt therefore must not change here:
// a vault password, a passkey and the old password itself all depend on it.
//
// The key is in the link's #fragment: browsers do not send it to any server, so it stays out of
// access logs, analytics and Referer. The link's origin comes from the server's own settings only,
// never from the request (a forged Host header would send a working key to a stranger's site).

'use strict';

const crypto = require('crypto');
const bcrypt = require('bcrypt');
const { get, run, transaction } = require('../db/database');
const config = require('../config/config');
const User = require('../models/user');
const vault = require('./vault');
const appAccess = require('./appAccess');
const emailService = require('./emailService');
const emailVerify = require('./emailVerify');
const logger = require('../lib/logger');
const { AppError } = require('../middleware/error');
const { LANGS, resetLetter, socialLetter } = require('./passwordResetMail');

const TTL_MS = 60 * 60 * 1000;
const COOLDOWN_MS = 60 * 1000; // one letter a minute per account
const MAX_PER_HOUR = 5;
const KEEP_MS = 7 * 24 * 60 * 60 * 1000;
const MIN_PASSWORD = 8;

const iso = (offsetMs = 0) => new Date(Date.now() + offsetMs).toISOString();
const hashToken = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');
const isToken = (token) => typeof token === 'string' && /^[0-9a-f]{64}$/.test(token);

function appOrigin() {
  return (process.env.APP_URL || process.env.APP_PUBLIC_URL || 'https://app.finman.money').replace(/\/+$/, '');
}

// An account that has only ever signed in with Google/Apple has no password to reset.
const isSocialOnly = (u) => u.kdf !== 'fm1' && Boolean(u.google_id || u.apple_id);

async function requestReset({ email, lang } = {}) {
  await run('DELETE FROM password_resets WHERE created_at < ?', [iso(-KEEP_MS)]);
  const user = await User.findByEmail(String(email || '').trim());
  if (!user) return { sent: false, reason: 'NO_USER' };

  // Per account, on top of the per-network limit in server.js: nobody can flood a mailbox.
  const recent = await get(
    `SELECT COUNT(*) AS n, MAX(created_at) AS last FROM password_resets WHERE user_id = ? AND created_at > ?`,
    [user.id, iso(-60 * 60 * 1000)]
  );
  if (recent.n >= MAX_PER_HOUR || (recent.last && recent.last > iso(-COOLDOWN_MS))) {
    return { sent: false, reason: 'COOLDOWN' };
  }

  const social = isSocialOnly(user);
  const token = social ? null : crypto.randomBytes(32).toString('hex');
  await voidLinks(user.id); // only the newest link works
  await run(
    `INSERT INTO password_resets (user_id, token_hash, token_version, expires_at, used_at, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
    [user.id, token && hashToken(token), Number(user.token_version || 0), iso(TTL_MS), social ? iso() : null, iso()]
  );

  const language = LANGS.includes(lang) ? lang : 'en';
  const letter = social
    ? socialLetter(language, { link: `${appOrigin()}/`, provider: user.google_id ? 'Google' : 'Apple' })
    : resetLetter(language, {
      link: `${appOrigin()}/reset-password#reset=${token}&lang=${language}`,
      hasVault: Boolean(await vault.vaultRow(user.id)),
    });

  // *.test never resolves: same sink as the confirmation letter (services/emailVerify.js).
  const to = /\.test$/i.test(user.email) ? process.env.VERIFY_TEST_SINK : user.email;
  if (!to) return { sent: false, skipped: true, reason: 'TEST_SIGNUP' };
  const result = await emailService.sendEmail({ to, from: emailVerify.sender(), ...letter });
  if (!result || !result.sent) logger.warn({ userId: user.id, reason: result && result.reason }, '[password-reset] letter not sent');
  return { sent: Boolean(result && result.sent), reason: result && result.reason };
}

const inflight = new Set();
function requestResetLater(input) {
  const work = requestReset(input).catch((e) => {
    logger.error({ msg: e && e.message }, '[password-reset] request failed');
    return { sent: false, error: true };
  });
  inflight.add(work);
  work.finally(() => inflight.delete(work));
}
// Wait for letters still being sent (tests).
const flush = () => Promise.all([...inflight]);

// Links already mailed stop working (a newer link, a changed email address).
function voidLinks(userId) {
  return run('UPDATE password_resets SET used_at = ? WHERE user_id = ? AND used_at IS NULL', [iso(), userId]);
}

async function liveUser(token) {
  if (!isToken(token)) return null;
  const user = await get(
    `SELECT u.* FROM password_resets r JOIN users u ON u.id = r.user_id
      WHERE r.token_hash = ? AND r.used_at IS NULL AND r.expires_at > ?
        AND r.token_version = COALESCE(u.token_version, 0)`,
    [hashToken(token), iso()]
  );
  return user && !isSocialOnly(user) ? user : null;
}

async function checkToken(token) {
  const user = await liveUser(token);
  if (!user) return null;
  return {
    salt: user.kdf_salt || null,
    params: user.kdf_salt ? JSON.parse(user.kdf_params || vault.DEFAULT_PARAMS_JSON) : null,
    hasVault: Boolean(await vault.vaultRow(user.id)),
  };
}

const invalidLink = () => new AppError(400, 'RESET_LINK_INVALID', 'This link has expired or has already been used. Ask for a new one.');

async function resetPassword({ token, password, kdfSalt, kdfParams } = {}) {
  const user = await liveUser(token);
  if (!user) throw invalidLink();

  // An account from before encryption moves to the vault scheme here, as at sign-up.
  const salt = user.kdf_salt || kdfSalt || null;
  const derived = user.kdf === 'fm1' || Boolean(kdfSalt);
  let params = null;
  if (derived) {
    params = user.kdf_salt ? (user.kdf_params || vault.DEFAULT_PARAMS_JSON) : vault.normalizeParams(kdfParams);
    if (!vault.isSalt(salt) || !params || (kdfSalt && kdfSalt !== salt)) throw new AppError(400, 'BAD_KDF', 'kdf_salt or kdf_params are invalid');
    if (!vault.isAuthToken(password)) throw new AppError(400, 'BAD_AUTH_TOKEN', 'password must be the derived auth token');
  } else if (typeof password !== 'string' || password.length < MIN_PASSWORD) {
    throw new AppError(400, 'WEAK_PASSWORD', `Password must be at least ${MIN_PASSWORD} characters`);
  }

  const hash = await bcrypt.hash(password, derived ? config.tokenBcryptRounds : config.bcryptRounds || 12);
  await transaction(async () => {
    // Spending the key and changing the password are one step: of two requests at once, one wins.
    const spent = await run(
      `UPDATE password_resets SET used_at = ? WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?
         AND token_version = (SELECT COALESCE(token_version, 0) FROM users WHERE id = user_id)`,
      [iso(), hashToken(token), iso()]
    );
    if (!spent.changes) throw invalidLink();
    await run(
      `UPDATE users SET password = ?, token_version = COALESCE(token_version, 0) + 1, updated_at = CURRENT_TIMESTAMP
        ${derived ? `, kdf = 'fm1', kdf_salt = ?, kdf_params = ?` : ''} WHERE id = ?`,
      derived ? [hash, salt, params, user.id] : [hash, user.id]
    );
    // Whoever got into the account may have connected an AI app or made a token: those go too.
    await appAccess.revokeAll(user.id);
  });
  logger.info({ userId: user.id }, '[password-reset] password changed');
  return user;
}

module.exports = { requestReset, requestResetLater, flush, voidLinks, checkToken, resetPassword, appOrigin, hashToken, TTL_MS };
