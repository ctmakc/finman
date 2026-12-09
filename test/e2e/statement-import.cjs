// test/e2e/statement-import.cjs — a PDF statement goes in only after the person presses Import (08.12).
//
//   BASE=https://app.finman.money [W=390|1440] [FILE=eval/statements/t01-nhb-chequing-cad-2026-10.pdf]
//   [SHOTS=dir] [KEEP=1] NODE_PATH=/fast/node_modules node test/e2e/statement-import.cjs
//
// 1. A new test user (…@finman-smoke.test, ?fm_qa=1: no analytics, no sign-up mail to the team) signs in.
// 2. The import wizard takes the PDF, shows where it goes (Finman AI, once) before «Read statement».
// 3. Finman reads it and proves the balance to the cent; nothing is written yet: no own account, no own row.
// 4. The person presses «Import N rows»: a new account holds every row and the printed closing balance.
// 5. The test user is deleted through Settings unless KEEP=1 (the account and its rows go with it).
'use strict';
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const BASE = (process.env.BASE || '').replace(/\/$/, '');
const FILE = process.env.FILE || path.join(__dirname, '../../eval/statements/t01-nhb-chequing-cad-2026-10.pdf');
const SHOTS = process.env.SHOTS || '';
const W = Number(process.env.W || 390); const H = W < 600 ? 844 : 900;
const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '../../eval/statements/manifest.json'), 'utf8')).files;
const truth = manifest[path.basename(FILE)] || null;
let bad = 0;
const check = (name, ok, extra = '') => { console.log(ok ? 'ok  ' : 'FAIL', name, extra === '' ? '' : String(extra)); if (!ok) bad += 1; };
const shot = async (p, n) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${n}-${W}.png` }); };
const appApi = (page, url, opts) => page.evaluate(async ([u, o]) => {
  const r = await fetchWithAuth(u, o || {});
  let body = null; try { body = await r.json(); } catch (_) { /* empty */ }
  return { status: r.status, body };
}, [url, opts || null]);
const list = (b) => { const d = b && (b.data || b); return Array.isArray(d) ? d : (d && (d.all || d.own || d.accounts)) || []; };
const ownState = async (page) => {
  let st = (await appApi(page, '/api/onboarding/state')).body; st = st && (st.data || st);
  const own = list((await appApi(page, '/api/accounts')).body).filter((a) => !a.is_demo);
  return { st, own };
};

(async () => {
  if (!BASE) throw new Error('BASE is required');
  const stamp = Date.now();
  const email = `stmt-import-${stamp}@finman-smoke.test`;
  const password = `St-${stamp}-x9`;
  const browser = await chromium.launch();
  const mobile = W < 600;
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, locale: 'en-US', serviceWorkers: 'allow', isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 2 });
  await ctx.route(/clarity\.ms|googletagmanager|google-analytics|stats\.finman\.money|\/op\/|\/api\/t\/|\/api\/track/, (r) => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', (e) => { console.log('PAGEERR', e.message); bad += 1; });
  page.on('dialog', (d) => d.accept());
  let signedIn = false;
  try {
    const reg = await page.request.post(`${BASE}/api/auth/register`, { data: { email, password, fullName: 'Statement Import Test' } });
    check('sign up', reg.ok(), reg.status());
    await page.goto(BASE + '/?fm_qa=1', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.auth-tab[data-tab=login]', { timeout: 30000 });
    await page.click('.auth-tab[data-tab=login]');
    await page.fill('#login-username', email);
    await page.fill('#login-password', password);
    await page.click('#login-form button[type=submit]');
    await page.waitForSelector('#main-content', { timeout: 60000 });
    signedIn = true;
    await page.waitForFunction(() => typeof showImportWizard === 'function' && window.FirstRun && window.FirstRun.state && window.FirstRun.state.demo, null, { timeout: 60000 });
    const vault = await page.evaluate(() => { try { return window.FMVault.status().mode; } catch (_) { return 'none'; } });
    console.log('data mode:', vault);
    const before = await ownState(page);
    check('no own data before', before.own.length === 0 && before.st && before.st.ownTransactions === 0, JSON.stringify(before.st));

    await page.evaluate(() => showImportWizard({}));
    await page.waitForSelector('#biw-file', { timeout: 20000 });
    await page.setInputFiles('#biw-file', FILE);
    await page.waitForTimeout(400);
    check('PDF: the wizard says where the file goes before reading', await page.isVisible('#biw-agent-hint'), (await page.textContent('#biw-agent-hint').catch(() => '')).trim().slice(0, 90));
    check('PDF: the button reads «Read statement»', /Read statement/.test(await page.textContent('#biw-next')));
    await shot(page, 'stmt-1-file');
    const t0 = Date.now();
    await page.click('#biw-next');
    await page.waitForSelector('.bank-proof, #biw-close', { timeout: 240000 });
    console.log('read in', ((Date.now() - t0) / 1000).toFixed(1), 's');
    const proven = await page.locator('.bank-proof-ok').count();
    check('balance proven to the cent', proven === 1, (await page.textContent('.bank-proof-line').catch(() => '')).trim());
    await page.waitForSelector('#biw-commit:not([disabled])', { timeout: 20000 });
    const btn = (await page.textContent('#biw-commit')).trim();
    const n = Number((btn.match(/Import (\d+) row/) || [])[1]);
    if (truth) check('every printed row read', n === truth.rows.length, `${btn} / expected ${truth.rows.length}`);
    // Nothing is written until the person presses Import.
    const mid = await ownState(page);
    check('nothing imported before the person confirms', mid.own.length === 0 && mid.st && mid.st.ownTransactions === 0, JSON.stringify({ own: mid.own.length, rows: mid.st && mid.st.ownTransactions }));
    await shot(page, 'stmt-2-proof');

    await page.click('#biw-commit');
    await page.waitForSelector('.bank-agent-done', { timeout: 60000 });
    const done = (await page.textContent('.bank-agent-done h3')).trim();
    check('done screen counts the rows', new RegExp(`^${n} transactions? imported`).test(done), done);
    await page.waitForTimeout(600);
    await shot(page, 'stmt-3-done');
    const after = await ownState(page);
    check('one new own account', after.own.length === 1, JSON.stringify(after.own.map((a) => [a.name, a.currency, a.balance])));
    check(`${n} own rows after the import`, after.st && after.st.ownTransactions === n, JSON.stringify(after.st));
    if (truth && after.own[0]) {
      const cents = Math.round(Number(after.own[0].balance) * 100);
      check('account balance = printed closing balance', cents === truth.closing_cents, `${cents} vs ${truth.closing_cents}`);
    }
    // Leave the wizard without opening the insight screen (it would sit over Settings).
    await page.keyboard.press('Escape').catch(() => {});
  } catch (e) {
    console.log('FAIL exception', e.message); bad += 1;
    await shot(page, 'error-state').catch(() => {});
  } finally {
    if (signedIn && !process.env.KEEP) {
      const del = await (async () => {
        const open = async () => {
          await page.keyboard.press('Escape').catch(() => {});
          await page.evaluate(() => { document.querySelectorAll('.modal.show, .modal-overlay').forEach((m) => m.remove()); navigateTo('settings'); });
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
    if (signedIn && process.env.KEEP) console.log('KEEP=1: test user left in place:', email);
    await browser.close();
    console.log(bad ? `FAILED ${bad}` : 'ALL OK');
    process.exit(bad ? 1 : 0);
  }
})();
