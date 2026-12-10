// test/e2e/ai-step.cjs — First steps «Ask about your money in ChatGPT or Claude» (10.12).
//   BASE=https://app.finman.money SHOTS=dir node test/e2e/ai-step.cjs
// A …@finman-smoke.test user (no analytics) signs up, adds own data, sees the step at 390 and 1440,
// opens Connect to AI from it, the step ticks; the user is deleted.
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
  const email = `ai-step-${stamp}@finman-smoke.test`;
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
    const reg = await page.request.post(`${BASE}/api/auth/register`, { data: { email, password, fullName: 'AI Step Test' } });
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

    // 2. Home with own data: «Ask about your money in ChatGPT or Claude» is in First steps
    for (const [w, h, mobile] of [[390, 844, true], [1440, 900, false]]) {
      await page.setViewportSize({ width: w, height: h });
      await page.evaluate(() => navigateTo('dashboard', { replace: true }));
      await page.waitForSelector('#sd-steps', { timeout: 30000 });
      await page.waitForTimeout(1500);
      const titles = await page.$$eval('#sd-steps .sd-step-title', (els) => els.map((e) => e.textContent.trim()));
      check(`Home ${w}: AI chat step listed after own data`, titles.some((t) => /ChatGPT or Claude/.test(t)), JSON.stringify(titles));
      await page.locator('#sd-steps').scrollIntoViewIfNeeded();
      await shot(page, `home-${w}-steps-listed`);
      // Same rail after the person has protected the data (protect step done): the AI step is the open one.
      await page.evaluate(async () => {
        if (window.FMVault) window.FMVault.protectionPending = async () => null;
        const st = window.FirstRun && window.FirstRun.state;
        await window.FMSteps.render(document.getElementById('sd-steps-holder'), st);
      });
      await page.waitForTimeout(600);
      const btn = page.locator('#sd-steps [data-sd=ai]');
      check(`Home ${w}: «Connect my AI chat» is the open step`, await btn.isVisible());
      const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      check(`Home ${w}: no sideways scroll`, over <= 0, over);
      await page.locator('#sd-steps').scrollIntoViewIfNeeded();
      await shot(page, `home-${w}-ai-step`);
      await shot(page, `home-${w}-full`, true);
    }
    // 3. the button opens Connect to AI, and the step ticks
    await page.click('#sd-steps [data-sd=ai]');
    await page.waitForFunction(() => /connect-ai/.test(location.pathname), null, { timeout: 20000 });
    await page.waitForTimeout(2000);
    check('button opens /connect-ai', /connect-ai/.test(page.url()), page.url());
    await shot(page, 'connect-ai-1440');
    await page.evaluate(() => navigateTo('dashboard', { replace: true }));
    await page.waitForSelector('#sd-steps', { timeout: 30000 });
    await page.waitForTimeout(1000);
    const done = await page.$$eval('#sd-steps .sd-step-title', (els) => els.filter((e) => /ChatGPT or Claude/.test(e.textContent) && /\(done\)/.test(e.textContent)).length);
    check('AI chat step ticked after the visit', done === 1, done);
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
