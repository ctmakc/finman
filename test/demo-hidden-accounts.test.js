// test/demo-hidden-accounts.test.js — 05.12 bug report from /settings (1464x751):
// «I am still seeing demo data and no way to remove it». The person deleted the two
// demo accounts on the Accounts page (soft delete: is_active = 0, rows stay), then pressed
// «Open the full example» again. loadDemo returned the hidden accounts, the 180+ demo rows
// stayed on screen, but /state said demo:false — no strip, no menu item, Settings said
// «There is no demo data». These tests pin the fix.
const { makeApp } = require('./helpers/app');

const AUTH = (t) => ({ Authorization: `Bearer ${t}` });

describe('demo accounts deleted on the Accounts page', () => {
  let ctx;
  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });

  async function hideDemoAccountsTheOldWay() {
    // What prod did before the fix for DELETE /api/accounts/:id on a demo account.
    const { run } = require('../db/database');
    await run('UPDATE accounts SET is_active = 0 WHERE user_id = ? AND is_demo = 1', [ctx.userId]);
  }

  test('hidden demo accounts with rows still count as demo in /state', async () => {
    const r = await ctx.request.post('/api/onboarding/demo').set(AUTH(ctx.token)).send({ currency: 'CAD' });
    expect(r.status).toBe(201);
    await hideDemoAccountsTheOldWay();
    const st = await ctx.request.get('/api/onboarding/state').set(AUTH(ctx.token));
    expect(st.body.data.demo).toBe(true);
    expect(st.body.data.demoTransactions).toBeGreaterThan(100);
    expect(st.body.data.ownTransactions).toBe(0);
    expect(st.body.data.firstRun).toBe(false);
  });

  test('loading the example again brings the hidden demo accounts back', async () => {
    const r = await ctx.request.post('/api/onboarding/demo').set(AUTH(ctx.token)).send({});
    expect(r.body.data.created).toBe(false);
    const { get } = require('../db/database');
    const hidden = await get('SELECT COUNT(*) AS c FROM accounts WHERE user_id = ? AND is_demo = 1 AND is_active = 0', [ctx.userId]);
    expect(hidden.c).toBe(0);
    const st = await ctx.request.get('/api/onboarding/state').set(AUTH(ctx.token));
    expect(st.body.data).toMatchObject({ demo: true, demoAccounts: 2 });
  });

  test('DELETE /demo removes hidden demo accounts and their rows; own import stays', async () => {
    const { run, get } = require('../db/database');
    await hideDemoAccountsTheOldWay();
    const own = await run(`INSERT INTO accounts (user_id, name, currency, balance) VALUES (?, 'Imported', 'CAD', 10)`, [ctx.userId]);
    await run(`INSERT INTO transactions (account_id, user_id, date, description, amount, type) VALUES (?, ?, '2026-12-01', 'GROCERY', -40, 'expense')`, [own.id, ctx.userId]);
    const r = await ctx.request.delete('/api/onboarding/demo').set(AUTH(ctx.token));
    expect(r.body.data).toMatchObject({ removed: true, accounts: 2 });
    const left = await get('SELECT COUNT(*) AS c FROM transactions WHERE user_id = ?', [ctx.userId]);
    expect(left.c).toBe(1);
    const st = await ctx.request.get('/api/onboarding/state').set(AUTH(ctx.token));
    expect(st.body.data).toMatchObject({ demo: false, demoAccounts: 0, demoTransactions: 0, ownTransactions: 1 });
  });

  test('deleting one demo account on the Accounts page takes its rows with it', async () => {
    const { get } = require('../db/database');
    await ctx.request.post('/api/onboarding/demo').set(AUTH(ctx.token)).send({});
    const acc = await get(`SELECT id FROM accounts WHERE user_id = ? AND is_demo = 1 AND account_type = 'credit'`, [ctx.userId]);
    const before = await get('SELECT COUNT(*) AS c FROM transactions WHERE account_id = ?', [acc.id]);
    expect(before.c).toBeGreaterThan(0);
    const d = await ctx.request.delete(`/api/accounts/${acc.id}`).set(AUTH(ctx.token));
    expect(d.status).toBe(200);
    const rows = await get('SELECT COUNT(*) AS c FROM transactions WHERE account_id = ?', [acc.id]);
    expect(rows.c).toBe(0);
    const gone = await get('SELECT COUNT(*) AS c FROM accounts WHERE id = ?', [acc.id]);
    expect(gone.c).toBe(0);
    // The other demo account is still there, so the strip still offers «Remove demo data».
    const st = await ctx.request.get('/api/onboarding/state').set(AUTH(ctx.token));
    expect(st.body.data).toMatchObject({ demo: true, demoAccounts: 1 });
  });
});
