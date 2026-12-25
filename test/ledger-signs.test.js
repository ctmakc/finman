// test/ledger-signs.test.js — Beancount export keeps the sign of transfer legs and
// opening balances: the sum of postings per Assets account equals the account balance.
// Before the fix every non-income row was written as a debit, so a 1000 opening balance
// came out as -1000 and the incoming leg of a transfer was negative too.

const { makeApp } = require('./helpers/app');

const AUTH = (token) => ({ Authorization: `Bearer ${token}` });

function assetSums(text) {
  const sums = {};
  for (const line of text.split('\n')) {
    const m = /^\s+(Assets:[A-Za-z0-9:-]+)\s+(-?\d+\.\d{2})\s+[A-Z]/.exec(line);
    if (m) sums[m[1]] = Math.round(((sums[m[1]] || 0) + parseFloat(m[2])) * 100) / 100;
  }
  return sums;
}

describe('ledger-export: signs of transfers and opening balances', () => {
  let ctx;
  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { if (ctx) await ctx.close(); });

  test('per-account postings sum to the stored balance', async () => {
    const a = await ctx.request.post('/api/accounts').set(AUTH(ctx.token))
      .send({ name: 'Main', type: 'checking', currency: 'UAH', balance: 1000 });
    expect(a.status).toBeLessThan(300);
    const b = await ctx.request.post('/api/accounts').set(AUTH(ctx.token))
      .send({ name: 'Spare', type: 'savings', currency: 'UAH', balance: 0 });
    expect(b.status).toBeLessThan(300);
    const idA = (a.body.data || a.body).id || (a.body.account && a.body.account.id);
    const idB = (b.body.data || b.body).id || (b.body.account && b.body.account.id);

    const tr = await ctx.request.post('/api/transactions/transfer').set(AUTH(ctx.token))
      .send({ fromAccountId: idA, toAccountId: idB, amount: 100, date: '2026-12-01', description: 'move' });
    expect(tr.status).toBeLessThan(300);

    const res = await ctx.request.get('/api/export/beancount').set(AUTH(ctx.token));
    expect(res.status).toBe(200);
    const sums = Object.values(assetSums(res.text)).sort((x, y) => x - y);
    // Main: +1000 opening - 100 out = 900; Spare: +100 in.
    expect(sums).toEqual([100, 900]);
    expect(res.text).not.toMatch(/Expenses:Transfer\s+200\.00/);
  });
});
