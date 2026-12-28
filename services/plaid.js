// services/plaid.js — the bank feed through Plaid, by invitation (docs/BANK-FEEDS-FREE.md §3).
//
//   PLAID_CLIENT_ID, PLAID_SECRET   keys of the environment below
//   PLAID_ENV                       sandbox (default) | production
//   PLAID_ALLOWED_USER_IDS          account ids that may use it, comma-separated. Empty = nobody.
//   PLAID_ITEM_LIMIT                new connections allowed in this environment (default 9: Plaid Trial
//                                   gives 10 for ever and one was spent on 09.10.2026)
//
// The Plaid access token is stored only wrapped. The wrapping secret is derived in the browser from the
// vault key and comes with every request; the server uses it in memory and forgets it. Bank rows go
// from Plaid straight into the answer: nothing of them is written to disk or to the log.
'use strict';

const crypto = require('crypto');
const { get, query, run, transaction } = require('../db/database');
const FMCrypto = require('../public/js/vault/crypto');
const logger = require('../lib/logger');

const HOSTS = { sandbox: 'https://sandbox.plaid.com', production: 'https://production.plaid.com' };
const TIMEOUT_MS = 25000;
const OPEN_SLOT_MS = 4 * 60 * 60 * 1000; // a link_token lives 4 hours: it may still become a connection
const LINK_RE = /^[a-f0-9]{32}$/;
const SECRET_RE = /^[A-Za-z0-9_-]{43}$/;

class PlaidError extends Error {
  constructor(status, code, message, plaidCode) {
    super(message);
    this.status = status;
    this.code = code;
    this.plaidCode = plaidCode || null;
  }
}

function settings(env = process.env) {
  const name = env.PLAID_ENV === 'production' ? 'production' : 'sandbox';
  const limit = Number.parseInt(env.PLAID_ITEM_LIMIT, 10);
  return {
    env: name,
    host: HOSTS[name],
    clientId: String(env.PLAID_CLIENT_ID || '').trim(),
    secret: String(env.PLAID_SECRET || '').trim(),
    allowed: new Set(String(env.PLAID_ALLOWED_USER_IDS || '').split(',').map((s) => s.trim()).filter((s) => /^[1-9]\d*$/.test(s))),
    limit: Number.isInteger(limit) && limit >= 0 ? limit : 9,
  };
}
const configured = () => { const s = settings(); return !!(s.clientId && s.secret); };
const enabled = () => configured() && settings().allowed.size > 0;
const isAllowed = (user) => !!(user && configured() && settings().allowed.has(String(user.id)));

// ---------------------------------------------------------------- Plaid API

// What the person can do about it, by Plaid's error_code.
const KNOWN = {
  ITEM_LOGIN_REQUIRED: [409, 'PLAID_LOGIN_REQUIRED', 'The bank asks you to sign in again.'],
  PENDING_EXPIRATION: [409, 'PLAID_LOGIN_REQUIRED', 'The bank asks you to sign in again.'],
  PENDING_DISCONNECT: [409, 'PLAID_LOGIN_REQUIRED', 'The bank asks you to sign in again.'],
  ITEM_NOT_FOUND: [409, 'PLAID_GONE', 'This connection no longer exists at Plaid.'],
  INVALID_ACCESS_TOKEN: [409, 'PLAID_GONE', 'This connection no longer exists at Plaid.'],
  ACCESS_NOT_GRANTED: [409, 'PLAID_GONE', 'Access was turned off at the bank.'],
  USER_PERMISSION_REVOKED: [409, 'PLAID_GONE', 'Access was turned off at the bank.'],
  USER_ACCOUNT_REVOKED: [409, 'PLAID_GONE', 'Access was turned off at the bank.'],
  TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION: [409, 'PLAID_RESTART', 'The bank data changed while it was being read.'],
  PRODUCT_NOT_READY: [409, 'PLAID_NOT_READY', 'The bank is still preparing the operations.'],
  INVALID_PUBLIC_TOKEN: [400, 'PLAID_BAD_PUBLIC_TOKEN', 'Plaid no longer accepts this sign-in.'],
};

async function call(path, body) {
  const s = settings();
  let status = 0;
  let json = null;
  try {
    const r = await fetch(s.host + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, client_id: s.clientId, secret: s.secret }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    status = r.status;
    json = await r.json();
  } catch (_) { json = null; } // the error text may quote the request: never logged
  if (status === 200 && json) return json;
  const code = String((json && json.error_code) || (status ? `HTTP_${status}` : 'NETWORK')).slice(0, 60);
  // Only the code and Plaid's request id. Not the body, not the message.
  logger.warn({ plaid: { path, code, request: json && json.request_id } }, 'Plaid refused a request');
  if (KNOWN[code]) throw new PlaidError(...KNOWN[code], code);
  if (status === 429) throw new PlaidError(429, 'PLAID_RATE', 'Too many requests to the bank. Try again in a minute.', code);
  if (json && json.error_type === 'INSTITUTION_ERROR') throw new PlaidError(503, 'PLAID_BANK_DOWN', 'The bank does not answer right now. Try again later.', code);
  throw new PlaidError(503, 'PLAID_DOWN', 'Plaid does not answer right now. Try again later.', code);
}

// ---------------------------------------------------------------- the wrap

const aadOf = (userId, linkId) => FMCrypto.wrapAad(userId, `plaid:${linkId}`);
async function kekOf(secret) {
  if (typeof secret !== 'string' || !SECRET_RE.test(secret)) throw new PlaidError(400, 'PLAID_KEY', 'The key of this connection is missing. Open Finman again.');
  return FMCrypto.hkdf(new Uint8Array(Buffer.from(secret, 'base64url')), 'finman/plaid-token/v1');
}
async function wrapToken(token, secret, userId, linkId) {
  return FMCrypto.wrap(await kekOf(secret), new TextEncoder().encode(token), aadOf(userId, linkId));
}
async function openToken(item, secret) {
  const kek = await kekOf(secret);
  try {
    return new TextDecoder().decode(await FMCrypto.unwrap(kek, item.wrapped_token, aadOf(item.user_id, item.link_id)));
  } catch (_) {
    throw new PlaidError(409, 'PLAID_KEY', 'This connection was made with another encrypted vault. Disconnect it and connect the bank again.');
  }
}

// ---------------------------------------------------------------- the ledger

async function used(env = settings().env, exceptLink = '') {
  const r = await get(
    'SELECT COUNT(*) AS n FROM plaid_slots WHERE env = ? AND link_id <> ? AND (used = 1 OR opened_at > ?)',
    [env, exceptLink, Date.now() - OPEN_SLOT_MS]);
  return Number(r.n);
}
const limitError = () => new PlaidError(409, 'PLAID_LIMIT', 'All free bank connections are used.');

async function openSlot(userId) {
  const { env, limit } = settings();
  const linkId = crypto.randomBytes(16).toString('hex');
  await transaction(async () => {
    await run('DELETE FROM plaid_slots WHERE used = 0 AND opened_at <= ?', [Date.now() - OPEN_SLOT_MS]);
    if (await used(env) >= limit) throw limitError();
    await run('INSERT INTO plaid_slots (link_id, env, opened_by, opened_at) VALUES (?, ?, ?, ?)', [linkId, env, userId, Date.now()]);
  });
  return linkId;
}
// Closed without a bank: the place is free again.
async function cancelSlot(userId, linkId) {
  await run('DELETE FROM plaid_slots WHERE link_id = ? AND opened_by = ? AND used = 0', [String(linkId || ''), userId]);
}

// ---------------------------------------------------------------- operations

async function itemOf(userId, linkId) {
  const item = LINK_RE.test(String(linkId || ''))
    ? await get('SELECT * FROM plaid_items WHERE link_id = ? AND user_id = ? AND env = ?', [linkId, userId, settings().env]) : null;
  if (!item) throw new PlaidError(404, 'PLAID_NO_ITEM', 'Connection not found.');
  return item;
}
const setState = (item, state) => (item.state === state ? null
  : run('UPDATE plaid_items SET state = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [state, item.id]));

async function withItem(userId, linkId, secret, fn) {
  const item = await itemOf(userId, linkId);
  const token = await openToken(item, secret);
  try {
    const out = await fn(token, item);
    await setState(item, 'active');
    return out;
  } catch (e) {
    if (e.code === 'PLAID_LOGIN_REQUIRED') await setState(item, 'login');
    if (e.code === 'PLAID_GONE') await setState(item, 'gone');
    throw e;
  }
}

async function status(userId) {
  const s = settings();
  const items = await query('SELECT link_id, state, created_at FROM plaid_items WHERE user_id = ? AND env = ? ORDER BY id', [userId, s.env]);
  const n = await used(s.env);
  return { env: s.env, limit: s.limit, left: Math.max(0, s.limit - n), items: items.map((i) => ({ link: i.link_id, state: i.state, createdAt: i.created_at })) };
}

const LINK_BASE = { client_name: 'Finman', language: 'en', country_codes: ['CA', 'US'] };
const linkUser = (userId) => ({ user: { client_user_id: `finman-${userId}` } }); // no email, no name

async function linkToken(userId) {
  const link = await openSlot(userId);
  try {
    // days_requested is fixed for the life of a connection, so the longest history is asked for at once.
    const r = await call('/link/token/create', { ...LINK_BASE, ...linkUser(userId), products: ['transactions'], transactions: { days_requested: 730 } });
    return { link, linkToken: r.link_token };
  } catch (e) {
    await cancelSlot(userId, link); // nothing was opened at Plaid
    throw e;
  }
}
// Sign in to the same bank again: no new connection is made.
async function updateLinkToken(userId, linkId, secret) {
  const item = await itemOf(userId, linkId);
  const r = await call('/link/token/create', { ...LINK_BASE, ...linkUser(userId), access_token: await openToken(item, secret) });
  return { link: linkId, linkToken: r.link_token };
}

const exchanging = new Map(); // link id -> the exchange in flight: a double click is one exchange
function exchange(userId, linkId, secret, publicToken) {
  const key = `${userId}:${linkId}`;
  if (!exchanging.has(key)) exchanging.set(key, doExchange(userId, linkId, secret, publicToken).finally(() => exchanging.delete(key)));
  return exchanging.get(key);
}
async function doExchange(userId, linkId, secret, publicToken) {
  if (!LINK_RE.test(String(linkId || ''))) throw new PlaidError(404, 'PLAID_NO_ITEM', 'Connection not found.');
  await kekOf(secret); // before anything is spent
  if (typeof publicToken !== 'string' || !/^public-[a-z]+-[A-Za-z0-9-]{10,100}$/.test(publicToken)) throw new PlaidError(400, 'PLAID_BAD_PUBLIC_TOKEN', 'Plaid no longer accepts this sign-in.');
  const { env } = settings();
  const before = await get('SELECT user_id FROM plaid_items WHERE link_id = ?', [linkId]);
  if (before) {
    if (before.user_id !== userId) throw new PlaidError(404, 'PLAID_NO_ITEM', 'Connection not found.');
    return { link: linkId, already: true };
  }
  const slot = await get('SELECT * FROM plaid_slots WHERE link_id = ? AND env = ? AND opened_by = ?', [linkId, env, userId]);
  if (!slot) throw new PlaidError(404, 'PLAID_NO_ITEM', 'Connection not found.');
  // Counted before Plaid is asked: after a successful Link the connection exists there whatever happens here.
  await run('UPDATE plaid_slots SET used = 1 WHERE link_id = ?', [linkId]);
  const r = await call('/item/public_token/exchange', { public_token: publicToken });
  try {
    const wrapped = await wrapToken(r.access_token, secret, userId, linkId);
    await transaction(async () => {
      await run('INSERT INTO plaid_items (user_id, link_id, env, item_id, wrapped_token) VALUES (?, ?, ?, ?, ?)', [userId, linkId, env, r.item_id || null, wrapped]);
      await run('UPDATE plaid_slots SET opened_by = NULL WHERE link_id = ?', [linkId]);
    });
  } catch (e) {
    // The token would be lost: close the access at Plaid instead of leaving it open with no owner.
    await call('/item/remove', { access_token: r.access_token }).catch(() => {});
    throw e;
  }
  return { link: linkId };
}

const num = (v) => (Number.isFinite(v) ? v : null);
const text = (v, n) => (v == null ? null : String(v).slice(0, n));
// Only what the vault needs. Field names do not end in _id: the vault's queue treats those as its own row ids.
const accountOut = (a) => ({
  ext: a.account_id, name: text(a.name || a.official_name, 100), mask: text(a.mask, 8), type: text(a.type, 30), subtype: text(a.subtype, 40),
  currency: text((a.balances && (a.balances.iso_currency_code || a.balances.unofficial_currency_code)) || null, 8),
  balance: a.balances ? num(a.balances.current) : null,
});
const rowOut = (t) => ({
  ext: t.transaction_id, acct: t.account_id, date: t.date, amount: num(t.amount), currency: text(t.iso_currency_code || t.unofficial_currency_code, 8),
  name: text(t.name || t.merchant_name, 500), merchant: text(t.merchant_name, 80), pending: !!t.pending,
  mcc: text(t.merchant_category_code, 4), group: text(t.personal_finance_category && t.personal_finance_category.detailed, 80),
});

const accounts = (userId, linkId, secret) => withItem(userId, linkId, secret, async (token) => {
  const r = await call('/accounts/get', { access_token: token });
  return { accounts: (r.accounts || []).map(accountOut) };
});

// One page. The browser asks for the next one and applies them all together, with the new cursor.
const sync = (userId, linkId, secret, cursor) => withItem(userId, linkId, secret, async (token) => {
  if (cursor != null && (typeof cursor !== 'string' || cursor.length > 1024)) throw new PlaidError(400, 'PLAID_CURSOR', 'Bad cursor');
  const r = await call('/transactions/sync', { access_token: token, count: 500, ...(cursor ? { cursor } : {}) });
  return {
    added: (r.added || []).map(rowOut), modified: (r.modified || []).map(rowOut),
    removed: (r.removed || []).map((t) => ({ ext: t.transaction_id })),
    accounts: (r.accounts || []).map(accountOut),
    cursor: r.next_cursor || null, hasMore: !!r.has_more,
    ready: r.transactions_update_status !== 'NOT_READY', complete: r.transactions_update_status === 'HISTORICAL_UPDATE_COMPLETE' || !r.transactions_update_status,
  };
});

// /item/remove, then the wrap is erased. forget: the vault that made the connection is gone, the token
// cannot be opened by anybody; the wrap is erased and the person closes the access at my.plaid.com.
async function disconnect(userId, linkId, secret, { forget = false } = {}) {
  const item = await itemOf(userId, linkId);
  let closed = false;
  try {
    await call('/item/remove', { access_token: await openToken(item, secret) });
    closed = true;
  } catch (e) {
    if (e.code === 'PLAID_GONE') closed = true;
    else if (!(forget && e.code === 'PLAID_KEY')) throw e; // Plaid is silent: the connection stays, press again
  }
  await run('DELETE FROM plaid_items WHERE id = ?', [item.id]);
  return { ok: true, closedAtPlaid: closed };
}
// The account is being deleted: close what can be closed, never block the deletion.
async function closeAll(userId, keys) {
  if (!configured() || !Array.isArray(keys)) return;
  for (const k of keys.slice(0, 20)) await disconnect(userId, k && k.link, k && k.secret).catch(() => {});
}
const hasItems = async (userId) => !!(await get('SELECT 1 AS x FROM plaid_items WHERE user_id = ? LIMIT 1', [userId]));

// ---------------------------------------------------------------- the page with Plaid Link
// The only page that may load Plaid. Its own Content-Security-Policy; the app's policy has no Plaid in it.
function linkPageHeaders(res) {
  const { host } = settings();
  res.set({
    'Content-Security-Policy': [
      "default-src 'none'", "script-src 'self' https://cdn.plaid.com/link/v2/stable/link-initialize.js", "style-src 'self' 'unsafe-inline'",
      `connect-src 'self' ${host}`, 'frame-src https://cdn.plaid.com', "img-src 'self' data:", "font-src 'self'",
      "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
    ].join('; '),
    // Banks with their own sign-in page open it in a pop-up that must answer back to Plaid's frame.
    'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
    'Cache-Control': 'no-store',
  });
}

module.exports = { PlaidError, settings, configured, enabled, isAllowed, hasItems, status, linkToken, updateLinkToken, cancelSlot, exchange, accounts, sync, disconnect, closeAll, linkPageHeaders };
