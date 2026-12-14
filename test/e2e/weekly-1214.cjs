// test/e2e/weekly-1214.cjs — weekly 14.12, on a local stand (Google users are made in the DB).
//
//   BASE=http://127.0.0.1:PORT DB=/path/stand.db JWT_SECRET=… [W=390 H=844] [SHOTS=dir] node test/e2e/weekly-1214.cjs
//
// A. Google user who never set a vault password (quiet start):
//    1. Settings → Encryption shows «Open on other devices», «Lock on this device» is hidden.
//    2. Sign out and sign in again in the same browser: the records open (the only key is kept).
//    3. A second device: «Unlock your data» has «Never set a vault password?» with three steps.
//    4. «Open on other devices» on device 1 → vault password + recovery key; the block goes, Lock is back.
//    5. Device 2 opens with that vault password.
// B. CSV in First run: a Mexican «Fecha, Concepto, Cargo, Abono, Saldo» file imports; a file with
//    no recognisable columns opens «Preview & mapping» on the same file with the help line.
'use strict';
const { chromium } = require('playwright');
const sqlite3 = require('sqlite3');
const jwt = require('jsonwebtoken');
const fs = require('fs');
const path = require('path');
const os = require('os');

const BASE = process.env.BASE; const DB = process.env.DB; const SECRET = process.env.JWT_SECRET;
const W = Number(process.env.W || 390); const H = Number(process.env.H || 844); const SHOTS = process.env.SHOTS || '';
let bad = 0;
const check = (name, ok, extra = '') => { console.log(ok ? 'ok  ' : 'FAIL', name, extra === '' ? '' : String(extra)); if (!ok) bad += 1; };
const shot = async (p, n) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${n}-${W}.png` }); };
// Prod: TOKENS=<file> holds [{tag, token}] made inside the container (test users …@finman-smoke.test).
const TOKENS = process.env.TOKENS ? JSON.parse(fs.readFileSync(process.env.TOKENS, 'utf8')) : null;
const db = DB ? new sqlite3.Database(DB) : null;
const run = (s, p = []) => new Promise((r, j) => db.run(s, p, function (e) { e ? j(e) : r(this); }));

async function googleUser(tag) {
  if (TOKENS) return TOKENS.find((t) => t.tag === tag);
  const email = `wk-${tag}-${Date.now()}@finman-smoke.test`;
  const u = await run("INSERT INTO users (username, email, password, full_name, google_id, email_verified_at) VALUES (?, ?, 'x', 'Weekly Test', ?, CURRENT_TIMESTAMP)", [email.split('@')[0], email, 'g' + Date.now() + tag]);
  return { id: u.lastID, token: jwt.sign({ id: u.lastID, tv: 0 }, SECRET, { expiresIn: '1h' }) };
}
async function device(browser) {
  const mobile = W < 600;
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, serviceWorkers: 'block', isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 2, locale: 'en-US' });
  // Tests never reach live analytics (Clarity, OpenPanel, the journal).
  await ctx.route(/clarity\.ms|googletagmanager|google-analytics|stats\.finman\.money|\/op\/|\/api\/t(\/|$)|\/api\/track/, (r) => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', (e) => { console.log('PAGEERR', e.message); bad += 1; });
  return { ctx, page };
}
const signIn = (page, token) => page.evaluate((t) => { localStorage.setItem('token', t); localStorage.setItem('fm_qa', '1'); }, token);
async function waitApp(page, ms = 60000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await page.locator('#fmv-secret').count()) return 'prompt';
    const mode = await page.evaluate(() => window.FMVault && window.FMVault.status().mode).catch(() => null);
    if (mode === 'vault' && await page.locator('#main-content').count()) return 'app';
    await page.waitForTimeout(300);
  }
  return 'timeout';
}
const api = (page, p, i) => page.evaluate(async ([u, o]) => { const r = await fetchWithAuth(u, o); return { status: r.status, body: await r.json().catch(() => null) }; }, [p, i || {}]);
const txCount = async (page) => { const r = await api(page, '/api/transactions?limit=200'); const b = r.body || {}; return (b.data || b.transactions || b || []).length; };

(async () => {
  const browser = await chromium.launch();
  // ---------------------------------------------------------------- A
  const g = await googleUser('a');
  const d1 = await device(browser);
  await d1.page.goto(BASE + '/?fm_qa=1'); await signIn(d1.page, g.token); await d1.page.goto(BASE + '/dashboard');
  check('A0 google user opens without a vault screen', (await waitApp(d1.page)) === 'app');
  const before = await txCount(d1.page);
  await d1.page.evaluate(() => window.FMVault.syncNow()); await d1.page.waitForTimeout(800);
  await d1.page.evaluate(() => navigateTo('settings')); await d1.page.waitForSelector('#vault-card', { timeout: 15000 });
  await d1.page.waitForTimeout(800);
  const slot = d1.page.locator('#vault-protect-slot');
  check('A1 settings: «Open on other devices» shown', await slot.isVisible() && /Open on other devices/.test(await slot.innerText()));
  check('A1 settings: Lock and New recovery key hidden while only this browser opens it', await d1.page.locator('#vault-lock').isHidden() && await d1.page.locator('#vault-new-rk').isHidden());
  await slot.scrollIntoViewIfNeeded(); await shot(d1.page, 'a1-settings-open-other');

  // 2. sign out, sign in again in the same browser
  await d1.page.evaluate(() => logout()); await d1.page.waitForTimeout(1500);
  await signIn(d1.page, g.token); await d1.page.goto(BASE + '/dashboard');
  const again = await waitApp(d1.page, 30000);
  check('A2 sign out + sign in again: records open, no password asked', again === 'app', again);
  if (again === 'app') check('A2 same rows after sign-in', (await txCount(d1.page)) === before, before);

  // 3. second device
  const d2 = await device(browser);
  await d2.page.goto(BASE + '/?fm_qa=1'); await signIn(d2.page, g.token); await d2.page.goto(BASE + '/dashboard');
  check('A3 second device asks for the vault password', (await waitApp(d2.page, 30000)) === 'prompt');
  const never = d2.page.locator('details.fmv-never');
  check('A3 «Never set a vault password?» is there', (await never.count()) === 1);
  await never.locator('summary').click();
  const steps = await never.locator('li').allInnerTexts();
  check('A3 three steps, step 2 names Settings → Encryption', steps.length === 3 && /Settings → Encryption → «Open on other devices»/.test(steps[1]), steps.join(' | '));
  const ov = await d2.page.evaluate(() => { const c = document.querySelector('.fmv-card'); const r = c.getBoundingClientRect(); return { w: document.documentElement.scrollWidth, vw: innerWidth, bottom: r.bottom }; });
  check('A3 no sideways scroll', ov.w <= ov.vw, JSON.stringify(ov));
  await shot(d2.page, 'a3-unlock-never-set');

  // 4. device 1: Open on other devices
  await d1.page.evaluate(() => navigateTo('settings')); await d1.page.waitForSelector('#vault-open-other', { timeout: 15000 });
  await d1.page.click('#vault-open-other');
  await d1.page.waitForSelector('.fmv-pw-new, #fmv-secret2', { timeout: 15000 });
  if (await d1.page.locator('.fmv-pw-new').count()) { await shot(d1.page, 'a4-protect-way'); await d1.page.click('.fmv-pw-new'); }
  await d1.page.waitForSelector('#fmv-secret2');
  await d1.page.fill('#fmv-secret', 'Weekly-1214-vault'); await d1.page.fill('#fmv-secret2', 'Weekly-1214-vault');
  await d1.page.click('.fmv-form button[type=submit]');
  await d1.page.waitForSelector('#fmv-rktext', { timeout: 30000 });
  await d1.page.check('#fmv-saved'); await d1.page.click('.fmv-go');
  await d1.page.waitForTimeout(1500);
  check('A4 block gone after protecting', await d1.page.locator('#vault-protect-slot').isHidden());
  check('A4 Lock and New recovery key back', await d1.page.locator('#vault-lock').isVisible() && await d1.page.locator('#vault-new-rk').isVisible());
  check('A4 nothing pending', (await d1.page.evaluate(() => window.FMVault.protectionPending())) === null);

  // 5. device 2 types it
  await d2.page.fill('#fmv-secret', 'Weekly-1214-vault'); await d2.page.click('.fmv-form button[type=submit]');
  await d2.page.waitForSelector('#fmv-secret', { state: 'detached', timeout: 30000 }).catch(() => {});
  const opened = await waitApp(d2.page, 30000);
  check('A5 second device opens with the vault password', opened === 'app', opened);
  if (opened === 'app') check('A5 same rows on device 2', (await txCount(d2.page)) === before, before);
  await d2.ctx.close(); await d1.ctx.close();

  // ---------------------------------------------------------------- B
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wk1214-'));
  const mx = path.join(tmp, 'movimientos.csv');
  fs.writeFileSync(mx, 'Fecha,Concepto,Cargo,Abono,Saldo\n13/11/2026,OXXO GAS,450.00,,12550.00\n15/11/2026,NOMINA EMPRESA,,15000.00,27550.00\n20/11/2026,WALMART SUPERCENTER,1234.50,,26315.50\n');
  const odd = path.join(tmp, 'export.csv');
  fs.writeFileSync(odd, 'Dia;Texto;Valor bruto\nhoy;CAFE;doce\nayer;PAN;tres\n');
  async function firstRun(tag) {
    const u = await googleUser(tag);
    const d = await device(browser);
    await d.page.goto(BASE + '/?fm_qa=1'); await signIn(d.page, u.token); await d.page.goto(BASE + '/dashboard');
    await waitApp(d.page);
    await api(d.page, '/api/onboarding/demo', { method: 'DELETE' });
    await d.page.evaluate(async () => { FirstRun.state = null; if (typeof fetchAccounts === 'function') await fetchAccounts(); navigateTo('transactions'); });
    await d.page.waitForTimeout(500);
    await d.page.evaluate(() => navigateTo('dashboard'));
    await d.page.waitForSelector('#fr-file', { state: 'attached', timeout: 20000 });
    return d;
  }
  const b1 = await firstRun('mx');
  await b1.page.setInputFiles('#fr-file', mx);
  const done = await b1.page.waitForFunction(() => /Imported 3|3 transactions|Found 3/.test(document.body.innerText) || document.querySelector('.fri-chip, #fri-dash'), null, { timeout: 30000 }).then(() => true).catch(() => false);
  const rows = await txCount(b1.page);
  check('B1 Mexican CSV imports 3 rows', done && rows === 3, `rows ${rows}`);
  await shot(b1.page, 'b1-mx-imported');
  await b1.ctx.close();

  const b2 = await firstRun('odd');
  await b2.page.setInputFiles('#fr-file', odd);
  const wiz = await b2.page.waitForSelector('#biw-map-help', { timeout: 30000 }).then(() => true).catch(() => false);
  check('B2 unreadable CSV opens «Preview & mapping» with the help line', wiz);
  if (wiz) {
    check('B2 same file, no second pick', /export\.csv/.test(await b2.page.locator('.bank-preview-file').innerText()));
    check('B2 column mapping open', await b2.page.locator('details.bank-mapping').evaluate((e) => e.open));
    await shot(b2.page, 'b2-mapping-help');
  }
  await b2.ctx.close();
  await browser.close(); if (db) db.close();
  console.log(bad ? `FAILED ${bad}` : 'ALL OK');
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
