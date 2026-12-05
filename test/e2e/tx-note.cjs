// test/e2e/tx-note.cjs — the person's own note on a transaction (05.12, Finman idea from /transactions at 360x699).
//
//   BASE=https://app.finman.money [SHOTS=dir] [KEEP=1] [SERVER_CHECK='ssh botferma docker exec -i finman node -'] node test/e2e/tx-note.cjs
//
// 1. A new test user (…@finman-smoke.test: no owner mail, no OpenPanel) signs up and signs in at 360x699
//    (the vault starts with the login password); the example household is removed; one own account,
//    one imported Amazon row («Shopping») and one rule «note contains household supplies → Household supplies».
// 2. /transactions: a tap on the Amazon row opens the form; the Note field is there with the hint;
//    the note is typed, Save. The bank description stays, the category turns «Household supplies» by the rule,
//    the note line is under the description in the list at 360, no sideways scroll.
// 3. Search «paper towels» in the filters finds that row only. Re-import of the same row: skipped as a duplicate.
// 4. SERVER_CHECK (optional): the server has no plaintext rows for this user — transactions/accounts = 0,
//    the vault blob exists and does not contain the note text.
// 5. The test user is deleted through Settings unless KEEP=1.
'use strict';
const { chromium } = require('playwright');
const { execSync } = require('child_process');

const BASE = (process.env.BASE || '').replace(/\/$/, '');
const SHOTS = process.env.SHOTS || '';
const W = 360; const H = 699;
const NOTE = 'household supplies: paper towels';
const DESC = 'AMAZON.CA*NT05C AMAZON.CA ON';
let bad = 0;
const check = (name, ok, extra = '') => { console.log(ok ? 'ok  ' : 'FAIL', name, extra === '' ? '' : String(extra)); if (!ok) bad += 1; };
const shot = async (p, n, full) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${n}.png`, fullPage: Boolean(full) }); };

const appApi = (page, url, opts) => page.evaluate(async ([u, o]) => {
  const r = await fetchWithAuth(u, o || {});
  let body = null; try { body = await r.json(); } catch (_) { /* empty */ }
  return { status: r.status, body };
}, [url, opts || null]);
const post = (page, url, data, method = 'POST') => appApi(page, url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });

(async () => {
  if (!BASE) throw new Error('BASE is required');
  const stamp = Date.now();
  const email = `tx-note-${stamp}@finman-smoke.test`;
  const password = `Tn-${stamp}-x9`;
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, locale: 'en-US', serviceWorkers: 'block', isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await ctx.route(/clarity\.ms|googletagmanager|google-analytics|stats\.finman\.money|\/op\/|\/api\/t\/|\/api\/track/, (r) => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', (e) => { console.log('PAGEERR', e.message); bad += 1; });
  page.on('dialog', (d) => d.accept());
  let signedIn = false;
  let userId = null;

  try {
    const reg = await page.request.post(`${BASE}/api/auth/register`, { data: { email, password, fullName: 'Note Test' } });
    check('sign up', reg.ok(), reg.status());
    await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.auth-tab[data-tab=login]', { timeout: 30000 });
    await page.click('.auth-tab[data-tab=login]');
    await page.fill('#login-username', email);
    await page.fill('#login-password', password);
    await page.click('#login-form button[type=submit]');
    await page.waitForSelector('#main-content', { timeout: 60000 });
    signedIn = true;
    await page.waitForFunction(() => window.FMVault && FMVault._state && FMVault._state.engine, null, { timeout: 60000 }).catch(() => {});
    const vaultOn = await page.evaluate(() => Boolean(window.FMVault && FMVault._state && FMVault._state.engine));
    check('vault (browser encryption) is on for this account', vaultOn);
    const me = await appApi(page, '/api/auth/me');
    userId = me.body && ((me.body.user && me.body.user.id) || (me.body.data && me.body.data.user && me.body.data.user.id) || me.body.id);

    // Clean slate: the example household goes, so the screenshot shows the own rows.
    await page.waitForFunction(() => window.FirstRun && FirstRun.state && FirstRun.state.demo, null, { timeout: 30000 }).catch(() => {});
    await page.waitForTimeout(1000);
    await appApi(page, '/api/onboarding/demo', { method: 'DELETE' });
    await page.evaluate(() => window.FirstRun && FirstRun.syncDemoStrip && FirstRun.syncDemoStrip({ reload: true })).catch(() => {});

    const acc = await post(page, '/api/accounts', { name: 'Visa', account_type: 'credit', currency: 'CAD', balance: 0 });
    const accId = acc.body && ((acc.body.data && (acc.body.data.id || (acc.body.data.account && acc.body.data.account.id))) || acc.body.id || (acc.body.account && acc.body.account.id));
    check('own account', Boolean(accId), acc.status);
    const today = new Date().toISOString().slice(0, 10);
    const rows = [
      { date: today, description: DESC, amount: -48.97, category: 'Shopping', type: 'expense' },
      { date: today, description: 'TIM HORTONS #2231', amount: -6.45, category: 'Food & Dining', type: 'expense' },
      { date: today, description: 'METRO 445 OTTAWA', amount: -82.1, category: 'Groceries', type: 'expense' },
    ];
    const imp = await post(page, '/api/bank-api/import/commit', { accountId: accId, rows });
    check('statement rows imported', imp.status === 200 && (imp.body.inserted || (imp.body.data && imp.body.data.inserted)) === 3, JSON.stringify(imp.body).slice(0, 160));
    const rule = await post(page, '/api/rules', { match_field: 'note', match_op: 'contains', match_value: 'household supplies', set_category: 'Household supplies', priority: 10 });
    check('note rule saved', rule.status === 201, rule.status);

    // 2. /transactions at 360: tap the Amazon row, write the note. (The account was made through the API:
    //    refresh the app's own list of accounts first, as the Accounts screen does after a create.)
    await page.evaluate(async () => { await fetchAccounts(); appState.filters.search = ''; navigateTo('transactions'); });
    await page.waitForSelector('#transactions-list tr[data-open-tx]', { timeout: 30000 });
    await page.waitForTimeout(800);
    await page.locator('#transactions-list tr[data-open-tx]', { hasText: 'AMAZON.CA' }).locator('.tx-cell-date').click();
    await page.waitForSelector('#transaction-modal-note', { timeout: 10000 });
    const hint = await page.textContent('#transaction-modal-note-hint');
    check('form: Note field with the hint about the bank description', /bank description stays/i.test(hint), hint);
    await page.fill('#transaction-modal-note', NOTE);
    await page.locator('#transaction-modal-note').scrollIntoViewIfNeeded();
    await shot(page, 'form-360-note');
    await page.click('#transaction-modal-form button[type=submit]');
    await page.waitForSelector('#transaction-modal-backdrop', { state: 'detached', timeout: 15000 });
    await page.waitForSelector('#transactions-list .tx-note-text', { timeout: 15000 });
    await page.waitForTimeout(800);

    const row = await page.evaluate(() => {
      const tr = [...document.querySelectorAll('#transactions-list tr')].find((r) => r.textContent.includes('AMAZON.CA'));
      const n = tr && tr.querySelector('.tx-note-text');
      const d = tr && tr.querySelector('.tx-desc-text');
      const nb = n && n.getBoundingClientRect(); const db = d && d.getBoundingClientRect();
      return {
        desc: d && d.textContent.trim(), note: n && n.textContent.trim(), cat: tr && tr.querySelector('.tx-category-chip').textContent.trim(),
        noteBelow: Boolean(nb && db && nb.top >= db.bottom - 1), noteVisible: Boolean(nb && nb.width > 0 && nb.right <= window.innerWidth + 0.5),
        over: document.documentElement.scrollWidth - window.innerWidth,
      };
    });
    check('list 360: bank description unchanged', row.desc === DESC, row.desc);
    check('list 360: note shown under the description', row.note === NOTE && row.noteBelow && row.noteVisible, JSON.stringify(row));
    check('list 360: rule moved the category to «Household supplies»', row.cat === 'Household supplies', row.cat);
    check('list 360: no sideways scroll', row.over <= 0, row.over);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.locator('#transactions-list tr', { hasText: 'AMAZON.CA' }).scrollIntoViewIfNeeded();
    await shot(page, 'transactions-360-note');

    // 3. search by the note
    if (!(await page.isVisible('#filter-search'))) await page.click('#toggle-filters-btn');
    await page.fill('#filter-search', 'paper towels');
    await page.click('#apply-filters-btn');
    await page.waitForTimeout(1500);
    const found = await page.$$eval('#transactions-list tr[data-transaction-id]', (els) => els.map((e) => e.textContent.replace(/\s+/g, ' ').trim()));
    check('search «paper towels» finds only the Amazon row', found.length === 1 && found[0].includes('AMAZON.CA'), JSON.stringify(found).slice(0, 200));
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot(page, 'transactions-360-search');
    if (!(await page.isVisible('#reset-filters-btn'))) await page.click('#toggle-filters-btn');
    await page.click('#reset-filters-btn');
    await page.waitForTimeout(1200);

    const again = await post(page, '/api/bank-api/import/commit', { accountId: accId, rows: [rows[0]] });
    const ab = again.body && (again.body.data || again.body);
    check('re-import of the same Amazon row: skipped as a duplicate', ab && ab.inserted === 0 && ab.skipped === 1, JSON.stringify(again.body).slice(0, 160));

    if (SHOTS) {
      await page.evaluate(() => window.scrollTo(0, 0));
      await shot(page, 'transactions-360-full', true);
      for (const [w, h] of [[390, 844], [1440, 900]]) {
        await page.setViewportSize({ width: w, height: h });
        await page.waitForTimeout(1200);
        const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        check(`/transactions ${w}: no sideways scroll`, over <= 0, over);
        await shot(page, `transactions-${w}-full`, true);
      }
      await page.setViewportSize({ width: W, height: H });
    }

    // 4. what the server keeps: wait until the vault is saved, then look from the server side.
    await page.waitForFunction(() => window.FMVault && FMVault._state && !FMVault._state.engine.dirty && !FMVault._state.pending.length && !FMVault._state.syncing, null, { timeout: 30000 }).catch(() => {});
    await page.waitForTimeout(4000);
    if (process.env.SERVER_CHECK && userId) {
      const js = `const s=require('sqlite3');const d=new s.Database('/app/data/finman.db',s.OPEN_READONLY);const id=${Number(userId)};
d.get('SELECT (SELECT COUNT(*) FROM transactions WHERE user_id=?) tx,(SELECT COUNT(*) FROM accounts WHERE user_id=?) acc,(SELECT vault_state FROM users WHERE id=?) st',[id,id,id],(e,r)=>{
 d.get('SELECT length(blob) n, blob FROM user_vaults WHERE user_id=?',[id],(e2,v)=>{const b=v&&v.blob?Buffer.from(v.blob):Buffer.alloc(0);
  console.log(JSON.stringify({tx:r.tx,acc:r.acc,vault_state:r.st,blobBytes:v?v.n:0,blobHasNote:b.includes(Buffer.from('paper towels')),blobHasAmazon:b.includes(Buffer.from('AMAZON'))}));d.close();});});`;
      const out = execSync(process.env.SERVER_CHECK, { input: js, cwd: '/' }).toString().trim();
      console.log('server row check:', out);
      const r = JSON.parse(out.split('\n').pop());
      check('server: no plaintext transactions or accounts for this user', r.tx === 0 && r.acc === 0, out);
      check('server: encrypted vault blob exists, note text not readable in it', r.vault_state === 'active' && r.blobBytes > 0 && !r.blobHasNote && !r.blobHasAmazon, out);
    }
  } catch (e) {
    console.log('ERROR', e.message);
    bad += 1;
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
        return { status: r.status(), body: await r.json().catch(() => null) };
      })().catch((e) => ({ status: 0, body: e.message }));
      check('test user deleted', del.status === 200, `${del.status} ${JSON.stringify(del.body)}`);
    }
    await browser.close();
    console.log(bad ? `FAILED: ${bad}` : 'ALL OK', email, 'user', userId);
    process.exit(bad ? 1 : 0);
  }
})();
