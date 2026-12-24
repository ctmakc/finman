/** @jest-environment node */
// Forgot password: one answer for every address, a one-use one-hour link whose key is stored only as
// a hash, an origin that never comes from the request, earlier sign-ins ended, and an encrypted
// vault that stays openable afterwards.
const crypto = require('crypto');
const C = require('../public/js/vault/crypto');
const { makeApp } = require('./helpers/app');

jest.mock('../services/emailService', () => ({
  sendEmail: jest.fn(async () => ({ sent: true, id: 'mock' })), isConfigured: () => true, getFrom: () => 'Finman <noreply@example.com>',
}));
jest.setTimeout(60000);

const FAST = { alg: 'argon2id', m: 19456, t: 2, p: 1, len: 32 };
let ctx, db, reset, mail;
const saved = { APP_URL: process.env.APP_URL, APP_PUBLIC_URL: process.env.APP_PUBLIC_URL };

beforeEach(async () => {
  process.env.APP_URL = 'https://app.finman.money/';
  ctx = await makeApp();
  db = require('../db/database');
  reset = require('../services/passwordReset');
  mail = require('../services/emailService').sendEmail;
  mail.mockClear();
});
afterEach(async () => {
  await reset.flush();
  await ctx.close();
  for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
});

const forgot = async (email, extra = {}, headers = {}) => {
  const r = await ctx.request.post('/api/auth/forgot-password').set(headers).send({ email, ...extra });
  await reset.flush();
  return r;
};
const letters = () => mail.mock.calls.map((c) => c[0]);
const keyOf = (msg) => (msg.text.match(/#reset=([0-9a-f]{64})/) || [])[1];
const change = (token, password, extra = {}) => ctx.request.post('/api/auth/reset-password').send({ token, password, ...extra });
const login = (username, password) => ctx.request.post('/api/auth/login').send({ username, password });
const me = (token) => ctx.request.get('/api/auth/me').set('Authorization', `Bearer ${token}`);
// The one-a-minute pause between letters is tested on its own; elsewhere step over it.
const skipPause = () => db.run(`UPDATE password_resets SET created_at = '2026-01-01T00:00:00.000Z' WHERE created_at > '2026-01-02'`);

async function register(email, password) {
  const salt = C.newSalt();
  const master = await C.deriveMaster(password, salt, FAST);
  const r = await ctx.request.post('/api/auth/register').send({ email, password: await C.authToken(master), kdf_salt: salt, kdf_params: JSON.stringify(FAST) });
  expect(r.status).toBe(200);
  await require('../services/emailVerify').flush();
  mail.mockClear();
  return { id: r.body.user.id, token: r.body.token, username: r.body.user.username, salt, master };
}

describe('asking for a link', () => {
  test('known, unknown and Google-only addresses get the same answer; only accounts get a letter', async () => {
    await db.run(`INSERT INTO users (username, email, password, google_id) VALUES ('goo', 'goo@example.com', 'x', 'g1')`);
    const known = await forgot('TEST@example.com');
    const unknown = await forgot('nobody@example.com');
    const google = await forgot('goo@example.com');
    for (const r of [known, unknown, google]) {
      expect(r.status).toBe(200);
      expect(r.body).toEqual(known.body);
    }
    expect(letters().map((m) => m.to)).toEqual(['test@example.com', 'goo@example.com']);
    expect(keyOf(letters()[0])).toBeTruthy();
    expect(letters()[1].text).toContain('Continue with Google');
    expect(letters()[1].text).not.toContain('reset=');
  });

  test('the answer does not wait for the letter: a mail failure changes nothing in it', async () => {
    mail.mockRejectedValueOnce(new Error('provider down'));
    const r = await forgot('test@example.com');
    expect(r.status).toBe(200);
    expect(r.body).toEqual((await forgot('nobody@example.com')).body);
  });

  test('not an address -> 400', async () => {
    for (const email of ['nope', '', null, { a: 1 }, ['test@example.com']]) expect((await forgot(email)).status).toBe(400);
    expect(mail).not.toHaveBeenCalled();
  });

  test('the origin comes from the settings, never from the request', async () => {
    const evil = { Host: 'evil.example', 'X-Forwarded-Host': 'evil.example', Origin: 'https://app.finman.money' };
    await forgot('test@example.com', {}, evil);
    delete process.env.APP_URL; delete process.env.APP_PUBLIC_URL;
    await skipPause();
    await forgot('test@example.com', {}, evil);
    expect(letters()).toHaveLength(2);
    for (const m of letters()) {
      expect(m.text).toContain('https://app.finman.money/reset-password#reset=');
      expect(m.text + m.html).not.toContain('evil');
    }
  });

  test('the letter is in the language of the screen', async () => {
    const seen = [];
    for (const lang of ['en', 'uk', 'ru', 'xx']) {
      await skipPause();
      await forgot('test@example.com', { lang });
      const m = letters().pop();
      seen.push(m.subject);
      expect(m.html).toContain(keyOf(m));
      expect(m.text).toContain(`&lang=${lang === 'xx' ? 'en' : lang}`);
    }
    expect(new Set(seen.slice(0, 3)).size).toBe(3);
    expect(seen[1]).toMatch(/Новий пароль/);
    expect(seen[2]).toMatch(/Новый пароль/);
    expect(seen[3]).toBe(seen[0]);
  });

  test('one letter a minute per account, five an hour', async () => {
    await forgot('test@example.com');
    await forgot('test@example.com');
    expect(mail).toHaveBeenCalledTimes(1);
    const at = (min) => new Date(Date.now() - min * 60000).toISOString();
    for (let i = 0; i < 4; i += 1) {
      await db.run('INSERT INTO password_resets (user_id, expires_at, created_at) VALUES (?, ?, ?)', [ctx.userId, at(0), at(10 + i)]);
    }
    await db.run('UPDATE password_resets SET created_at = ? WHERE token_hash IS NOT NULL', [at(5)]);
    await reset.requestReset({ email: 'test@example.com' });
    expect(mail).toHaveBeenCalledTimes(1);
  });

  test('the network limit answers 429 alike for any address and leaves sign-in alone', async () => {
    for (let i = 0; i < 5; i += 1) await forgot(`n${i}@example.com`);
    const a = await forgot('nobody@example.com');
    const b = await forgot('test@example.com');
    expect([a.status, b.status]).toEqual([429, 429]);
    expect(a.body).toEqual(b.body);
    expect(a.body.code).toBe('RESET_RATE_LIMIT');
    expect((await login('testuser', 'password123')).status).toBe(200);
  });

  test('a *.test address never leaves for a real mailbox', async () => {
    await db.run(`INSERT INTO users (username, email, password) VALUES ('q', 'q@finman.test', 'x')`);
    await forgot('q@finman.test');
    expect(mail).not.toHaveBeenCalled();
  });
});

describe('changing the password', () => {
  test('the database holds only the hash of the key', async () => {
    await forgot('test@example.com');
    const key = keyOf(letters()[0]);
    const rows = await db.query('SELECT * FROM password_resets');
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain(key);
    expect(rows[0].token_hash).toBe(crypto.createHash('sha256').update(key).digest('hex'));
    const ttl = new Date(rows[0].expires_at) - new Date(rows[0].created_at);
    expect(ttl).toBeLessThanOrEqual(60 * 60 * 1000 + 1000);
  });

  test('one use: password changed, earlier sign-ins ended, second opening refused', async () => {
    await forgot('test@example.com');
    const key = keyOf(letters()[0]);
    expect((await change(key, 'short')).body.code).toBe('WEAK_PASSWORD');
    expect((await change('f'.repeat(64), 'brand-new-pass')).body.code).toBe('RESET_LINK_INVALID');
    expect((await me(ctx.token)).status).toBe(200);

    expect((await change(key, 'brand-new-pass')).status).toBe(200);
    expect((await me(ctx.token)).status).toBe(401);
    expect((await login('testuser', 'password123')).status).toBe(401);
    expect((await login('testuser', 'brand-new-pass')).status).toBe(200);

    const again = await change(key, 'another-pass-1');
    expect([again.status, again.body.code]).toEqual([400, 'RESET_LINK_INVALID']);
    expect((await ctx.request.post('/api/auth/reset-password/check').send({ token: key })).status).toBe(400);
    expect((await login('testuser', 'brand-new-pass')).status).toBe(200);
  });

  test('of two simultaneous uses of one link exactly one wins', async () => {
    await forgot('test@example.com');
    const key = keyOf(letters()[0]);
    const r = await Promise.all([change(key, 'first-pass-111'), change(key, 'second-pass-222')]);
    expect(r.map((x) => x.status).sort()).toEqual([200, 400]);
  });

  test('expired, replaced and outdated links are refused', async () => {
    await forgot('test@example.com');
    const first = keyOf(letters()[0]);
    await skipPause();
    await forgot('test@example.com');
    const second = keyOf(letters()[1]);
    expect((await change(first, 'whatever-123')).status).toBe(400); // a newer link exists

    await db.run(`UPDATE password_resets SET expires_at = '2026-01-01T00:00:00.000Z' WHERE used_at IS NULL`);
    expect((await change(second, 'whatever-123')).status).toBe(400); // expired

    await skipPause();
    await forgot('test@example.com');
    const third = keyOf(letters()[2]);
    const put = (body) => ctx.request.put('/api/auth/me').set('Authorization', `Bearer ${ctx.token}`).send(body);
    expect((await put({ password: 'by-settings-1', currentPassword: 'password123' })).status).toBe(200);
    expect((await change(third, 'whatever-123')).status).toBe(400); // password changed in Settings
  });

  test('a link sent to the old address dies when the address changes', async () => {
    await forgot('test@example.com');
    const key = keyOf(letters()[0]);
    const r = await ctx.request.put('/api/auth/me').set('Authorization', `Bearer ${ctx.token}`).send({ email: 'new@example.com', currentPassword: 'password123' });
    expect(r.status).toBe(200);
    expect((await change(key, 'whatever-123')).status).toBe(400);
  });

  test('an account from before encryption moves to the derived scheme, as at sign-up', async () => {
    await forgot('test@example.com');
    const key = keyOf(letters()[0]);
    const info = (await ctx.request.post('/api/auth/reset-password/check').send({ token: key })).body;
    expect(info).toEqual({ salt: null, params: null, hasVault: false });
    const salt = C.newSalt();
    const auth = await C.authToken(await C.deriveMaster('brand-new-pass', salt, FAST));
    expect((await change(key, 'brand-new-pass', { kdf_salt: salt, kdf_params: JSON.stringify(FAST) })).body.code).toBe('BAD_AUTH_TOKEN');
    expect((await change(key, auth, { kdf_salt: salt, kdf_params: JSON.stringify({ ...FAST, m: 8 }) })).body.code).toBe('BAD_KDF');
    expect((await change(key, auth, { kdf_salt: salt, kdf_params: JSON.stringify(FAST) })).status).toBe(200);
    expect((await ctx.request.post('/api/auth/prelogin').send({ email: 'test@example.com' })).body).toEqual({ kdf: 'fm1', salt, params: FAST });
    expect((await login('testuser', auth)).status).toBe(200);
  });
});

test('an encrypted vault survives the reset and opens with the new password after the first unlock', async () => {
  const u = await register('v@example.com', 'old-password-1');
  const A = { Authorization: `Bearer ${u.token}` };
  const vk = C.newVaultKey();
  const rk = C.newRecoveryKey();
  const body = {
    blob_b64: C.b64(await C.encryptVault(vk, new Uint8Array(64), u.id)),
    wrapped_pw: await C.wrap(await C.kekFromMaster(u.master), vk, C.wrapAad(u.id, 'pw')),
    wrapped_rc: await C.wrap(await C.kekFromRecovery(rk.bytes), vk, C.wrapAad(u.id, 'rc')),
    kdf_salt: u.salt, kdf_params: JSON.stringify(FAST), auth_token: await C.authToken(u.master), counts: {},
  };
  expect((await ctx.request.post('/api/vault/setup').set(A).send(body)).status).toBe(200);

  await forgot('v@example.com');
  expect(letters()[0].text).toContain('recovery key');
  const key = keyOf(letters()[0]);
  const info = (await ctx.request.post('/api/auth/reset-password/check').send({ token: key })).body;
  expect(info).toEqual({ salt: u.salt, params: FAST, hasVault: true });

  // The raw password and a different salt are both refused: either would lock the vault for good.
  expect((await change(key, 'new-password-2')).body.code).toBe('BAD_AUTH_TOKEN');
  const master = await C.deriveMaster('new-password-2', u.salt, FAST);
  const auth = await C.authToken(master);
  expect((await change(key, auth, { kdf_salt: C.newSalt(), kdf_params: JSON.stringify(FAST) })).body.code).toBe('BAD_KDF');
  expect((await change(key, auth, { kdf_salt: info.salt, kdf_params: JSON.stringify(info.params) })).status).toBe(200);
  expect((await me(u.token)).status).toBe(401);

  const B = { Authorization: `Bearer ${(await login(u.username, auth)).body.token}` };
  const meta = (await ctx.request.get('/api/vault/meta').set(B)).body;
  expect([meta.wrapped_pw, meta.wrapped_rc, meta.salt]).toEqual([body.wrapped_pw, body.wrapped_rc, u.salt]);

  // What rewrapAfterReset does in the browser once the recovery key has opened the vault.
  const opened = await C.unwrap(await C.kekFromRecovery(C.parseRecoveryKey(rk.text)), meta.wrapped_rc, C.wrapAad(u.id, 'rc'));
  const wrapped = await C.wrap(await C.kekFromMaster(master), opened, C.wrapAad(u.id, 'pw'));
  const rew = await ctx.request.post('/api/vault/rewrap').set(B).send({ wrapped_pw: wrapped, auth_token: auth, current_auth_token: auth });
  expect(rew.body).toEqual({ ok: true });
  expect((await me(B.Authorization.slice(7))).status).toBe(200); // the same password: nobody is signed out
  const after = (await ctx.request.get('/api/vault/meta').set(B)).body;
  expect(Buffer.from(await C.unwrap(await C.kekFromMaster(master), after.wrapped_pw, C.wrapAad(u.id, 'pw')))).toEqual(Buffer.from(vk));
});

test('a reset disconnects AI apps: the old tokens of a script and of an MCP app answer 401', async () => {
  const u = await register('apps@example.com', 'Apps-Pass-1223!');
  const A = { Authorization: `Bearer ${u.token}` };
  const made = await ctx.request.post('/api/v1/tokens').set(A).send({ name: 'script' });
  const pat = made.body.data.token.token;
  const oauth = require('../services/mcp/oauth');
  const access = oauth.ACCESS_PREFIX + 'reset-test-token';
  await db.run(`INSERT INTO oauth_tokens (token_hash, kind, client_id, user_id, scope, tv, family, expires_at) VALUES (?, 'access', 'c', ?, '', 0, 'fam', ?)`,
    [crypto.createHash('sha256').update(access).digest('hex'), u.id, Math.floor(Date.now() / 1000) + 3600]);
  const rpc = (t) => ctx.request.post('/mcp').set('Authorization', `Bearer ${t}`).set('Accept', 'application/json, text/event-stream')
    .send({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  expect((await rpc(pat)).status).toBe(200);
  expect((await rpc(access)).status).toBe(200);

  await forgot('apps@example.com');
  const derived = await C.authToken(await C.deriveMaster('Another-Pass-1223!', u.salt, FAST));
  expect((await change(keyOf(letters()[0]), derived, { kdf_salt: u.salt })).status).toBe(200);

  expect((await rpc(pat)).status).toBe(401);
  expect((await rpc(access)).status).toBe(401);
  for (const t of ['personal_access_tokens', 'oauth_tokens']) {
    expect((await db.get(`SELECT COUNT(*) AS n FROM ${t} WHERE user_id = ?`, [u.id])).n).toBe(0);
  }
});
