// Sign-in and sign-up messages: the server answers with a code, the screen words it in its own
// language. Found at the Dubai demo rehearsal (02.12): the English screen showed a Russian error.
const fs = require('fs');
const path = require('path');
const { makeApp } = require('./helpers/app');

const PUBLIC = path.join(__dirname, '..', 'public', 'js');
const en = require(path.join(PUBLIC, 'locales', 'en.js'));
const uk = require(path.join(PUBLIC, 'locales', 'uk.js'));
const ru = require(path.join(PUBLIC, 'locales', 'ru.js'));
const appJs = fs.readFileSync(path.join(PUBLIC, 'app.js'), 'utf8');
const nativeJs = fs.readFileSync(path.join(PUBLIC, 'native.js'), 'utf8');
const CYR = /[Ѐ-ӿ]/;

describe('auth messages: dictionaries', () => {
  const keys = Object.keys(en).filter((k) => /^auth\.(err|page|reset)\./.test(k));
  test('every key exists in three languages; English has no Cyrillic', () => {
    expect(keys.length).toBeGreaterThan(35);
    for (const k of keys) {
      expect(en[k]).not.toMatch(CYR);
      expect(uk[k]).toBeTruthy();
      expect(ru[k]).toBeTruthy();
    }
  });
  test('uk and ru error texts are translated', () => {
    for (const k of keys.filter((x) => /^auth\.(err|reset)\./.test(x))) {
      expect(uk[k]).toMatch(CYR);
      expect(ru[k]).toMatch(CYR);
    }
  });
  test('every key used in app.js and native.js is in the dictionary', () => {
    const used = [...(appJs + nativeJs).matchAll(/'(auth\.(?:err|page|reset)\.[A-Za-z0-9]+)'/g)].map((m) => m[1]);
    expect(used.length).toBeGreaterThan(40);
    for (const k of used) expect(en).toHaveProperty([k]);
  });
});

describe('auth messages: screen', () => {
  const from = appJs.indexOf('const AUTH_ERROR_KEYS');
  const code = appJs.slice(from, appJs.indexOf('async function handleLogin'));
  // eslint-disable-next-line no-new-func
  const authErrorText = (lang) => new Function('t', `${code}; return authErrorText;`)((k, v) => lang[k].replace('{status}', v && v.status));
  test('code → text in the language of the screen, the server message is never used', () => {
    expect(authErrorText(en)({ code: 'AUTH_INVALID', message: 'x' }, 401, 'login')).toBe(en['auth.err.invalid']);
    expect(authErrorText(ru)({ code: 'AUTH_RATE_LIMIT' }, 429, 'login')).toBe(ru['auth.err.tooMany']);
    expect(authErrorText(en)({ message: 'Слишком много попыток' }, 429, 'login')).toBe(en['auth.err.tooMany']);
    expect(authErrorText(en)({ code: 'SIGNUP_EMAIL_TAKEN' }, 400, 'register')).toBe(en['auth.err.emailTaken']);
    expect(authErrorText(en)(null, 502, 'login')).toContain('HTTP 502');
  });
  test('handleLogin and handleRegister show no server text', () => {
    const body = appJs.slice(appJs.indexOf('async function handleLogin'), appJs.indexOf('async function renderDashboard'));
    expect(body).not.toMatch(/data\.message/);
    expect(body).not.toMatch(/textContent = '[A-Z]/);
  });
});

describe('auth messages: server', () => {
  let ctx;
  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });
  test('wrong password → AUTH_INVALID', async () => {
    const r = await ctx.request.post('/api/auth/login').send({ username: 'nobody_here', password: 'wrong-password' });
    expect(r.status).toBe(401);
    expect(r.body.code).toBe('AUTH_INVALID');
    expect(r.body.message).not.toMatch(CYR);
  });
  test('sign-up problems carry a code', async () => {
    const r = await ctx.request.post('/api/auth/register').send({ email: 'not-an-email', password: 'longenough1' });
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('SIGNUP_EMAIL');
  });
  test('limiters in server.js are English and carry codes', () => {
    const s = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
    expect(s).toMatch(/code: 'AUTH_RATE_LIMIT'/);
    expect(s).toMatch(/code: 'SIGNUP_RATE_LIMIT'/);
    for (const m of s.match(/message: \{[^}]*\}/g)) expect(m).not.toMatch(CYR);
  });
});
