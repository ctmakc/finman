// test/e2e/vault-erase.cjs — real Chromium: a forgotten password without a key → «start with an
// empty vault»; then an offline edit that survives a reload, and the import wizard asking which
// account a file belongs to.
//   BASE=http://127.0.0.1:PORT RESET_CMD='node test/e2e/make-reset.cjs /path/db' SHOTS=dir node test/e2e/vault-erase.cjs
// STATIC=dir serves the page files from a checkout and sends only /api to BASE (live check).
'use strict';
const { chromium } = require('playwright');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const { BASE, RESET_CMD, STATIC, SHOTS = '/tmp/erase-shots' } = process.env;
fs.mkdirSync(SHOTS, { recursive: true });
const email = `erase-test-${Date.now()}@finman-smoke.test`;
const OLD = 'old-Violet-7312', NEW = 'new-Harbour-9941';
const ok = (cond, what) => { if (!cond) throw new Error('FAILED: ' + what); console.log('ok', what); };
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.webp': 'image/webp' };
let requests = 0;

const inApp = (p) => p.waitForFunction(() => window.FMVault && FMVault.status().mode === 'vault' && !document.getElementById('fmv-overlay'), null, { timeout: 60000 });
const saved = (p) => p.waitForFunction(() => { const s = FMVault.status(); return s.mode === 'vault' && !s.dirty && !s.pending; }, null, { timeout: 30000 })
  .catch(async (e) => { console.log('unsaved', await p.evaluate(() => JSON.stringify({ s: FMVault.status(), v: FMVault._state.version, f: FMVault._state.saveFails, ops: FMVault._state.pending.map((o) => o.method + ' ' + o.url), o: !!document.getElementById('fmv-overlay'), text: document.body.innerText.slice(0, 300) }))); throw e; });
const api = (p, url, body) => p.evaluate(async ([u, b]) => (await window.fetchWithAuth(u, b ? { method: 'POST', body: JSON.stringify(b) } : {})).json(), [url, body]);
const names = async (p) => { const j = await api(p, '/api/accounts'); return ([j, j.all, j.own, j.data].find(Array.isArray) || []).map((a) => a.name).sort(); };
async function shot(p, name) {
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await p.setViewportSize({ width: w, height: h });
    await p.waitForTimeout(400);
    await p.screenshot({ path: `${SHOTS}/${name}-${w}.png` });
    const over = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    ok(over <= 0, `${name} at ${w}: no sideways scroll`);
  }
}
const signIn = async (p, password) => {
  await p.click('.auth-tab[data-tab="login"]').catch(() => {});
  await p.fill('#login-username', email); await p.fill('#login-password', password);
  await p.click('#login-form button[type=submit]');
};

(async () => {
  const browser = await chromium.launch();
  const mk = async () => {
    const c = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block', locale: 'en-CA' });
    const p = await c.newPage();
    p.on('pageerror', (e) => console.log('pageerror:', e.message));
    await c.route('**/*', (r) => {
      const u = new URL(r.request().url());
      if (u.origin !== new URL(BASE).origin) return r.abort();
      if (u.pathname.startsWith('/api/')) {
        if (/^\/api\/t(\/|$)/.test(u.pathname)) return r.fulfill({ status: 204, body: '' });
        requests += 1; if (requests > 150) return r.abort();
        return r.fallback();
      }
      if (!STATIC) return r.fallback();
      let f = path.join(STATIC, path.normalize(u.pathname));
      if (!f.startsWith(STATIC) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.extname(f) ? null : path.join(STATIC, 'index.html');
      if (!f) return r.fulfill({ status: 404, body: '' });
      return r.fulfill({ status: 200, contentType: TYPES[path.extname(f)] || 'application/octet-stream', body: fs.readFileSync(f) });
    });
    return p;
  };
  try {
    const first = await mk();
    await first.goto(BASE + '/?signup&fm_qa=1');
    await first.fill('#register-email', email); await first.fill('#register-password', OLD);
    await first.click('#register-form button[type=submit]');
    await inApp(first);
    await api(first, '/api/accounts', { name: 'Old records', type: 'checking', currency: 'CAD', balance: 41 });
    await saved(first);
    ok((await names(first)).includes('Old records'), 'account with old records saved');
    await first.context().close();

    // Forgot the password; no key, no device.
    const token = crypto.randomBytes(32).toString('hex');
    execSync(`${RESET_CMD} '${email}' ${crypto.createHash('sha256').update(token).digest('hex')}`, { stdio: 'inherit' });
    const p = await mk();
    await p.goto(`${BASE}/reset-password?fm_qa=1#reset=${token}`);
    await p.waitForSelector('#reset-password', { state: 'visible' });
    await p.fill('#reset-password', NEW); await p.click('#reset-submit');
    await p.waitForFunction(() => document.getElementById('login-notice').textContent);
    await shot(p, '1-reset-done');
    await signIn(p, NEW);
    await p.waitForSelector('.fmv-erase');
    await shot(p, '2-locked');
    await p.click('.fmv-erase');
    await p.waitForSelector('#fmv-erase-pw');
    const go = '.fmv-form button[type=submit]';
    ok(await p.isDisabled(go), 'delete button waits for the password and the box');
    await p.fill('#fmv-erase-pw', 'not-the-password'); await p.check('#fmv-erase-ok'); await p.click(go);
    await p.waitForSelector('.fmv-err:not([hidden])');
    ok(/current password/.test(await p.textContent('.fmv-err')), 'a wrong password deletes nothing');
    await shot(p, '3-confirm');
    await p.fill('#fmv-erase-pw', NEW); await p.click(go);
    await inApp(p);
    ok((await names(p)).length === 0, 'an empty working vault: no accounts');
    await p.waitForTimeout(1500);
    await shot(p, '4-empty');
    await api(p, '/api/accounts', { name: 'New start', type: 'checking', currency: 'CAD', balance: 5, bankName: 'RBC' });
    await saved(p);
    ok((await names(p)).join() === 'New start', 'the new vault takes data');

    // Offline edit on this device, another device saves meanwhile, reload.
    await p.route('**/api/vault/blob', (r) => (r.request().method() === 'PUT' ? r.abort() : r.fallback()));
    await api(p, '/api/accounts', { name: 'Offline cash', type: 'cash', currency: 'CAD', balance: 9, bankName: 'TD' });
    await p.waitForTimeout(2000);
    const q = await mk();
    await q.goto(BASE + '/?fm_qa=1');
    await signIn(q, NEW);
    await inApp(q);
    await api(q, '/api/accounts', { name: 'Other device', type: 'cash', currency: 'CAD', balance: 1, bankName: 'BMO' });
    await saved(q);
    await q.context().close();
    await p.unroute('**/api/vault/blob');
    p.on('console', (m) => { if (/Vault/.test(m.text())) console.log('console:', m.text().slice(0, 200)); });
    const stored = () => p.evaluate(() => new Promise((res) => {
      const q = indexedDB.open('finman-vault', 1);
      q.onsuccess = () => { const s = q.result.transaction('kv').objectStore('kv'); const k = s.getAllKeys(); k.onsuccess = () => { const b = k.result.find((x) => x.startsWith('blob:')); const g = s.get(b); g.onsuccess = () => res(JSON.stringify({ v: g.result && g.result.version, dirty: g.result && g.result.dirty, ops: g.result && !!g.result.ops, inflight: g.result && g.result.inflight && g.result.inflight.to, meta: FMVault._state.version, pending: FMVault._state.pending.length })); }; };
    }));
    console.log('before reload', await stored(), await names(p));
    await p.reload();
    await inApp(p);
    console.log('after reload', await stored(), await names(p));
    await saved(p);
    ok((await names(p)).join() === 'New start,Offline cash,Other device', 'the offline edit survived the reload');

    // A file that names no bank, several accounts: the wizard asks.
    await p.evaluate(() => { showImportWizard({}); });
    await p.waitForSelector('#biw-file', { state: 'attached' });
    ok(await p.inputValue('#biw-account') === '', 'no account is preselected');
    await p.setInputFiles('#biw-file', { name: 'test.csv', mimeType: 'text/csv', buffer: Buffer.from('Date,Description,Amount\n2026-12-01,TEST GROCER,-42.10\n') });
    await p.click('#biw-next');
    await p.waitForSelector('#biw-target');
    ok(await p.inputValue('#biw-target') === '' && await p.isDisabled('#biw-commit'), 'Import waits for the account');
    await shot(p, '5-import-asks');
    const value = await p.$eval('#biw-target option:nth-child(2)', (o) => o.value);
    await p.selectOption('#biw-target', value);
    await p.waitForFunction(() => { const b = document.getElementById('biw-commit'); return b && !b.disabled; });
    ok(true, 'after the choice the rows can be imported');
    console.log('ALL OK', email, 'api requests', requests);
  } catch (e) {
    console.log(e.message.slice(0, 400), 'account', email, 'api requests', requests);
    process.exitCode = 1;
  }
  await browser.close();
})();
