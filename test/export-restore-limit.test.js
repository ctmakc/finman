// test/export-restore-limit.test.js — POST /api/export/restore accepts backups up to
// 25 MB, as its router says. Before the fix the global 10 MB JSON parser in server.js
// ran first and refused any backup between 10 and 25 MB; and middleware/error.js turned
// the parser's entity.too.large into a 500 instead of 413.

const { makeApp } = require('./helpers/app');

const AUTH = (token) => ({ Authorization: `Bearer ${token}` });

describe('POST /api/export/restore body limit', () => {
  let ctx;
  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { if (ctx) await ctx.close(); });

  test('a 12 MB backup reaches the restore handler (no 413)', async () => {
    const body = JSON.stringify({ version: 1, accounts: [], transactions: [], pad: 'x'.repeat(12 * 1024 * 1024) });
    const res = await ctx.request.post('/api/export/restore').set(AUTH(ctx.token))
      .set('Content-Type', 'application/json').send(body);
    expect(res.status).toBeLessThan(413); // before the fix: entity.too.large -> 500
  });

  test('a 30 MB body is still refused', async () => {
    const body = JSON.stringify({ version: 1, pad: 'x'.repeat(30 * 1024 * 1024) });
    const res = await ctx.request.post('/api/export/restore').set(AUTH(ctx.token))
      .set('Content-Type', 'application/json').send(body);
    expect(res.status).toBe(413);
  });

  test('other JSON routes keep the 10 MB limit', async () => {
    const body = JSON.stringify({ pad: 'x'.repeat(12 * 1024 * 1024) });
    const res = await ctx.request.post('/api/transactions').set(AUTH(ctx.token))
      .set('Content-Type', 'application/json').send(body);
    expect(res.status).toBe(413);
  });
});
