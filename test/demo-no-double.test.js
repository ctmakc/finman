// test/demo-no-double.test.js — weekly 07.12, user 94: a statement went into the demo account
// (the import wizard picked the first account in the list), the same file was imported again
// into an own account, and «Remove demo data» moved the first copy to «My entries»: 64 rows
// came back as 128. Lines already present in an own account now go with the demo.
const { makeApp } = require('./helpers/app');

const AUTH = (t) => ({ Authorization: `Bearer ${t}` });

describe('demo removal does not double a statement imported twice', () => {
  let ctx;
  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });

  test('copies of own lines stay behind, a line only in the demo account survives', async () => {
    const { run, get, query } = require('../db/database');
    const r = await ctx.request.post('/api/onboarding/demo').set(AUTH(ctx.token)).send({ currency: 'CAD' });
    expect(r.status).toBe(201);
    const chq = await get(`SELECT id FROM accounts WHERE user_id = ? AND is_demo = 1 AND account_type = 'checking'`, [ctx.userId]);
    await run(`UPDATE accounts SET created_at = datetime('now', '-1 day') WHERE user_id = ? AND is_demo = 1`, [ctx.userId]);
    await run(`UPDATE transactions SET created_at = datetime('now', '-1 day') WHERE user_id = ?`, [ctx.userId]);

    // The statement, twice the same coffee on one day (two real purchases), plus rent.
    const statement = [['2026-12-01', 'TIM HORTONS #12', -4.5], ['2026-12-01', 'TIM HORTONS #12', -4.5], ['2026-12-02', 'RENT DEC', -1500]];
    const ins = (acc, [d, desc, amt]) => run(
      `INSERT INTO transactions (account_id, user_id, date, description, amount, type) VALUES (?, ?, ?, ?, ?, 'expense')`,
      [acc, ctx.userId, d, desc, amt]);
    for (const line of statement) await ins(chq.id, line);          // first import → demo account
    await ins(chq.id, ['2026-12-03', 'Hand entry', -20]);          // typed by hand into the demo account
    const own = await run(`INSERT INTO accounts (user_id, name, currency, balance) VALUES (?, 'RBC', 'CAD', 0)`, [ctx.userId]);
    // Second import into the own account: description differs only in case and spaces.
    for (const [d, desc, amt] of statement) await ins(own.id, [d, desc.toLowerCase().replace(' ', '  '), amt]);

    const del = await ctx.request.delete('/api/onboarding/demo').set(AUTH(ctx.token));
    expect(del.body.data).toMatchObject({ removed: true, accounts: 2, kept: 1 });

    const rows = await query('SELECT a.name, t.description FROM transactions t JOIN accounts a ON a.id = t.account_id WHERE t.user_id = ? ORDER BY t.id', [ctx.userId]);
    expect(rows.filter((x) => x.name === 'RBC')).toHaveLength(3);
    expect(rows.filter((x) => x.name !== 'RBC').map((x) => x.description)).toEqual(['Hand entry']);
    const st = await ctx.request.get('/api/onboarding/state').set(AUTH(ctx.token));
    expect(st.body.data).toMatchObject({ demo: false, ownTransactions: 4 });
  });

  test('one copy in the own account covers one demo copy only', async () => {
    const { run, get, query } = require('../db/database');
    await ctx.request.post('/api/onboarding/demo').set(AUTH(ctx.token)).send({});
    const chq = await get(`SELECT id FROM accounts WHERE user_id = ? AND is_demo = 1 AND account_type = 'checking'`, [ctx.userId]);
    await run(`UPDATE accounts SET created_at = datetime('now', '-1 day') WHERE id = ?`, [chq.id]);
    await run(`UPDATE transactions SET created_at = datetime('now', '-1 day') WHERE account_id = ?`, [chq.id]);
    const before = (await query('SELECT COUNT(*) AS c FROM transactions t JOIN accounts a ON a.id = t.account_id WHERE t.user_id = ? AND a.is_demo = 0', [ctx.userId]))[0].c;
    for (let i = 0; i < 2; i += 1) {
      await run(`INSERT INTO transactions (account_id, user_id, date, description, amount, type) VALUES (?, ?, '2026-12-02', 'RENT DEC', -1500, 'expense')`, [chq.id, ctx.userId]);
    }
    const del = await ctx.request.delete('/api/onboarding/demo').set(AUTH(ctx.token));
    // RBC has one «RENT DEC» from the first test: one demo copy matches it, the second is new.
    expect(del.body.data).toMatchObject({ removed: true, kept: 1 });
    const after = (await query('SELECT COUNT(*) AS c FROM transactions t JOIN accounts a ON a.id = t.account_id WHERE t.user_id = ? AND a.is_demo = 0', [ctx.userId]))[0].c;
    expect(after).toBe(before + 1);
  });
});
