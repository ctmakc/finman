/** @jest-environment node */
// test/csv-reimport.test.js — the same CSV uploaded twice on the Transactions page
// (POST /api/transactions/import) must not double the rows or the balance, while two real
// identical operations inside one file must both be kept (25.12, finding 4).
//
// The route runs in two places: on the server and, for people with a vault, inside the browser
// engine built from the same code. Both are checked here.
'use strict';

const path = require('path');
const { makeApp } = require('./helpers/app');

const ROOT = path.join(__dirname, '..');
const START = 1000;
// Two identical coffees on one day are two payments: 5 rows, −6.50 −6.50 −42.10 +2450 −15 = +2379.90
const FILE = [
  'Date,Description,Amount',
  '2026-10-01,COFFEE SHOP,-6.50',
  '2026-10-01,COFFEE SHOP,-6.50',
  '2026-10-02,GROCERY MART,-42.10',
  '2026-10-03,PAYROLL,2450.00',
  '2026-10-04,"PHARMACY, QUEEN ST",-15.00',
  '',
].join('\n');
const AFTER = 3379.9;

function suite(name, open) {
  describe(name, () => {
    let api;
    beforeAll(async () => { api = await open(); });
    afterAll(() => api.close());

    async function upload(accountId, text, bankType = 'generic') {
      const r = await api.upload(accountId, text, bankType);
      expect(r.status).toBe(200);
      return r.body;
    }
    async function state(accountId) {
      const rows = await api.rows(accountId);
      return { n: rows.length, coffees: rows.filter((r) => r.description === 'COFFEE SHOP').length, balance: await api.balance(accountId) };
    }

    test('two identical operations inside one file are both kept', async () => {
      const id = await api.account('Twins', START);
      const out = await upload(id, FILE);
      expect(out).toMatchObject({ success: true, count: 5 });
      expect(out.transactions).toHaveLength(5);
      expect(out.transactions.every((t) => t.id > 0)).toBe(true);
      expect(await state(id)).toEqual({ n: 5, coffees: 2, balance: AFTER });
    });

    test('the same file again adds no rows and leaves the balance alone', async () => {
      const id = await api.account('Twice', START);
      await upload(id, FILE);
      const again = await upload(id, FILE);
      expect(await state(id)).toEqual({ n: 5, coffees: 2, balance: AFTER });
      expect(again).toMatchObject({ success: true, count: 0, skipped: 5, transactions: [] });
    });

    test('a longer export adds only what is new, including one more identical coffee', async () => {
      const id = await api.account('Overlap', START);
      await upload(id, FILE);
      const longer = `${FILE}2026-10-01,COFFEE SHOP,-6.50\n2026-10-05,BOOKSHOP,-20.00\n`;
      const out = await upload(id, longer);
      expect(await state(id)).toEqual({ n: 7, coffees: 3, balance: 3353.4 });
      expect(out).toMatchObject({ count: 2, skipped: 5 });
    });

    // With a running balance: bought, refunded, bought again leaves the same balance twice.
    const B = 'Date,Description,Amount,Balance\n';
    const bought = '2026-10-01,COFFEE SHOP,-6.50,993.50\n';
    const refund = '2026-10-01,COFFEE SHOP REFUND,6.50,1000.00\n';
    const tea = '2026-10-02,TEA ROOM,-3.00,990.50\n';
    test.each([
      ['oldest first', B + bought + refund + bought + tea],
      ['newest first', B + tea + bought + refund + bought],
    ])('a purchase repeated after its refund is kept, %s', async (_, text) => {
      const id = await api.account('Refund', START);
      await upload(id, text);
      expect(await state(id)).toEqual({ n: 4, coffees: 2, balance: 990.5 });
      await upload(id, text);
      expect(await state(id)).toEqual({ n: 4, coffees: 2, balance: 990.5 });
    });

    test.each([
      ['one line twice in a row', B + bought + bought + tea],
      ['two exports glued together, oldest first', B + bought + tea + bought + tea],
      ['two exports glued together, newest first', B + tea + bought + tea + bought],
    ])('a line written twice with the same running balance is one payment: %s', async (_, text) => {
      const id = await api.account('Glued', START);
      await upload(id, text);
      expect(await state(id)).toEqual({ n: 2, coffees: 1, balance: 990.5 });
    });

    test('the same file into another account is imported there', async () => {
      const a = await api.account('First', START);
      const b = await api.account('Second', START);
      await upload(a, FILE);
      expect(await upload(b, FILE)).toMatchObject({ count: 5 });
      expect(await state(b)).toEqual({ n: 5, coffees: 2, balance: AFTER });
    });

    test('two uploads at the same moment are one import', async () => {
      const id = await api.account('Parallel', START);
      const out = await Promise.all([upload(id, FILE), upload(id, FILE)]);
      expect(await state(id)).toEqual({ n: 5, coffees: 2, balance: AFTER });
      expect(out.map((o) => o.count).sort()).toEqual([0, 5]);
    });

    test('our own export format sent twice (POST /api/export/transactions/csv) is one import', async () => {
      const id = await api.account('Own export', START);
      const body = 'Date,Description,Category,Amount,Type\n2026-10-01,Coffee,Food,-6.50,Expense\n2026-10-01,Coffee,Food,-6.50,Expense\n2026-10-03,,Other,100,Income\n';
      const first = await api.ownCsv(id, body);
      const again = await api.ownCsv(id, body);
      expect((await api.rows(id)).length).toBe(3);
      expect(await api.balance(id)).toBe(1087);
      expect(first.body).toMatchObject({ imported: 3, skipped: 0 });
      expect(again.body).toMatchObject({ imported: 0, skipped: 3 });
    });
  });
}

suite('server route', async () => {
  const ctx = await makeApp();
  const h = { Authorization: `Bearer ${ctx.token}` };
  const { query, get } = require('../db/database');
  return {
    account: async (name, balance) => (await ctx.request.post('/api/accounts').set(h).send({ name, currency: 'CAD', balance })).body.id,
    upload: (accountId, text, bankType) => ctx.request.post('/api/transactions/import').set(h)
      .field('accountId', String(accountId)).field('bankType', bankType).attach('file', Buffer.from(text), { filename: 'bank.csv', contentType: 'text/csv' }),
    ownCsv: (accountId, text) => ctx.request.post(`/api/export/transactions/csv?accountId=${accountId}`).set(h).set('Content-Type', 'text/csv').send(text),
    rows: (id) => query("SELECT * FROM transactions WHERE account_id = ? AND type <> 'opening'", [id]),
    balance: async (id) => (await get('SELECT balance FROM accounts WHERE id = ?', [id])).balance,
    close: () => ctx.close(),
  };
});

suite('vault engine (what the browser runs)', async () => {
  const FE = require(path.join(ROOT, 'engine', 'dist', 'engine.node.cjs'));
  const SQL = await require('sql.js')();
  const eng = await FE.open({ SQL, bytes: null, user: { id: 42, email: 'vault-user@example.test', username: 'vaultuser', full_name: 'Vault User', timezone: 'America/Toronto', subscription_tier: 'free' } });
  const wrap = (r) => ({ status: r.status, body: typeof r.body === 'string' ? JSON.parse(r.body) : r.body });
  const json = { 'content-type': 'application/json' };
  return {
    account: async (name, balance) => wrap(await eng.handle({ method: 'POST', url: '/api/accounts', headers: json, body: JSON.stringify({ name, currency: 'CAD', balance }) })).body.id,
    upload: async (accountId, text, bankType) => wrap(await eng.handle({
      method: 'POST', url: '/api/transactions/import', headers: {}, body: { accountId: String(accountId), bankType },
      files: [{ fieldname: 'file', originalname: 'bank.csv', mimetype: 'text/csv', buffer: new TextEncoder().encode(text) }],
    })),
    ownCsv: async (accountId, text) => wrap(await eng.handle({ method: 'POST', url: `/api/export/transactions/csv?accountId=${accountId}`, headers: { 'content-type': 'text/csv' }, body: text })),
    rows: async (id) => eng.query("SELECT * FROM transactions WHERE account_id = ? AND type <> 'opening'", [id]),
    balance: async (id) => eng.query('SELECT balance FROM accounts WHERE id = ?', [id])[0].balance,
    close: () => eng.close(),
  };
});
