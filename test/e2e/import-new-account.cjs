// test/e2e/import-new-account.cjs — weekly 07.12: a statement never goes into a demo account.
//
//   BASE=https://app.finman.money [W=390 H=844] [SHOTS=dir] [KEEP=1] node test/e2e/import-new-account.cjs
//
// User 94 imported a CSV on 03.12; the import wizard picked «Demo · Everyday chequing», the first
// account in the list, and the rows came back twice when the demo was removed.
// 1. A new test user (…@finman-smoke.test, ?fm_qa=1: no analytics) signs in; the example loads.
// 2. The import wizard (service worker on) lists no demo account, starts on «New account», says so.
// 3. A 3-row CSV goes through preview and import: a new own account holds the 3 rows, the demo
//    accounts keep their rows, nothing sideways-scrolls; shots of each step.
// 4. The test user is deleted through Settings unless KEEP=1.
'use strict';
const { chromium } = require('playwright');

const BASE = (process.env.BASE || '').replace(/\/$/, '');
const SHOTS = process.env.SHOTS || '';
const W = Number(process.env.W || 390); const H = Number(process.env.H || 844);
let bad = 0;
const check = (name, ok, extra = '') => { console.log(ok ? 'ok  ' : 'FAIL', name, extra === '' ? '' : String(extra)); if (!ok) bad += 1; };
const shot = async (p, n) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${n}-${W}.png` }); };
const appApi = (page, url, opts) => page.evaluate(async ([u, o]) => {
  const r = await fetchWithAuth(u, o || {});
  let body = null; try { body = await r.json(); } catch (_) { /* empty */ }
  return { status: r.status, body };
}, [url, opts || null]);
const list = (b) => { const d = b && (b.data || b); return Array.isArray(d) ? d : (d && (d.all || d.own || d.accounts)) || []; };

(async () => {
  if (!BASE) throw new Error('BASE is required');
  const stamp = Date.now();
  const email = `import-new-${stamp}@finman-smoke.test`;
  const password = `In-${stamp}-x9`;
  const browser = await chromium.launch();
  const mobile = W < 600;
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, locale: 'en-US', serviceWorkers: 'allow', isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 2 });
  await ctx.route(/clarity\.ms|googletagmanager|google-analytics|stats\.finman\.money|\/op\/|\/api\/t\/|\/api\/track/, (r) => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', (e) => { console.log('PAGEERR', e.message); bad += 1; });
  page.on('dialog', (d) => d.accept());
  let signedIn = false;
  try {
    const reg = await page.request.post(`${BASE}/api/auth/register`, { data: { email, password, fullName: 'Import New Test' } });
    check('sign up', reg.ok(), reg.status());
    await page.goto(BASE + '/?fm_qa=1', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.auth-tab[data-tab=login]', { timeout: 30000 });
    await page.click('.auth-tab[data-tab=login]');
    await page.fill('#login-username', email);
    await page.fill('#login-password', password);
    await page.click('#login-form button[type=submit]');
    await page.waitForSelector('#main-content', { timeout: 60000 });
    signedIn = true;
    await page.waitForFunction(() => window.FirstRun && window.FirstRun.state && window.FirstRun.state.demo, null, { timeout: 60000 });
    let st = (await appApi(page, '/api/onboarding/state')).body; st = st && (st.data || st);
    const demoRows = st && st.demoTransactions;
    check('example loaded', st && st.demoAccounts > 0 && demoRows > 0, JSON.stringify(st));
    const swOn = await page.evaluate(async () => Boolean(navigator.serviceWorker && (await navigator.serviceWorker.getRegistration())));
    console.log('service worker registered:', swOn);

    await page.evaluate(() => showImportWizard({}));
    await page.waitForSelector('#biw-account', { timeout: 20000 });
    const opts = await page.$$eval('#biw-account option', (os) => os.map((o) => ({ v: o.value, t: o.textContent.trim(), s: o.selected })));
    check('wizard: no demo account offered', opts.every((o) => !/demo/i.test(o.t)), JSON.stringify(opts));
    check('wizard: starts on «New account»', opts.length === 1 && opts[0].v === '__new' && opts[0].s, JSON.stringify(opts));
    check('wizard: says where the file goes', await page.isVisible('#biw-new-note'));
    const csv = 'Date,Description,Amount\n2026-12-01,TEST GROCER 0712,-42.10\n2026-12-02,TEST SALARY 0712,1500.00\n2026-12-03,TEST COFFEE 0712,-4.75\n';
    await page.setInputFiles('#biw-file', { name: 'test-statement.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
    check('wizard: Preview enabled', await page.isEnabled('#biw-next'));
    check('wizard: CSV shows no AI-reading note', !(await page.isVisible('#biw-agent-hint')));
    await page.waitForTimeout(400);
    await shot(page, 'wizard-step1');
    const over1 = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check('wizard step 1: no sideways scroll', over1 <= 0, over1);
    await page.click('#biw-next');
    await page.waitForSelector('#biw-commit', { timeout: 30000 });
    const head = await page.textContent('.bank-preview-file').catch(() => '');
    check('preview: goes into «New account»', /New account/.test(head || ''), head);
    const stepTop = await page.evaluate(() => { const b = document.querySelector('#bank-import-wizard .bank-steps').getBoundingClientRect(); return { top: b.top, h: window.innerHeight }; });
    check('preview: opens at its top, step header on screen', stepTop.top >= 0 && stepTop.top < stepTop.h, JSON.stringify(stepTop));
    await page.waitForTimeout(400);
    await shot(page, 'wizard-step2');
    await page.click('#biw-commit');
    await page.waitForSelector('.bank-done', { timeout: 30000 });
    await page.waitForTimeout(400);
    await shot(page, 'wizard-step3');
    const accs = list((await appApi(page, '/api/accounts')).body);
    const own = accs.filter((a) => !a.is_demo);
    check('one new own account', own.length === 1, JSON.stringify(own.map((a) => [a.name, a.balance])));
    st = (await appApi(page, '/api/onboarding/state')).body; st = st && (st.data || st);
    check('3 own rows, demo rows untouched', st && st.ownTransactions === 3 && st.demoTransactions === demoRows, JSON.stringify(st));
    await page.click('#biw-done').catch(() => page.keyboard.press('Escape'));
  } catch (e) {
    console.log('FAIL exception', e.message); bad += 1;
    await shot(page, 'error-state').catch(() => {});
  } finally {
    if (signedIn && !process.env.KEEP) {
      const del = await (async () => {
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
        return { status: r.status() };
      })().catch((e) => ({ status: 0, err: e.message }));
      check('test user deleted', del.status === 200, JSON.stringify(del));
    }
    await browser.close();
    console.log(bad ? `FAILED ${bad}` : 'ALL OK');
    process.exit(bad ? 1 : 0);
  }
})();
