// test/signup-race.test.js — sign-ups that arrive at the same moment. Both pass the
// "is it free" checks before either INSERT (bcrypt sits in between), so the database
// decides: a derived username is replaced, a taken address is answered with
// SIGNUP_EMAIL_TAKEN. Before 01.01.2027 the second request got 500 «Registration failed».

const { makeApp } = require('./helpers/app');

describe('simultaneous sign-ups', () => {
  let ctx, db, quiet;

  beforeEach(async () => { // a fresh app each time: 5 sign-ups per network per 15 min
    ctx = await makeApp();
    db = require('../db/database');
    quiet = jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(async () => {
    quiet.mockRestore();
    await ctx.close();
  });

  const register = (body) => ctx.request.post('/api/auth/register').send({ password: 'secret12', ...body });
  const count = async (email) => (await db.get('SELECT COUNT(*) AS n FROM users WHERE email = ? COLLATE NOCASE', [email])).n;

  // One row per new account: the owner's letter and the source of the sign-up go with it.
  const signupsRecorded = async () => (await db.get('SELECT COUNT(*) AS n FROM user_acquisition')).n;

  test('same name before the @, different addresses: all get an account and their own username', async () => {
    const emails = ['ann.k@one.test', 'ann.k@two.test', 'ann.k@three.test', 'ann.k@four.test'];
    const rs = await Promise.all(emails.map((email) => register({ email })));
    expect(rs.map((r) => r.status)).toEqual([200, 200, 200, 200]);
    const names = rs.map((r) => r.body.user.username);
    expect(new Set(names).size).toBe(4);
    expect(names).toContain('ann_k');
    for (const n of names) expect(n).toMatch(/^ann_k(_[0-9a-f]{4,8})?$/);

    // The answer, the row and the token are about the same person.
    for (let i = 0; i < rs.length; i++) {
      expect(rs[i].body.user.email).toBe(emails[i]);
      const row = await db.get('SELECT id, username FROM users WHERE email = ?', [emails[i]]);
      expect(rs[i].body.user).toMatchObject(row);
      const me = await ctx.request.get('/api/auth/me').set('Authorization', 'Bearer ' + rs[i].body.token);
      expect(me.status).toBe(200);
      expect(me.body.email).toBe(emails[i]);
    }
    expect(await signupsRecorded()).toBe(4);
  });

  test('encrypted accounts (kdf fm1) keep their own salt when the username is replaced', async () => {
    const salts = ['a', 'b'].map((c) => Buffer.alloc(16, c).toString('base64'));
    const kdf = { kdf_params: { alg: 'argon2id', m: 65536, t: 3, p: 1, len: 32 } };
    const rs = await Promise.all(salts.map((kdf_salt, i) => register({
      email: `vera@v${i}.test`, password: 'fm1$' + String(i).repeat(64), kdf_salt, ...kdf,
    })));
    expect(rs.map((r) => [r.status, r.body.code])).toEqual([[200, undefined], [200, undefined]]);
    for (let i = 0; i < 2; i++) {
      const row = await db.get('SELECT username, kdf, kdf_salt FROM users WHERE email = ?', [`vera@v${i}.test`]);
      expect(row).toEqual({ username: rs[i].body.user.username, kdf: 'fm1', kdf_salt: salts[i] });
    }
  });

  test('same address twice: one account, the other answer is SIGNUP_EMAIL_TAKEN', async () => {
    const rs = await Promise.all([register({ email: 'bob@one.test' }), register({ email: 'bob@one.test' })]);
    expect(rs.map((r) => r.status).sort()).toEqual([200, 400]);
    const refused = rs.find((r) => r.status === 400);
    expect(refused.body).toEqual({ error: true, code: 'SIGNUP_EMAIL_TAKEN', message: 'A user with this email already exists' });
    expect(await count('bob@one.test')).toBe(1);
    expect(await signupsRecorded()).toBe(1);

    // A repeat after the race gets the same answer.
    const again = await register({ email: 'bob@one.test' });
    expect([again.status, again.body.code]).toEqual([400, 'SIGNUP_EMAIL_TAKEN']);
  });

  test('same address in another letter case is the same address', async () => {
    const rs = await Promise.all([register({ email: 'Cat@one.test' }), register({ email: 'cat@one.test' })]);
    expect(rs.map((r) => r.body.code || 'ok').sort()).toEqual(['SIGNUP_EMAIL_TAKEN', 'ok']);
    expect(await count('cat@one.test')).toBe(1);
  });

  test('a username the person typed is never changed: SIGNUP_USERNAME_TAKEN', async () => {
    const rs = await Promise.all([
      register({ email: 'd1@one.test', username: 'dora' }), register({ email: 'd2@one.test', username: 'dora' }),
    ]);
    expect(rs.map((r) => r.body.code || r.body.user.username).sort()).toEqual(['SIGNUP_USERNAME_TAKEN', 'dora']);
    expect(rs.map((r) => r.status).sort()).toEqual([200, 400]);
  });

  test('another database failure is still a 500, not «taken»', async () => {
    await db.run("CREATE TRIGGER no_users BEFORE INSERT ON users BEGIN SELECT RAISE(ABORT, 'disk trouble'); END");
    const r = await register({ email: 'eve@one.test' });
    expect([r.status, r.body.code]).toEqual([500, 'SIGNUP_FAILED']);
  });

  describe('Google and Apple', () => {
    const google = (id, email) => new Promise((resolve) => {
      require('../services/authService').googleVerify('a', 'r', { id, displayName: 'G', emails: [{ value: email, verified: true }] },
        (err, user, info) => resolve({ err: err || null, user, message: info && info.message }));
    });
    const apple = (sub, email) => require('../services/appleAuth').findOrCreateUser({ sub, email, emailVerified: true });

    test('the same Google sign-in twice at once: one account, both are signed in', async () => {
      const rs = await Promise.all([google('g-1', 'fay@one.test'), google('g-1', 'fay@one.test')]);
      expect(rs.map((r) => r.err)).toEqual([null, null]);
      expect(rs[0].user.id).toBe(rs[1].user.id);
      expect(await count('fay@one.test')).toBe(1);
      expect(await signupsRecorded()).toBe(1);
    });

    test('two Google accounts with the same name before the @ get different usernames', async () => {
      const rs = await Promise.all([google('g-2', 'gil@one.test'), google('g-3', 'gil@two.test')]);
      expect(rs.map((r) => r.err)).toEqual([null, null]);
      expect(new Set(rs.map((r) => r.user.username)).size).toBe(2);
    });

    test('Google and a password sign-up for one address: one account, the loser is told so', async () => {
      const [g, p] = await Promise.all([google('g-4', 'hal@one.test'), register({ email: 'hal@one.test' })]);
      expect(g.err).toBeNull();
      expect([g.user ? 'ok' : g.message, p.body.code || 'ok'].sort())
        .toEqual(g.user ? ['SIGNUP_EMAIL_TAKEN', 'ok'] : ['email_exists', 'ok']);
      expect(await count('hal@one.test')).toBe(1);
    });

    test('the same Apple sign-in twice at once: one account, both are signed in', async () => {
      const rs = await Promise.all([apple('sub-1', 'ida@one.test'), apple('sub-1', 'ida@one.test')]);
      expect(rs[0].user.id).toBe(rs[1].user.id);
      expect(rs.map((r) => r.created).sort()).toEqual([false, true]);
      expect(await signupsRecorded()).toBe(1);
    });

    test('two Apple accounts for one address: the second is email_exists', async () => {
      const rs = await Promise.allSettled([apple('sub-2', 'jo@one.test'), apple('sub-3', 'jo@one.test')]);
      const lost = rs.find((r) => r.status === 'rejected');
      expect(rs.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect([lost.reason.code || lost.reason.message, lost.reason.status]).toEqual(['email_exists', 409]);
    });
  });
});
