// test/plaid.test.js — the server side of the bank feed (services/plaid.js, routes/plaid.js) against a
// stand-in for Plaid: who may use it, the limit of connections, what is stored and what is not.
'use strict';

const fs = require('fs');
const path = require('path');
const { makeApp } = require('./helpers/app');

const SECRET = 'A'.repeat(43);
const OTHER_SECRET = 'B'.repeat(43);
const TOKEN = 'access-sandbox-very-secret-token';
const PUBLIC = 'public-sandbox-11111111-2222-3333-4444-555555555555';
const CANARY = 'CANARY SHOP 4711';

let h; let db; let calls; let answers; let realFetch; let guest;
const q = (sql, p = []) => new Promise((ok, no) => h.db.all(sql, p, (e, r) => (e ? no(e) : ok(r))));
const plaidError = (code, type = 'ITEM_ERROR', status = 400) => () => [status, { error_code: code, error_type: type, error_message: `mentions ${TOKEN}`, request_id: 'req1' }];
const as = (token) => (method, url, body) => {
  const r = h.request[method](url).set('Authorization', `Bearer ${token}`);
  return body === undefined ? r : r.send(body);
};
let me; let stranger;

function reset() {
  calls = [];
  let n = 0;
  answers = {
    '/link/token/create': () => [200, { link_token: 'link-sandbox-1' }],
    '/item/public_token/exchange': () => { n += 1; return [200, { access_token: TOKEN, item_id: `item-${n}` }]; },
    '/accounts/get': () => [200, { accounts: [{ account_id: 'acc1', name: 'Chequing', mask: '0001', type: 'depository', subtype: 'checking', balances: { current: 10, iso_currency_code: 'CAD' } }] }],
    '/transactions/sync': () => [200, { added: [{ transaction_id: 't1', account_id: 'acc1', amount: 5, date: '2026-12-01', name: CANARY, pending: false, location: { city: 'Ottawa' } }], modified: [], removed: [{ transaction_id: 't0' }], accounts: [], next_cursor: 'c1', has_more: false, transactions_update_status: 'HISTORICAL_UPDATE_COMPLETE' }],
    '/item/remove': () => [200, { request_id: 'x' }],
  };
}

beforeAll(async () => {
  realFetch = global.fetch;
  h = await makeApp();
  db = h.db;
  me = as(h.token);
  const jwt = require('jsonwebtoken');
  await q("INSERT INTO users (username, email, password, vault_state) VALUES ('guest', 'guest@example.test', 'x', 'active')");
  [guest] = await q("SELECT id FROM users WHERE username = 'guest'");
  stranger = as(jwt.sign({ id: guest.id, tv: 0 }, require('../config/config').jwtSecret, { expiresIn: '1h' }));
  await q("UPDATE users SET vault_state = 'active'");
});
beforeEach(async () => {
  reset();
  Object.assign(process.env, { PLAID_CLIENT_ID: 'cid', PLAID_SECRET: 'sec', PLAID_ENV: 'sandbox', PLAID_ALLOWED_USER_IDS: String(h.userId), PLAID_ITEM_LIMIT: '9' });
  await q('DELETE FROM plaid_items'); await q('DELETE FROM plaid_slots');
  global.fetch = async (url, init) => {
    const p = new URL(url).pathname;
    const body = JSON.parse(init.body);
    calls.push({ url: String(url), p, body });
    const a = answers[p](body);
    if (a === 'down') throw new TypeError(`fetch failed ${init.body}`);
    return { status: a[0], json: async () => a[1] };
  };
});
afterAll(async () => {
  global.fetch = realFetch;
  for (const k of ['PLAID_CLIENT_ID', 'PLAID_SECRET', 'PLAID_ENV', 'PLAID_ALLOWED_USER_IDS', 'PLAID_ITEM_LIMIT']) delete process.env[k];
  await h.close();
});

async function connect(who = me, secret = SECRET) {
  const t = await who('post', '/api/plaid/link-token', {});
  expect(t.status).toBe(200);
  const r = await who('post', '/api/plaid/exchange', { link: t.body.link, secret, publicToken: PUBLIC });
  expect(r.status).toBe(200);
  return t.body.link;
}

describe('who may use it', () => {
  test('off by default: no list, no keys, a wrong list = nobody', async () => {
    for (const env of [{ PLAID_ALLOWED_USER_IDS: '' }, { PLAID_ALLOWED_USER_IDS: '*' }, { PLAID_ALLOWED_USER_IDS: 'all,0,-1' }, { PLAID_SECRET: '' }]) {
      const keep = { ...process.env };
      Object.assign(process.env, env);
      expect((await me('get', '/api/plaid/status')).status).toBe(404);
      expect((await me('get', '/api/auth/me')).body).not.toHaveProperty('bankFeed');
      Object.assign(process.env, keep);
    }
    expect(calls).toHaveLength(0);
  });
  test('an account outside the list gets the answer of an address that does not exist, everywhere', async () => {
    const none = await stranger('get', '/api/no-such-thing');
    for (const [m, u] of [['get', 'status'], ['post', 'link-token'], ['post', 'cancel'], ['post', 'exchange'], ['post', 'accounts'], ['post', 'sync'], ['post', 'disconnect']]) {
      const r = await stranger(m, `/api/plaid/${u}`, m === 'post' ? { link: 'a'.repeat(32), secret: SECRET } : undefined);
      expect([u, r.status, r.body.error.code]).toEqual([u, 404, none.body.error.code]);
    }
    expect((await stranger('get', '/api/auth/me')).body).not.toHaveProperty('bankFeed');
    expect((await me('get', '/api/auth/me')).body.bankFeed).toBe(true);
    expect((await h.request.get('/api/plaid/status')).status).toBe(401);
    expect(calls).toHaveLength(0);
  });
  test('an account without encryption is refused: its rows would be stored readable', async () => {
    await q("UPDATE users SET vault_state = 'none' WHERE id = ?", [h.userId]);
    const r = await me('post', '/api/plaid/link-token', {});
    await q("UPDATE users SET vault_state = 'active' WHERE id = ?", [h.userId]);
    expect([r.status, r.body.code]).toEqual([409, 'VAULT_REQUIRED']);
    expect(calls).toHaveLength(0);
  });
  test("another person's connection is not found, whatever the key", async () => {
    const link = await connect();
    process.env.PLAID_ALLOWED_USER_IDS = `${h.userId},${guest.id}`;
    const before = calls.length;
    for (const u of ['accounts', 'sync', 'disconnect', 'link-token', 'exchange']) {
      const r = await stranger('post', `/api/plaid/${u}`, { link, secret: SECRET, publicToken: PUBLIC });
      expect([u, r.status, r.body.code]).toEqual([u, 404, 'PLAID_NO_ITEM']);
    }
    expect((await stranger('get', '/api/plaid/status')).body.items).toEqual([]);
    expect(calls).toHaveLength(before);
    expect(await q('SELECT user_id FROM plaid_items')).toEqual([{ user_id: h.userId }]);
  });
});

describe('connect, read, disconnect', () => {
  test('the token is stored only wrapped, the rows are stored nowhere, disconnect erases the wrap', async () => {
    const link = await connect();
    const [item] = await q('SELECT * FROM plaid_items');
    expect(item.wrapped_token).toMatch(/^w1\./);
    const s = await me('post', '/api/plaid/sync', { link, secret: SECRET, cursor: null });
    expect(s.status).toBe(200);
    expect(s.headers['cache-control']).toBe('no-store');
    expect(s.body).toMatchObject({ cursor: 'c1', hasMore: false, ready: true, complete: true, removed: [{ ext: 't0' }] });
    expect(s.body.added[0]).toMatchObject({ ext: 't1', acct: 'acc1', amount: 5, name: CANARY });
    expect(JSON.stringify(s.body)).not.toContain('Ottawa'); // only what the vault needs
    expect(calls.find((c) => c.p === '/transactions/sync').body.access_token).toBe(TOKEN);
    // Every table and the file itself: no token, no key, no row of the bank.
    await q('PRAGMA wal_checkpoint(TRUNCATE)');
    const file = fs.readFileSync(process.env.DATABASE_PATH).toString('latin1');
    for (const x of [TOKEN, SECRET, PUBLIC, CANARY]) expect(file).not.toContain(x);

    const d = await me('post', '/api/plaid/disconnect', { link, secret: SECRET });
    expect(d.body).toEqual({ ok: true, closedAtPlaid: true });
    expect(calls[calls.length - 1]).toMatchObject({ p: '/item/remove', body: { access_token: TOKEN } });
    expect(await q('SELECT * FROM plaid_items')).toEqual([]);
    expect((await me('get', '/api/plaid/status')).body.left).toBe(8); // the place is not given back
    expect((await me('post', '/api/plaid/disconnect', { link, secret: SECRET })).status).toBe(404);
  });
  test('the request to Plaid: Canada and USA, transactions, 730 days, no email', async () => {
    await me('post', '/api/plaid/link-token', {});
    expect(calls[0].url).toBe('https://sandbox.plaid.com/link/token/create');
    expect(calls[0].body).toMatchObject({ country_codes: ['CA', 'US'], products: ['transactions'], transactions: { days_requested: 730 }, user: { client_user_id: `finman-${h.userId}` } });
    expect(JSON.stringify(calls[0].body)).not.toContain('@');
  });
  test('the same exchange again and a double click make one connection', async () => {
    const t = (await me('post', '/api/plaid/link-token', {})).body;
    const body = { link: t.link, secret: SECRET, publicToken: PUBLIC };
    const [a, b] = await Promise.all([me('post', '/api/plaid/exchange', body), me('post', '/api/plaid/exchange', body)]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect((await me('post', '/api/plaid/exchange', body)).body).toEqual({ link: t.link, already: true });
    expect(calls.filter((c) => c.p === '/item/public_token/exchange')).toHaveLength(1);
    expect(await q('SELECT COUNT(*) AS n FROM plaid_items')).toEqual([{ n: 1 }]);
  });
  test('a wrong or missing key opens nothing; forget erases the wrap without Plaid', async () => {
    const link = await connect();
    const before = calls.length;
    expect((await me('post', '/api/plaid/sync', { link, secret: OTHER_SECRET })).body.code).toBe('PLAID_KEY');
    expect((await me('post', '/api/plaid/sync', { link })).body.code).toBe('PLAID_KEY');
    expect((await me('post', '/api/plaid/disconnect', { link, secret: OTHER_SECRET })).body.code).toBe('PLAID_KEY');
    expect((await me('post', '/api/plaid/disconnect', { link, secret: OTHER_SECRET, forget: true })).body).toEqual({ ok: true, closedAtPlaid: false });
    expect(calls).toHaveLength(before);
  });
  test('taken off the list: can still disconnect, nothing else', async () => {
    const link = await connect();
    process.env.PLAID_ALLOWED_USER_IDS = '';
    expect((await me('post', '/api/plaid/sync', { link, secret: SECRET })).status).toBe(404);
    expect((await me('post', '/api/plaid/disconnect', { link, secret: SECRET })).body.closedAtPlaid).toBe(true);
  });
});

describe('the limit', () => {
  test('counts used and opened places, gives back a closed window, never a disconnected bank', async () => {
    process.env.PLAID_ITEM_LIMIT = '2';
    const link = await connect();
    const open = (await me('post', '/api/plaid/link-token', {})).body.link;
    const over = await me('post', '/api/plaid/link-token', {});
    expect([over.status, over.body.code]).toEqual([409, 'PLAID_LIMIT']);
    expect(calls.filter((c) => c.p === '/link/token/create')).toHaveLength(2); // Plaid was not asked
    await me('post', '/api/plaid/cancel', { link: open });
    expect((await me('get', '/api/plaid/status')).body.left).toBe(1);
    await me('post', '/api/plaid/cancel', { link }); // a used place cannot be cancelled
    await me('post', '/api/plaid/disconnect', { link, secret: SECRET });
    expect((await me('get', '/api/plaid/status')).body.left).toBe(1);
    await connect();
    expect((await me('post', '/api/plaid/link-token', {})).body.code).toBe('PLAID_LIMIT');
  });
  test('many windows at the same moment do not pass the limit', async () => {
    process.env.PLAID_ITEM_LIMIT = '3';
    const all = await Promise.all(Array.from({ length: 8 }, () => me('post', '/api/plaid/link-token', {})));
    expect(all.filter((r) => r.status === 200)).toHaveLength(3);
  });
  test('signing in to a connected bank again takes no place, even at the limit', async () => {
    process.env.PLAID_ITEM_LIMIT = '1';
    const link = await connect();
    const r = await me('post', '/api/plaid/link-token', { link, secret: SECRET });
    expect(r.body).toEqual({ link, linkToken: 'link-sandbox-1' });
    expect(calls[calls.length - 1].body).toMatchObject({ access_token: TOKEN });
    expect(calls[calls.length - 1].body).not.toHaveProperty('products');
  });
  test('sandbox connections do not use up production ones', async () => {
    await connect();
    process.env.PLAID_ENV = 'production';
    const s = (await me('get', '/api/plaid/status')).body;
    expect(s).toMatchObject({ env: 'production', left: 9, items: [] });
  });
  test('a deleted account keeps its places counted and closes the bank', async () => {
    process.env.PLAID_ALLOWED_USER_IDS = `${h.userId},${guest.id}`;
    const link = await connect(stranger);
    await require('../services/plaid').closeAll(guest.id, [{ link, secret: SECRET }]);
    expect(calls[calls.length - 1].p).toBe('/item/remove');
    await connect(stranger);
    await require('../services/accountDeletion').deleteUserData(guest.id);
    expect(await q('SELECT COUNT(*) AS n FROM plaid_items')).toEqual([{ n: 0 }]);
    expect((await me('get', '/api/plaid/status')).body.left).toBe(7);
  });
});

describe('when Plaid or the bank refuses', () => {
  test('Plaid is silent: 503, the place of a new window is free, the exchange can be repeated', async () => {
    answers['/link/token/create'] = () => 'down';
    const r = await me('post', '/api/plaid/link-token', {});
    expect([r.status, r.body.code]).toEqual([503, 'PLAID_DOWN']);
    expect((await me('get', '/api/plaid/status')).body.left).toBe(9);
    answers['/link/token/create'] = () => [200, { link_token: 'x' }];
    const { link } = (await me('post', '/api/plaid/link-token', {})).body;
    const good = answers['/item/public_token/exchange'];
    answers['/item/public_token/exchange'] = () => 'down';
    expect((await me('post', '/api/plaid/exchange', { link, secret: SECRET, publicToken: PUBLIC })).status).toBe(503);
    expect((await me('get', '/api/plaid/status')).body.left).toBe(8); // it may exist at Plaid already
    answers['/item/public_token/exchange'] = good;
    expect((await me('post', '/api/plaid/exchange', { link, secret: SECRET, publicToken: PUBLIC })).status).toBe(200);
    expect((await me('get', '/api/plaid/status')).body.left).toBe(8);
  });
  test('disconnect while Plaid is silent keeps the connection', async () => {
    const link = await connect();
    answers['/item/remove'] = () => 'down';
    expect((await me('post', '/api/plaid/disconnect', { link, secret: SECRET, forget: true })).status).toBe(503);
    expect(await q('SELECT COUNT(*) AS n FROM plaid_items')).toEqual([{ n: 1 }]);
  });
  test('an expired sign-in is remembered and cleared by the next good answer', async () => {
    const link = await connect();
    const good = answers['/transactions/sync'];
    answers['/transactions/sync'] = plaidError('ITEM_LOGIN_REQUIRED');
    const r = await me('post', '/api/plaid/sync', { link, secret: SECRET });
    expect([r.status, r.body.code]).toEqual([409, 'PLAID_LOGIN_REQUIRED']);
    expect((await me('get', '/api/plaid/status')).body.items[0].state).toBe('login');
    answers['/transactions/sync'] = good;
    await me('post', '/api/plaid/sync', { link, secret: SECRET });
    expect((await me('get', '/api/plaid/status')).body.items[0].state).toBe('active');
  });
  test('codes the browser acts on; nothing of the request in the answer', async () => {
    const link = await connect();
    for (const [plaid, code] of [['TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION', 'PLAID_RESTART'], ['ITEM_NOT_FOUND', 'PLAID_GONE'], ['INVALID_API_KEYS', 'PLAID_DOWN']]) {
      answers['/transactions/sync'] = plaidError(plaid);
      const r = await me('post', '/api/plaid/sync', { link, secret: SECRET });
      expect(r.body.code).toBe(code);
      expect(JSON.stringify(r.body)).not.toContain(TOKEN);
    }
    answers['/transactions/sync'] = plaidError('INSTITUTION_DOWN', 'INSTITUTION_ERROR');
    expect((await me('post', '/api/plaid/sync', { link, secret: SECRET })).body.code).toBe('PLAID_BANK_DOWN');
  });
  test('the log gets the code only', async () => {
    const logger = require('../lib/logger');
    const seen = [];
    const spy = jest.spyOn(logger, 'warn').mockImplementation((...a) => { seen.push(a); });
    const link = await connect();
    answers['/transactions/sync'] = plaidError('ITEM_LOGIN_REQUIRED');
    await me('post', '/api/plaid/sync', { link, secret: SECRET });
    answers['/transactions/sync'] = () => 'down';
    await me('post', '/api/plaid/sync', { link, secret: SECRET });
    spy.mockRestore();
    expect(seen).toHaveLength(2);
    for (const x of [TOKEN, SECRET, 'sec"', 'mentions']) expect(JSON.stringify(seen)).not.toContain(x);
  });
});

describe('the page with Plaid', () => {
  test('Plaid addresses are in the policy of /bank-link only, and the page is off with the feature', async () => {
    const page = await h.request.get('/bank-link');
    const csp = page.headers['content-security-policy'];
    expect(page.text).toContain('/js/bank-link.js');
    expect(csp).toContain('https://cdn.plaid.com/link/v2/stable/link-initialize.js');
    expect(csp).toContain('connect-src \'self\' https://sandbox.plaid.com');
    expect(csp).not.toContain('unsafe-eval');
    expect(csp.match(/script-src[^;]*/)[0]).not.toContain('unsafe-inline');
    expect((await h.request.get('/')).headers['content-security-policy']).not.toContain('plaid');
    process.env.PLAID_ALLOWED_USER_IDS = '';
    expect((await h.request.get('/bank-link')).headers['content-security-policy']).not.toContain('plaid');
    expect((await h.request.get('/bank-link.html')).status).toBe(404);
  });
  test('the app itself never names Plaid to people who are not invited', () => {
    const pub = path.join(__dirname, '..', 'public');
    expect(fs.readFileSync(path.join(pub, 'index.html'), 'utf8')).not.toMatch(/plaid|bank-feed/i);
    expect(fs.readFileSync(path.join(pub, 'js', 'bank-api.js'), 'utf8')).not.toMatch(/plaid/i);
  });
  test('the server has no address that stores bank rows', async () => {
    expect((await me('post', '/api/bank-feed/apply', { link: 'a'.repeat(32) })).status).toBe(404);
  });
});
