// test/review-misc.test.js — misc hardening from the
// pre-merge review of feat/finman-wave3-1010.
const { makeApp } = require('./helpers/app');

const auth = (t) => ({ Authorization: `Bearer ${t}` });

describe('review: settings and routes', () => {
  let ctx, request;
  beforeAll(async () => { ctx = await makeApp(); request = ctx.request; });
  afterAll(async () => { if (ctx) await ctx.close(); });

  test('the first family is gone, DELETE /notifications/old is not taken for an id', async () => {
    expect((await request.post('/api/family').set(auth(ctx.token)).send({ name: 'Home' })).status).toBe(404);
    expect((await request.delete('/api/notifications/old').set(auth(ctx.token))).status).not.toBe(404);
  });

  test('base currency setting accepts snake_case and rejects junk', async () => {
    const r = await request.put('/api/currency/settings').set(auth(ctx.token)).send({ base_currency: 'eur' });
    expect(r.status).toBe(200);
    expect(r.body.settings.base_currency || r.body.settings.baseCurrency).toBe('EUR');
    const bad = await request.put('/api/currency/settings').set(auth(ctx.token)).send({ baseCurrency: '<x>' });
    expect(bad.status).toBe(400);
  });
});

describe('review: production secrets', () => {
  test('placeholder secrets from .env.example are refused in production', () => {
    const validateEnv = require('../lib/validateEnv');
    const env = {
      NODE_ENV: 'production',
      JWT_SECRET: 'change-me-32-byte-hex',
      SESSION_SECRET: 'a'.repeat(64),
      ENCRYPTION_KEY: 'b'.repeat(64),
    };
    expect(() => validateEnv(env)).toThrow(/JWT_SECRET/);
    expect(validateEnv({ ...env, JWT_SECRET: 'c'.repeat(64) }).ok).toBe(true);
  });
});
