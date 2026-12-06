// test/e2e/tx-supplier.cjs — merchant logos, supplier, subcategories, tags, «Where the money went» (05.12).
//
//   BASE=https://app.finman.money [SHOTS=dir] [BEFORE=1] [KEEP=1] [SERVER_CHECK='ssh botferma docker exec -i finman node -'] node test/e2e/tx-supplier.cjs
//
// 1. A new test user (…@finman-smoke.test: no owner mail, no OpenPanel) signs up, signs in at 360x699 (vault on),
//    the example household goes; one own account and a statement of known merchants (Amazon, Rogers, Farm Boy,
//    Canadian Tire, Cineplex, Hydro Ottawa, Tim Hortons) and one unknown local bakery is imported.
//    BEFORE=1: only the Home shot (the release before this one has no logos), then the user is deleted.
// 2. Home at 360: every recent row has a round mark; known merchants show the logo, the bakery a letter.
// 3. /transactions: tap Amazon, Supplier reads «Amazon», category «Shopping › Household Supplies › Towels», tag «towels»,
//    Save; the row shows the logo, the folded path and #towels; filter by the tag gives that row with its total.
// 4. Reports: «Where the money went» this year by supplier is sorted by amount (Rogers first), the category tab shows
//    Shopping › Household Supplies › Towels. Light and dark theme shots at 360, 1440 full page.
// 5. Re-import of the Amazon row is skipped as a duplicate; SERVER_CHECK: no plaintext rows on the server.
// 6. The test user is deleted through Settings unless KEEP=1.
'use strict';
const { chromium } = require('playwright');
const { execSync } = require('child_process');

const BASE = (process.env.BASE || '').replace(/\/$/, '');
const SHOTS = process.env.SHOTS || '';
const BEFORE = Boolean(process.env.BEFORE);
const W = 360; const H = 699;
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
  const email = `tx-supplier-${stamp}@finman-smoke.test`;
  const password = `Ts-${stamp}-x9`;
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, locale: 'en-US', serviceWorkers: 'block', isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  await ctx.route(/clarity\.ms|googletagmanager|google-analytics|stats\.finman\.money|\/op\/|\/api\/t\/|\/api\/track/, (r) => r.abort());
  const outside = [];
  ctx.on('request', (r) => { const u = new URL(r.url()); if (!u.hostname.endsWith(new URL(BASE).hostname) && /\.(png|svg|ico|webp|jpg)(\?|$)|favicon|logo/i.test(u.pathname)) outside.push(r.url()); });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => { console.log('PAGEERR', e.message); bad += 1; });
  page.on('dialog', (d) => d.accept());
  let signedIn = false;
  let userId = null;

  try {
    const reg = await page.request.post(`${BASE}/api/auth/register`, { data: { email, password, fullName: 'Supplier Test' } });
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
    check('vault (browser encryption) is on', await page.evaluate(() => Boolean(window.FMVault && FMVault._state && FMVault._state.engine)));
    const me = await appApi(page, '/api/auth/me');
    userId = me.body && ((me.body.user && me.body.user.id) || (me.body.data && me.body.data.user && me.body.data.user.id) || me.body.id);

    await page.waitForFunction(() => window.FirstRun && FirstRun.state && FirstRun.state.demo, null, { timeout: 30000 }).catch(() => {});
    await page.waitForTimeout(1000);
    await appApi(page, '/api/onboarding/demo', { method: 'DELETE' });
    await page.evaluate(() => window.FirstRun && FirstRun.syncDemoStrip && FirstRun.syncDemoStrip({ reload: true })).catch(() => {});

    const acc = await post(page, '/api/accounts', { name: 'Visa', account_type: 'credit', currency: 'CAD', balance: 0 });
    const accId = acc.body && ((acc.body.data && (acc.body.data.id || (acc.body.data.account && acc.body.data.account.id))) || acc.body.id || (acc.body.account && acc.body.account.id));
    check('own account', Boolean(accId), acc.status);
    const d = (n) => { const x = new Date(); x.setDate(x.getDate() - n); return x.toISOString().slice(0, 10); };
    const AMAZON = 'AMZN Mktp CA*SP05C';
    const rows = [
      { date: d(0), description: AMAZON, amount: -48.97, category: 'Shopping', type: 'expense' },
      { date: d(0), description: 'TIM HORTONS #2231', amount: -6.45, category: 'Food & Dining', type: 'expense' },
      { date: d(1), description: 'ROGERS ******1234', amount: -95.0, category: 'Bills', type: 'expense' },
      { date: d(1), description: 'FARM BOY #12 OTTAWA ON', amount: -61.2, category: 'Groceries', type: 'expense' },
      { date: d(2), description: 'SQ *KANATA CORNER BAKERY', amount: -14.75, category: 'Food & Dining', type: 'expense' },
      { date: d(2), description: 'CDN TIRE STORE #00123', amount: -37.4, category: 'Shopping', type: 'expense' },
      { date: d(3), description: 'CINEPLEX ODEON #9083', amount: -29.9, category: 'Entertainment', type: 'expense' },
      { date: d(3), description: 'HYDRO OTTAWA PAP', amount: -88.3, category: 'Bills', type: 'expense' },
      { date: d(30), description: 'ROGERS ******1234', amount: -95.0, category: 'Bills', type: 'expense' },
    ];
    const imp = await post(page, '/api/bank-api/import/commit', { accountId: accId, rows });
    check('statement rows imported', imp.status === 200 && (imp.body.inserted || (imp.body.data && imp.body.data.inserted)) === rows.length, JSON.stringify(imp.body).slice(0, 160));

    // 2. Home
    await page.evaluate(async () => { await fetchAccounts(); navigateTo('dashboard'); });
    await page.waitForSelector('.sd-rows .sd-row', { timeout: 30000 });
    await page.waitForTimeout(1500);
    await page.locator('.sd-rows').first().scrollIntoViewIfNeeded();
    if (BEFORE) {
      await page.evaluate(() => { const el = document.querySelector('[data-open-tx]'); if (el) el.closest('section, .card, .sd-card')?.scrollIntoView({ block: 'start' }); });
      await page.waitForTimeout(500);
      await shot(page, 'home-360-before');
      await page.evaluate(() => window.scrollTo(0, 0));
      await shot(page, 'home-360-before-full', true);
      return;
    }
    const home = await page.evaluate(() => [...document.querySelectorAll('.sd-row[data-open-tx]')].map((r) => {
      const av = r.querySelector('.tx-avatar'); const img = av && av.querySelector('img');
      return { text: r.querySelector('.sd-row-main').textContent.trim(), av: Boolean(av), logo: Boolean(img && img.complete && img.naturalWidth > 0), letter: av && av.classList.contains('tx-avatar-letter') ? av.textContent.trim() : null };
    }));
    check('home 360: every recent row has a round mark', home.length > 0 && home.every((h) => h.av), JSON.stringify(home));
    check('home 360: Amazon shows its logo', home.some((h) => /AMZN/.test(h.text) && h.logo), JSON.stringify(home.find((h) => /AMZN/.test(h.text))));
    await page.evaluate(() => { const el = document.querySelector('.sd-row[data-open-tx]'); el && el.closest('section, .card, .sd-card, .sd-panel')?.scrollIntoView({ block: 'start' }); });
    await page.waitForTimeout(500);
    await shot(page, 'home-360-after');
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot(page, 'home-360-after-full', true);

    // 3. /transactions
    await page.evaluate(() => { appState.filters.search = ''; navigateTo('transactions'); });
    await page.waitForSelector('#transactions-list tr[data-open-tx]', { timeout: 30000 });
    await page.waitForTimeout(1200);
    const marks = await page.evaluate(() => [...document.querySelectorAll('#transactions-list tr[data-open-tx]')].map((tr) => {
      const av = tr.querySelector('.tx-avatar'); const img = av && av.querySelector('img');
      return { d: tr.querySelector('.tx-desc-text').textContent.trim(), logo: Boolean(img && img.naturalWidth > 0), letter: av && av.classList.contains('tx-avatar-letter') ? av.textContent.trim() : null, bg: av && getComputedStyle(av).backgroundColor };
    }));
    console.log('marks', JSON.stringify(marks));
    const logoFor = (re) => (marks.find((m) => re.test(m.d)) || {}).logo;
    check('list 360: logos for Amazon, Rogers, Farm Boy, Canadian Tire, Cineplex, Hydro Ottawa',
      [/AMZN/, /ROGERS/, /FARM BOY/, /CDN TIRE/, /CINEPLEX/, /HYDRO OTTAWA/].every((re) => logoFor(re)),
      JSON.stringify(marks.filter((m) => !m.logo)));
    const bakery = marks.find((m) => /BAKERY/.test(m.d));
    check('list 360: unknown bakery gets a letter in the category colour', bakery && bakery.letter === 'K', JSON.stringify(bakery));
    await shot(page, 'transactions-360-logos');

    await page.locator('#transactions-list tr[data-open-tx]', { hasText: 'AMZN' }).locator('.tx-cell-date').click();
    await page.waitForSelector('#transaction-modal-supplier', { timeout: 10000 });
    const sup = await page.inputValue('#transaction-modal-supplier');
    check('form: Supplier reads Amazon from the bank description', sup === 'Amazon', sup);
    await page.fill('#transaction-modal-category', 'Shopping › Household Supplies › Towels');
    await page.fill('#transaction-modal-tags-input', 'towels');
    await page.press('#transaction-modal-tags-input', 'Enter');
    const chips = await page.$$eval('#transaction-modal-tags .tx-tag-chip', (els) => els.map((e) => e.textContent.replace('×', '').trim()));
    check('form: tag chip added', chips.length === 1 && chips[0] === '#towels', JSON.stringify(chips));
    await page.locator('#transaction-modal-tags').scrollIntoViewIfNeeded();
    await shot(page, 'form-360-supplier');
    await page.click('#transaction-modal-form button[type=submit]');
    await page.waitForSelector('#transaction-modal-backdrop', { state: 'detached', timeout: 15000 });
    await page.waitForSelector('#transactions-list .tx-tag', { timeout: 15000 });
    await page.waitForTimeout(800);
    const row = await page.evaluate(() => {
      const tr = [...document.querySelectorAll('#transactions-list tr')].find((r) => r.textContent.includes('AMZN'));
      return { desc: tr.querySelector('.tx-desc-text').textContent.trim(), chip: tr.querySelector('.tx-category-chip').textContent.trim(), title: tr.querySelector('.tx-category-chip').getAttribute('title'),
        tags: [...tr.querySelectorAll('.tx-tag')].map((x) => x.textContent.trim()), supplier: (tr.querySelector('.tx-supplier-text') || {}).textContent || '', over: document.documentElement.scrollWidth - window.innerWidth };
    });
    check('list 360: bank description unchanged', row.desc === AMAZON, row.desc);
    check('list 360: category Shopping › Household Supplies › Towels', row.title === 'Shopping › Household Supplies › Towels' && /Towels/.test(row.chip), JSON.stringify(row));
    check('list 360: supplier Amazon and #towels on the row', row.supplier === 'Amazon' && row.tags.join() === '#towels', JSON.stringify(row));
    check('list 360: no sideways scroll', row.over <= 0, row.over);
    const api = await appApi(page, '/api/transactions?search=AMZN');
    const t0 = (api.body || [])[0] || {};
    check('saved: supplier Amazon, Shopping › Household Supplies › Towels, tag towels', t0.supplier === 'Amazon' && t0.category === 'Shopping' && t0.subcategory === 'Household Supplies › Towels' && (t0.tags || []).join() === 'towels', JSON.stringify(t0).slice(0, 300));
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot(page, 'transactions-360-after');

    // tag filter with its total
    if (!(await page.isVisible('#filter-tag'))) await page.click('#toggle-filters-btn');
    await page.fill('#filter-tag', 'towels');
    await page.click('#apply-filters-btn');
    await page.waitForTimeout(1500);
    const found = await page.$$eval('#transactions-list tr[data-transaction-id]', (els) => els.map((e) => e.textContent.replace(/\s+/g, ' ').trim()));
    const total = await page.textContent('#transactions-filter-total').catch(() => '');
    check('tag filter «towels»: the Amazon row only, with its total', found.length === 1 && found[0].includes('AMZN') && /48\.97/.test(total), `${found.length} ${total}`);
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot(page, 'transactions-360-tag');
    if (!(await page.isVisible('#reset-filters-btn'))) await page.click('#toggle-filters-btn');
    await page.click('#reset-filters-btn');
    await page.waitForTimeout(1000);

    // 4. Reports
    await page.evaluate(() => navigateTo('reports'));
    await page.waitForSelector('#money-breakdown .bd-row', { timeout: 30000 });
    await page.waitForTimeout(900);
    const sup1 = await page.$$eval('#money-breakdown .bd-row', (els) => els.map((e) => [e.querySelector('.bd-name').firstChild.textContent.trim(), e.querySelector('.bd-amt').firstChild.textContent.trim()]));
    console.log('suppliers', JSON.stringify(sup1));
    const amounts = sup1.map((r) => Number(r[1].replace(/[^0-9.]/g, '')));
    check('report this year by supplier: Rogers first, sorted by amount', sup1[0] && sup1[0][0] === 'Rogers' && /190/.test(sup1[0][1]) && amounts.every((v, i) => i === 0 || v <= amounts[i - 1]), JSON.stringify(sup1));
    await shot(page, 'reports-360-suppliers');
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot(page, 'reports-360-suppliers-full', true);
    await page.click('#money-breakdown [data-bd-by=category]');
    await page.waitForTimeout(1200);
    const cats = await page.$$eval('#money-breakdown .bd-row', (els) => els.map((e) => e.dataset.bdKey));
    check('report by category: Shopping › Household Supplies › Towels in the tree', cats.includes('Shopping › Household Supplies › Towels'), JSON.stringify(cats));
    await shot(page, 'reports-360-categories');
    await page.click('#money-breakdown [data-bd-by=tag]');
    await page.waitForTimeout(1200);
    const tags = await page.$$eval('#money-breakdown .bd-row .bd-name', (els) => els.map((e) => e.firstChild.textContent.trim()));
    check('report by tag: towels', tags[0] === 'towels', JSON.stringify(tags));
    await page.click('#money-breakdown [data-bd-by=supplier]');
    await page.waitForTimeout(1000);

    // dark theme
    await page.evaluate(() => window.theme && theme.setMode('dark'));
    await page.waitForTimeout(600);
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot(page, 'reports-360-dark');
    await page.evaluate(() => navigateTo('transactions'));
    await page.waitForSelector('#transactions-list tr[data-open-tx]', { timeout: 30000 });
    await page.waitForTimeout(1000);
    await shot(page, 'transactions-360-dark');
    await page.evaluate(() => navigateTo('dashboard'));
    await page.waitForSelector('.sd-rows .sd-row', { timeout: 30000 });
    await page.waitForTimeout(1200);
    await page.evaluate(() => { const el = document.querySelector('.sd-row[data-open-tx]'); el && el.closest('section, .card, .sd-card, .sd-panel')?.scrollIntoView({ block: 'start' }); });
    await shot(page, 'home-360-dark');
    await page.evaluate(() => window.theme && theme.setMode('light'));

    if (SHOTS) {
      for (const [w, h] of [[390, 844], [1440, 900]]) {
        await page.setViewportSize({ width: w, height: h });
        for (const pg of ['dashboard', 'transactions', 'reports']) {
          await page.evaluate((p) => navigateTo(p), pg);
          await page.waitForTimeout(1800);
          const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
          check(`${pg} ${w}: no sideways scroll`, over <= 0, over);
          if (pg === 'transactions' && w === 1440) {
            const chip = await page.evaluate(() => { const c = document.querySelector('#transactions-list .tx-category-path'); return c ? { text: c.textContent.trim(), cut: c.scrollWidth > c.clientWidth + 1 } : null; });
            check('transactions 1440: the whole path Shopping › Household Supplies › Towels is visible', chip && chip.text === 'Shopping › Household Supplies › Towels' && !chip.cut, JSON.stringify(chip));
          }
          await page.evaluate(() => window.scrollTo(0, 0));
          await shot(page, `${pg}-${w}-full`, true);
        }
      }
      await page.setViewportSize({ width: W, height: H });
    }

    const again = await post(page, '/api/bank-api/import/commit', { accountId: accId, rows: [rows[0]] });
    const ab = again.body && (again.body.data || again.body);
    check('re-import of the Amazon row: skipped as a duplicate', ab && ab.inserted === 0 && ab.skipped === 1, JSON.stringify(again.body).slice(0, 160));
    check('no logo or image requests to outside services', outside.length === 0, JSON.stringify(outside.slice(0, 5)));

    await page.waitForFunction(() => window.FMVault && FMVault._state && !FMVault._state.engine.dirty && !FMVault._state.pending.length && !FMVault._state.syncing, null, { timeout: 30000 }).catch(() => {});
    await page.waitForTimeout(4000);
    if (process.env.SERVER_CHECK && userId) {
      const js = `const s=require('sqlite3');const d=new s.Database('/app/data/finman.db',s.OPEN_READONLY);const id=${Number(userId)};
d.get('SELECT (SELECT COUNT(*) FROM transactions WHERE user_id=?) tx,(SELECT COUNT(*) FROM accounts WHERE user_id=?) acc,(SELECT COUNT(*) FROM tags WHERE user_id=?) tg,(SELECT vault_state FROM users WHERE id=?) st',[id,id,id,id],(e,r)=>{
 d.get('SELECT length(blob) n, blob FROM user_vaults WHERE user_id=?',[id],(e2,v)=>{const b=v&&v.blob?Buffer.from(v.blob):Buffer.alloc(0);
  console.log(JSON.stringify({tx:r.tx,acc:r.acc,tags:r.tg,vault_state:r.st,blobBytes:v?v.n:0,blobHasTowels:b.includes(Buffer.from('Towels')),blobHasAmazon:b.includes(Buffer.from('Amazon'))||b.includes(Buffer.from('AMZN'))}));d.close();});});`;
      const out = execSync(process.env.SERVER_CHECK, { input: js, cwd: '/' }).toString().trim();
      console.log('server row check:', out);
      const r = JSON.parse(out.split('\n').pop());
      check('server: no plaintext transactions, accounts or tags for this user', r.tx === 0 && r.acc === 0 && r.tags === 0, out);
      check('server: encrypted vault blob, supplier and category text not readable', r.vault_state === 'active' && r.blobBytes > 0 && !r.blobHasTowels && !r.blobHasAmazon, out);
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
