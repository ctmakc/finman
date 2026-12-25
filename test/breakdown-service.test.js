// test/breakdown-service.test.js — services/breakdownService called directly («how much I paid
// Amazon, Rogers in a year… how much on towels»): what rows count (period, type, cash flow only,
// this person only), how suppliers / categories / tags are grouped, sorting, percent of the total
// and currency conversion. test/tx-supplier-tags.test.js covers the happy path over HTTP.
// Offline: the only foreign rate is stored in the temp database.
'use strict';

const { makeApp } = require('./helpers/app');

describe('breakdownService.breakdown', () => {
  let ctx; let db; let svc; let uid; let cad; let usd;
  const tx = (o) => db.run(
    `INSERT INTO transactions (user_id, account_id, date, description, category, subcategory, supplier, amount, type)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [o.user || uid, o.acc || cad, o.date || '2026-03-10', o.desc || '', o.cat || null, o.sub || null, o.supplier || null, o.amount, o.type || 'expense']
  );
  const tag = async (txId, name) => {
    let t = await db.get('SELECT id FROM tags WHERE user_id = ? AND name = ?', [uid, name]);
    if (!t) t = { id: (await db.run('INSERT INTO tags (user_id, name) VALUES (?, ?)', [uid, name])).id };
    await db.run('INSERT INTO transaction_tags (transaction_id, tag_id) VALUES (?, ?)', [txId, t.id]);
  };
  const run = (o) => svc.breakdown(uid, { start: '2026-01-01', end: '2026-12-31', ...o });

  beforeAll(async () => {
    ctx = await makeApp();
    db = require('../db/database');
    svc = require('../services/breakdownService');
    uid = ctx.userId;
    cad = (await db.run(`INSERT INTO accounts (user_id, name, currency, balance, is_active) VALUES (?, 'chq', 'CAD', 0, 1)`, [uid])).id;
    usd = (await db.run(`INSERT INTO accounts (user_id, name, currency, balance, is_active) VALUES (?, 'us', 'USD', 0, 1)`, [uid])).id;
    await db.run(`INSERT INTO currency_rates (from_currency, to_currency, rate, source, date) VALUES ('USD', 'CAD', 1.5, 'test', '2020-01-01')`);
    const other = (await db.run(`INSERT INTO users (username, email, password, full_name) VALUES ('o', 'o@example.test', 'x', 'O')`)).id;
    const otherAcc = (await db.run(`INSERT INTO accounts (user_id, name, currency, balance, is_active) VALUES (?, 'o', 'CAD', 0, 1)`, [other])).id;

    // Expenses in 2026 (amounts stored signed; the service sums absolute values).
    const a1 = (await tx({ desc: 'AMZN Mktp CA*1', supplier: 'Amazon', cat: 'Shopping', sub: 'Household › Towels', amount: -40, date: '2026-01-01' })).id;
    const a2 = (await tx({ desc: 'AMAZON.CA', supplier: 'AMAZON', cat: 'shopping', sub: 'Household', amount: -10 })).id;
    const r1 = (await tx({ desc: 'ROGERS ******1234', cat: 'Bills', amount: -30 })).id; // supplier read from the description
    await tx({ desc: 'ROGERS ******9999', cat: 'Bills', amount: -30, date: '2026-12-31' });
    await tx({ desc: 'NETFLIX', supplier: 'Netflix', cat: 'Bills', sub: 'Streaming', amount: -20, acc: usd }); // 20 USD = 30 CAD
    await tx({ desc: '', cat: null, amount: -5 }); // no supplier, no category
    await tag(a1, 'Cottage');
    await tag(a1, 'towels');
    await tag(r1, 'Cottage');

    // Rows that must not count.
    await tx({ desc: 'SALARY', supplier: 'Employer', cat: 'Salary', amount: 1000, type: 'income' });
    await tx({ desc: 'Opening balance', cat: 'Opening balance', amount: 500, type: 'opening' });
    await tx({ desc: 'Old opening', cat: 'Начальный баланс', amount: -77, type: 'expense' }); // legacy opening row
    await tx({ desc: 'to savings', cat: 'Transfer', amount: -200, type: 'transfer' });
    await tx({ desc: 'AMAZON', supplier: 'Amazon', cat: 'Shopping', amount: -999, date: '2025-12-31' }); // before the period
    await tx({ desc: 'AMAZON', supplier: 'Amazon', cat: 'Shopping', amount: -999, date: '2027-01-01' }); // after the period
    await tx({ user: other, acc: otherAcc, desc: 'AMAZON', supplier: 'Amazon', cat: 'Shopping', amount: -999 });
    void a2;
  });

  afterAll(async () => { if (ctx) await ctx.close(); });

  test('by supplier: stored supplier wins, case does not split a supplier, foreign money converted', async () => {
    const b = await run({ by: 'supplier' });
    expect(b).toMatchObject({ by: 'supplier', type: 'expense', sort: 'total', dir: 'desc', currency: 'CAD', count: 6, total: 145, missingRates: [] });
    expect(b.period).toEqual({ start: '2026-01-01', end: '2026-12-31' });
    expect(b.rows.map((r) => [r.name, r.total, r.count, r.depth])).toEqual([
      ['Rogers', 60, 2, 0],
      ['Amazon', 50, 2, 0], // «Amazon» and «AMAZON» are one supplier, named as first seen
      ['Netflix', 30, 1, 0],
      ['Unknown', 5, 1, 0],
    ]);
    expect(b.rows.find((r) => r.name === 'Amazon').key).toBe('amazon');
  });

  test('percent of the total, one decimal; the rows add up to 100', async () => {
    const b = await run({ by: 'supplier' });
    expect(b.rows.map((r) => r.percent)).toEqual([41.4, 34.5, 20.7, 3.4]);
    expect(b.rows.reduce((s, r) => s + r.percent, 0)).toBeCloseTo(100, 0);
  });

  test('sorting: by total ascending, by name, by count (ties by bigger total first)', async () => {
    expect((await run({ by: 'supplier', dir: 'asc' })).rows.map((r) => r.name)).toEqual(['Unknown', 'Netflix', 'Amazon', 'Rogers']);
    expect((await run({ by: 'supplier', sort: 'name', dir: 'asc' })).rows.map((r) => r.name)).toEqual(['Amazon', 'Netflix', 'Rogers', 'Unknown']);
    expect((await run({ by: 'supplier', sort: 'name' })).rows.map((r) => r.name)).toEqual(['Unknown', 'Rogers', 'Netflix', 'Amazon']);
    expect((await run({ by: 'supplier', sort: 'count' })).rows.map((r) => r.name)).toEqual(['Rogers', 'Amazon', 'Netflix', 'Unknown']);
    expect((await run({ by: 'supplier', sort: 'count', dir: 'asc' })).rows.map((r) => r.name)).toEqual(['Netflix', 'Unknown', 'Rogers', 'Amazon']);
  });

  test('unknown options fall back to the defaults', async () => {
    const b = await run({ by: 'merchant', type: 'refund', sort: 'random', dir: 'sideways' });
    expect(b).toMatchObject({ by: 'supplier', type: 'expense', sort: 'total', dir: 'desc' });
    expect(b.rows[0].name).toBe('Rogers');
  });

  test('by category: a tree, every level with its own total, case-insensitive, missing category named', async () => {
    const b = await run({ by: 'category' });
    expect(b.rows.map((r) => [r.depth, r.name, r.total, r.count, r.hasChildren])).toEqual([
      [0, 'Bills', 90, 3, true],
      [1, 'Streaming', 30, 1, false],
      [0, 'Shopping', 50, 2, true],
      [1, 'Household', 50, 2, true],
      [2, 'Towels', 40, 1, false],
      [0, 'Uncategorized', 5, 1, false],
    ]);
    const towels = b.rows.find((r) => r.name === 'Towels');
    expect(towels.path).toBe('Shopping › Household › Towels');
    expect(towels.key).toBe('shopping › household › towels');
  });

  test('by tag: a transaction with two tags counts in both; untagged stays last even ascending', async () => {
    const b = await run({ by: 'tag' });
    expect(b.rows.map((r) => [r.name, r.total, r.count, !!r.untagged])).toEqual([
      ['Cottage', 70, 2, false],
      ['towels', 40, 1, false],
      ['Untagged', 75, 4, true],
    ]);
    // The period total is still the sum of transactions, not of tag rows.
    expect(b.total).toBe(145);
    const asc = await run({ by: 'tag', dir: 'asc' });
    expect(asc.rows.map((r) => r.name)).toEqual(['towels', 'Cottage', 'Untagged']);
  });

  test('income is summed apart from spending', async () => {
    const b = await run({ by: 'supplier', type: 'income' });
    expect(b.total).toBe(1000);
    expect(b.rows).toEqual([expect.objectContaining({ name: 'Employer', total: 1000, count: 1, percent: 100 })]);
  });

  test('a period with nothing in it: empty rows, zero total, no division by zero', async () => {
    const b = await run({ by: 'category', start: '2030-01-01', end: '2030-12-31' });
    expect(b).toMatchObject({ total: 0, count: 0, rows: [] });
  });

  test('the period is inclusive on both ends', async () => {
    const jan1 = await run({ by: 'supplier', start: '2026-01-01', end: '2026-01-01' });
    expect(jan1.rows.map((r) => [r.name, r.total])).toEqual([['Amazon', 40]]);
    const dec31 = await run({ by: 'supplier', start: '2026-12-31', end: '2026-12-31' });
    expect(dec31.rows.map((r) => [r.name, r.total])).toEqual([['Rogers', 30]]);
  });
});
