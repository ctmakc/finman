// test/tx-put-amount.test.js — PUT /api/transactions/:id with an amount that is not a
// number (null, "", "abc") must answer 400 and leave the row and the balance alone.
// Before the fix such an amount became 0 and the balance moved by the old amount.

const { makeApp } = require('./helpers/app');

const AUTH = (token) => ({ Authorization: `Bearer ${token}` });
const idOf = (body) => (body.data || body).id || (body.account && body.account.id) || (body.transaction && body.transaction.id);

describe('PUT /api/transactions/:id: amount must be a number', () => {
  let ctx; let accountId; let txId;
  beforeAll(async () => {
    ctx = await makeApp();
    const a = await ctx.request.post('/api/accounts').set(AUTH(ctx.token))
      .send({ name: 'Main', type: 'checking', currency: 'UAH', balance: 1000 });
    accountId = idOf(a.body);
    const t = await ctx.request.post('/api/transactions').set(AUTH(ctx.token))
      .send({ accountId, account_id: accountId, date: '2026-12-01', description: 'Coffee', category: 'Food', amount: 50, type: 'expense' });
    expect(t.status).toBeLessThan(300);
    txId = idOf(t.body);
  });
  afterAll(async () => { if (ctx) await ctx.close(); });

  const balance = async () => {
    const r = await ctx.request.get(`/api/accounts/${accountId}`).set(AUTH(ctx.token));
    return Number((r.body.data || r.body).balance ?? (r.body.account && r.body.account.balance));
  };

  test.each([[null], [''], ['  '], ['abc'], [[]], [true]])('amount %p -> 400, balance unchanged', async (bad) => {
    const before = await balance();
    expect(before).toBe(950);
    const res = await ctx.request.put(`/api/transactions/${txId}`).set(AUTH(ctx.token)).send({ amount: bad });
    expect(res.status).toBe(400);
    expect(await balance()).toBe(before);
  });

  test('a numeric amount still updates the row and the balance', async () => {
    const res = await ctx.request.put(`/api/transactions/${txId}`).set(AUTH(ctx.token)).send({ amount: 70 });
    expect(res.status).toBe(200);
    expect(await balance()).toBe(930);
  });
});
