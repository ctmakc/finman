// test/recurring-type.test.js — a recurring payment is income or expense only.
// Before the fix {type:'transfer'} was stored, and "Paid" created a one-legged transfer:
// the balance moved and the money vanished from income/expense stats.

const { makeApp } = require('./helpers/app');

const AUTH = (token) => ({ Authorization: `Bearer ${token}` });
const idOf = (body) => (body.data || body).id || (body.account && body.account.id) || (body.payment && body.payment.id);

describe('recurring payments: type must be income or expense', () => {
  let ctx; let accountId;
  beforeAll(async () => {
    ctx = await makeApp();
    const a = await ctx.request.post('/api/accounts').set(AUTH(ctx.token))
      .send({ name: 'Main', type: 'checking', currency: 'UAH', balance: 0 });
    accountId = idOf(a.body);
  });
  afterAll(async () => { if (ctx) await ctx.close(); });

  const base = () => ({ accountId, name: 'Rent', amount: 100, startDate: '2026-12-01', frequency: 'monthly' });

  test.each([['transfer'], ['opening'], ['bogus']])('POST with type %p -> 400', async (type) => {
    const res = await ctx.request.post('/api/recurring').set(AUTH(ctx.token)).send({ ...base(), type });
    expect(res.status).toBe(400);
  });

  test('PUT cannot switch an existing payment to transfer; income/expense still work', async () => {
    const ok = await ctx.request.post('/api/recurring').set(AUTH(ctx.token)).send({ ...base(), type: 'expense' });
    expect(ok.status).toBe(201);
    const id = idOf(ok.body);
    const bad = await ctx.request.put(`/api/recurring/${id}`).set(AUTH(ctx.token)).send({ type: 'transfer' });
    expect(bad.status).toBe(400);
    for (const type of ['', null]) {
      const empty = await ctx.request.put(`/api/recurring/${id}`).set(AUTH(ctx.token)).send({ type });
      expect(empty.status).toBe(400);
    }
    const good = await ctx.request.put(`/api/recurring/${id}`).set(AUTH(ctx.token)).send({ type: 'income' });
    expect(good.status).toBe(200);
  });
});
