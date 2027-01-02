/** @jest-environment node */
// The browser vault itself (public/js/vault/vault.js) against the real server: unsent offline
// changes survive a reload although another device saved meanwhile (debt D9), and a person who
// cannot open the vault after a password reset starts with an empty one.
const fs = require('fs');
const path = require('path');
const C = require('../public/js/vault/crypto');
const { makeApp } = require('./helpers/app');

jest.setTimeout(120000);
const FAST = { alg: 'argon2id', m: 19456, t: 2, p: 1, len: 32 };
const SRC = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'vault', 'vault.js'), 'utf8');
let ctx, server, base, SQL, FE;
const tabs = [];

beforeAll(async () => {
  SQL = await require('sql.js')();
  const lib = require('../engine/dist/engine.node.cjs');
  FE = lib.FinmanEngine || lib;
});
beforeEach(async () => {
  ctx = await makeApp();
  server = await new Promise((r) => { const s = ctx.app.listen(0, () => r(s)); });
  base = `http://127.0.0.1:${server.address().port}`;
});
afterEach(async () => {
  // A tab of a finished test keeps its retry timers: unplug it, or it writes into the next test's vault.
  for (const t of tabs.splice(0)) { t.net.offline = true; clearTimeout(t.state.syncTimer); }
  await new Promise((r) => server.close(r)); await ctx.close();
});

// Just enough IndexedDB for the vault's key-value store; `store` outlives a «reload».
function idbFake(store) {
  const req = (result) => ({ result });
  const db = {
    close() {},
    createObjectStore() {},
    transaction() {
      const tx = {
        objectStore: () => ({
          get: (k) => req(store.get(k)),
          put: (v, k) => { store.set(k, v); return req(k); },
          delete: (k) => { store.delete(k); return req(); },
        }),
      };
      setImmediate(() => tx.oncomplete && tx.oncomplete());
      return tx;
    },
  };
  return { open() { const r = { result: db }; setImmediate(() => r.onsuccess()); return r; } };
}

// One browser tab: its own window, sharing `device` (IndexedDB + localStorage) with its reloads.
function tab(device) {
  const net = { offline: false };
  const home = base; // its own server, also after the next test starts another one
  const window = {
    crypto: globalThis.crypto,
    FMCrypto: C,
    FinmanEngine: FE,
    initSqlJs: async () => SQL,
    indexedDB: {},
    addEventListener() {},
    fetch: (u, init) => {
      if (net.offline) return Promise.reject(new TypeError('Failed to fetch'));
      const download = !(init && init.method) && String(u).includes('/api/vault/blob');
      if (download && net.slow) { const wait = net.slow; net.slow = null; return wait().then(() => fetch(new URL(u, home), init)); }
      const sent = fetch(new URL(u, home), init);
      // The server takes the upload, the tab is closed before it hears back.
      const upload = init && init.method === 'PUT' && String(u).includes('/api/vault/blob');
      if (net.deaf && upload) return sent.then(() => new Promise(() => {}));
      // The server takes the upload, the answer is lost on the way back.
      if (net.lose && upload) { net.lose = false; return sent.then(() => { throw new TypeError('Failed to fetch'); }); }
      return sent;
    },
  };
  window.window = window;
  const localStorage = {
    getItem: (k) => (device.local.has(k) ? device.local.get(k) : null),
    setItem: (k, v) => device.local.set(k, String(v)),
    removeItem: (k) => device.local.delete(k),
  };
  const document = { addEventListener() {}, getElementById: () => null, querySelector: () => null,
    querySelectorAll: (q) => (q === '.modal-backdrop' && net.dialog ? [{ offsetParent: {} }] : []), visibilityState: 'visible' };
  const location = { href: base + '/', origin: base, pathname: '/', reload: () => { net.reloads = (net.reloads || 0) + 1; } };
  // eslint-disable-next-line no-new-func
  new Function('window', 'document', 'localStorage', 'indexedDB', 'location', 'navigator', SRC)(
    window, document, localStorage, idbFake(device.idb), location, {});
  const vault = window.FMVault;
  const call = async (method, url, body) => {
    const r = await window.fetch(url, { method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + localStorage.getItem('token') }, body: body && JSON.stringify(body) });
    return r.json();
  };
  const made = { vault, net, window, call, state: vault._state };
  tabs.push(made);
  return made;
}
const newDevice = () => ({ idb: new Map(), local: new Map() });
const me = async (device) => (await (await fetch(base + '/api/auth/me', { headers: { Authorization: 'Bearer ' + device.local.get('token') } })).json());
const user = async (device) => { const j = await me(device); return j.user || j; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const accountsOf = async (t) => { const j = await t.call('GET', '/api/accounts'); return [j, j.own, j.all, j.accounts, j.data].find(Array.isArray) || []; };
const names = async (t) => (await accountsOf(t)).map((a) => a.name).sort();
const listTx = async (t) => { const j = await t.call('GET', '/api/transactions?limit=100'); return j.transactions || j.data || j; };

async function signUp(email, password) {
  const salt = C.newSalt();
  const master = await C.deriveMaster(password, salt, FAST);
  const r = await ctx.request.post('/api/auth/register').send({ email, password: await C.authToken(master), kdf_salt: salt, kdf_params: JSON.stringify(FAST) });
  expect(r.status).toBe(200);
  const device = newDevice();
  device.local.set('token', r.body.token);
  const t = tab(device);
  t.state.loginCtx = { kdf: 'fm1', master, salt, params: FAST };
  expect(await t.vault.ensureReady(r.body.user)).toBe(true);
  return { device, t, master, salt, user: r.body.user };
}

test('an offline edit survives a reload although another device saved a newer version', async () => {
  const a = await signUp('offline@example.com', 'Offline-Pass-1223!');
  await a.t.call('POST', '/api/accounts', { name: 'Shared', currency: 'CAD', balance: 100 });
  await a.t.vault.syncNow();

  // A second device signs in and works from the same version.
  const other = newDevice();
  other.local.set('token', a.device.local.get('token'));
  const b = tab(other);
  b.state.loginCtx = { kdf: 'fm1', master: a.master };
  expect(await b.vault.ensureReady(await user(other))).toBe(true);

  // Device A goes offline, makes an account and a purchase on it, and the tab is closed.
  a.t.net.offline = true;
  const made = await a.t.call('POST', '/api/accounts', { name: 'Offline cash', currency: 'CAD', balance: 50 });
  await a.t.call('POST', '/api/transactions', { accountId: made.id, amount: 7, type: 'expense', description: 'offline coffee', category: 'Food', date: '2026-12-20' });
  await sleep(1800); // the debounced upload fails
  clearTimeout(a.t.state.syncTimer);

  // Meanwhile device B makes its own account (it takes the same number) and uploads.
  await b.call('POST', '/api/accounts', { name: 'From the other device', currency: 'CAD', balance: 1 });
  await b.vault.syncNow();

  // Reload of device A, online again.
  const again = tab(a.device);
  expect(await again.vault.ensureReady(await user(a.device))).toBe(true);
  await again.vault.syncNow();
  expect(await names(again)).toEqual(['From the other device', 'Offline cash', 'Shared']);

  // The server copy has it all, and the purchase sits on the account it was made on.
  const fresh = newDevice();
  fresh.local.set('token', a.device.local.get('token'));
  const c = tab(fresh);
  c.state.loginCtx = { kdf: 'fm1', master: a.master };
  await c.vault.ensureReady(await user(fresh));
  const accounts = await accountsOf(c);
  const cash = accounts.find((x) => x.name === 'Offline cash');
  const coffee = (await listTx(c)).filter((x) => x.description === 'offline coffee');
  expect(coffee).toHaveLength(1);
  expect(coffee[0].accountId ?? coffee[0].account_id).toBe(cash.id);
});

// Device A works offline (`away`), device B saves its own changes (`meanwhile`), A comes back.
async function awayAndBack(email, setup, away, meanwhile) {
  const a = await signUp(email, 'Away-Pass-1224!');
  const base = await setup(a.t);
  await a.t.vault.syncNow();
  const other = newDevice();
  other.local.set('token', a.device.local.get('token'));
  const b = tab(other);
  b.state.loginCtx = { kdf: 'fm1', master: a.master };
  expect(await b.vault.ensureReady(await user(other))).toBe(true);
  a.t.net.offline = true;
  await away(a.t, base);
  await sleep(1800);
  clearTimeout(a.t.state.syncTimer);
  await meanwhile(b, base);
  await b.vault.syncNow();
  const again = tab(a.device);
  expect(await again.vault.ensureReady(await user(a.device))).toBe(true);
  await again.vault.syncNow();
  return again;
}
const idOf = (r) => r.id ?? r.data?.id ?? Object.values(r).find((v) => v && typeof v === 'object' && v.id != null).id;
const asset = (name) => ({ name, type: 'other', value: 100, currency: 'CAD' });
const rows = (t, table, col) => t.state.engine.query(`SELECT ${col} AS v FROM ${table} ORDER BY ${col}`).map((x) => x.v);

test('an offline delete of an offline asset does not delete the asset of the other device', async () => {
  const t = await awayAndBack('asset@example.com', async () => null, async (x) => {
    const bike = idOf(await x.call('POST', '/api/networth/assets', asset('Offline bike')));
    await x.call('DELETE', '/api/networth/assets/' + bike);
    const boat = idOf(await x.call('POST', '/api/networth/assets', asset('Offline boat')));
    await x.call('PUT', '/api/networth/assets/' + boat, asset('Offline boat, repainted'));
  }, (y) => y.call('POST', '/api/networth/assets', asset('House from B')));
  expect(rows(t, 'manual_assets', 'name')).toEqual(['House from B', 'Offline boat, repainted']);
});

test('offline tags follow their new numbers and never touch the tags of the other device', async () => {
  const t = await awayAndBack('tags@example.com', async (x) => {
    const acc = idOf(await x.call('POST', '/api/accounts', { name: 'Shared', currency: 'CAD', balance: 100 }));
    return idOf(await x.call('POST', '/api/transactions', { accountId: acc, amount: 4, type: 'expense', description: 'tea', category: 'Food', date: '2026-12-20' }));
  }, async (x, tx) => {
    const tag = idOf(await x.call('POST', '/api/currency/tags', { name: 'Offline tag', color: '#112233' }));
    await x.call('PUT', '/api/currency/transaction/' + tx + '/tags', { tagIds: [tag] });
  }, (y) => y.call('POST', '/api/currency/tags', { name: 'Tag from B', color: '#445566' }));
  const linked = t.state.engine.query('SELECT t.name AS v FROM transaction_tags x JOIN tags t ON t.id = x.tag_id').map((x) => x.v);
  expect(linked).toEqual(['Offline tag']);
});

test('after a request that may create unnamed rows, edits by number are dropped, rows of the other device stay', async () => {
  const t = await awayAndBack('group@example.com', async () => null, async (x) => {
    const g = idOf(await x.call('POST', '/api/split/groups', { name: 'Offline trip', currency: 'CAD' }));
    await x.call('DELETE', '/api/split/groups/' + g);
  }, (y) => y.call('POST', '/api/split/groups', { name: 'Trip from B', currency: 'CAD' }));
  expect(rows(t, 'split_groups', 'name')).toContain('Trip from B');
});

test('an offline edit of an older row still survives next to offline creations', async () => {
  const t = await awayAndBack('older@example.com', async (x) => {
    const id = idOf(await x.call('POST', '/api/networth/assets', asset('Old car')));
    await x.call('POST', '/api/accounts', { name: 'Shared', currency: 'CAD', balance: 1 });
    return id;
  }, async (x, id) => {
    await x.call('POST', '/api/accounts', { name: 'Offline cash', currency: 'CAD', balance: 5 });
    await x.call('POST', '/api/networth/assets', asset('New bike'));
    await x.call('PUT', '/api/networth/assets/' + id, asset('Old car, sold'));
  }, (y) => y.call('POST', '/api/networth/assets', asset('House from B')));
  expect(rows(t, 'manual_assets', 'name')).toEqual(['House from B', 'New bike', 'Old car, sold']);
});

// A goal, a debt and an account both devices know; goal and debt payments make rows without a name.
const money = async (x) => ({
  acc: idOf(await x.call('POST', '/api/accounts', { name: 'Shared', currency: 'CAD', balance: 1000 })),
  goal: idOf(await x.call('POST', '/api/goals', { name: 'Trip', targetAmount: 500, currency: 'CAD' })),
});
const expense = (accountId, description) => ({ accountId, amount: 7, type: 'expense', description, category: 'Food', date: '2026-12-20' });

test('spending on a known account survives after a goal payment and a new account made offline', async () => {
  const t = await awayAndBack('goal@example.com', async (x) => {
    const m = await money(x);
    m.tx = idOf(await x.call('POST', '/api/transactions', expense(m.acc, 'old tea')));
    return m;
  }, async (x, m) => {
    await x.call('POST', '/api/goals/' + m.goal + '/contribute', { amount: 20 });
    await x.call('POST', '/api/transactions', expense(m.acc, 'coffee after the goal'));
    await x.call('POST', '/api/accounts', { name: 'Offline cash', currency: 'CAD', balance: 5 });
    await x.call('PUT', '/api/transactions/' + m.tx, expense(m.acc, 'old tea, corrected'));
  }, (y, m) => y.call('POST', '/api/transactions', expense(m.acc, 'from B')));
  const seen = rows(t, 'transactions', 'description');
  for (const d of ['coffee after the goal', 'from B', 'old tea, corrected']) expect(seen).toContain(d);
  expect(seen).not.toContain('old tea');
  expect(t.state.engine.query('SELECT current_amount AS v FROM savings_goals')[0].v).toBe(20);
});

test('with both tabs open a conflict keeps the later spending and spares the rows of the other device', async () => {
  const a = await signUp('both@example.com', 'Both-Pass-1224!');
  const m = await money(a.t);
  await a.t.vault.syncNow();
  const other = newDevice();
  other.local.set('token', a.device.local.get('token'));
  const b = tab(other);
  b.state.loginCtx = { kdf: 'fm1', master: a.master };
  expect(await b.vault.ensureReady(await user(other))).toBe(true);
  await b.call('POST', '/api/networth/assets', asset('House from B'));
  await b.vault.syncNow();
  await a.t.call('POST', '/api/goals/' + m.goal + '/contribute', { amount: 20 });
  await a.t.call('POST', '/api/transactions', expense(m.acc, 'first'));
  const bike = idOf(await a.t.call('POST', '/api/networth/assets', asset('Bike')));
  await a.t.call('DELETE', '/api/networth/assets/' + bike);
  await a.t.vault.syncNow();
  // A second round: the marks moved on with the saved version.
  await b.vault.syncNow();
  await a.t.call('POST', '/api/transactions', expense(m.acc, 'second'));
  await a.t.vault.syncNow();
  expect(rows(a.t, 'transactions', 'description')).toEqual(expect.arrayContaining(['first', 'second']));
  expect(rows(a.t, 'manual_assets', 'name')).toEqual(['House from B']);
});

const ask = async (t, method, url, body) => {
  const r = await t.window.fetch(url, { method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer x' }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) };
};

test('a shared expense never lands on a member added by the other device', async () => {
  let sent;
  const t = await awayAndBack('members@example.com', async (x) => idOf(await x.call('POST', '/api/split/groups', { name: 'Flat', currency: 'CAD' })), async (x, g) => {
    const alice = idOf((await ask(x, 'POST', `/api/split/groups/${g}/members`, { name: 'Alice' })).body);
    const old = x.state.engine.query('SELECT MIN(id) AS v FROM split_members')[0].v;
    sent = [
      await ask(x, 'POST', `/api/split/groups/${g}/expenses`, { paid_by: alice, description: 'by Alice', amount: 30 }),
      await ask(x, 'POST', `/api/split/groups/${g}/expenses`, { paid_by: old, description: 'for Alice', amount: 30, split_type: 'custom', shares: [{ member_id: alice, amount: 30 }] }),
      await ask(x, 'POST', `/api/split/groups/${g}/expenses`, { paid_by: old, description: 'known payer', amount: 9 }),
    ].map((r) => r.status);
  }, (y, g) => ask(y, 'POST', `/api/split/groups/${g}/members`, { name: 'Bob' }));
  expect(Math.max(...sent)).toBeLessThan(400);
  const bob = t.state.engine.query("SELECT id AS v FROM split_members WHERE name = 'Bob'")[0].v;
  expect(t.state.engine.query('SELECT description AS v FROM split_expenses WHERE paid_by = ?', [bob])).toEqual([]);
  expect(rows(t, 'split_expenses', 'description')).not.toContain('for Alice');
});

test('a known subscription can be deleted offline whatever numbers other new rows get; a new purchase stays cleared', async () => {
  const t = await awayAndBack('subs@example.com', async (x) => {
    const acc = idOf(await x.call('POST', '/api/accounts', { name: 'Shared', currency: 'CAD', balance: 100 }));
    const r = await ask(x, 'POST', '/api/subscriptions', { name: 'Old sub', amount: 5, currency: 'CAD', billing_cycle: 'monthly', start_date: '2026-12-01' });
    expect(r.status).toBeLessThan(400);
    return acc;
  }, async (x, acc) => {
    await x.call('POST', '/api/goals', { name: 'First goal', targetAmount: 5, currency: 'CAD' });
    const sub = x.state.engine.query('SELECT id AS v FROM subscriptions')[0].v;
    expect((await ask(x, 'DELETE', '/api/subscriptions/' + sub)).status).toBeLessThan(400);
    const tx = idOf(await x.call('POST', '/api/transactions', expense(acc, 'checked')));
    expect((await ask(x, 'POST', `/api/reconcile/${acc}/clear`, { txIds: [tx] })).status).toBeLessThan(400);
  }, (y, acc) => y.call('POST', '/api/transactions', expense(acc, 'from B')));
  expect(rows(t, 'subscriptions', 'name')).toEqual([]);
  expect(t.state.engine.query('SELECT description AS d, cleared AS c FROM transactions WHERE cleared = 1')).toEqual([{ d: 'checked', c: 1 }]);
});

test('a queue stored without marks keeps what came before the first unnamed row', async () => {
  const t = await awayAndBack('oldqueue@example.com', money, async (x, m) => {
    await x.call('POST', '/api/transactions', expense(m.acc, 'before'));
    await x.call('POST', '/api/goals/' + m.goal + '/contribute', { amount: 20 });
    for (const op of x.state.pending) { delete op.base; delete op.top; }
    await x.call('POST', '/api/goals', { name: 'Last', targetAmount: 1, currency: 'CAD' });
    for (const op of x.state.pending) { delete op.base; delete op.top; }
    await x.vault.syncNow();
  }, (y) => y.call('POST', '/api/networth/assets', asset('House from B')));
  expect(rows(t, 'transactions', 'description')).toContain('before');
  expect(t.state.engine.query("SELECT current_amount AS v FROM savings_goals WHERE name = 'Trip'")[0].v).toBe(20);
});

test('a list drawn before a conflict cannot change the rows of the other device', async () => {
  const a = await signUp('screen@example.com', 'Screen-Pass-1224!');
  const old = idOf(await a.t.call('POST', '/api/networth/assets', asset('Known to both')));
  await a.t.vault.syncNow();
  const other = newDevice();
  other.local.set('token', a.device.local.get('token'));
  const b = tab(other);
  b.state.loginCtx = { kdf: 'fm1', master: a.master };
  expect(await b.vault.ensureReady(await user(other))).toBe(true);
  a.t.net.offline = true;
  const bike = idOf(await a.t.call('POST', '/api/networth/assets', asset('Bike from A')));
  await sleep(1500);
  clearTimeout(a.t.state.syncTimer);
  await b.call('POST', '/api/networth/assets', asset('House from B'));
  await b.vault.syncNow();
  a.t.net.offline = false;
  a.t.net.dialog = true; // a form is open: the page is not reloaded under it
  await a.t.vault.syncNow();
  await sleep(50);
  expect(a.t.net.reloads || 0).toBe(0);
  const no = await ask(a.t, 'DELETE', '/api/networth/assets/' + bike);
  expect([no.status, no.body.code]).toEqual([409, 'OLD_SCREEN']);
  expect((await ask(a.t, 'PUT', '/api/networth/assets/' + old, asset('Known, edited'))).status).toBeLessThan(400);
  expect(rows(a.t, 'manual_assets', 'name')).toEqual(['Bike from A', 'House from B', 'Known, edited']);
  a.t.net.dialog = false;
  await a.t.vault.syncNow();
  await sleep(50);
  expect(a.t.net.reloads).toBeGreaterThan(0);
  const again = tab(a.device);
  expect(await again.vault.ensureReady(await user(a.device))).toBe(true);
  const now = again.state.engine.query("SELECT id AS v FROM manual_assets WHERE name = 'Bike from A'")[0].v;
  expect((await ask(again, 'DELETE', '/api/networth/assets/' + now)).status).toBeLessThan(400);
  expect(rows(again, 'manual_assets', 'name')).toEqual(['House from B', 'Known, edited']);
});

// Two open devices that both know the same empty vault.
async function pair(email) {
  const a = await signUp(email, 'Pair-Pass-1224!');
  await a.t.vault.syncNow();
  const other = newDevice();
  other.local.set('token', a.device.local.get('token'));
  const b = tab(other);
  b.state.loginCtx = { kdf: 'fm1', master: a.master };
  expect(await b.vault.ensureReady(await user(other))).toBe(true);
  return [a.t, b];
}

test('a row added while the other version is downloading keeps its number off the rows of the other device', async () => {
  const [a, b] = await pair('late@example.com');
  a.net.dialog = true;
  await b.call('POST', '/api/networth/assets', asset('House from B'));
  await b.call('POST', '/api/networth/assets', asset('Boat from B'));
  await b.vault.syncNow();
  await a.call('POST', '/api/networth/assets', asset('Bike from A'));
  let late;
  a.net.slow = async () => { late = idOf(await a.call('POST', '/api/networth/assets', asset('Late from A'))); };
  await a.vault.syncNow();
  expect(late).toBe(2);
  expect((await ask(a, 'DELETE', '/api/networth/assets/' + late)).status).toBe(409);
  expect(rows(a, 'manual_assets', 'name')).toEqual(['Bike from A', 'Boat from B', 'House from B', 'Late from A']);
});

test('after a refusal the page is loaded again even if a screen has written defaults meanwhile', async () => {
  const [a, b] = await pair('promised@example.com');
  a.net.dialog = true;
  await b.call('POST', '/api/networth/assets', asset('House from B'));
  await b.vault.syncNow();
  const bike = idOf(await a.call('POST', '/api/networth/assets', asset('Bike from A')));
  await a.vault.syncNow();
  await sleep(1500);
  clearTimeout(a.state.syncTimer); // nothing is waiting to be uploaded any more
  a.state.engine.dirty = true; // what a read that writes leaves behind
  a.net.dialog = false;
  await sleep(50);
  expect(a.net.reloads || 0).toBe(0);
  a.net.offline = true;
  expect((await ask(a, 'DELETE', '/api/networth/assets/' + bike)).status).toBe(409);
  await sleep(3000);
  expect(a.net.reloads || 0).toBe(0); // nothing could be stored: no reload, no loop
  a.net.offline = false;
  expect((await ask(a, 'DELETE', '/api/networth/assets/' + bike)).status).toBe(409);
  await sleep(3500);
  expect(a.net.reloads).toBeGreaterThan(0);
  expect(rows(a, 'manual_assets', 'name')).toEqual(['Bike from A', 'House from B']);
}, 30000);

test('after two conflicts in a row the first numbers on the page are still guarded', async () => {
  const [a, b] = await pair('twice@example.com');
  a.net.dialog = true;
  await b.call('POST', '/api/networth/assets', asset('House from B'));
  await b.vault.syncNow();
  const bike = idOf(await a.call('POST', '/api/networth/assets', asset('Bike from A')));
  await a.vault.syncNow();
  await b.call('POST', '/api/networth/assets', asset('Car from B'));
  await b.vault.syncNow();
  await a.call('POST', '/api/networth/assets', asset('After'));
  await a.vault.syncNow();
  expect((await ask(a, 'DELETE', '/api/networth/assets/' + bike)).status).toBe(409);
  expect(rows(a, 'manual_assets', 'name')).toEqual(['After', 'Bike from A', 'Car from B', 'House from B']);
});

test('a conflict without rows made here does not reload the page', async () => {
  const a = await signUp('calm@example.com', 'Calm-Pass-1224!');
  const old = idOf(await a.t.call('POST', '/api/networth/assets', asset('Known to both')));
  await a.t.vault.syncNow();
  const other = newDevice();
  other.local.set('token', a.device.local.get('token'));
  const b = tab(other);
  b.state.loginCtx = { kdf: 'fm1', master: a.master };
  expect(await b.vault.ensureReady(await user(other))).toBe(true);
  await b.call('POST', '/api/networth/assets', asset('House from B'));
  await b.vault.syncNow();
  await a.t.call('PUT', '/api/networth/assets/' + old, asset('Known, edited'));
  await a.t.vault.syncNow();
  await sleep(50);
  expect(a.t.net.reloads || 0).toBe(0);
  expect(rows(a.t, 'manual_assets', 'name')).toEqual(['House from B', 'Known, edited']);
});

test('an upload the page never heard back from is not applied twice', async () => {
  const a = await signUp('deaf@example.com', 'Deaf-Pass-1223!');
  await a.t.vault.syncNow();
  a.t.net.deaf = true;
  await a.t.call('POST', '/api/accounts', { name: 'First', currency: 'CAD', balance: 1 });
  a.t.vault.syncNow(); // at once: the save queued by the request itself is still running
  await sleep(1500);
  await a.t.call('POST', '/api/accounts', { name: 'While in flight', currency: 'CAD', balance: 2 });
  await sleep(500);
  clearTimeout(a.t.state.syncTimer);

  const again = tab(a.device);
  expect(await again.vault.ensureReady(await user(a.device))).toBe(true);
  await again.vault.syncNow();
  expect(await names(again)).toEqual(['First', 'While in flight']);
});

// Device A: the server takes its upload, then device B saves on top before A learns about it.
async function otherDeviceSavesOnTop(email, password, lost) {
  const a = await signUp(email, password);
  const made = await a.t.call('POST', '/api/accounts', { name: 'Shared', currency: 'CAD', balance: 100 });
  await a.t.vault.syncNow();
  a.t.net[lost] = true;
  await a.t.call('POST', '/api/accounts', { name: 'Sent but unheard', currency: 'CAD', balance: 5 });
  await a.t.call('POST', '/api/transactions', { accountId: made.id, amount: 3, type: 'expense', description: 'unheard coffee', category: 'Food', date: '2026-12-20' });
  clearTimeout(a.t.state.syncTimer);
  a.t.vault.syncNow().catch(() => {});
  await sleep(700);

  const other = newDevice();
  other.local.set('token', a.device.local.get('token'));
  const b = tab(other);
  b.state.loginCtx = { kdf: 'fm1', master: a.master };
  expect(await b.vault.ensureReady(await user(other))).toBe(true);
  await b.call('POST', '/api/accounts', { name: 'From B', currency: 'CAD', balance: 1 });
  await b.vault.syncNow();
  return a;
}
async function expectOnce(t) {
  expect(await names(t)).toEqual(['From B', 'Sent but unheard', 'Shared']);
  expect((await listTx(t)).filter((x) => x.description === 'unheard coffee')).toHaveLength(1);
}

test('an unheard upload is not applied twice after another device saved on top and the page reloaded', async () => {
  const a = await otherDeviceSavesOnTop('deaf2@example.com', 'Deaf-Pass-1224!', 'deaf');
  const again = tab(a.device);
  expect(await again.vault.ensureReady(await user(a.device))).toBe(true);
  await again.vault.syncNow();
  await expectOnce(again);
});

test('an upload whose answer was lost is not applied twice in the same tab', async () => {
  const a = await otherDeviceSavesOnTop('lost@example.com', 'Lost-Pass-1224!', 'lose');
  clearTimeout(a.t.state.syncTimer);
  await a.t.vault.syncNow();
  await expectOnce(a.t);
});

test('a request that waited for the vault goes out with the session token of that moment', async () => {
  const a = await signUp('stale@example.com', 'Stale-Pass-1224!');
  const again = tab(a.device);
  // Made under the lock screen with a token that is replaced before the vault opens.
  const early = again.window.fetch('/api/feedback/mine?trigger=day3', { headers: { Authorization: 'Bearer replaced-meanwhile' } });
  expect(await again.vault.ensureReady(await user(a.device))).toBe(true);
  expect((await early).status).toBe(200);
});

test('after a reset without a key the person erases the vault and gets an empty working one', async () => {
  const a = await signUp('erase@example.com', 'Before-Pass-1223!');
  await a.t.call('POST', '/api/accounts', { name: 'Old account', currency: 'CAD', balance: 100 });
  await a.t.vault.syncNow();
  const db = require('../db/database');
  const uid = a.user.id;
  await db.run(`INSERT INTO personal_access_tokens (user_id, name, token_hash) VALUES (?, 'x', 'h-erase')`, [uid]);
  await db.run(`INSERT INTO invoice_links (token, user_id, invoice_id) VALUES ('tok-erase', ?, 1)`, [uid]);

  const url = (body) => ctx.request.post('/api/vault/erase').set('Authorization', `Bearer ${a.device.local.get('token')}`).send(body);
  const auth = await C.authToken(a.master);
  const wrong = await C.authToken(await C.deriveMaster('not-the-password', a.salt, FAST));
  expect((await url({ auth_token: auth })).body.code).toBe('CONFIRM_REQUIRED');
  expect((await url({ confirm: 'ERASE', auth_token: wrong })).body.code).toBe('wrong_password');
  expect((await url({ confirm: 'ERASE' })).status).toBe(400);
  expect((await db.get('SELECT COUNT(*) AS n FROM user_vaults WHERE user_id = ?', [uid])).n).toBe(1);

  const done = await url({ confirm: 'ERASE', auth_token: auth });
  expect(done.status).toBe(200);
  for (const t of ['user_vaults', 'personal_access_tokens', 'invoice_links']) {
    expect((await db.get(`SELECT COUNT(*) AS n FROM ${t} WHERE user_id = ?`, [uid])).n).toBe(0);
  }
  // The session that asked goes on with its new token; the old one is over.
  expect((await ctx.request.get('/api/auth/me').set('Authorization', `Bearer ${a.device.local.get('token')}`)).status).toBe(401);
  a.device.local.set('token', done.body.token);

  // The same browser still holds the key and the copy of the erased vault: both are dropped.
  const next = tab(a.device);
  next.state.loginCtx = { kdf: 'fm1', master: a.master };
  expect(await next.vault.ensureReady(await user(a.device))).toBe(true);
  expect(await names(next)).toEqual([]);
  await next.call('POST', '/api/accounts', { name: 'New start', currency: 'CAD', balance: 5 });
  await next.vault.syncNow();
  expect(await names(next)).toEqual(['New start']);
  expect((await db.get('SELECT vault_state FROM users WHERE id = ?', [uid])).vault_state).toBe('active');
});

// 01.01.2027: after «Your account is deleted» the page said the latest changes «stay encrypted on this
// device», and the copy and its key really stayed.
describe('a deleted account leaves nothing on the device', () => {
  const left = (a) => [...a.device.idb.keys()].filter((k) => String(k).endsWith(':' + a.user.id));

  test('unsent changes: no copy, no key, no upload, no message', async () => {
    const a = await signUp('gone@example.com', 'Gone-Pass-0101!');
    const said = [];
    a.t.window.showNotification = (m) => said.push(m);
    await a.t.call('POST', '/api/accounts', { name: 'Never sent', currency: 'CAD', balance: 5 });
    a.device.idb.set('protect:' + a.user.id, { password: true }); // Google without a vault password: sign-out keeps its key
    expect(left(a).length).toBeGreaterThan(1);
    const before = a.t.state.version;
    await a.t.vault.onLogout({ erase: true });
    await sleep(1500); // longer than the delayed upload
    expect(left(a)).toEqual([]);
    expect(said).toEqual([]);
    expect((await (await fetch(base + '/api/vault/meta', { headers: { Authorization: 'Bearer ' + a.device.local.get('token') } })).json()).version).toBe(before);
  });

  test('an upload in flight does not write the copy back', async () => {
    const a = await signUp('flight@example.com', 'Flight-Pass-0101!');
    await a.t.call('POST', '/api/accounts', { name: 'On its way', currency: 'CAD', balance: 5 });
    a.t.vault.syncNow().catch(() => {});
    await a.t.vault.onLogout({ erase: true });
    await sleep(1500);
    expect(left(a)).toEqual([]);
  });

  test('a plain sign-out still keeps what the server did not take', async () => {
    const a = await signUp('kept@example.com', 'Kept-Pass-0101!');
    const said = [];
    a.t.window.showNotification = (m) => said.push(m);
    a.t.net.offline = true;
    await a.t.call('POST', '/api/accounts', { name: 'Offline', currency: 'CAD', balance: 5 });
    await a.t.vault.onLogout();
    expect(left(a)).toContain('blob:' + a.user.id);
    expect(said).toHaveLength(1);
  });
});
