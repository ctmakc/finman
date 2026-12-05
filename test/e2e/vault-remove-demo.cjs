// test/e2e/vault-remove-demo.cjs — 05.12, user 94 (encrypted account): the server queues «remove_demo»
// and the browser engine removes the demo set at the next sign-in; own rows stay, including rows the
// person put into a demo account (they move to «My entries · …»).
//
//   BASE=http://127.0.0.1:PORT DB=path/to/stand.db SHOTS=dir node test/e2e/vault-remove-demo.cjs
//
// 1. A test user (…@finman-smoke.test) signs up (vault account), the example loads. In the encrypted
//    database we recreate what user 94 had: the demo accounts hidden the old way (is_active = 0),
//    the demo set made earlier, an own account with a row, an own row typed into the demo chequing.
// 2. The job is queued with scripts/vault-action.js against the stand DB (as on prod).
// 3. A fresh browser signs in: the job runs before the app shows, the vault is uploaded, the job is
//    closed on the server with counters; /api/onboarding/state says demo:false, own rows are there.
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { chromium } = require('playwright');

const BASE = (process.env.BASE || '').replace(/\/$/, '');
const DB = process.env.DB || '';
const SHOTS = process.env.SHOTS || '';
const OWN = 'MY OWN GROCERIES 0512';
const OWN_IN_DEMO = 'MY RENT TYPED INTO DEMO 0512';
const DEMO_RE = /NETFLIX\.COM|PAYROLL DEPOSIT|LOBLAWS|TIM HORTONS|Demo · /;
let bad = 0;
const check = (name, ok, extra = '') => { console.log(ok ? 'ok  ' : 'FAIL', name, extra === '' ? '' : String(extra)); if (!ok) bad += 1; };
const note = (name, extra = '') => console.log('info', name, extra === '' ? '' : String(extra));
const shot = async (p, n, full) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${n}.png`, fullPage: Boolean(full) }); };
const JSONH = { 'Content-Type': 'application/json' };
const appApi = (page, url, opts) => page.evaluate(async ([u, o]) => {
  const r = await fetchWithAuth(u, o || {});
  let body = null; try { body = await r.json(); } catch (_) { /* empty */ }
  return { status: r.status, body };
}, [url, opts || null]);
const data = (r) => r && r.body && (r.body.data !== undefined ? r.body.data : r.body);
const pickList = (x) => (Array.isArray(x) ? x : x && typeof x === 'object' ? (pickList(x.data) || pickList(x.accounts) || pickList(x.all) || pickList(x.own)) : null);
const ROOT = path.resolve(__dirname, '..', '..');
const script = (...args) => execFileSync('node', ['scripts/vault-action.js', ...args], { cwd: ROOT, env: { ...process.env, DATABASE_PATH: DB }, encoding: 'utf8' });

async function signIn(page, email, password) {
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.auth-tab[data-tab=login]', { timeout: 30000 });
  await page.click('.auth-tab[data-tab=login]');
  await page.fill('#login-username', email);
  await page.fill('#login-password', password);
  await page.click('#login-form button[type=submit]');
  await page.waitForSelector('#main-content', { timeout: 60000 });
  await page.waitForFunction(() => window.FMVault && FMVault.status().mode === 'vault', null, { timeout: 60000 });
}
const engineSql = (page, sql) => page.evaluate((q) => FMVault._state.engine.query(q), sql);

async function newPage(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1464, height: 751 }, locale: 'en-US', serviceWorkers: 'block' });
  await ctx.route(/clarity\.ms|googletagmanager|google-analytics|stats\.finman\.money/, (r) => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', (e) => { console.log('PAGEERR', e.message); bad += 1; });
  page.on('dialog', (d) => d.accept());
  page.on('console', (m) => { if (/Vault job/.test(m.text())) console.log('console:', m.text()); });
  return { ctx, page };
}

(async () => {
  if (!BASE || !DB) throw new Error('BASE and DB are required');
  const stamp = Date.now();
  const email = `vault-demo-${stamp}@finman-smoke.test`; const password = `Vd-${stamp}-x9`;
  const browser = await chromium.launch();
  let page;
  try {
    // ---- 1. the state user 94 had
    const reg = await fetch(`${BASE}/api/auth/register`, { method: 'POST', headers: JSONH, body: JSON.stringify({ email, password, fullName: 'Vault Demo Test' }) });
    check('sign up', reg.ok, reg.status);
    ({ page } = await newPage(browser));
    await signIn(page, email, password);
    const me = data(await appApi(page, '/api/auth/me'));
    const uid = (me && (me.id || (me.user && me.user.id)));
    check('vault mode on', true, JSON.stringify(await page.evaluate(() => FMVault.status())));
    await appApi(page, '/api/onboarding/demo', { method: 'POST', headers: JSONH, body: JSON.stringify({ currency: 'CAD' }) });
    const acc = data(await appApi(page, '/api/accounts', { method: 'POST', headers: JSONH, body: JSON.stringify({ name: 'My bank', account_type: 'checking', currency: 'CAD', balance: 500 }) }));
    const accId = acc && (acc.id || (acc.account && acc.account.id));
    const today = new Date().toISOString().slice(0, 10);
    const tx = await appApi(page, '/api/transactions', { method: 'POST', headers: JSONH, body: JSON.stringify({ accountId: accId, date: today, description: OWN, category: 'Groceries', amount: -42.1, type: 'expense' }) });
    check('own transaction created', tx.status < 300, tx.status);
    // The demo set was made two days ago, then hidden on the Accounts page by the old code; a row
    // was typed into the demo chequing yesterday.
    await page.evaluate(async ([own]) => {
      const e = FMVault._state.engine;
      e.query(`UPDATE accounts SET created_at = datetime('now','-2 days'), is_active = 0 WHERE is_demo = 1`);
      e.query(`UPDATE transactions SET created_at = datetime('now','-2 days') WHERE account_id IN (SELECT id FROM accounts WHERE is_demo = 1)`);
      const chq = e.query(`SELECT id, user_id FROM accounts WHERE is_demo = 1 AND account_type = 'checking'`)[0];
      e.query(`INSERT INTO transactions (account_id, user_id, date, description, category, amount, type, created_at)
               VALUES (${chq.id}, ${chq.user_id}, date('now','-1 day'), '${own}', 'Housing', -1500, 'expense', datetime('now','-1 day'))`);
      e.dirty = true;
      await FMVault.syncNow();
    }, [OWN_IN_DEMO]);
    const counts = await engineSql(page, `SELECT
      (SELECT COUNT(*) FROM accounts WHERE is_demo = 1) AS demoAcc,
      (SELECT COUNT(*) FROM transactions t JOIN accounts a ON a.id = t.account_id WHERE a.is_demo = 1) AS demoRows,
      (SELECT COUNT(*) FROM transactions t JOIN accounts a ON a.id = t.account_id WHERE a.is_demo = 0) AS ownRows`);
    note('before (in the encrypted database)', JSON.stringify(counts[0]));
    const st0 = data(await appApi(page, '/api/onboarding/state'));
    check('before: state says demo', st0 && st0.demo === true, JSON.stringify(st0));
    check('before: vault synced', (await page.evaluate(() => FMVault.status())).dirty === false);
    await shot(page, 'before-dashboard');
    await page.context().close();

    // ---- 2. the server queues the job (prod: docker exec finman node scripts/vault-action.js add …)
    const q = JSON.parse(script('add', '--user', String(uid), '--action', 'remove_demo', '--note', 'e2e'));
    check('job queued', q.queued === true, JSON.stringify(q));

    // ---- 3. next sign-in on a fresh device
    ({ page } = await newPage(browser));
    await signIn(page, email, password);
    await page.waitForTimeout(2500);
    const jobs = JSON.parse(script('list', '--user', String(uid)));
    const job = jobs.find((j) => j.id === q.id);
    check('job closed on the server', Boolean(job && job.done_at), JSON.stringify(job));
    const res = job && job.result ? JSON.parse(job.result) : {};
    note('job result (counters only)', JSON.stringify(res));
    check('result: demo gone, own rows kept', res.demoAccountsAfter === 0 && res.demoRowsAfter === 0 && res.ownRowsAfter === res.ownRowsBefore + 1, JSON.stringify(res));
    const meta = await page.evaluate(async () => (await fetch('/api/vault/meta', { headers: { Authorization: 'Bearer ' + localStorage.getItem('token') } })).json());
    check('meta: no pending jobs', Array.isArray(meta.actions) && meta.actions.length === 0, JSON.stringify(meta.actions));
    const st = data(await appApi(page, '/api/onboarding/state'));
    check('state after: demo:false, 0 demo accounts, 0 demo rows', st && st.demo === false && st.demoAccounts === 0 && st.demoTransactions === 0, JSON.stringify(st));
    check('state after: 2 own rows', st && st.ownTransactions === 2, st && st.ownTransactions);
    const accs = (pickList(data(await appApi(page, '/api/accounts'))) || []).map((a) => a.name);
    check('accounts: My bank + My entries · Everyday chequing, no demo', accs.includes('My bank') && accs.includes('My entries · Everyday chequing') && !accs.some((n) => /^Demo/.test(n)), JSON.stringify(accs));
    await page.evaluate(() => navigateTo('transactions'));
    await page.waitForSelector('#transactions-list', { timeout: 30000 });
    await page.waitForTimeout(2500);
    const list = await page.innerText('#main-content');
    check('/transactions: both own rows', list.includes(OWN) && list.includes(OWN_IN_DEMO));
    check('/transactions: no demo rows', !DEMO_RE.test(list));
    await shot(page, 'after-transactions');
    await page.evaluate(() => navigateTo('settings'));
    await page.waitForSelector('#demo-settings', { timeout: 20000 });
    await page.waitForFunction(() => document.getElementById('demo-settings-status').textContent.trim(), null, { timeout: 20000 });
    const status = await page.evaluate(() => document.getElementById('demo-settings-status').textContent.trim());
    check('Settings: «no demo data»', /no demo data/i.test(status), status);
    await page.locator('#demo-settings').scrollIntoViewIfNeeded();
    await shot(page, 'after-settings');
    // A third sign-in does nothing more (the job is closed).
    const again = JSON.parse(script('list', '--user', String(uid))).filter((j) => !j.done_at);
    check('no job left open', again.length === 0);
  } catch (e) {
    console.log('ERROR', e.stack || e.message);
    bad += 1;
    if (page) await shot(page, 'error').catch(() => {});
  } finally {
    await browser.close();
    console.log(bad ? `FAILED: ${bad}` : 'ALL OK', email);
    process.exit(bad ? 1 : 0);
  }
})();
