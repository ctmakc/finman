// test/e2e/weekly-1221.cjs — weekly 21.12: Excel .xlsx import and a statement «without the check».
//
//   BASE=https://app.finman.money|http://127.0.0.1:PORT [W=390|1440] [SHOTS=dir] [KEEP=1] node test/e2e/weekly-1221.cjs
//
// A new test user (…@finman-smoke.test, ?fm_qa=1: no analytics) signs in, removes the example.
// A. First run takes an Excel .xlsx (built here, 3 dated rows): it is read in the browser and 3 own rows go in.
// B. The import wizard reads eval t05 (a row is missing from the table, so the balance cannot prove):
//    the reason says so in amber, the button reads «Import N rows without the check», nothing is
//    written before the press; after it the rows are in a new account and the done screen says
//    «Imported without the balance check».
// The test user is deleted through Settings unless KEEP=1.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { chromium } = require('playwright');
const { bankXlsx } = require('../helpers/xlsx');

const BASE = (process.env.BASE || '').replace(/\/$/, '');
const SHOTS = process.env.SHOTS || '';
const W = Number(process.env.W || 390); const H = W < 600 ? 844 : 900;
const PDF = path.join(__dirname, '../../eval/statements/t05-qcu-chequing-cad-2026-07.pdf');
let bad = 0;
const check = (name, ok, extra = '') => { console.log(ok ? 'ok  ' : 'FAIL', name, extra === '' ? '' : String(extra)); if (!ok) bad += 1; };
const shot = async (p, n) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${n}-${W}.png` }); };
const appApi = (page, url, opts) => page.evaluate(async ([u, o]) => {
  const r = await fetchWithAuth(u, o || {});
  let body = null; try { body = await r.json(); } catch (_) { /* empty */ }
  return { status: r.status, body };
}, [url, opts || null]);
const ownRows = async (page) => { const st = (await appApi(page, '/api/onboarding/state')).body; const s = st && (st.data || st); return s ? s.ownTransactions : null; };

(async () => {
  if (!BASE) throw new Error('BASE is required');
  const stamp = Date.now();
  const email = `weekly-1221-${stamp}@finman-smoke.test`;
  const password = `Wk-${stamp}-x9`;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wk1221-'));
  const xlsx = path.join(tmp, 'December statement.xlsx');
  fs.writeFileSync(xlsx, Buffer.from(bankXlsx()));
  const browser = await chromium.launch();
  const mobile = W < 600;
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, locale: 'en-US', serviceWorkers: 'allow', isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 2 });
  await ctx.route(/clarity\.ms|googletagmanager|google-analytics|stats\.finman\.money|\/op\/|\/api\/t\/|\/api\/track/, (r) => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', (e) => { console.log('PAGEERR', e.message); bad += 1; });
  page.on('dialog', (d) => d.accept());
  let signedIn = false;
  try {
    const reg = await page.request.post(`${BASE}/api/auth/register`, { data: { email, password, fullName: 'Weekly 1221 Test' } });
    check('sign up', reg.ok(), reg.status());
    await page.goto(BASE + '/?fm_qa=1', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.auth-tab[data-tab=login]', { timeout: 30000 });
    await page.click('.auth-tab[data-tab=login]');
    await page.fill('#login-username', email);
    await page.fill('#login-password', password);
    await page.click('#login-form button[type=submit]');
    await page.waitForSelector('#main-content', { timeout: 60000 });
    signedIn = true;
    await page.waitForFunction(() => typeof showImportWizard === 'function' && window.FMSheet && window.FirstRun && window.FirstRun.state, null, { timeout: 60000 });
    console.log('data mode:', await page.evaluate(() => { try { return window.FMVault.status().mode; } catch (_) { return 'none'; } }));
    const sw = await page.evaluate(async () => { try { return (await caches.keys()).join(','); } catch (_) { return ''; } });
    console.log('caches:', sw);

    // ---------------- A: Excel in First run
    await appApi(page, '/api/onboarding/demo', { method: 'DELETE' });
    await page.evaluate(async () => { FirstRun.state = null; if (typeof fetchAccounts === 'function') await fetchAccounts(); navigateTo('transactions'); });
    await page.waitForTimeout(500);
    await page.evaluate(() => navigateTo('dashboard'));
    await page.waitForSelector('#fr-file', { state: 'attached', timeout: 30000 });
    check('A First run accepts .xlsx', /\.xlsx/.test(await page.getAttribute('#fr-file', 'accept')));
    await page.setInputFiles('#fr-file', xlsx);
    let got = false;
    for (let i = 0; i < 45 && !got; i++) { await page.waitForTimeout(1000); got = (await ownRows(page)) >= 3; }
    check('A Excel file: 3 own rows imported', got && (await ownRows(page)) === 3, await ownRows(page));
    const txs = (await appApi(page, '/api/transactions?limit=10')).body;
    const list = (txs && (txs.data || txs.transactions || txs)) || [];
    const descs = (Array.isArray(list) ? list : []).map((t) => `${t.date && String(t.date).slice(0, 10)} ${t.description} ${t.amount}`).sort();
    check('A dates and amounts from the sheet', descs.some((d) => /^2025-12-14 GROCERY MART & CO -84\.5/.test(d)) && descs.some((d) => /^2025-12-15 PAYROLL, ACME 2650/.test(d)), descs.join(' | '));
    await page.waitForTimeout(800);
    await shot(page, 'a-xlsx-imported');
    await page.keyboard.press('Escape').catch(() => {});
    await page.evaluate(() => { document.querySelectorAll('.modal.show, .modal-overlay, .fri-overlay').forEach((m) => m.remove()); });

    // ---------------- B: statement that does not prove
    const before = await ownRows(page);
    await page.evaluate(() => showImportWizard({}));
    await page.waitForSelector('#biw-file', { state: 'attached', timeout: 20000 });
    check('B wizard accepts .xlsx', /\.xlsx/.test(await page.getAttribute('#biw-file', 'accept')));
    await page.setInputFiles('#biw-file', PDF);
    await page.waitForTimeout(400);
    const t0 = Date.now();
    await page.click('#biw-next');
    await page.waitForSelector('.bank-proof', { timeout: 240000 });
    console.log('read in', ((Date.now() - t0) / 1000).toFixed(1), 's');
    const status = await page.evaluate(() => (document.querySelector('.bank-proof-title') || {}).textContent || '');
    check('B balance does not prove', await page.locator('.bank-proof-bad').count() === 1, status);
    if (await page.locator('#biw-agent-account option[value="__new"]').count()) await page.selectOption('#biw-agent-account', '__new');
    await page.waitForSelector('#biw-commit:not([disabled])', { timeout: 20000 });
    const reason = (await page.textContent('.bank-agent-reason.is-unchecked').catch(() => '')).trim();
    check('B amber reason explains it', /did not pass/.test(reason) && /compare/.test(reason), reason);
    const btn = (await page.textContent('#biw-commit')).trim();
    const n = Number((btn.match(/Import (\d+) rows? without the check/) || [])[1]);
    check('B button «Import N rows without the check»', n > 20, btn);
    check('B nothing written before the press', (await ownRows(page)) === before);
    await page.locator('.bank-agent-reason').scrollIntoViewIfNeeded();
    await shot(page, 'b-unchecked-offer');
    await page.click('#biw-commit');
    await page.waitForSelector('.bank-agent-done', { timeout: 60000 });
    const line = (await page.textContent('.bank-done-unchecked').catch(() => '')).trim();
    check('B done screen says «without the balance check»', /without the balance check/.test(line), line);
    check(`B ${n} rows written`, (await ownRows(page)) === before + n, `${await ownRows(page)} vs ${before}+${n}`);
    await page.waitForTimeout(500);
    await shot(page, 'b-unchecked-done');
    await page.keyboard.press('Escape').catch(() => {});
  } catch (e) {
    console.log('FAIL exception', e.message); bad += 1;
    await shot(page, 'error-state').catch(() => {});
  } finally {
    if (signedIn && !process.env.KEEP) {
      const del = await (async () => {
        const open = async () => {
          await page.keyboard.press('Escape').catch(() => {});
          await page.evaluate(() => { document.querySelectorAll('.modal.show, .modal-overlay, .fri-overlay').forEach((m) => m.remove()); navigateTo('settings'); });
          await page.waitForSelector('#delete-account-btn', { timeout: 30000 });
        };
        await open().catch(open);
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
    console.log('test user:', email);
    await browser.close();
    console.log(bad ? `FAILED ${bad}` : 'ALL OK');
    process.exit(bad ? 1 : 0);
  }
})();
