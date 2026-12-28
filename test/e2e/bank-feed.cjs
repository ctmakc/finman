// test/e2e/bank-feed.cjs — the bank feed against the real Plaid SANDBOX, through Plaid's own window (28.12.2026).
//
//   BASE=http://127.0.0.1:PORT DB=/path/stand.db JWT_SECRET=… PLAID_CLIENT_ID=… PLAID_SECRET=<sandbox> UID_=<allowed id>
//   GUEST=<id outside the list> [W=390|1440] [SHOTS=dir] [PLAYWRIGHT=…] node test/e2e/bank-feed.cjs
//
// guest sees nothing → consent → Plaid Link (First Platypus Bank) → accounts → import into the vault → update
// twice, nothing doubles → the bank asks to sign in again (sandbox reset) → signed in, no new place spent →
// disconnect: Plaid refuses the old token, the wrap is gone, transactions stay. Never point it at production.
'use strict';
const { chromium } = require(process.env.PLAYWRIGHT || 'playwright');
const jwt = require('jsonwebtoken');
const sqlite3 = require('sqlite3');
const C = require('../../public/js/vault/crypto');

const BASE = process.env.BASE; const W = Number(process.env.W || 390); const H = W < 600 ? 844 : 900; const SHOTS = process.env.SHOTS || '';
const UID_ = Number(process.env.UID_); const GUEST = Number(process.env.GUEST);
const OAUTH = process.env.BANK === 'oauth'; // the bank opens its own window (most big banks do)
let bad = 0;
const check = (name, ok, extra = '') => { console.log(ok ? 'ok  ' : 'FAIL', `[${W}]`, name, extra === '' ? '' : String(extra)); if (!ok) bad += 1; };
const shot = async (p, n) => { if (SHOTS) { await p.waitForTimeout(500); await p.screenshot({ path: `${SHOTS}/${n}-${W}.png` }); } };
const db = (sql, args = []) => new Promise((ok, no) => { const d = new sqlite3.Database(process.env.DB); d.all(sql, args, (e, r) => { d.close(); if (e) no(e); else ok(r); }); });
const plaid = async (path, body) => { const r = await fetch('https://sandbox.plaid.com' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client_id: process.env.PLAID_CLIENT_ID, secret: process.env.PLAID_SECRET, ...body }) }); return r.json(); };

async function device(browser, id) {
  const m = W < 600;
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, serviceWorkers: 'block', isMobile: m, hasTouch: m, deviceScaleFactor: 1, /* 2 shifts taps inside another site's frame in emulation */ locale: 'en-US' });
  await ctx.route(/clarity\.ms|googletagmanager|google-analytics|stats\.finman\.money|\/op\/|\/api\/t\/|\/api\/track/, (r) => r.abort());
  const token = jwt.sign({ id, tv: 0 }, process.env.JWT_SECRET, { expiresIn: '1h' });
  await ctx.addInitScript((t) => { if (location.origin === t.o && !localStorage.getItem('token')) localStorage.setItem('token', t.v); }, { v: token, o: new URL(BASE).origin });
  const page = await ctx.newPage();
  // The bank's own window (sandbox OAuth): tick what it asks and go on.
  ctx.on('page', async (w) => {
    if (w === page) return;
    console.log('ok  ', `[${W}]`, 'the bank opened its own window');
    for (let i = 0; i < 30 && !w.isClosed(); i += 1) {
      await page.waitForTimeout(1000);
      if (process.env.DEBUG) console.log('   bank:', w.url().replace(/\?.*/, ''), (await w.locator('body').innerText({ timeout: 2000 }).catch(() => '')).replace(/\s+/g, ' ').slice(0, 160));
      for (const b of await w.locator('input[type="checkbox"]').all().catch(() => [])) if (!(await b.isChecked().catch(() => true))) await b.check({ force: true, timeout: 1500 }).catch(() => {});
      for (const r of await w.locator('input[type="radio"]').all().catch(() => [])) { await r.check({ force: true, timeout: 1500 }).catch(() => {}); break; }
      const sel = w.locator('select:visible').first();
      if (await sel.isVisible().catch(() => false) && /how/i.test(await w.locator('body').innerText().catch(() => ''))) await sel.selectOption({ index: 1 }, { timeout: 1500 }).catch(() => {});
      const code = w.locator('input:visible:not([type="checkbox"]):not([type="radio"]):not([type="password"])').first();
      if (/code/i.test(await w.locator('body').innerText().catch(() => '')) && await code.isVisible().catch(() => false)) await code.fill('1234', { timeout: 1500 }).catch(() => {});
      await w.locator('button, input[type="submit"], a').filter({ hasText: /continue|sign in|connect|agree|submit|allow|get code|verify|next/i }).first().click({ timeout: 2500 }).catch(() => {});
    }
  });
  page.setDefaultNavigationTimeout(90000); page.setDefaultTimeout(60000);
  page.seen = [];
  page.on('request', (r) => page.seen.push(r.url()));
  page.on('pageerror', (e) => { console.log('PAGEERR', page.url(), e.message); if (page.url().startsWith(BASE)) bad += 1; });
  page.on('console', (m) => { if (/Content Security Policy/i.test(m.text())) { console.log('CSP', m.text().slice(0, 300)); if (!/clarity/.test(m.text())) bad += 1; } });
  page.on('dialog', (d) => d.accept());
  return page;
}
const banks = async (page) => { await page.goto(BASE + '/bank-connections?fm_qa=1', { waitUntil: 'domcontentloaded' }); await page.waitForSelector('.bank-catalogue', { timeout: 60000 }); };
const toast = (page, re) => page.waitForFunction((s) => new RegExp(s, 'i').test(document.body.innerText), re.source, { timeout: 90000 }).then(() => true, () => false);

// Plaid's window: presses whatever moves it forward until our page takes over.
async function walkPlaid(page) {
  await page.waitForURL(/\/bank-link/, { timeout: 60000, waitUntil: 'commit' });
  await page.waitForSelector('iframe[id^="plaid-link-iframe"]', { timeout: 40000 });
  const f = page.frameLocator('iframe[id^="plaid-link-iframe"]').first();
  let shots = 0; let last = '';
  for (let i = 0; i < 70 && /\/bank-link/.test(page.url()); i += 1) {
    await page.waitForTimeout(700);
    await Promise.race([page.waitForTimeout(15000), (async () => { try {
      const text = (await f.locator('body').innerText({ timeout: 3000 })).replace(/\s+/g, ' ').slice(0, 160);
      if (text && text !== last) { last = text; if (process.env.DEBUG) console.log('   plaid:', text); if (shots < 6 && SHOTS) { shots += 1; await page.screenshot({ path: `${SHOTS}/plaid-step${shots}-${W}.png` }); } }
      const click = async (loc) => { if (await loc.first().isVisible().catch(() => false) && await loc.first().isEnabled().catch(() => false)) { await loc.first().click({ timeout: 5000 }).catch((e) => process.env.DEBUG && console.log('   click:', e.message.replace(/\s+/g, ' ').slice(-600))); return true; } return false; };
      const pw = f.locator('input[type="password"]').first();
      if (await pw.isVisible().catch(() => false)) {
        if (!(await pw.inputValue())) { const user = f.locator('input:not([type="password"]):not([type="checkbox"])').first(); if (await user.isVisible().catch(() => false)) await user.fill('user_good', { timeout: 4000 }); await pw.fill('pass_good', { timeout: 4000 }); }
        await click(f.getByRole('button', { name: /submit|continue|log ?in/i })); return;
      }
      if (await click(f.getByRole('button', { name: /without (saving|phone|remember)|continue as guest|finish without/i }))) return;
      if (OAUTH && await click(f.locator('button, [role="option"], li').filter({ hasText: /First Platypus Bank - OAuth$/ }))) return;
      if (!OAUTH && await click(f.getByRole('button', { name: /^First Platypus Bank/i }))) return;
      if (await click(f.getByRole('option', { name: /First Platypus Bank/i }))) return;
      const search = f.locator('input[type="search"], input[placeholder*="earch"]');
      if (await search.first().isVisible().catch(() => false) && !(await search.first().inputValue())) { await search.first().fill('First Platypus Bank'); return; }
      const boxes = f.locator('input[type="checkbox"]'); const n = await boxes.count();
      for (let k = 0; k < n; k += 1) if (!(await boxes.nth(k).isChecked().catch(() => true))) await boxes.nth(k).check({ force: true, timeout: 1500 }).catch(() => {});
      await click(f.getByRole('button', { name: /^(share data|continue|agree|allow|confirm|connect|submit|finish|done|yes)/i }));
    } catch (e) { if (process.env.DEBUG) console.log('   step:', e.message.replace(/\s+/g, ' ').slice(0, 300)); } })()]);
  }
  return !/\/bank-link/.test(page.url());
}

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME || undefined });
  try {
    if (GUEST) {
      const g = await device(browser, GUEST);
      await banks(g);
      check('guest: no bank feed on the page', !(await g.$('#bank-feed-section')) && !/plaid|bank feed/i.test(await g.locator('#main-content').innerText()));
      check('guest: nothing of it was requested', !g.seen.some((u) => /plaid|bank-feed|bank-link/.test(u)));
      check('guest: the server answers 404', (await g.evaluate(async () => (await fetch('/api/plaid/status', { headers: { Authorization: 'Bearer ' + localStorage.getItem('token') } })).status)) === 404);
      await g.context().close();
    }
    const p = await device(browser, UID_);
    await banks(p);
    await p.waitForSelector('#bank-feed-connect', { timeout: 30000 });
    const left0 = Number((await p.locator('.bank-feed-new').innerText()).match(/(\d+) of/)[1]);
    await p.locator('#bank-feed-section').scrollIntoViewIfNeeded();
    await shot(p, '1-section');
    await p.click('#bank-feed-connect');
    await p.waitForSelector('#bank-feed-go');
    await shot(p, '2-consent');
    await p.click('#bank-feed-go');
    check('Plaid window passed', await walkPlaid(p), p.url());
    await p.waitForSelector('#bank-feed-accounts-form', { timeout: 60000 });
    await shot(p, '3-accounts');
    check('the connection was saved before going back', (await db('SELECT COUNT(*) AS n FROM plaid_items WHERE user_id = ?', [UID_]))[0].n === 1);
    await p.click('#bank-feed-save');
    await p.waitForSelector('#bank-feed-accounts-form', { state: 'detached', timeout: 110000 });
    const tx = async () => p.evaluate(async () => { const r = await (await fetch('/api/transactions?limit=1000', { headers: { Authorization: 'Bearer ' + localStorage.getItem('token') } })).json(); const l = Array.isArray(r) ? r : r.transactions || r.data || []; return l.filter((t) => !/demo/i.test(t.account_name || '')).length; });
    const n1 = await tx();
    check('transactions are in the vault', n1 > 5, n1);
    await p.waitForSelector('[data-feed-action="update"]');
    await p.locator('#bank-feed-section').scrollIntoViewIfNeeded();
    await shot(p, '4-connected');
    const link = await p.getAttribute('[data-feed-action="update"]', 'data-link');
    await p.click('[data-feed-action="update"]');
    check('update again: nothing new', await toast(p, /nothing new/));
    check('nothing doubled', (await tx()) === n1, await tx());
    await p.evaluate(() => window.FMVault.syncNow());
    // The vault went to the server encrypted; a fresh page opens it and still knows the bank.
    await banks(p);
    check('after a reload the bank is there', !!(await p.waitForSelector('[data-feed-action="update"]', { timeout: 30000 }).catch(() => null)));

    const secret = await p.evaluate((l) => window.FMVault.bankFeedKey(l), link);
    const [item] = await db('SELECT * FROM plaid_items WHERE link_id = ?', [link]);
    const kek = await C.hkdf(new Uint8Array(Buffer.from(secret, 'base64url')), 'finman/plaid-token/v1');
    const access = new TextDecoder().decode(await C.unwrap(kek, item.wrapped_token, C.wrapAad(UID_, `plaid:${link}`)));
    check('sandbox: sign-in expired', (await plaid('/sandbox/item/reset_login', { access_token: access })).reset_login === true);
    await p.click('[data-feed-action="update"]');
    await p.waitForSelector('[data-feed-action="login"]', { timeout: 30000 });
    await p.waitForTimeout(400);
    await p.locator('#bank-feed-section').scrollIntoViewIfNeeded();
    await shot(p, '5-sign-in-again');
    await p.click('[data-feed-action="login"]');
    check('Plaid window passed again', await walkPlaid(p), p.url());
    check('after signing in: active again', !!(await p.waitForSelector('[data-feed-action="update"]', { timeout: 60000 }).catch(() => null)));
    check('still nothing doubled', (await tx()) === n1, await tx());
    const left = Number((await p.locator('.bank-feed-new').innerText()).match(/(\d+) of/)[1]);
    check('one place spent, not two', left === left0 - 1, `${left0} -> ${left}`);

    await p.waitForTimeout(1500);
    await p.click('[data-feed-action="disconnect"]');
    check('disconnected', await toast(p, /disconnected/));
    check('the wrap is erased', (await db('SELECT COUNT(*) AS n FROM plaid_items WHERE link_id = ?', [link]))[0].n === 0);
    check('Plaid refuses the old token', /ITEM_NOT_FOUND|INVALID_ACCESS_TOKEN/.test((await plaid('/transactions/sync', { access_token: access })).error_code));
    check('transactions stay', (await tx()) === n1);
    await p.locator('#bank-feed-section').scrollIntoViewIfNeeded();
    await shot(p, '6-disconnected');
  } catch (e) { console.log('ERROR', e.message.slice(0, 600)); bad += 1; const p = browser.contexts().slice(-1)[0]; if (p && SHOTS) await p.pages()[0].screenshot({ path: `${SHOTS}/error-${W}.png` }).catch(() => {}); }
  await browser.close();
  console.log(bad ? `${bad} problem(s)` : 'all good');
  process.exit(bad ? 1 : 0);
})();
