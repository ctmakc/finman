// test/cfo-tips-months.test.js — Home cards count whole months only (services/cfoTips.js, lib/fullMonths.js).
'use strict';
const { makeApp } = require('./helpers/app');
const run = (db, sql, p = []) => new Promise((ok, no) => db.run(sql, p, function (e) { if (e) no(e); else ok(this.lastID); }));

describe('CFO cards on Home', () => {
  let ctx;
  beforeEach(async () => { ctx = await makeApp(); });
  afterEach(async () => { await ctx.close(); });
  const account = async (name, rows) => {
    const a = await run(ctx.db, `INSERT INTO accounts (user_id,name,currency,balance,account_type,is_active) VALUES (?,?,'CAD',0,'checking',1)`, [ctx.userId, name]);
    for (const [d, desc, amount, type, cat] of rows) await run(ctx.db, `INSERT INTO transactions (account_id,user_id,date,description,amount,type,category) VALUES (?,?,?,?,?,?,?)`, [a, ctx.userId, d, desc, amount, type, cat]);
  };

  test('three days of November are not a month, cash from a machine is not a fee', async () => {
    await account('Old', [['2026-10-01', 'Pay', 3000, 'income', 'Salary'], ['2026-10-03', 'Shop', -500, 'expense', 'Groceries'], ['2026-10-20', 'ATM WITHDRAWAL', -66.58, 'expense', 'Cash']]);
    await account('New', [['2026-11-28', 'Pay', 2650, 'income', 'Salary'], ['2026-11-29', 'Shop', -80, 'expense', 'Groceries']]);
    const list = await require('../services/cfoTips').tips(ctx.userId, { now: new Date('2026-12-22T17:00:00Z') });
    const text = JSON.stringify(list);
    expect(list.find((t) => t.id === 'first-budget').title).toMatch(/Groceries at .*450/);
    expect(text).not.toMatch(/November/);
    expect(text).toMatch(/October: you kept 81%/);
    expect(text).not.toMatch(/fees and interest/);
  });
});
