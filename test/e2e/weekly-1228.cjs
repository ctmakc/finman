// test/e2e/weekly-1228.cjs — weekly 28.12, three parts that can run at the same time (PART=quiet|statement|receipt).
//
//   Stand: BASE=http://127.0.0.1:PORT DB=/path/stand.db JWT_SECRET=… ; prod: BASE=… TOKENS=<file with [{tag, token}]>
//   (Google test users …@finman-smoke.test, made inside the container). [W=390|1440] [SHOTS=dir] [RECEIPT=jpg]
//
// quiet      a second device in front of a vault without a password: no password field, three steps; the first
//            device shows a strip on any page; a vault password set there turns the second screen into the
//            password form by itself, and it opens.
// statement  eval t01 (proves) and t15 (does not): «Import N rows» is on screen without scrolling, the note says
//            «Not imported yet»; after the press the rows are in.
// receipt    the Receipts page reads a photo: store, date and total are in the review form, the row is saved.
'use strict';
const path = require('path');
const fs = require('fs');
const { chromium } = require(process.env.PLAYWRIGHT || 'playwright');

const BASE = (process.env.BASE || '').replace(/\/$/, '');
const W = Number(process.env.W || 390); const H = W < 600 ? 844 : 900; const SHOTS = process.env.SHOTS || '';
const PART = process.env.PART || 'quiet';
const EVAL = path.join(__dirname, '../../eval/statements/');
let bad = 0;
const check = (name, ok, extra = '') => { console.log(ok ? 'ok  ' : 'FAIL', `[${PART} ${W}]`, name, extra === '' ? '' : String(extra)); if (!ok) bad += 1; };
const shot = async (p, n) => { if (SHOTS) { await p.waitForTimeout(500); await p.screenshot({ path: `${SHOTS}/${n}-${W}.png` }); } };

async function googleToken(tag) {
  if (process.env.TOKENS) return JSON.parse(fs.readFileSync(process.env.TOKENS, 'utf8')).find((t) => t.tag === tag).token;
  const sqlite3 = require('sqlite3'); const jwt = require('jsonwebtoken');
  const db = new sqlite3.Database(process.env.DB);
  const mail = `wk28-${tag}-${Date.now()}@finman-smoke.test`;
  const id = await new Promise((r, j) => db.run("INSERT INTO users (username, email, password, full_name, google_id, email_verified_at) VALUES (?, ?, 'x', 'Weekly Test', ?, CURRENT_TIMESTAMP)", [mail.split('@')[0], mail, 'g' + mail], function (e) { if (e) j(e); else r(this.lastID); }));
  db.close();
  return jwt.sign({ id, tv: 0 }, process.env.JWT_SECRET, { expiresIn: '1h' });
}
async function device(browser, token) {
  const m = W < 600;
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, serviceWorkers: 'block', isMobile: m, hasTouch: m, deviceScaleFactor: m ? 2 : 1, locale: 'en-US' });
  await ctx.route(/clarity\.ms|googletagmanager|google-analytics|stats\.finman\.money|\/op\/|\/api\/t\/|\/api\/track/, (r) => r.abort());
  await ctx.addInitScript((t) => { if (!localStorage.getItem('token')) localStorage.setItem('token', t); }, token);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => { console.log('PAGEERR', e.message); bad += 1; });
  page.on('dialog', (d) => d.accept());
  return page;
}
const home = async (page) => { await page.goto(BASE + '/?fm_qa=1', { waitUntil: 'domcontentloaded' }); await page.waitForFunction(() => window.FMVault && FMVault.status().mode === 'vault' && typeof showImportWizard === 'function', null, { timeout: 60000 }); };
// Is the middle of the element inside the window and not covered by anything?
const onScreen = (page, sel) => page.evaluate((s) => { const e = document.querySelector(s); if (!e) return false; const r = e.getBoundingClientRect(); const x = r.left + r.width / 2; const y = r.top + r.height / 2; const hit = document.elementFromPoint(x, y); return r.bottom <= innerHeight && r.top >= 0 && !!hit && (hit === e || e.contains(hit)); }, sel);

async function quiet(browser) {
  const token = await googleToken(`quiet${W}`);
  const one = await device(browser, token);
  await home(one);
  check('first device: no strip while nobody waits', !(await one.$('#fmv-waiting')));
  const two = await device(browser, token);
  await two.goto(BASE + '/?fm_qa=1', { waitUntil: 'domcontentloaded' });
  await two.waitForSelector('.fmv-wait', { timeout: 60000 });
  check('second device: steps, no password field', !(await two.$('#fmv-secret')));
  check('second device: way to the password field on screen', await onScreen(two, '.fmv-have'));
  await shot(two, 'quiet-1-second-device');
  await one.waitForTimeout(4200);
  await one.reload({ waitUntil: 'domcontentloaded' });
  await one.waitForSelector('#fmv-waiting button', { timeout: 60000 });
  check('first device: the strip is on screen', await onScreen(one, '#fmv-waiting button'));
  await shot(one, 'quiet-2-strip');
  await one.click('#fmv-waiting button');
  const way = await Promise.race([one.waitForSelector('.fmv-pw-new', { timeout: 20000 }).then(() => 'way'), one.waitForSelector('#fmv-secret2', { timeout: 20000 }).then(() => 'pw')]);
  if (way === 'way') await one.click('.fmv-pw-new');
  const pw = 'Vault-28-' + Date.now();
  await one.fill('#fmv-secret', pw); await one.fill('#fmv-secret2', pw);
  await one.click('.fmv-form button[type=submit]');
  await one.waitForSelector('#fmv-saved', { timeout: 30000 });
  await one.check('#fmv-saved'); await one.click('.fmv-go');
  await one.waitForSelector('#fmv-waiting', { state: 'detached', timeout: 20000 });
  check('first device: the strip is gone', true);
  await two.waitForSelector('#fmv-secret', { timeout: 20000 });
  check('second device: asks for the password by itself', /Done on your first device/.test(await two.textContent('.fmv-card')));
  check('second device: no «Never set a vault password?» once it is set', !(await two.$('.fmv-never')));
  await shot(two, 'quiet-3-ready');
  await two.fill('#fmv-secret', pw); await two.click('.fmv-form button[type=submit]');
  await two.waitForFunction(() => FMVault.status().mode === 'vault', null, { timeout: 30000 });
  check('second device: the records are open', true);
}

async function statement(browser) {
  const page = await device(browser, await googleToken(`statement${W}`));
  await home(page);
  for (const [file, proven] of [['t15-hvb-card-activity-cad-no-closing.pdf', false], ['t01-nhb-chequing-cad-2026-10.pdf', true]]) {
    await page.evaluate(() => { showImportWizard(); });
    await page.waitForSelector('#biw-file', { state: 'attached' });
    await page.setInputFiles('#biw-file', EVAL + file);
    await page.click('#biw-next');
    await page.waitForSelector('#biw-commit, .bank-alert-error', { timeout: 120000 });
    const label = await page.textContent('#biw-commit');
    await page.waitForTimeout(400);
    check(`${file.slice(0, 3)}: button on screen without scrolling`, await onScreen(page, '#biw-commit'), label);
    check(`${file.slice(0, 3)}: says «Not imported yet»`, /Not imported yet/.test(await page.textContent('.bank-commit-bar')));
    await shot(page, `statement-${file.slice(0, 3)}`);
    await page.evaluate(() => { document.getElementById('bank-import-wizard-body').scrollTop = 1e6; });
    const over = await page.evaluate(() => { const a = document.getElementById('biw-agent-account').getBoundingClientRect(); const b = document.querySelector('.bank-commit-bar').getBoundingClientRect(); return a.bottom - b.top; });
    check(`${file.slice(0, 3)}: the bar does not cover the account field at the end`, over <= 0, Math.round(over));
    await shot(page, `statement-${file.slice(0, 3)}-end`);
    if (proven) {
      await page.click('#biw-commit');
      await page.waitForSelector('.bank-agent-done', { timeout: 60000 });
      check('rows are in', /46 transactions imported/.test(await page.textContent('.bank-agent-done')));
      await shot(page, 'statement-done');
    } else { await page.click('#bank-import-wizard-close'); await page.waitForTimeout(400); }
  }
}

async function receipt(browser) {
  const page = await device(browser, await googleToken(`receipt${W}`));
  await home(page);
  await page.evaluate(() => navigateTo('receipts'));
  await page.waitForSelector('[data-action="rcpt:upload-modal"]', { timeout: 30000 });
  await page.click('[data-action="rcpt:upload-modal"]');
  await page.setInputFiles('#receipt-file', process.env.RECEIPT);
  await page.waitForTimeout(500);
  check('the text names where the photo goes', /Google Gemini/.test(await page.textContent('#upload-form')));
  await shot(page, 'receipt-1-upload');
  await page.click('#upload-form button[type=submit]');
  await page.waitForSelector('#manual-modal.is-open', { timeout: 60000 });
  const got = await page.evaluate(() => ({ merchant: document.getElementById('receipt-merchant').value, amount: document.getElementById('receipt-amount').value, date: document.getElementById('receipt-date').value, hint: document.getElementById('ocr-hint').textContent }));
  check('store and total are read', Boolean(got.merchant) && Number(got.amount) > 0, JSON.stringify(got));
  await shot(page, 'receipt-2-review');
  await page.click('#manual-form button[type=submit]');
  await page.waitForFunction(() => { const m = document.getElementById('manual-modal'); return m && m.hidden; }, null, { timeout: 20000 });
  await page.waitForTimeout(500);
  check('the receipt is in the list', (await page.textContent('#receipts-list')).includes(got.merchant));
  await shot(page, 'receipt-3-list');
}

(async () => {
  const browser = await chromium.launch();
  try { await { quiet, statement, receipt }[PART](browser); } catch (e) { check('walk finished', false, e.message.slice(0, 300)); } finally { await browser.close(); }
  console.log(bad ? `[${PART} ${W}] FAILED: ${bad}` : `[${PART} ${W}] ALL OK`);
  process.exit(bad ? 1 : 0);
})();
