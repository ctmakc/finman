// test/e2e/demo-fixes.cjs — Dubai demo rehearsal fixes (02.12).
//
//   BASE=http://127.0.0.1:PORT LOGIN=judge@finman.test PASS=… [FILE=card-no-closing.pdf] [OPENING=500.00] [RIGHT=1234.56]
//   [SHOTS=dir] [LOGIN_ONLY=1] node test/e2e/demo-fixes.cjs
//
// 1. English sign-in screen, wrong password: the error is English at 390 and 1440; ru and uk follow the language.
// 2. A statement without a closing balance: a wrong balance keeps the field, its value and the mark;
//    not a number: the same; the right balance proves. Nothing is imported; the task is deleted at the end.
// Two wrong passwords are sent in total: the server allows five failures in 15 minutes.
'use strict';
const { chromium } = require('playwright');
const { BASE, LOGIN, PASS, FILE, SHOTS } = process.env;
const OPENING = process.env.OPENING || '500.00';
const RIGHT = process.env.RIGHT || '';
const CYR = /[Ѐ-ӿ]/;
let bad = 0;
const check = (name, ok, extra = '') => { console.log(ok ? 'ok  ' : 'FAIL', name, extra); if (!ok) bad += 1; };
const shot = async (p, n) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${n}.png` }); };

async function open(browser, width, lang) {
  const ctx = await browser.newContext({ viewport: { width, height: width < 500 ? 844 : 900 }, locale: 'en-US', serviceWorkers: 'block' });
  // Not a real visit: no analytics from this run.
  await ctx.route(/clarity\.ms|googletagmanager|google-analytics|\/op\/|\/api\/t\//, (r) => r.abort());
  if (lang) await ctx.addInitScript((l) => localStorage.setItem('finman_lang', l), lang);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => { console.log('PAGEERR', e.message); bad += 1; });
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.auth-tab[data-tab=login]');
  await page.click('.auth-tab[data-tab=login]');
  return { ctx, page };
}
async function signIn(page, user, pass) {
  await page.fill('#login-username', user);
  await page.fill('#login-password', pass);
  await page.click('#login-form button[type=submit]');
}

(async () => {
  const browser = await chromium.launch();
  for (const width of [390, 1440]) {
    const { ctx, page } = await open(browser, width);
    await signIn(page, 'nobody-demo-fixes@finman.test', 'wrong-password-1202');
    await page.waitForFunction(() => document.getElementById('login-error').textContent.trim(), null, { timeout: 20000 });
    const err = await page.textContent('#login-error');
    const screen = await page.innerText('.auth-card');
    check(`${width}: wrong password, English`, err === 'Wrong email, username or password' && !CYR.test(screen), err);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check(`${width}: no sideways scroll`, over <= 0, String(over));
    await shot(page, `login-wrong-${width}`);
    await ctx.close();
  }
  // Network down: the texts of the other languages without spending another attempt.
  for (const lang of ['ru', 'uk']) {
    const { ctx, page } = await open(browser, 390, lang);
    await ctx.route('**/api/auth/login', (r) => r.fulfill({ status: 429, contentType: 'application/json', body: JSON.stringify({ code: 'AUTH_RATE_LIMIT', message: 'english text' }) }));
    await signIn(page, 'a@b.test', 'x1234567');
    await page.waitForFunction(() => document.getElementById('login-error').textContent.trim());
    const err = await page.textContent('#login-error');
    const tab = await page.textContent('.auth-tab[data-tab=login]');
    check(`${lang}: screen and error in the same language`, CYR.test(err) && CYR.test(tab), `${tab} / ${err}`);
    await shot(page, `login-limit-${lang}-390`);
    await ctx.close();
  }
  if (!process.env.LOGIN_ONLY) {
    const { ctx, page } = await open(browser, 1440);
    await signIn(page, LOGIN, PASS);
    await page.waitForFunction(() => !document.getElementById('login-form'), null, { timeout: 30000 });
    // Statements are read through the page: for an encrypted account the browser engine answers.
    const list = () => page.evaluate(async () => {
      const h = { Authorization: `Bearer ${localStorage.getItem('token')}` };
      return (await (await fetch('/api/statements', { headers: h })).json()).statements.map((x) => x.id);
    });
    const rowsNow = () => page.evaluate(async () => {
      const h = { Authorization: `Bearer ${localStorage.getItem('token')}` };
      const j = await (await fetch('/api/transactions?limit=1000', { headers: h })).json();
      return (j.transactions || j.data || j || []).length;
    });
    let before = null; let rowsBefore = null;
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: width < 500 ? 844 : 900 });
      await page.goto(`${BASE}/dashboard`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#main-content', { timeout: 30000 });
      await page.waitForFunction(() => typeof showImportWizard === 'function' && typeof appState === 'object' && appState.isAuthenticated !== false, null, { timeout: 30000 });
      await page.waitForTimeout(2500);
      if (!before) { before = await list(); rowsBefore = await rowsNow(); }
      await page.evaluate(() => { showImportWizard(); });
      await page.setInputFiles('#biw-file, .bank-modal input[type=file], input[type=file][accept*="pdf"]', FILE);
      await page.waitForTimeout(700);
      if (await page.locator('#biw-next').isVisible().catch(() => false)) await page.click('#biw-next');
      await page.waitForSelector('#biw-close', { timeout: 200000 });
      const asksOpening = await page.locator('#biw-open').count();
      await page.fill('#biw-close', '1.00');
      await page.click('#biw-balances-go');
      if (asksOpening) {
        await page.waitForSelector('#biw-open[aria-invalid="true"]', { timeout: 20000 });
        check(`${width}: closing alone: asks for the opening, keeps the closing`, (await page.inputValue('#biw-close')) === '1.00', await page.textContent('#biw-balances-error'));
        await page.fill('#biw-open', OPENING);
        await page.click('#biw-balances-go');
      }
      await page.waitForSelector('#biw-close[aria-invalid="true"]', { timeout: 20000 });
      const value = await page.inputValue('#biw-close');
      const msg = await page.textContent('#biw-balances-error');
      const focused = await page.evaluate(() => document.activeElement && document.activeElement.id);
      check(`${width}: wrong balance keeps the field and the value`, value === '1.00', value);
      check(`${width}: the field is marked, focused and explained`, /not match/.test(msg) && focused === (asksOpening ? 'biw-open' : 'biw-close'), msg);
      const colors = await page.evaluate(() => ['#biw-close', '.bank-map-field.has-error span'].map((q, i) => getComputedStyle(document.querySelector(q))[i ? 'color' : 'borderTopColor']));
      check(`${width}: the border is in the error colour`, colors[0] === colors[1], colors.join(' / '));
      check(`${width}: import stays locked`, await page.isDisabled('#biw-commit'));
      await page.locator('#biw-balances').scrollIntoViewIfNeeded();
      await shot(page, `balance-wrong-${width}`);
      await page.fill('#biw-close', 'abc');
      await page.click('#biw-balances-go');
      await page.waitForFunction(() => /number/.test((document.getElementById('biw-balances-error') || {}).textContent || ''), null, { timeout: 20000 });
      check(`${width}: not a number keeps the field and the text`, (await page.inputValue('#biw-close')) === 'abc');
      if (RIGHT) {
        await page.fill('#biw-close', RIGHT);
        await page.click('#biw-balances-go');
        await page.waitForSelector('.bank-proof-ok', { timeout: 20000 });
        check(`${width}: the right balance proves without a new upload`, true, await page.textContent('.bank-proof-line'));
        await shot(page, `balance-right-${width}`);
      }
    }
    // Leave nothing behind: the tasks of this run are deleted, nothing was imported.
    for (const id of (await list()).filter((x) => !before.includes(x))) {
      const st = await page.evaluate(async (i) => (await fetch(`/api/statements/${i}`, { method: 'DELETE', headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } })).status, id);
      check(`task ${id} deleted`, st === 200, String(st));
    }
    await page.evaluate(() => (window.FMVault && window.FMVault.syncNow ? window.FMVault.syncNow() : null)).catch(() => {});
    const after = await list();
    const rowsAfter = await rowsNow();
    check('nothing left: statements and transactions as before', after.length === before.length && rowsAfter === rowsBefore, `${before.length}->${after.length}, ${rowsBefore}->${rowsAfter}`);
    await ctx.close();
  }
  await browser.close();
  process.exitCode = bad ? 1 : 0;
  console.log(bad ? `${bad} FAILED` : 'ALL OK');
})().catch((e) => { console.error(String(e.message).replaceAll(PASS || '\0', '***').slice(0, 600)); process.exit(1); });
