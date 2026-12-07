// lib/demoStarter.js — "Explore with demo data" for a brand-new user.
//
// Different from lib/demoSeed.js (a separate demo *user* for staging and
// juries): this loads a small, clearly tagged sample household INTO the
// signed-in user's own workspace, so the empty dashboard turns into a working
// one in a second. Every account it creates has accounts.is_demo = 1 and the
// whole set is removed by removeDemo() (DELETE /api/onboarding/demo).
//
// 90 days ending today (America/Toronto), deterministic per user id + day.

'use strict';

const { query, get, run, transaction } = require('../db/database');
const dates = require('./dates');
const money = require('./money');

const TZ = 'America/Toronto';

function makeRng(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function isoAddDays(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// Rows for the two demo accounts. Signs: expense < 0, income > 0.
function buildDemoRows(today, seed) {
  const rnd = makeRng(seed);
  const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
  const amt = (lo, hi) => money.round(lo + rnd() * (hi - lo));
  const start = isoAddDays(today, -89);
  const chq = [];
  const card = [];
  const push = (list, date, description, category, amount) => {
    if (date < start || date > today) return;
    list.push({ date, description, category, amount: money.round(amount), type: amount >= 0 ? 'income' : 'expense' });
  };

  for (let i = 0; i < 90; i += 1) {
    const date = isoAddDays(start, i);
    const d = new Date(`${date}T00:00:00Z`);
    const dom = d.getUTCDate();
    const dow = d.getUTCDay();

    // Paid on the 1st and the 15th, so "this month" always shows income on the
    // dashboard right after loading (a bi-weekly pay day can miss the month so far).
    if (dom === 1 || dom === 15) push(chq, date, 'PAYROLL DEPOSIT — NORTHWIND LTD', 'Salary', 2690);
    if (dom === 1) push(chq, date, 'RENT — MAPLE PROPERTY MGMT', 'Housing', -1850);
    if (dom === 3) push(chq, date, 'HYDRO OTTAWA', 'Utilities', -amt(78, 112));
    if (dom === 5) push(card, date, 'ROGERS WIRELESS', 'Phone & Internet', -85);
    if (dom === 9) push(card, date, 'NETFLIX.COM', 'Subscriptions', -20.99);
    if (dom === 14) push(card, date, 'SPOTIFY P0B2', 'Subscriptions', -11.99);
    if (dom === 18) push(card, date, 'GOODLIFE FITNESS', 'Health', -54.99);
    if (dom === 21) push(chq, date, 'CARD PAYMENT — VISA', 'Transfer', 0); // placeholder, dropped below
    if (dom === 25) push(chq, date, 'TFSA CONTRIBUTION', 'Investments', -300);

    // Groceries twice a week, coffee and lunches on weekdays, gas weekly.
    if (dow === 2 || dow === 6) push(card, date, pick(['LOBLAWS #1123', 'FARM BOY', 'METRO 412', 'COSTCO WHOLESALE']), 'Groceries', -amt(46, 168));
    if (dow >= 1 && dow <= 5 && rnd() < 0.45) push(card, date, pick(['TIM HORTONS #2210', 'BRIDGEHEAD COFFEE', 'STARBUCKS 4471']), 'Food & Dining', -amt(3.4, 9.8));
    if (dow >= 1 && dow <= 5 && rnd() < 0.2) push(card, date, pick(['FRESHII', 'PHO BO GA LA', 'SUBWAY 30122']), 'Food & Dining', -amt(13, 24));
    if (dow === 0) push(card, date, pick(['PETRO-CANADA', 'SHELL C02371', 'ESSO 0912']), 'Fuel', -amt(48, 72));
    if (dow === 6 && rnd() < 0.35) push(card, date, pick(['AMAZON.CA', 'CANADIAN TIRE #233', 'IKEA OTTAWA', 'WINNERS 211']), 'Shopping', -amt(24, 140));
    if (dow === 5 && rnd() < 0.4) push(card, date, pick(['THE ROYAL OAK', 'CINEPLEX ODEON', 'UBER EATS']), 'Entertainment', -amt(22, 74));
    if (rnd() < 0.05) push(card, date, 'SHOPPERS DRUG MART', 'Health', -amt(12, 46));
    if (rnd() < 0.04) push(card, date, 'OC TRANSPO PRESTO', 'Transport', -amt(20, 50));
  }

  return { chq: chq.filter((r) => r.amount !== 0), card };
}

// Any demo account counts, hidden ones too: before 05.12 «Delete» on the Accounts page only
// hid a demo account (is_active = 0) and its rows stayed on screen.
async function hasDemo(userId) {
  const row = await get('SELECT COUNT(*) AS c FROM accounts WHERE user_id = ? AND is_demo = 1', [userId]);
  return Boolean(row && row.c);
}

async function demoAccountIds(userId) {
  const rows = await query('SELECT id FROM accounts WHERE user_id = ? AND is_demo = 1', [userId]);
  return rows.map((r) => r.id);
}

// Idempotent: a second call returns the existing demo accounts.
async function loadDemo(userId, { currency } = {}) {
  const existing = await demoAccountIds(userId);
  if (existing.length) {
    // Demo accounts hidden on the Accounts page come back with the example (05.12).
    await run('UPDATE accounts SET is_active = 1 WHERE user_id = ? AND is_demo = 1 AND is_active = 0', [userId]);
    const c = await get(`SELECT COUNT(*) AS c FROM transactions WHERE user_id = ? AND account_id IN (${existing.map(() => '?').join(',')})`, [userId, ...existing]);
    return { created: false, accountIds: existing, transactions: (c && c.c) || 0 };
  }
  const cur = typeof currency === 'string' && /^[A-Z]{3}$/.test(currency) ? currency : 'CAD';
  const today = dates.todayISO(TZ);
  const { chq, card } = buildDemoRows(today, (Number(userId) * 2654435761 + Number(today.replace(/-/g, ''))) >>> 0);

  const accountIds = [];
  let inserted = 0;
  await transaction(async () => {
    const plan = [
      { name: 'Demo · Everyday chequing', type: 'checking', opening: 3200, rows: chq },
      { name: 'Demo · Visa card', type: 'credit', opening: 0, rows: card },
    ];
    for (const acc of plan) {
      const balance = money.add(acc.opening, money.sum(acc.rows.map((r) => r.amount)));
      const res = await run(
        `INSERT INTO accounts (user_id, name, bank_name, currency, balance, account_type, is_active, is_demo)
         VALUES (?, ?, 'Demo data', ?, ?, ?, 1, 1)`,
        [userId, acc.name, cur, balance, acc.type]
      );
      accountIds.push(res.id);
      for (const r of acc.rows) {
        await run(
          `INSERT INTO transactions (account_id, user_id, date, description, category, amount, type)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [res.id, userId, r.date, r.description, r.category, r.amount, r.type]
        );
        inserted += 1;
      }
    }
  });
  return { created: true, accountIds, transactions: inserted };
}

// Hard delete: demo rows must not linger in stats, exports or AI context.
// Rows in any table with a foreign key to a demo account go too.
async function removeDemo(userId) {
  const ids = await demoAccountIds(userId);
  if (!ids.length) return { removed: false, accounts: 0, transactions: 0, kept: 0 };
  let kept = 0;
  await transaction(async () => {
    kept = await keepOwnRows(userId, ids);
  });
  const txCount = await deleteAccountsHard(userId, ids);
  return { removed: true, accounts: ids.length, transactions: txCount, kept };
}

// Rows a person put into a demo account themselves (a statement imported into it, an entry typed
// by hand, a recurring payment) are theirs, not the example's. loadDemo writes every demo row in
// the same transaction as its account, so a row created more than OWN_AFTER_SEC later is own.
// Before the demo account goes, such rows move to a new own account «My entries · <name>»;
// subscriptions that pointed at a demo account keep living without it (account_id NULL).
const OWN_AFTER_SEC = 120;

async function tableExists(name) {
  const r = await get(`SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = ?`, [name]);
  return Boolean(r);
}

// The import's identity of a line (services/csvImportService.js fingerprintOf: date, amount,
// description), kept as plain text here because this file also runs in the browser engine.
function lineKey(r) {
  return `${r.date}|${money.round(r.amount).toFixed(2)}|${String(r.description || '').toLowerCase().replace(/\s+/g, ' ').trim()}`;
}

// How many times each line already sits in the person's own (non-demo) accounts.
// A statement imported into a demo account and later again into an own account
// must not come back twice when the demo goes (user 94, 05.12: 64 rows became 128).
async function ownLineCounts(userId, demoIds) {
  const ph = demoIds.map(() => '?').join(',');
  const rows = await query(
    `SELECT t.date, t.amount, t.description FROM transactions t
       JOIN accounts a ON a.id = t.account_id AND a.user_id = t.user_id
      WHERE t.user_id = ? AND COALESCE(a.is_demo, 0) = 0 AND t.account_id NOT IN (${ph})`,
    [userId, ...demoIds],
  );
  const counts = new Map();
  for (const r of rows) { const k = lineKey(r); counts.set(k, (counts.get(k) || 0) + 1); }
  return counts;
}

async function keepOwnRows(userId, ids) {
  let kept = 0;
  const hasRecurring = await tableExists('recurring_payments');
  const hasSubs = await tableExists('subscriptions');
  const already = await ownLineCounts(userId, ids);
  for (const id of ids) {
    const acc = await get('SELECT id, name, currency, account_type, created_at FROM accounts WHERE id = ? AND user_id = ?', [id, userId]);
    if (!acc) continue;
    const candidates = await query(
      `SELECT id, amount, date, description FROM transactions
        WHERE user_id = ? AND account_id = ?
          AND (created_at IS NULL OR ? IS NULL
               OR (julianday(created_at) - julianday(?)) * 86400 > ?)
        ORDER BY id`,
      [userId, id, acc.created_at, acc.created_at, OWN_AFTER_SEC],
    );
    // A line already present in an own account stays behind and goes with the demo.
    const own = candidates.filter((r) => {
      const k = lineKey(r);
      const n = already.get(k) || 0;
      if (n > 0) { already.set(k, n - 1); return false; }
      return true;
    });
    const rec = hasRecurring
      ? await query('SELECT id FROM recurring_payments WHERE user_id = ? AND account_id = ?', [userId, id])
      : [];
    let target = null;
    if (own.length || rec.length) {
      const base = String(acc.name || '').replace(/^Demo\s*·\s*/i, '').trim() || 'account';
      const balance = money.sum(own.map((r) => r.amount));
      const res = await run(
        `INSERT INTO accounts (user_id, name, bank_name, currency, balance, account_type, is_active, is_demo)
         VALUES (?, ?, NULL, ?, ?, ?, 1, 0)`,
        [userId, `My entries · ${base}`, acc.currency || 'CAD', balance, acc.account_type || 'checking'],
      );
      target = res.id;
      if (own.length) {
        await run(`UPDATE transactions SET account_id = ? WHERE user_id = ? AND id IN (${own.map(() => '?').join(',')})`,
          [target, userId, ...own.map((r) => r.id)]);
      }
      if (rec.length) await run('UPDATE recurring_payments SET account_id = ? WHERE user_id = ? AND account_id = ?', [target, userId, id]);
      kept += own.length + rec.length;
    }
    if (hasSubs) {
      const r = await run('UPDATE subscriptions SET account_id = ? WHERE user_id = ? AND account_id = ?', [target, userId, id]);
      kept += (r && r.changes) || 0;
    }
  }
  return kept;
}

// «Delete» on one demo account (Accounts page) removes it and its rows for good, the same
// way removeDemo does; a soft delete left 180 demo rows on screen with no way to remove them.
// Returns null when the account is not a demo account of this user.
async function removeDemoAccount(userId, accountId) {
  const row = await get('SELECT id FROM accounts WHERE id = ? AND user_id = ? AND is_demo = 1', [accountId, userId]);
  if (!row) return null;
  let kept = 0;
  await transaction(async () => { kept = await keepOwnRows(userId, [row.id]); });
  const txCount = await deleteAccountsHard(userId, [row.id]);
  return { removed: true, accounts: 1, transactions: txCount, kept };
}

async function deleteAccountsHard(userId, ids) {
  const ph = ids.map(() => '?').join(',');
  let txCount = 0;
  await transaction(async () => {
    const tables = await query(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`);
    for (const { name } of tables) {
      if (name === 'accounts' || name === 'transactions') continue;
      const cols = await query(`PRAGMA foreign_key_list("${name}")`);
      const refCols = new Set(cols.filter((c) => c.table === 'accounts').map((c) => c.from));
      for (const col of refCols) {
        await run(`DELETE FROM "${name}" WHERE "${col}" IN (${ph})`, ids);
      }
    }
    const res = await run(`DELETE FROM transactions WHERE user_id = ? AND account_id IN (${ph})`, [userId, ...ids]);
    txCount = res.changes || 0;
    await run(`DELETE FROM accounts WHERE user_id = ? AND id IN (${ph})`, [userId, ...ids]);
  });
  return txCount;
}

module.exports = { buildDemoRows, loadDemo, removeDemo, removeDemoAccount, hasDemo, demoAccountIds, OWN_AFTER_SEC };
