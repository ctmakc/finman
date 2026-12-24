// test/weekly-1207-uploads.test.js — weekly review 07.12.
// 1) The only iPhone statement of the week failed twice: the service worker re-sent the
//    multipart POST and Safari cut the file body; the server answered with busboy's raw
//    «Unexpected end of form». Uploads now bypass the service worker; a cut upload gets a
//    plain message and a statement_read_failed event.
// 2) The import wizard offered demo accounts first: a CSV went into «Demo · Everyday chequing».
//    Demo and hidden accounts are no target; with no own account the default is «New account».
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { makeApp } = require('./helpers/app');

const AUTH = (t) => ({ Authorization: `Bearer ${t}` });

describe('statement upload cut on the way', () => {
  let ctx;
  beforeAll(async () => { ctx = await makeApp(); });
  afterAll(async () => { await ctx.close(); });

  test('a cut multipart body: 400 in plain words, journalled', async () => {
    const B = 'fmcut1207';
    const body = `--${B}\r\nContent-Disposition: form-data; name="consent"\r\n\r\n1\r\n` +
      `--${B}\r\nContent-Disposition: form-data; name="file"; filename="statement.jpg"\r\nContent-Type: image/jpeg\r\n\r\n\xff\xd8\xff partial`;
    const r = await ctx.request.post('/api/statements/read').set(AUTH(ctx.token))
      .set('Content-Type', `multipart/form-data; boundary=${B}`).send(body);
    expect(r.status).toBe(400);
    expect(r.body).toMatchObject({ code: 'UPLOAD', reason: 'UPLOAD_CUT' });
    expect(r.body.message).toMatch(/did not arrive in full/);
    expect(r.body.message).not.toMatch(/Unexpected end of form/);
    const { query } = require('../db/database');
    let ev = [];
    for (let i = 0; i < 20 && !ev.length; i += 1) {
      ev = await query(`SELECT props FROM analytics_events WHERE user_id = ? AND event = 'statement_read_failed'`, [ctx.userId]);
      if (!ev.length) await new Promise((res) => setTimeout(res, 50));
    }
    expect(ev).toHaveLength(1);
    expect(JSON.parse(ev[0].props)).toMatchObject({ code: 'UPLOAD_CUT', route: 'read' });
  });

  test('no file at all keeps the old answer', async () => {
    const r = await ctx.request.post('/api/statements/read').set(AUTH(ctx.token)).field('consent', '1');
    expect(r.status).toBe(400);
    expect(r.body).toMatchObject({ code: 'UPLOAD', message: 'No file uploaded' });
  });
});

describe('service worker leaves uploads alone', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
  const listeners = {};
  const sandbox = {
    self: { addEventListener: (t, fn) => { listeners[t] = fn; }, location: { origin: 'https://app.finman.money' }, skipWaiting() {}, clients: { claim() {} } },
    caches: { open: async () => ({ addAll: async () => {}, put: async () => {} }), keys: async () => [], match: async () => null, delete: async () => true },
    fetch: async () => ({ ok: true }), Response, URL, console, setTimeout, clearTimeout, Promise,
  };
  sandbox.self.self = sandbox.self;
  vm.runInNewContext(src, sandbox);
  const dispatch = (method, url, contentType) => {
    let responded = false;
    listeners.fetch({
      request: { method, url, mode: 'cors', headers: { get: (h) => (h.toLowerCase() === 'content-type' ? contentType : null) } },
      respondWith: () => { responded = true; },
    });
    return responded;
  };

  test('multipart POST to /api is not intercepted', () => {
    expect(dispatch('POST', 'https://app.finman.money/api/statements/read', 'multipart/form-data; boundary=x')).toBe(false);
    expect(dispatch('POST', 'https://app.finman.money/api/bank-api/import/preview', 'multipart/form-data; boundary=y')).toBe(false);
  });
  test('JSON POST and GET to /api still go through apiNetworkOnly', () => {
    expect(dispatch('POST', 'https://app.finman.money/api/transactions', 'application/json')).toBe(true);
    expect(dispatch('GET', 'https://app.finman.money/api/accounts', null)).toBe(true);
  });
});

describe('import wizard targets', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'bank-api.js'), 'utf8');
  const start = src.indexOf('function bankImportTargets()');
  const end = src.indexOf('function bankRefreshCurrentPage()');
  const run = (accounts) => {
    const sb = { appState: { accounts } };
    vm.runInNewContext(`${src.slice(start, end)}; out = bankImportTargets().map((a) => a.id);`, sb);
    return sb.out;
  };

  test('demo and hidden accounts are never a target', () => {
    expect(run([
      { id: 1, name: 'Demo · Everyday chequing', is_demo: 1 },
      { id: 2, name: 'Demo · Visa card', is_demo: 1, is_active: 0 },
      { id: 3, name: 'RBC', is_demo: 0, is_active: 1 },
      { id: 4, name: 'Old', is_demo: 0, is_active: 0 },
    ])).toEqual([3]);
    expect(run({ all: [{ id: 5, is_demo: 1 }] })).toEqual([]);
  });

  test('with only demo accounts the wizard starts on «New account» and CSV can go on', () => {
    expect(src).toMatch(/accountId: accounts\.length > 1 \? '' : accounts\[0\] \? accounts\[0\]\.id : '__new'/);
    expect(src).toMatch(/<option value="__new" \$\{state\.accountId === '__new' \? 'selected' : ''\}>New account<\/option>/);
    expect(src).toMatch(/id="biw-next" \$\{state\.file \? '' : 'disabled'\}/);
    expect(src).toMatch(/target = await bankCreateImportAccount\(p\)/);
  });
});
