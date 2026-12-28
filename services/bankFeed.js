// services/bankFeed.js — writes the bank feed into the person's own accounts. Runs only inside the
// vault engine (browser): services/plaid.js hands over one answer of the bank, this stores it.
//
//   - one answer = one transaction: the rows and the cursor they came with are saved together;
//   - the bank's operation id is remembered, so the same answer twice changes nothing;
//   - a row the person already has (statement import, typed by hand) is recognised by date, amount and
//     description, then by date and amount, one stored row for one bank operation, and is left alone;
//   - a change at the bank updates only what the person did not edit; a deleted row stays deleted;
//   - pending operations are not written: the bank gives them another id when they are posted.
'use strict';

const Account = require('../models/account');
const csvImportService = require('./csvImportService');
const { isCalendarDate, ISO_DATE } = require('./importCommit');
const { CATEGORY, categorizeByMcc, categorizeByDescription } = require('./importCategorizer');
const { knownMerchant, detectSupplier, cleanSupplier } = require('../lib/supplier');
const { query, get, run, transaction } = require('../db/database');
const money = require('../lib/money');

const LINK_RE = /^[a-f0-9]{32}$/;
const MAX_ROWS = 25000;

class FeedError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

// Plaid's personal_finance_category (detailed) -> our category; the first prefix that fits.
const GROUPS = [
  ['INCOME_WAGES', 'salary'], ['INCOME_SALARY', 'salary'], ['TRANSFER_OUT_WITHDRAWAL', 'cash'], ['TRANSFER_', 'transfer'],
  ['LOAN_PAYMENTS_CREDIT_CARD', 'transfer'], ['LOAN_PAYMENTS_MORTGAGE', 'housing'], ['BANK_FEES', 'fees'], ['ENTERTAINMENT', 'entertainment'],
  ['FOOD_AND_DRINK_GROCERIES', 'groceries'], ['FOOD_AND_DRINK', 'dining'], ['GENERAL_MERCHANDISE', 'shopping'], ['HOME_IMPROVEMENT', 'shopping'],
  ['MEDICAL', 'health'], ['PERSONAL_CARE', 'health'], ['GENERAL_SERVICES_EDUCATION', 'education'], ['GOVERNMENT_AND_NON_PROFIT', 'taxes'],
  ['TRANSPORTATION_GAS', 'fuel'], ['TRANSPORTATION', 'transport'], ['TRAVEL', 'travel'], ['RENT_AND_UTILITIES_RENT', 'housing'],
  ['RENT_AND_UTILITIES_INTERNET', 'telecom'], ['RENT_AND_UTILITIES_TELEPHONE', 'telecom'], ['RENT_AND_UTILITIES', 'utilities'],
];
function categoryOf(t, description) {
  const byText = categorizeByDescription(description);
  if (byText !== CATEGORY.other) return byText;
  const g = GROUPS.find(([p]) => String(t.group || '').startsWith(p));
  if (g) return CATEGORY[g[1]];
  return (t.mcc && categorizeByMcc(t.mcc)) || CATEGORY.other;
}

const typeOf = (a) => {
  if (a.type === 'credit') return 'credit';
  if (a.type === 'loan') return 'loan';
  return /savings|cd|money market|tfsa|gic/i.test(a.subtype || '') ? 'savings' : 'checking';
};
// Plaid gives what is owed on a card or a loan as a positive number; here a debt is below zero.
const balanceOf = (a) => (Number.isFinite(a.balance) ? money.round(a.type === 'credit' || a.type === 'loan' ? -a.balance : a.balance) : null);

function linkOf(link) {
  if (!LINK_RE.test(String(link || ''))) throw new FeedError(400, 'FEED_LINK', 'Unknown connection');
  return String(link);
}
const list = (v, name) => {
  if (v == null) return [];
  if (!Array.isArray(v) || v.length > MAX_ROWS) throw new FeedError(400, 'FEED_ROWS', `Bad ${name}`);
  return v.filter((x) => x && typeof x === 'object' && typeof x.ext === 'string' && x.ext);
};

async function feeds(userId) {
  const rows = await query('SELECT link_id, name, cursor, last_sync_at FROM bank_feeds WHERE user_id = ? ORDER BY id', [userId]);
  const accounts = await query(
    `SELECT f.link_id, f.ext_id, f.name, a.id AS account_id, a.name AS account_name FROM bank_feed_accounts f
       LEFT JOIN accounts a ON a.id = f.account_id AND a.user_id = f.user_id AND a.is_active = 1
      WHERE f.user_id = ? ORDER BY f.id`, [userId]);
  return rows.map((f) => ({
    link: f.link_id, name: f.name, cursor: f.cursor, lastSyncAt: f.last_sync_at,
    accounts: accounts.filter((a) => a.link_id === f.link_id).map((a) => ({ ext: a.ext_id, name: a.name, accountId: a.account_id, accountName: a.account_name })),
  }));
}

// accounts: [{ ext, name, mask, type, subtype, currency, balance, create | accountId | neither (not imported) }]
async function setup(userId, body) {
  const link = linkOf(body.link);
  const accounts = list(body.accounts, 'accounts');
  if (!accounts.length) throw new FeedError(400, 'FEED_ACCOUNTS', 'The bank gave no accounts');
  const name = String(body.name || 'Bank').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Bank';
  let created = 0;
  await transaction(async () => {
    await run('INSERT INTO bank_feeds (user_id, link_id, name) VALUES (?, ?, ?) ON CONFLICT (user_id, link_id) DO UPDATE SET name = excluded.name', [userId, link, name]);
    let reread = false;
    const taken = new Set();
    for (const a of accounts) {
      const before = await get('SELECT account_id FROM bank_feed_accounts WHERE user_id = ? AND link_id = ? AND ext_id = ?', [userId, link, a.ext]);
      const label = `${String(a.name || 'Account').slice(0, 60)}${a.mask ? ` ····${String(a.mask).slice(-4)}` : ''}`;
      let id = null;
      if (a.create === true) {
        id = (await Account.create({
          userId, name: label, accountNumber: a.mask ? `····${String(a.mask).slice(-4)}` : '', bankName: name,
          currency: a.currency || undefined, balance: balanceOf(a) || 0, accountType: typeOf(a),
        })).id;
        created += 1;
      } else if (a.accountId != null && a.accountId !== '') {
        const own = await Account.findById(a.accountId, userId);
        if (!own || !own.is_active || own.is_demo) throw new FeedError(404, 'FEED_ACCOUNT', 'Account not found');
        if (a.currency && own.currency && a.currency !== own.currency) throw new FeedError(400, 'FEED_CURRENCY', `${own.name} is in ${own.currency}, the bank account is in ${a.currency}`);
        id = own.id;
      }
      if (id != null && taken.has(id)) throw new FeedError(400, 'FEED_TWICE', 'Two bank accounts cannot go into one account');
      if (id != null) taken.add(id);
      if (id != null && (!before || before.account_id !== id)) reread = true;
      await run(
        `INSERT INTO bank_feed_accounts (user_id, link_id, ext_id, name, account_id) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (user_id, link_id, ext_id) DO UPDATE SET name = excluded.name, account_id = excluded.account_id`,
        [userId, link, a.ext, label, id]);
    }
    // An account that was not imported before needs its history: read from the start, known rows stay as they are.
    if (reread) await run('UPDATE bank_feeds SET cursor = NULL WHERE user_id = ? AND link_id = ?', [userId, link]);
  });
  return { created, feed: (await feeds(userId)).find((f) => f.link === link) };
}

function prepare(t) {
  const amount = money.round(-Number(t.amount)); // Plaid: money out is positive
  if (t.amount == null || !Number.isFinite(amount) || !ISO_DATE.test(t.date || '') || !isCalendarDate(t.date)) return null;
  const description = String(t.name || t.merchant || 'Transaction').replace(/\s+/g, ' ').trim().slice(0, 500) || 'Transaction';
  return { ext: t.ext, date: t.date, amount: amount || 0, description, category: categoryOf(t, description),
    supplier: knownMerchant(description) ? detectSupplier(description) : cleanSupplier(t.merchant) || detectSupplier(description) };
}

const push = (map, key, id) => { if (map.has(key)) map.get(key).push(id); else map.set(key, [id]); };

// Rows of the account that belong to no bank operation yet.
async function freeRows(userId, accountId) {
  const rows = await query(
    `SELECT id, date, amount, description FROM transactions WHERE account_id = ? AND user_id = ? AND type IN ('income', 'expense')
        AND id NOT IN (SELECT transaction_id FROM bank_feed_rows WHERE user_id = ? AND transaction_id IS NOT NULL) ORDER BY id`,
    [accountId, userId, userId]);
  const exact = new Map(); const near = new Map(); const taken = new Set();
  for (const r of rows) {
    push(exact, csvImportService.fingerprintOf(r.date, r.amount, r.description), r.id);
    push(near, `${String(r.date).slice(0, 10)}|${money.round(r.amount)}`, r.id);
  }
  const take = (map, key) => {
    const id = (map.get(key) || []).find((x) => !taken.has(x));
    if (id !== undefined) taken.add(id);
    return id;
  };
  return {
    exact: (p) => take(exact, csvImportService.fingerprintOf(p.date, p.amount, p.description)),
    near: (p) => take(near, `${p.date}|${p.amount}`),
  };
}

async function apply(userId, body) {
  const link = linkOf(body.link);
  const added = list(body.added, 'added');
  const modified = list(body.modified, 'modified');
  const removed = list(body.removed, 'removed');
  const balances = list(body.accounts, 'accounts');
  const cursor = body.cursor == null ? null : String(body.cursor).slice(0, 1024);
  const out = { inserted: 0, known: 0, matched: 0, updated: 0, removed: 0, pending: 0, notImported: 0, rejected: 0 };
  await transaction(async () => {
    const feed = await get('SELECT cursor FROM bank_feeds WHERE user_id = ? AND link_id = ?', [userId, link]);
    if (!feed) throw new FeedError(404, 'FEED_LINK', 'Unknown connection');
    // Another device has already stored what came after this point.
    if ((feed.cursor || null) !== (body.from || null)) { out.stale = true; return; }

    const target = new Map((await query(
      `SELECT f.ext_id, a.id, a.currency FROM bank_feed_accounts f JOIN accounts a ON a.id = f.account_id AND a.user_id = f.user_id AND a.is_active = 1
        WHERE f.user_id = ? AND f.link_id = ?`, [userId, link])).map((r) => [r.ext_id, r]));
    const seen = new Map((await query(
      'SELECT ext_id, transaction_id, account_id, own, date, amount, description FROM bank_feed_rows WHERE user_id = ? AND link_id = ?', [userId, link])).map((r) => [r.ext_id, r]));

    const fresh = new Map(); // account id -> [prepared]
    for (const t of [...added, ...modified]) {
      if (t.pending) { out.pending += 1; continue; }
      const p = prepare(t);
      if (!p) { out.rejected += 1; continue; }
      const old = seen.get(t.ext);
      if (old) { out[await change(userId, link, old, p) ? 'updated' : 'known'] += 1; continue; }
      const acc = target.get(t.acct);
      if (!acc) { out.notImported += 1; continue; }
      seen.set(t.ext, { ext_id: t.ext, own: 1, transaction_id: null }); // twice in one answer = one row
      if (!fresh.has(acc.id)) fresh.set(acc.id, []);
      fresh.get(acc.id).push(p);
    }

    for (const [accountId, rows] of fresh) {
      const free = await freeRows(userId, accountId);
      const remember = (p, id, own) => run(
        'INSERT INTO bank_feed_rows (user_id, link_id, ext_id, account_id, transaction_id, own, date, amount, description) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [userId, link, p.ext, accountId, id, own, p.date, p.amount, p.description]);
      // Exact matches first, so a similar row is not taken away from the operation it really is.
      for (const how of ['exact', 'near']) {
        for (const p of rows) {
          if (p.done) continue;
          const id = free[how](p);
          if (id === undefined) continue;
          p.done = true;
          await remember(p, id, 1);
          out.matched += 1;
        }
      }
      for (const p of rows) {
        if (p.done) continue;
        const { id } = await run(
          'INSERT INTO transactions (account_id, user_id, date, description, category, amount, type, supplier) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          [accountId, userId, p.date, p.description, p.category, p.amount, p.amount >= 0 ? 'income' : 'expense', p.supplier]);
        await remember(p, id, 0);
        out.inserted += 1;
      }
    }

    for (const { ext } of removed) {
      const old = await get('SELECT * FROM bank_feed_rows WHERE user_id = ? AND link_id = ? AND ext_id = ?', [userId, link, ext]);
      if (!old) continue; // a pending operation we never wrote
      const row = old.own || !old.transaction_id ? null
        : await get('SELECT id, account_id, amount, transfer_id FROM transactions WHERE id = ? AND user_id = ?', [old.transaction_id, userId]);
      // Only the row this feed wrote and nobody turned into something else.
      if (row && row.account_id === old.account_id && !row.transfer_id && Number(row.amount) === Number(old.amount)) {
        // Not Transaction.delete: it opens a transaction of its own and this one is already open.
        await run('DELETE FROM transactions WHERE id = ? AND user_id = ?', [row.id, userId]);
        await run('UPDATE accounts SET balance = ROUND(balance - ?, 2), updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?', [row.amount, row.account_id, userId]);
        out.removed += 1;
      }
      await run('DELETE FROM bank_feed_rows WHERE id = ?', [old.id]);
    }

    // The balance is the bank's own number, never a sum of rows.
    for (const a of balances) {
      const acc = target.get(a.ext);
      const value = balanceOf(a);
      if (acc && value !== null && (!a.currency || a.currency === acc.currency)) {
        await run('UPDATE accounts SET balance = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?', [value, acc.id, userId]);
      }
    }
    await run('UPDATE bank_feeds SET cursor = ?, last_sync_at = ? WHERE user_id = ? AND link_id = ?', [cursor, new Date().toISOString(), userId, link]);
  });
  return out;
}

// The bank changed an operation: only the fields that still hold what the feed wrote.
async function change(userId, link, old, p) {
  if (old.own || !old.transaction_id) return false;
  const row = await get('SELECT id, account_id, date, amount, type, description, transfer_id FROM transactions WHERE id = ? AND user_id = ?', [old.transaction_id, userId]);
  if (!row || row.account_id !== old.account_id) return false;
  const set = {};
  if (p.date !== old.date && row.date === old.date) set.date = p.date;
  if (p.description !== old.description && row.description === old.description) set.description = p.description;
  if (p.amount !== Number(old.amount) && Number(row.amount) === Number(old.amount) && !row.transfer_id) {
    set.amount = p.amount;
    set.type = p.amount >= 0 ? 'income' : 'expense';
  }
  const names = Object.keys(set);
  if (names.length) await run(`UPDATE transactions SET ${names.map((n) => `${n} = ?`).join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [...names.map((n) => set[n]), row.id]);
  await run('UPDATE bank_feed_rows SET date = ?, amount = ?, description = ? WHERE user_id = ? AND link_id = ? AND ext_id = ?', [p.date, p.amount, p.description, userId, link, p.ext]);
  return names.length > 0;
}

// The connection is gone; imported operations stay the person's own.
async function remove(userId, link) {
  const id = linkOf(link);
  await transaction(async () => {
    for (const t of ['bank_feed_rows', 'bank_feed_accounts', 'bank_feeds']) await run(`DELETE FROM ${t} WHERE user_id = ? AND link_id = ?`, [userId, id]);
  });
  return { ok: true };
}

module.exports = { FeedError, feeds, setup, apply, remove };
