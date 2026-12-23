// test/csv-formula-everywhere.test.js — text that starts like a formula leaves Finman harmless
// in every CSV we hand out, and comes back unchanged through the ordinary statement import.
const { guardFormula, unguardFormula, csvText } = require('../lib/csvSafe');
const { makeApp } = require('./helpers/app');

test('guard and unguard are a round trip, plain numbers stay numbers', () => {
  for (const s of ['=1+1', '+cmd', '-10% off', '@SUM(A1)', '\tx']) {
    expect(guardFormula(s)).toBe(`'${s}`);
    expect(unguardFormula(guardFormula(s))).toBe(s);
  }
  for (const s of ['-12.50', '+7', 'Coffee', "'quoted'", '']) expect(guardFormula(s)).toBe(s);
  expect(unguardFormula("'quoted'")).toBe("'quoted'");
  expect(csvText('a "b", c')).toBe('"a ""b"", c"');
});

describe('over HTTP', () => {
  let ctx; let h; let acc;
  beforeAll(async () => {
    ctx = await makeApp();
    h = { Authorization: `Bearer ${ctx.token}` };
    acc = (await ctx.request.post('/api/accounts').set(h).send({ name: 'Main', currency: 'CAD', balance: 0 })).body;
    const r = await ctx.request.post('/api/transactions').set(h).send({
      accountId: (acc.account || acc).id, date: '2026-10-01', description: '=HYPERLINK("http://evil.example","x")', category: 'Food', amount: -12.5, type: 'expense', note: '@note',
    });
    expect(r.status).toBeLessThan(300);
  });
  afterAll(async () => ctx && ctx.close());

  test('/api/export/csv (everything) has no live formula cell and keeps negative amounts', async () => {
    const { text } = await ctx.request.get('/api/export/csv').set(h);
    expect(text).toContain("'=HYPERLINK(");
    expect(text).not.toMatch(/(^|,|\n|")=HYPERLINK/);
    expect(text).toContain(',-12.5,');
  });

  test('transactions export: description and note guarded', async () => {
    const { text } = await ctx.request.get('/api/export/transactions/csv').set(h);
    expect(text).toContain("\"'=HYPERLINK(");
    expect(text).toContain("\"'@note\"");
  });

  test('statement import takes the guard off again', () => {
    const svc = require('../services/csvImportService');
    const out = svc.previewCsv("Date,Description,Amount\n2026-10-02,\"'=cmd, x\",-4.50\n2026-10-03,Coffee,-3.00\n");
    expect(out.rows.map((r) => r.description)).toEqual(['=cmd, x', 'Coffee']);
  });
});
