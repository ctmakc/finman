// test/vault-actions-demo.test.js — 05.12, user 94 (encrypted account) still saw the demo set.
// 1) removeDemo keeps rows the person put into a demo account (import, manual entry, recurring),
//    moving them to a new own account; subscriptions on a demo account lose only the link.
// 2) The server queues «remove_demo» for a vault account: /api/vault/meta hands it out,
//    POST /api/vault/actions/:id/done closes it with counters only.
const { makeApp } = require('./helpers/app');

const AUTH = (t) => ({ Authorization: `Bearer ${t}` });

describe('demo removal keeps own rows; vault jobs', () => {
  let ctx;
  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });

  test('own rows inside a demo account survive «Remove demo data»', async () => {
    const { run, get, query } = require('../db/database');
    const r = await ctx.request.post('/api/onboarding/demo').set(AUTH(ctx.token)).send({ currency: 'CAD' });
    expect(r.status).toBe(201);
    const chq = await get(`SELECT id FROM accounts WHERE user_id = ? AND is_demo = 1 AND account_type = 'checking'`, [ctx.userId]);
    // The demo set was made yesterday; the person imported a statement into it today.
    await run(`UPDATE accounts SET created_at = datetime('now', '-1 day') WHERE user_id = ? AND is_demo = 1`, [ctx.userId]);
    await run(`UPDATE transactions SET created_at = datetime('now', '-1 day') WHERE user_id = ?`, [ctx.userId]);
    for (const [d, amt] of [['MY RENT 0512', -1500], ['MY SALARY 0512', 4200]]) {
      await run(`INSERT INTO transactions (account_id, user_id, date, description, amount, type) VALUES (?, ?, '2026-12-03', ?, ?, ?)`,
        [chq.id, ctx.userId, d, amt, amt < 0 ? 'expense' : 'income']);
    }
    await run(`INSERT INTO subscriptions (user_id, name, amount, start_date, account_id) VALUES (?, 'My gym', 30, '2026-12-01', ?)`, [ctx.userId, chq.id]);
    const own = await run(`INSERT INTO accounts (user_id, name, currency, balance) VALUES (?, 'My bank', 'CAD', 0)`, [ctx.userId]);
    await run(`INSERT INTO transactions (account_id, user_id, date, description, amount, type) VALUES (?, ?, '2026-12-04', 'MY COFFEE', -5, 'expense')`, [own.id, ctx.userId]);

    const del = await ctx.request.delete('/api/onboarding/demo').set(AUTH(ctx.token));
    expect(del.body.data).toMatchObject({ removed: true, accounts: 2, kept: 3 });

    const demo = await get('SELECT COUNT(*) AS c FROM accounts WHERE user_id = ? AND is_demo = 1', [ctx.userId]);
    expect(demo.c).toBe(0);
    const rows = await query('SELECT description FROM transactions WHERE user_id = ? ORDER BY description', [ctx.userId]);
    expect(rows.map((x) => x.description)).toEqual(['MY COFFEE', 'MY RENT 0512', 'MY SALARY 0512']);
    const moved = await get(`SELECT name, balance, is_demo FROM accounts WHERE user_id = ? AND name LIKE 'My entries%'`, [ctx.userId]);
    expect(moved).toMatchObject({ name: 'My entries · Everyday chequing', balance: 2700, is_demo: 0 });
    const sub = await get(`SELECT account_id FROM subscriptions WHERE user_id = ? AND name = 'My gym'`, [ctx.userId]);
    expect(sub.account_id).not.toBeNull();
    const st = await ctx.request.get('/api/onboarding/state').set(AUTH(ctx.token));
    expect(st.body.data).toMatchObject({ demo: false, demoAccounts: 0, demoTransactions: 0, ownTransactions: 3 });
  });

  test('a demo set without own rows goes entirely (no extra account)', async () => {
    const { get } = require('../db/database');
    const before = await get('SELECT COUNT(*) AS c FROM accounts WHERE user_id = ?', [ctx.userId]);
    await ctx.request.post('/api/onboarding/demo').set(AUTH(ctx.token)).send({});
    const del = await ctx.request.delete('/api/onboarding/demo').set(AUTH(ctx.token));
    expect(del.body.data).toMatchObject({ removed: true, accounts: 2, kept: 0 });
    const after = await get('SELECT COUNT(*) AS c FROM accounts WHERE user_id = ?', [ctx.userId]);
    expect(after.c).toBe(before.c);
  });

  test('queued remove_demo shows in /api/vault/meta and closes once with counters only', async () => {
    const { run, get } = require('../db/database');
    const q = await run(`INSERT INTO vault_actions (user_id, action, note) VALUES (?, 'remove_demo', 'test')`, [ctx.userId]);
    await run(`INSERT INTO vault_actions (user_id, action) VALUES (?, 'drop_everything')`, [ctx.userId]);
    const m = await ctx.request.get('/api/vault/meta').set(AUTH(ctx.token));
    expect(m.status).toBe(200);
    expect(m.body.actions).toEqual([{ id: q.id, action: 'remove_demo' }]);
    const done = await ctx.request.post(`/api/vault/actions/${q.id}/done`).set(AUTH(ctx.token))
      .send({ result: { demoAccountsBefore: 2, demoRowsBefore: 181, ownRowsAfter: 64, secret: 'MY RENT', nested: { a: 1 } } });
    expect(done.status).toBe(200);
    const row = await get('SELECT done_at, result FROM vault_actions WHERE id = ?', [q.id]);
    expect(row.done_at).toBeTruthy();
    expect(JSON.parse(row.result)).toEqual({ demoAccountsBefore: 2, demoRowsBefore: 181, ownRowsAfter: 64 });
    const again = await ctx.request.post(`/api/vault/actions/${q.id}/done`).set(AUTH(ctx.token)).send({});
    expect(again.status).toBe(404);
    const m2 = await ctx.request.get('/api/vault/meta').set(AUTH(ctx.token));
    expect(m2.body.actions).toEqual([]);
  });
});
