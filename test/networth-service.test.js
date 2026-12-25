// test/networth-service.test.js — services/networthService called directly: every component of
// net worth (accounts, investments, savings goals, manual assets, debts), what is left out
// (inactive rows, other people's rows, money others owe me), currency conversion both ways,
// the base-currency choice, the trend maths and the daily snapshot date.
// test/networth.test.js covers the HTTP routes with accounts and one debt; this file goes deeper.
// Offline: every rate is stored in the temp database, nothing is fetched.
'use strict';

const { makeApp } = require('./helpers/app');

describe('networthService.computeNetWorth: what counts and what does not', () => {
  let ctx; let db; let svc; let otherId;

  beforeAll(async () => {
    ctx = await makeApp();
    db = require('../db/database');
    svc = require('../services/networthService');
    const uid = ctx.userId;
    otherId = (await db.run(
      `INSERT INTO users (username, email, password, full_name) VALUES ('other', 'other@example.test', 'x', 'Other')`
    )).id;

    // 1 USD = 1.4 CAD, stored long ago so it is valid for any date.
    await db.run(
      `INSERT INTO currency_rates (from_currency, to_currency, rate, source, date) VALUES ('USD', 'CAD', 1.4, 'test', '2020-01-01')`
    );

    // Accounts: active 1000 CAD counts, inactive 500 CAD does not, other person's 9999 does not.
    await db.run(`INSERT INTO accounts (user_id, name, currency, balance, is_active) VALUES (?, 'chq', 'CAD', 1000, 1)`, [uid]);
    await db.run(`INSERT INTO accounts (user_id, name, currency, balance, is_active) VALUES (?, 'closed', 'CAD', 500, 0)`, [uid]);
    await db.run(`INSERT INTO accounts (user_id, name, currency, balance, is_active) VALUES (?, 'theirs', 'CAD', 9999, 1)`, [otherId]);

    // Investments: 10 × 12.50 = 125 CAD; no current price -> buy price 2 × 50 = 100 CAD;
    // 1 × 100 USD = 140 CAD; a sold (inactive) holding and another person's portfolio do not count.
    const p = (await db.run(`INSERT INTO investment_portfolios (user_id, name) VALUES (?, 'main')`, [uid])).id;
    const q = (await db.run(`INSERT INTO investment_portfolios (user_id, name) VALUES (?, 'theirs')`, [otherId])).id;
    const inv = (pid, sym, qty, buy, cur, currency, active = 1) => db.run(
      `INSERT INTO investments (portfolio_id, symbol, name, type, quantity, buy_price, current_price, currency, buy_date, is_active)
       VALUES (?, ?, ?, 'stock', ?, ?, ?, ?, '2025-01-01', ?)`,
      [pid, sym, sym, qty, buy, cur, currency, active]
    );
    await inv(p, 'AAA', 10, 9, 12.5, 'CAD');
    await inv(p, 'BBB', 2, 50, null, 'CAD');
    await inv(p, 'USX', 1, 80, 100, 'USD');
    await inv(p, 'OLD', 100, 1, 1, 'CAD', 0);
    await inv(q, 'ZZZ', 1000, 1, 1, 'CAD');

    // Savings goals and manual assets.
    await db.run(`INSERT INTO savings_goals (user_id, name, target_amount, current_amount, currency, is_active) VALUES (?, 'trip', 2000, 300, 'CAD', 1)`, [uid]);
    await db.run(`INSERT INTO savings_goals (user_id, name, target_amount, current_amount, currency, is_active) VALUES (?, 'gone', 2000, 1000, 'CAD', 0)`, [uid]);
    await db.run(`INSERT INTO manual_assets (user_id, name, type, value, currency, is_active) VALUES (?, 'car', 'vehicle', 20000, 'CAD', 1)`, [uid]);
    await db.run(`INSERT INTO manual_assets (user_id, name, type, value, currency, is_active) VALUES (?, 'sold', 'vehicle', 7000, 'CAD', 0)`, [uid]);

    // Debts: what is left to pay on liability types only.
    const debt = (name, type, amount, paid, currency, active = 1) => db.run(
      `INSERT INTO debts (user_id, name, type, amount, paid_amount, currency, start_date, is_active) VALUES (?, ?, ?, ?, ?, ?, '2025-01-01', ?)`,
      [uid, name, type, amount, paid, currency, active]
    );
    await debt('car loan', 'loan', 5000, 1000, 'CAD'); // 4000 left
    await debt('visa', 'credit', 200, null, 'CAD'); // paid NULL -> all 200 left
    await debt('us card', 'i_owe', 100, 50, 'USD'); // 50 USD -> 70 CAD
    await debt('house', 'mortgage', 300000, 0, 'CAD', 0); // inactive
    await debt('friend owes me', 'owe_me', 700, 0, 'CAD'); // not a liability
  });

  afterAll(async () => { if (ctx) await ctx.close(); });

  test('each component in the base currency, inactive and foreign rows left out', async () => {
    const nw = await svc.computeNetWorth(ctx.userId);
    expect(nw.baseCurrency).toBe('CAD');
    expect(nw.assetsBreakdown).toEqual({ accounts: 1000, investments: 365, savings: 300, manual: 20000 });
    expect(nw.totalAssets).toBe(21665);
    expect(nw.liabilitiesBreakdown).toEqual({ debts: 4270 });
    expect(nw.totalLiabilities).toBe(4270);
    expect(nw.netWorth).toBe(17395);
    expect(nw.missingRates).toEqual([]);
    expect(nw.hasMissingRates).toBe(false);
  });

  test('base currency override: CAD amounts use the reverse of the stored USD->CAD rate', async () => {
    const nw = await svc.computeNetWorth(ctx.userId, { baseCurrency: 'usd' });
    expect(nw.baseCurrency).toBe('USD');
    // 1000 CAD / 1.4 = 714.29 USD (rounded to the cent)
    expect(nw.assetsBreakdown.accounts).toBe(714.29);
    // 125/1.4 + 100/1.4 + 100 USD as is = 89.29 + 71.43 + 100
    expect(nw.assetsBreakdown.investments).toBe(260.72);
    expect(nw.missingRates).toEqual([]);
  });

  test('sumAccountsInBase: only active accounts of this person', async () => {
    const s = await svc.sumAccountsInBase(ctx.userId);
    expect(s).toEqual({ total: 1000, baseCurrency: 'CAD', missingRates: [], hasMissingRates: false });
    const theirs = await svc.sumAccountsInBase(otherId);
    expect(theirs.total).toBe(9999);
  });

  test('the base currency follows the person\'s settings, upper-cased; the override still wins', async () => {
    await db.run(`DELETE FROM user_currency_settings WHERE user_id = ?`, [otherId]);
    // No settings row -> product default; the first read writes that default row.
    expect(await svc.resolveBaseCurrency(otherId)).toBe('CAD');
    await db.run(`UPDATE user_currency_settings SET base_currency = 'usd' WHERE user_id = ?`, [otherId]);
    expect(await svc.resolveBaseCurrency(otherId)).toBe('USD');
    expect(await svc.resolveBaseCurrency(otherId, 'eur')).toBe('EUR');
  });

  test('convertAmount: same currency is only rounded; a missing currency means the base one', async () => {
    const missing = new Set();
    expect(await svc.convertAmount(10.005, 'CAD', 'CAD', null, missing)).toBe(10.01);
    expect(await svc.convertAmount(-10.005, 'cad', 'CAD', null, missing)).toBe(-10.01);
    expect(await svc.convertAmount(null, 'CAD', 'CAD', null, missing)).toBe(0);
    expect(await svc.convertAmount(25, null, 'CAD', null, missing)).toBe(25);
    expect(await svc.convertAmount(10, 'USD', 'CAD', null, missing)).toBe(14);
    expect(missing.size).toBe(0);
  });

  test('LIABILITY_DEBT_TYPES leaves money others owe me out', () => {
    expect(svc.LIABILITY_DEBT_TYPES).toEqual(expect.arrayContaining(['i_owe', 'credit', 'mortgage', 'loan']));
    expect(svc.LIABILITY_DEBT_TYPES).not.toContain('owe_me');
  });
});

describe('networthService.getTrend: period filter and change maths', () => {
  let ctx; let db; let svc;
  const snap = (uid, date, nw) => db.run(
    `INSERT INTO networth_snapshots (user_id, total_assets, total_liabilities, net_worth, assets_breakdown, liabilities_breakdown, snapshot_date)
     VALUES (?, ?, 0, ?, '{}', '{}', ?)`,
    [uid, nw, nw, date]
  );
  const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

  beforeAll(async () => {
    ctx = await makeApp();
    db = require('../db/database');
    svc = require('../services/networthService');
  });
  afterAll(async () => { if (ctx) await ctx.close(); });

  test('a negative start: the percent is against its absolute value, so going up reads as growth', async () => {
    await snap(ctx.userId, '2020-01-01', -1000);
    await snap(ctx.userId, daysAgo(10), 500);
    const t = await svc.getTrend(ctx.userId);
    expect(t.points.map((p) => p.netWorth)).toEqual([-1000, 500]);
    expect(t.change).toEqual({ amount: 1500, percent: 150, from: '2020-01-01', to: daysAgo(10) });
  });

  test('period=month drops snapshots older than a month; a single point has no change', async () => {
    const t = await svc.getTrend(ctx.userId, { period: 'month' });
    expect(t.points.map((p) => p.date)).toEqual([daysAgo(10)]);
    expect(t.change).toEqual({ amount: 0, percent: 0 });
    const year = await svc.getTrend(ctx.userId, { period: 'year' });
    expect(year.points).toHaveLength(1);
    const all = await svc.getTrend(ctx.userId, { period: 'something-else' });
    expect(all.points).toHaveLength(2);
  });

  test('starting from zero: the amount is reported, the percent stays 0 (no division by zero)', async () => {
    const uid = (await db.run(`INSERT INTO users (username, email, password, full_name) VALUES ('z', 'z@example.test', 'x', 'Z')`)).id;
    await snap(uid, '2024-01-01', 0);
    await snap(uid, '2024-02-01', 250.555);
    const t = await svc.getTrend(uid);
    expect(t.points[1].netWorth).toBe(250.56);
    expect(t.change.amount).toBe(250.56);
    expect(t.change.percent).toBe(0);
  });

  test('a falling net worth gives a negative change', async () => {
    const uid = (await db.run(`INSERT INTO users (username, email, password, full_name) VALUES ('f', 'f@example.test', 'x', 'F')`)).id;
    await snap(uid, '2024-01-01', 2000);
    await snap(uid, '2024-03-01', 1500);
    const t = await svc.getTrend(uid);
    expect(t.change.amount).toBe(-500);
    expect(t.change.percent).toBe(-25);
  });
});

describe('networthService.takeSnapshot', () => {
  let ctx; let db; let svc;

  beforeAll(async () => {
    ctx = await makeApp();
    db = require('../db/database');
    svc = require('../services/networthService');
    await db.run(`INSERT INTO accounts (user_id, name, currency, balance, is_active) VALUES (?, 'chq', 'CAD', 1200, 1)`, [ctx.userId]);
  });
  afterAll(async () => {
    jest.useRealTimers();
    if (ctx) await ctx.close();
  });

  test('an explicit date is stored as is; the same date again updates the row and its notes', async () => {
    const a = await svc.takeSnapshot(ctx.userId, { date: '2026-06-30', notes: 'first' });
    expect(a.snapshotDate).toBe('2026-06-30');
    expect(a.netWorth).toBe(1200);
    await db.run(`UPDATE accounts SET balance = 1300 WHERE user_id = ?`, [ctx.userId]);
    const b = await svc.takeSnapshot(ctx.userId, { date: '2026-06-30', notes: 'second' });
    expect(b.id).toBe(a.id);
    const rows = await db.query(`SELECT * FROM networth_snapshots WHERE user_id = ?`, [ctx.userId]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ net_worth: 1300, total_assets: 1300, total_liabilities: 0, notes: 'second', snapshot_date: '2026-06-30' });
    expect(JSON.parse(rows[0].assets_breakdown)).toEqual({ accounts: 1300, investments: 0, savings: 0, manual: 0 });
    expect(JSON.parse(rows[0].liabilities_breakdown)).toEqual({ debts: 0 });
  });

  // Without a date the snapshot belongs to the person's own day (users.timezone). It used to be
  // the UTC day: an evening snapshot in Toronto was filed under tomorrow and the next morning's
  // one overwrote it (one row per date).
  test('a snapshot taken at 22:30 in Toronto on 25 Dec is dated 25 Dec', async () => {
    jest.useFakeTimers({
      now: new Date('2026-12-26T03:30:00Z'), // 22:30 on 25 Dec in America/Toronto
      doNotFake: ['nextTick', 'setImmediate', 'clearImmediate', 'setTimeout', 'clearTimeout',
        'setInterval', 'clearInterval', 'queueMicrotask', 'hrtime', 'performance'],
    });
    try {
      const s = await svc.takeSnapshot(ctx.userId);
      expect(s.snapshotDate).toBe('2026-12-25');
      await db.run(`UPDATE users SET timezone = 'Europe/Kyiv' WHERE id = ?`, [ctx.userId]);
      expect((await svc.takeSnapshot(ctx.userId)).snapshotDate).toBe('2026-12-26');
    } finally {
      jest.useRealTimers();
    }
  });
});
