// test/e2e/demo-hidden-settings.cjs — bug report 05.12 from /settings at 1464x751:
// «I am still seeing demo data and no way to remove it».
//
//   BASE=https://app.finman.money SHOTS=dir STATE=file MODE=prepare node test/e2e/demo-hidden-settings.cjs
//   BASE=https://app.finman.money SHOTS=dir STATE=file MODE=verify  node test/e2e/demo-hidden-settings.cjs
//   BASE=https://app.finman.money SHOTS=dir node test/e2e/demo-hidden-settings.cjs        (both, one run)
//
// What the person did (journal of user 94): the example loaded, then they deleted both demo accounts on
// the Accounts page, loaded the example again, imported their own statement and opened Settings.
// Before the fix «Delete» only hid a demo account (is_active = 0) and left its rows; loading the
// example again brought the rows back but not the accounts, and /api/onboarding/state said demo:false:
// no strip, no menu item, Settings said «There is no demo data».
//
// prepare: a test user (…@finman-smoke.test: no owner mail, no analytics) at 1464x751 goes the same way,
//          Settings is shot («before»), the login goes to STATE (scratch file, not the shots folder).
// verify:  the same user signs in at 1464x751, Settings shows «Remove demo data» inside the window,
//          the button removes the demo set, own rows stay; shots «after» + full pages 390 and 1440;
//          the test user is deleted (KEEP=1 keeps it).
'use strict';
const fs = require('fs');
const { chromium } = require('playwright');

const BASE = (process.env.BASE || '').replace(/\/$/, '');
const SHOTS = process.env.SHOTS || '';
const MODE = process.env.MODE || 'full';
const STATE = process.env.STATE || '';
const W = 1464; const H = 751;
const OWN = 'MY OWN GROCERIES 0512';
const DEMO_RE = /NETFLIX\.COM|PAYROLL DEPOSIT|LOBLAWS|TIM HORTONS|Demo · /;
let bad = 0;
const check = (name, ok, extra = '') => { console.log(ok ? 'ok  ' : 'FAIL', name, extra === '' ? '' : String(extra)); if (!ok) bad += 1; };
const note = (name, extra = '') => console.log('info', name, extra === '' ? '' : String(extra));
const shot = async (p, n, full) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${n}.png`, fullPage: Boolean(full) }); };

const appApi = (page, url, opts) => page.evaluate(async ([u, o]) => {
  const r = await fetchWithAuth(u, o || {});
  let body = null; try { body = await r.json(); } catch (_) { /* empty */ }
  return { status: r.status, body };
}, [url, opts || null]);
const data = (r) => r && r.body && (r.body.data !== undefined ? r.body.data : r.body);
const pickList = (x) => (Array.isArray(x) ? x : x && typeof x === 'object' ? (pickList(x.data) || pickList(x.accounts) || pickList(x.own)) : null);
const JSONH = { 'Content-Type': 'application/json' };

async function signIn(page, email, password) {
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.auth-tab[data-tab=login]', { timeout: 30000 });
  await page.click('.auth-tab[data-tab=login]');
  await page.fill('#login-username', email);
  await page.fill('#login-password', password);
  await page.click('#login-form button[type=submit]');
  await page.waitForSelector('#main-content', { timeout: 60000 });
}

async function txText(page) {
  await page.evaluate(() => navigateTo('transactions'));
  await page.waitForSelector('#transactions-list', { timeout: 30000 });
  await page.waitForTimeout(2500);
  return page.innerText('#main-content');
}

async function openSettings(page) {
  await page.evaluate(() => navigateTo('settings'));
  await page.waitForSelector('#demo-settings', { timeout: 20000 });
  await page.waitForFunction(() => document.getElementById('demo-settings-status').textContent.trim(), null, { timeout: 20000 });
  await page.waitForTimeout(1200);
  return page.evaluate(() => {
    const btn = document.getElementById('demo-settings-remove');
    const strip = document.getElementById('fm-demo-strip');
    const sb = strip && !strip.hidden && strip.querySelector('[data-demo=remove]');
    const sbb = sb && sb.getBoundingClientRect();
    return {
      status: document.getElementById('demo-settings-status').textContent.trim(),
      settingsBtn: Boolean(btn && !btn.hidden && btn.offsetWidth > 0),
      stripBtnInWindow: Boolean(sbb && sbb.width > 0 && sbb.top >= 0 && sbb.bottom <= window.innerHeight && sbb.right <= window.innerWidth),
      menuItem: Boolean(document.getElementById('drawer-demo-btn') && !document.getElementById('drawer-demo-btn').hidden),
      over: document.documentElement.scrollWidth - window.innerWidth,
    };
  });
}

async function prepare(page, email, password) {
  const reg = await page.request.post(`${BASE}/api/auth/register`, { data: { email, password, fullName: 'Demo Hidden Test' } });
  check('sign up', reg.ok(), reg.status());
  await signIn(page, email, password);
  await page.waitForFunction(() => window.FirstRun && window.FirstRun.state && window.FirstRun.state.demo, null, { timeout: 60000 });
  const demoAccs = (pickList(data(await appApi(page, '/api/accounts'))) || []).filter((a) => a.is_demo || /^Demo/.test(a.name || ''));
  check('example loaded: 2 demo accounts', demoAccs.length === 2, JSON.stringify(demoAccs.map((a) => a.name)));

  // 1. Delete both demo accounts the way the Accounts page does.
  for (const a of demoAccs) {
    const d = await appApi(page, `/api/accounts/${a.id}`, { method: 'DELETE' });
    check(`delete demo account «${a.name}»`, d.status === 200, d.status);
  }
  let st = data(await appApi(page, '/api/onboarding/state'));
  note('state after deleting the demo accounts', JSON.stringify(st));
  // 2. Load the example again («Open the full example» = POST /api/onboarding/demo).
  const again = data(await appApi(page, '/api/onboarding/demo', { method: 'POST', headers: JSONH, body: JSON.stringify({ currency: 'CAD' }) }));
  note('example loaded again', JSON.stringify(again));
  // 3. Own money: an account and a transaction (the person imported a statement).
  const acc = data(await appApi(page, '/api/accounts', { method: 'POST', headers: JSONH, body: JSON.stringify({ name: 'My bank', account_type: 'checking', currency: 'CAD', balance: 500 }) }));
  const accId = acc && (acc.id || (acc.account && acc.account.id));
  check('own account created', Boolean(accId), JSON.stringify(acc).slice(0, 160));
  const today = new Date().toISOString().slice(0, 10);
  const tx = await appApi(page, '/api/transactions', { method: 'POST', headers: JSONH, body: JSON.stringify({ accountId: accId, date: today, description: OWN, category: 'Groceries', amount: -42.1, type: 'expense' }) });
  check('own transaction created', tx.status < 300, tx.status);
  await page.evaluate(() => window.FirstRun && FirstRun.loadState && FirstRun.loadState().then((s) => { FirstRun.state = s; }));

  st = data(await appApi(page, '/api/onboarding/state'));
  note('state now (as the person had it)', JSON.stringify(st));
  const list = await txText(page);
  note('/transactions shows demo rows', DEMO_RE.test(list));
  await shot(page, 'transactions-1464-before');
  const s = await openSettings(page);
  note('Settings at 1464x751 before', JSON.stringify(s));
  await shot(page, 'settings-1464-before');
  await shot(page, 'settings-1464-before-full', true);
  return { st, list, s };
}

async function verify(page, email, password, signInFirst) {
  if (signInFirst) await signIn(page, email, password);
  await page.waitForTimeout(2500);
  const s = await openSettings(page);
  check('Settings 1464x751: status says demo data is on', /Demo data is on/i.test(s.status), s.status);
  check('Settings 1464x751: «Remove demo data» button shown', s.settingsBtn);
  check('Settings 1464x751: strip «Remove demo data» inside the window', s.stripBtnInWindow);
  check('Settings 1464x751: no sideways scroll', s.over <= 0, s.over);
  await page.locator('#demo-settings').scrollIntoViewIfNeeded();
  await page.locator('#demo-settings').evaluate((el) => { el.style.outline = '3px solid #e0a800'; });
  await shot(page, 'settings-1464-fixed');
  await page.locator('#demo-settings').evaluate((el) => { el.style.outline = ''; });

  await page.click('#demo-settings-remove');
  await page.waitForSelector('#fm-demo-strip[hidden]', { state: 'attached', timeout: 30000 });
  await page.waitForTimeout(2500);
  const st = data(await appApi(page, '/api/onboarding/state'));
  check('state after: no demo accounts, no demo rows', st && st.demoAccounts === 0 && st.demoTransactions === 0 && st.demo === false, JSON.stringify(st));
  check('state after: own transaction kept', st && st.ownTransactions >= 1, st && st.ownTransactions);
  const s2 = await openSettings(page);
  check('Settings after: «no demo data», button hidden', /no demo data/i.test(s2.status) && !s2.settingsBtn, s2.status);
  await shot(page, 'settings-1464-after');
  const list = await txText(page);
  check('/transactions after: own row listed', list.includes(OWN));
  check('/transactions after: no demo rows', !DEMO_RE.test(list));
  await shot(page, 'transactions-1464-after');
  if (SHOTS) {
    await page.evaluate(() => navigateTo('settings'));
    for (const [w, h] of [[390, 844], [1440, 900]]) {
      await page.setViewportSize({ width: w, height: h });
      await page.waitForTimeout(1500);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      check(`/settings ${w}: no sideways scroll`, over <= 0, over);
      await shot(page, `settings-${w}-after-full`, true);
    }
    await page.setViewportSize({ width: W, height: H });
  }
}

async function deleteUser(page, password) {
  await page.evaluate(() => navigateTo('settings'));
  await page.waitForSelector('#delete-account-btn', { timeout: 20000 });
  await page.click('#delete-account-btn');
  await page.waitForSelector('#delete-account-confirm', { timeout: 10000 });
  await page.fill('#delete-account-confirm', 'DELETE');
  const pwField = await page.$('#delete-account-password');
  if (pwField) await page.fill('#delete-account-password', password);
  const resp = page.waitForResponse((r) => r.url().endsWith('/api/auth/me') && r.request().method() === 'DELETE', { timeout: 30000 });
  await page.click('#delete-account-form button[type=submit]');
  const r = await resp;
  return r.status();
}

(async () => {
  if (!BASE) throw new Error('BASE is required');
  if (MODE !== 'full' && !STATE) throw new Error('STATE file is required for MODE=prepare|verify');
  let email; let password;
  if (MODE === 'verify') ({ email, password } = JSON.parse(fs.readFileSync(STATE, 'utf8')));
  else { const stamp = Date.now(); email = `demo-hidden-${stamp}@finman-smoke.test`; password = `Dh-${stamp}-x9`; }
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, locale: 'en-US', serviceWorkers: 'block' });
  await ctx.route(/clarity\.ms|googletagmanager|google-analytics|stats\.finman\.money|\/op\/|\/api\/t\/|\/api\/track/, (r) => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', (e) => { console.log('PAGEERR', e.message); bad += 1; });
  page.on('dialog', (d) => { console.log('dialog:', d.message().slice(0, 90)); d.accept(); });
  let signedIn = false;
  try {
    if (MODE === 'prepare' || MODE === 'full') {
      const before = await prepare(page, email, password);
      signedIn = true;
      if (MODE === 'prepare') {
        fs.writeFileSync(STATE, JSON.stringify({ email, password }), { mode: 0o600 });
        const reproduced = before.st && before.st.demo === false && DEMO_RE.test(before.list) && !before.s.settingsBtn;
        note('bug reproduced (demo rows on screen, no button)', reproduced);
      } else {
        await verify(page, email, password, false);
      }
    } else {
      await verify(page, email, password, true);
      signedIn = true;
    }
  } catch (e) {
    console.log('ERROR', e.message);
    bad += 1;
    await shot(page, `error-${MODE}`).catch(() => {});
  } finally {
    if (signedIn && MODE !== 'prepare' && !process.env.KEEP) {
      const st = await deleteUser(page, password).catch((e) => e.message);
      check('test user deleted', st === 200, st);
      if (STATE) fs.rmSync(STATE, { force: true });
    }
    await browser.close();
    console.log(bad ? `FAILED: ${bad}` : 'ALL OK', email);
    process.exit(bad ? 1 : 0);
  }
})();
