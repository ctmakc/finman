// test/e2e/demo-anywhere.cjs — demo data can be removed from any page (04.12).
//
//   BASE=https://app.finman.money [SHOTS=dir] [KEEP=1] node test/e2e/demo-anywhere.cjs
//
// A person on /transactions at 360x699 asked «How do I delete the demo data?»: the button lived only on Home.
// 1. A new test user (…@finman-smoke.test: no owner mail, no analytics) signs up and signs in at 360x699;
//    the example household loads by itself; one own account and one own transaction are added.
// 2. Home and /transactions show the strip «Demo data on screen · Remove demo data»; it is in the flow
//    (no overlap with the page header or the list), no sideways scroll; the menu has the item; Settings answers the question.
// 3. Remove on /transactions → confirm → GET /api/onboarding/state: demoAccounts = 0, the own transaction is still listed,
//    the strip is gone (Home too).
// 4. The test user is deleted (DELETE /api/auth/me) unless KEEP=1.
'use strict';
const { chromium } = require('playwright');

const BASE = (process.env.BASE || '').replace(/\/$/, '');
const SHOTS = process.env.SHOTS || '';
const W = 360; const H = 699;
let bad = 0;
const check = (name, ok, extra = '') => { console.log(ok ? 'ok  ' : 'FAIL', name, extra === '' ? '' : String(extra)); if (!ok) bad += 1; };
const shot = async (p, n, full) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${n}.png`, fullPage: Boolean(full) }); };

// fetch through the app's own helper: with the vault on, the browser engine answers /api/*.
const appApi = (page, url, opts) => page.evaluate(async ([u, o]) => {
  const r = await fetchWithAuth(u, o || {});
  let body = null; try { body = await r.json(); } catch (_) { /* empty */ }
  return { status: r.status, body };
}, [url, opts || null]);

async function stripBox(page) {
  return page.evaluate(() => {
    const s = document.querySelector('#fm-demo-strip');
    if (!s || s.hidden) return null;
    const b = s.getBoundingClientRect();
    const btn = s.querySelector('[data-demo=remove]');
    const bb = btn && btn.getBoundingClientRect();
    const head = document.querySelector('.header');
    const hb = head && getComputedStyle(head).display !== 'none' ? head.getBoundingClientRect() : null;
    const main = document.getElementById('main-content');
    const mb = main.getBoundingClientRect();
    return {
      top: b.top, bottom: b.bottom, height: b.height,
      btnVisible: Boolean(bb && bb.width > 0 && bb.height > 0 && bb.right <= window.innerWidth + 0.5),
      btnText: btn ? btn.textContent.trim() : '',
      belowHeader: !hb || b.top >= hb.bottom - 0.5,
      aboveContent: b.bottom <= mb.top + 0.5,
      over: document.documentElement.scrollWidth - window.innerWidth,
    };
  });
}

(async () => {
  if (!BASE) throw new Error('BASE is required');
  const stamp = Date.now();
  const email = `demo-anywhere-${stamp}@finman-smoke.test`;
  const password = `Da-${stamp}-x9`;
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, locale: 'en-US', serviceWorkers: 'block', isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  // Not a real visit: no analytics, no journal beacons from this run.
  await ctx.route(/clarity\.ms|googletagmanager|google-analytics|stats\.finman\.money|\/op\/|\/api\/t\/|\/api\/track/, (r) => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', (e) => { console.log('PAGEERR', e.message); bad += 1; });
  page.on('dialog', (d) => { console.log('dialog:', d.message().slice(0, 90)); d.accept(); });
  let signedIn = false;

  try {
    // 1. sign up (API) + sign in (screen, so the vault starts with the login password)
    const reg = await page.request.post(`${BASE}/api/auth/register`, { data: { email, password, fullName: 'Demo Anywhere Test' } });
    check('sign up', reg.ok(), reg.status());
    await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.auth-tab[data-tab=login]', { timeout: 30000 });
    await page.click('.auth-tab[data-tab=login]');
    await page.fill('#login-username', email);
    await page.fill('#login-password', password);
    await page.click('#login-form button[type=submit]');
    await page.waitForSelector('#main-content', { timeout: 60000 });
    signedIn = true;
    // The example loads by itself on the first Home.
    await page.waitForFunction(() => window.FirstRun && window.FirstRun.state && window.FirstRun.state.demo, null, { timeout: 60000 });
    await page.waitForSelector('#fm-demo-strip:not([hidden]) [data-demo=remove]', { timeout: 30000 });
    let st = (await appApi(page, '/api/onboarding/state')).body;
    st = st && (st.data || st);
    check('example loaded', st && st.demoAccounts > 0, JSON.stringify(st));

    // own account + own transaction
    const acc = await appApi(page, '/api/accounts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'My chequing', account_type: 'checking', currency: 'CAD', balance: 1000 }) });
    const accId = acc.body && ((acc.body.data && (acc.body.data.id || (acc.body.data.account && acc.body.data.account.id))) || acc.body.id || (acc.body.account && acc.body.account.id));
    check('own account created', Boolean(accId), `${acc.status} ${JSON.stringify(acc.body).slice(0, 160)}`);
    const today = new Date().toISOString().slice(0, 10);
    const tx = await appApi(page, '/api/transactions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accountId: accId, date: today, description: 'MY OWN COFFEE 0412', category: 'Food & Dining', amount: -4.25, type: 'expense' }) });
    check('own transaction created', tx.status < 300, `${tx.status} ${JSON.stringify(tx.body).slice(0, 160)}`);

    // 2. Home: strip + remove button
    await page.evaluate(() => navigateTo('dashboard', { replace: true }));
    await page.waitForSelector('#fm-demo-strip:not([hidden]) [data-demo=remove]', { timeout: 30000 });
    await page.waitForTimeout(1500);
    let box = await stripBox(page);
    check('Home: strip with «Remove demo data» visible', box && box.btnVisible, JSON.stringify(box));
    check('Home: strip under the header, above the page', box && box.belowHeader && box.aboveContent);
    check('Home: no sideways scroll', box && box.over <= 0, box && box.over);
    await shot(page, 'home-360-before');
    await shot(page, 'home-360-before-full', true);

    // menu item
    await page.click('#sd-tab-more');
    await page.waitForTimeout(500);
    const menuOn = await page.isVisible('#drawer-demo-btn');
    check('menu: «Remove demo data» item visible', menuOn);
    await shot(page, 'menu-360-before');
    await page.click('#drawer-close');
    await page.waitForTimeout(400);

    // Settings: the answer + the button
    await page.evaluate(() => navigateTo('settings'));
    await page.waitForSelector('#demo-settings', { timeout: 20000 });
    await page.waitForFunction(() => document.getElementById('demo-settings-status').textContent.trim(), null, { timeout: 20000 });
    const q = await page.textContent('#demo-settings .fm-demo-q');
    const setBtn = await page.isVisible('#demo-settings-remove');
    check('Settings: «How do I delete the demo data?» answered, button shown', /delete the demo data/i.test(q) && setBtn, q);
    await page.locator('#demo-settings').scrollIntoViewIfNeeded();
    await shot(page, 'settings-360-before');

    // 2b. /transactions before
    await page.evaluate(() => navigateTo('transactions'));
    await page.waitForSelector('#transactions-list tr', { timeout: 30000 });
    await page.waitForSelector('#fm-demo-strip:not([hidden]) [data-demo=remove]', { timeout: 30000 });
    await page.waitForTimeout(1500);
    box = await stripBox(page);
    check('/transactions: strip with «Remove demo data» visible', box && box.btnVisible, JSON.stringify(box));
    check('/transactions: strip under the header, above the page', box && box.belowHeader && box.aboveContent);
    check('/transactions: no sideways scroll', box && box.over <= 0, box && box.over);
    const rowsBefore = await page.$$eval('#transactions-list tr[data-open-tx]', (els) => els.length);
    const ownBefore = await page.locator('#transactions-list', { hasText: 'MY OWN COFFEE 0412' }).count();
    check('/transactions before: demo rows + own row listed', rowsBefore > 1 && ownBefore === 1, `${rowsBefore} rows`);
    await shot(page, 'transactions-360-before');
    await shot(page, 'transactions-360-before-full', true);

    // full-page shots at 390 and 1440 for the report, then back to 360
    if (SHOTS) {
      for (const [w, h] of [[390, 844], [1440, 900]]) {
        await page.setViewportSize({ width: w, height: h });
        await page.waitForTimeout(1200);
        const b = await stripBox(page);
        check(`/transactions ${w}: strip visible, no sideways scroll`, b && b.btnVisible && b.over <= 0, JSON.stringify(b));
        await shot(page, `transactions-${w}-before-full`, true);
      }
      await page.setViewportSize({ width: W, height: H });
      await page.waitForTimeout(800);
    }

    // 3. remove from /transactions
    await page.click('#fm-demo-strip [data-demo=remove]');
    await page.waitForSelector('#fm-demo-strip[hidden]', { state: 'attached', timeout: 30000 });
    await page.waitForSelector('#transactions-list', { timeout: 30000 });
    await page.waitForTimeout(2000);
    st = (await appApi(page, '/api/onboarding/state')).body;
    st = st && (st.data || st);
    check('GET /api/onboarding/state after: demoAccounts = 0', st && st.demoAccounts === 0, JSON.stringify(st));
    check('state after: own transaction counted', st && st.ownTransactions >= 1, st && st.ownTransactions);
    const listText = await page.innerText('#main-content');
    check('/transactions after: own transaction still listed', listText.includes('MY OWN COFFEE 0412'));
    check('/transactions after: no demo rows', !/NETFLIX\.COM|PAYROLL DEPOSIT|Demo · /.test(listText));
    check('/transactions after: strip gone', await page.isHidden('#fm-demo-strip'));
    const accs = (await appApi(page, '/api/accounts')).body;
    const pickList = (x) => (Array.isArray(x) ? x : x && typeof x === 'object' ? (pickList(x.data) || pickList(x.accounts) || pickList(x.own)) : null);
    const names = (pickList(accs) || []).map((a) => a.name);
    check('accounts after: own account kept, demo accounts gone', names.includes('My chequing') && !names.some((n) => /^Demo/.test(n)), JSON.stringify(names));
    await shot(page, 'transactions-360-after');
    await shot(page, 'transactions-360-after-full', true);

    await page.evaluate(() => navigateTo('dashboard'));
    await page.waitForTimeout(3000);
    check('Home after: no strip', await page.isHidden('#fm-demo-strip'));
    await shot(page, 'home-360-after');
  } catch (e) {
    console.log('ERROR', e.message);
    bad += 1;
    await shot(page, 'error-state').catch(() => {});
  } finally {
    if (signedIn && !process.env.KEEP) {
      // Through Settings → Delete account: the screen turns the password into what the server keeps (vault).
      const del = await (async () => {
        await page.evaluate(() => navigateTo('settings'));
        await page.waitForSelector('#delete-account-btn', { timeout: 20000 });
        await page.click('#delete-account-btn');
        await page.waitForSelector('#delete-account-confirm', { timeout: 10000 });
        await page.fill('#delete-account-confirm', 'DELETE');
        if (process.env.DEBUG_DELETE) console.log('kdf', JSON.stringify(await page.evaluate(async (em) => {
          const m = window.FMVault && FMVault._state.meta;
          const r = await fetch('/api/auth/prelogin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: em }) });
          return { meta: m && { kdf: m.kdf, salt: m.salt, params: m.params }, pre: await r.json() };
        }, email)));
        const pwField = await page.$('#delete-account-password');
        console.log('delete form asks for the password:', Boolean(pwField));
        if (pwField) await page.fill('#delete-account-password', password);
        const resp = page.waitForResponse((r) => r.url().endsWith('/api/auth/me') && r.request().method() === 'DELETE', { timeout: 30000 });
        await page.click('#delete-account-form button[type=submit]');
        const r = await resp;
        return { status: r.status(), body: await r.json().catch(() => null) };
      })().catch((e) => ({ status: 0, body: e.message }));
      check('test user deleted', del.status === 200, `${del.status} ${JSON.stringify(del.body)}`);
      const again = await page.request.post(`${BASE}/api/auth/login`, { data: { username: email, password } });
      check('test user cannot sign in any more', again.status() >= 400, again.status());
    }
    await browser.close();
    console.log(bad ? `FAILED: ${bad}` : 'ALL OK', email);
    process.exit(bad ? 1 : 0);
  }
})();
