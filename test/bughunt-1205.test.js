// Regression tests for the code review of 05.12 (branch credits/repo-bughunt-1205-0343).
// Offline: temp SQLite per makeApp(), the bank HTTP call is replaced by a stub.
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { makeApp } = require('./helpers/app');

function dbRun(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) { if (err) reject(err); else resolve({ id: this.lastID, changes: this.changes }); });
  });
}
function dbGet(db, sql, params = []) {
  return new Promise((resolve, reject) => db.get(sql, params, (e, r) => (e ? reject(e) : resolve(r))));
}
async function makeUser(ctx, username) {
  const jwt = require('jsonwebtoken');
  const config = require('../config/config');
  const ins = await dbRun(ctx.db, 'INSERT INTO users (username,email,password,full_name) VALUES (?,?,?,?)',
    [username, `${username}@example.com`, 'x', username]);
  return { id: ins.id, token: jwt.sign({ id: ins.id, tv: 0 }, config.jwtSecret, { expiresIn: '1h' }) };
}
const auth = (t) => ({ Authorization: `Bearer ${t}` });
const addAccount = async (ctx, userId, name, balance = 0) => (await dbRun(ctx.db,
  'INSERT INTO accounts (user_id,name,currency,balance,account_type,is_active) VALUES (?,?,?,?,?,1)',
  [userId, name, 'CAD', balance, 'checking'])).id;

describe('bughunt 05.12', () => {
  let ctx;
  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { if (ctx) await ctx.close(); });

  test('unsubscribe with a 32-character non-ASCII token answers 400 instead of throwing', async () => {
    // 32 × "é" = 32 characters but 64 bytes: timingSafeEqual used to throw (unhandled rejection -> exit).
    const r = await ctx.request.get('/api/t/unsubscribe').query({ u: 1, t: 'é'.repeat(32) });
    expect(r.status).toBe(400);
    const p = await ctx.request.post('/api/t/unsubscribe?u=1&t=' + encodeURIComponent('é'.repeat(32)));
    expect(p.status).toBe(400);
  });

  test('notifications unread-count and delete-old answer 200 (methods used to be missing)', async () => {
    const c = await ctx.request.get('/api/notifications/unread-count').set(auth(ctx.token));
    expect(c.status).toBe(200);
    const d = await ctx.request.delete('/api/notifications/old').set(auth(ctx.token));
    expect(d.status).toBe(200);
  });

  test('recurring payment: snake_case account_id of another user is rejected even next to an own accountId', async () => {
    const bob = await makeUser(ctx, 'bob-rec');
    const own = await addAccount(ctx, ctx.userId, 'Own');
    const foreign = await addAccount(ctx, bob.id, 'Bob secret');
    const created = await ctx.request.post('/api/recurring').set(auth(ctx.token))
      .send({ accountId: own, name: 'Rent', amount: 100, startDate: '2026-10-01' });
    expect(created.status).toBe(201);
    const id = created.body.payment.id;
    const r = await ctx.request.put(`/api/recurring/${id}`).set(auth(ctx.token)).send({ accountId: own, account_id: foreign });
    expect(r.status).toBe(404);
    const row = await dbGet(ctx.db, 'SELECT account_id FROM recurring_payments WHERE id = ?', [id]);
    expect(row.account_id).toBe(own);
  });

  test('two parallel deletes of one transaction reverse the balance once', async () => {
    const acc = await addAccount(ctx, ctx.userId, 'Del', 1000);
    const Transaction = require('../models/transaction');
    const tx = await ctx.request.post('/api/transactions').set(auth(ctx.token))
      .send({ accountId: acc, amount: 50, type: 'expense', description: 'coffee', category: 'Food', date: '2026-11-01' });
    expect([200, 201]).toContain(tx.status);
    const before = (await dbGet(ctx.db, 'SELECT balance FROM accounts WHERE id = ?', [acc])).balance;
    const txId = (await dbGet(ctx.db, 'SELECT id FROM transactions WHERE account_id = ? AND description = ?', [acc, 'coffee'])).id;
    await Promise.allSettled([Transaction.delete(txId, ctx.userId), Transaction.delete(txId, ctx.userId)]);
    const after = (await dbGet(ctx.db, 'SELECT balance FROM accounts WHERE id = ?', [acc])).balance;
    expect(after).toBeCloseTo(before + 50, 2);
  });

  test('NBU rates: a non-JSON reply rejects inside the method instead of crashing the process', async () => {
    const https = require('https');
    const spy = jest.spyOn(https, 'get').mockImplementation((url, cb) => {
      const res = new EventEmitter();
      const req = new EventEmitter();
      setImmediate(() => { cb(res); res.emit('data', '<html>maintenance</html>'); res.emit('end'); });
      return req;
    });
    const uncaught = [];
    const onUncaught = (e) => uncaught.push(e);
    process.on('uncaughtException', onUncaught);
    try {
      const Currency = require('../models/currency');
      const out = await Promise.race([
        Currency.fetchRatesFromNBU(),
        new Promise((r) => setTimeout(() => r('timeout'), 2000)),
      ]);
      expect(out).toEqual(expect.objectContaining({ success: false }));
      expect(uncaught).toHaveLength(0);
    } finally {
      process.off('uncaughtException', onUncaught);
      spy.mockRestore();
    }
  });

  test('OAuth: two parallel exchanges of one authorization code issue tokens only once', async () => {
    const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';
    const reg = await ctx.request.post('/oauth/register').send({ client_name: 'Claude', redirect_uris: [REDIRECT] });
    expect(reg.status).toBe(201);
    const verifier = crypto.randomBytes(32).toString('base64url');
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    const params = { response_type: 'code', client_id: reg.body.client_id, redirect_uri: REDIRECT, code_challenge: challenge,
      code_challenge_method: 'S256', state: 's', scope: 'finman', resource: 'https://app.finman.money/mcp' };
    const d = await ctx.request.post('/api/oauth/authorize/decision').set(auth(ctx.token)).send({ params, approve: true });
    expect(d.status).toBe(200);
    const code = new URL(d.body.redirect).searchParams.get('code');
    const body = { grant_type: 'authorization_code', code, redirect_uri: REDIRECT, client_id: reg.body.client_id, code_verifier: verifier };
    const [a, b] = await Promise.all([
      ctx.request.post('/oauth/token').type('form').send(body),
      ctx.request.post('/oauth/token').type('form').send(body),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 400]);
  });
});
