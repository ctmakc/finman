// test/e2e/receipt-photo.cjs — «Receipt» in the add-transaction form (owner 05.12).
//
//   BASE=https://app.finman.money W=390 RECEIPT=/path/walmart.jpg [SHOTS=dir] [KEEP=1]
//   [SERVER_CHECK='ssh botferma docker exec -i -w /app finman node -'] node test/e2e/receipt-photo.cjs
//
// 1. A new test user (…@finman-smoke.test: no owner mail) signs up and signs in through the form (vault on);
//    the example household goes; one own USD account.
// 2. /transactions → Add → the form has the Receipt block: «Take photo» (input capture=environment) on a
//    phone, «From gallery» everywhere. The Walmart photo is chosen, the one-time consent is accepted,
//    Finman AI reads it: store, date and amount are filled in, receipt lines listed.
// 3. The amount is corrected (29.02 → 28.50) and saved. The API row has receipt_id and −28.50.
// 4. The list row shows the receipt icon; a tap opens the full photo (decrypted in the browser). The card
//    (tap on the row) shows the attached thumbnail; a tap opens the photo again.
// 5. SERVER_CHECK: the photo is stored only as ciphertext (FMF1…, no JPEG header), no plaintext rows;
//    deleting the transaction (and the last split part) deletes the photo: API 404, no row left.
// 6. The test user is deleted through Settings unless KEEP=1.
'use strict';
const { chromium } = require('playwright');
const { execSync } = require('child_process');

const BASE = (process.env.BASE || '').replace(/\/$/, '');
const SHOTS = process.env.SHOTS || '';
const W = parseInt(process.env.W, 10) || 390;
const H = W >= 1000 ? 900 : 844;
const PHONE = W < 1000;
const RECEIPT = process.env.RECEIPT;
let bad = 0;
const check = (name, ok, extra = '') => { console.log(ok ? 'ok  ' : 'FAIL', name, extra === '' ? '' : String(extra)); if (!ok) bad += 1; };
const shot = async (p, n, full) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${n}-${W}.png`, fullPage: Boolean(full) }); };

const appApi = (page, url, opts) => page.evaluate(async ([u, o]) => {
  const r = await fetchWithAuth(u, o || {});
  let body = null; try { body = await r.json(); } catch (_) { /* empty */ }
  return { status: r.status, body };
}, [url, opts || null]);
const post = (page, url, data, method = 'POST') => appApi(page, url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });

(async () => {
  if (!BASE || !RECEIPT) throw new Error('BASE and RECEIPT are required');
  const stamp = Date.now();
  const email = `receipt-${W}-${stamp}@finman-smoke.test`;
  const password = `Rc-${stamp}-x9`;
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, locale: 'en-US', serviceWorkers: 'block', isMobile: PHONE, hasTouch: PHONE, deviceScaleFactor: PHONE ? 2 : 1 });
  await ctx.route(/clarity\.ms|googletagmanager|google-analytics|stats\.finman\.money|\/op\/|\/api\/t\/|\/api\/track/, (r) => r.abort());
  const page = await ctx.newPage();
  page.on('pageerror', (e) => { console.log('PAGEERR', e.message); bad += 1; });
  page.on('dialog', (d) => d.accept());
  let signedIn = false;
  let userId = null;

  try {
    const reg = await page.request.post(`${BASE}/api/auth/register`, { data: { email, password, fullName: 'Receipt Test' } });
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
    const acc = await post(page, '/api/accounts', { name: 'Visa USD', account_type: 'credit', currency: 'USD', balance: 0 });
    const accId = acc.body && ((acc.body.data && (acc.body.data.id || (acc.body.data.account && acc.body.data.account.id))) || acc.body.id || (acc.body.account && acc.body.account.id));
    check('own account', Boolean(accId), acc.status);

    // 2. the form (the account list in the form comes from appState)
    await page.evaluate(() => (typeof fetchAccounts === 'function' ? fetchAccounts() : null)).catch(() => {});
    await page.evaluate(() => navigateTo('transactions'));
    await page.waitForSelector('#add-transaction-btn', { timeout: 30000 });
    await page.waitForTimeout(800);
    await page.click('#add-transaction-btn');
    await page.waitForSelector('#transaction-modal-receipt', { timeout: 15000 });
    const cam = await page.$('#transaction-modal-receipt-camera');
    if (PHONE) {
      check('phone: «Take photo» opens the camera (capture=environment, accept=image/*)', Boolean(cam) && (await cam.getAttribute('capture')) === 'environment' && (await cam.getAttribute('accept')) === 'image/*');
    } else {
      check('desktop: one «Add receipt photo» button, no camera input', !cam);
    }
    const gal = await page.$('#transaction-modal-receipt-file');
    check('gallery input without capture', Boolean(gal) && (await gal.getAttribute('capture')) === null);
    const acctSel = await page.$('#transaction-modal-account');
    if (acctSel) await page.selectOption('#transaction-modal-account', String(accId)).catch(() => {});
    await shot(page, 'form-empty');

    await page.setInputFiles('#transaction-modal-receipt-file', RECEIPT);
    await page.waitForSelector('#transaction-modal-receipt-consent-yes', { timeout: 20000 });
    await shot(page, 'consent');
    await page.click('#transaction-modal-receipt-consent-yes');
    const t0 = Date.now();
    await page.waitForSelector('#transaction-modal-receipt-status.is-ok, #transaction-modal-receipt-status.is-warn', { timeout: 120000 });
    const readMs = Date.now() - t0;
    const f = await page.evaluate(() => ({
      amount: document.getElementById('transaction-modal-amount').value,
      date: document.getElementById('transaction-modal-date').value,
      desc: document.getElementById('transaction-modal-description').value,
      category: document.getElementById('transaction-modal-category').value,
      supplier: (document.getElementById('transaction-modal-supplier') || {}).value,
      status: document.getElementById('transaction-modal-receipt-status').textContent.trim(),
      lines: document.querySelectorAll('.fm-receipt-line').length,
    }));
    console.log('form after reading:', JSON.stringify(f), readMs + ' ms');
    check('store filled', /walmart/i.test(f.desc), f.desc);
    check('date filled', f.date === '2021-09-08', f.date);
    check('amount filled', f.amount === '29.02', f.amount);
    check('receipt lines listed', f.lines >= 5, f.lines);
    await page.evaluate(() => document.querySelector('#transaction-modal .modal-body').scrollTo(0, 0));
    await shot(page, 'form-read');
    await page.evaluate(() => { const el = document.getElementById('transaction-modal-receipt-lines'); if (el) el.scrollIntoView(); });
    await shot(page, 'form-lines');

    // 3. correct the amount and save
    await page.fill('#transaction-modal-amount', '28.50');
    await page.click('#transaction-modal-form button[type=submit]');
    await page.waitForSelector('#transaction-modal-backdrop', { state: 'detached', timeout: 60000 });
    const list = await appApi(page, '/api/transactions?limit=50');
    const arr = Array.isArray(list.body) ? list.body : ((list.body && (list.body.data || list.body.transactions)) || []);
    const tx = arr.find((t) => /walmart/i.test(t.description || ''));
    console.log('API row:', JSON.stringify(tx && { id: tx.id, amount: tx.amount, date: tx.date, description: tx.description, receipt_id: tx.receipt_id, supplier: tx.supplier }));
    check('API: transaction saved with receipt_id', Boolean(tx && tx.receipt_id), tx && tx.receipt_id);
    check('API: corrected amount kept (−28.50)', tx && Number(tx.amount) === -28.5, tx && tx.amount);
    const rc = tx && tx.receipt_id ? await appApi(page, `/api/receipts/${tx.receipt_id}`) : { body: null };
    console.log('receipt row:', JSON.stringify(rc.body && { id: rc.body.id, file_id: rc.body.file_id, merchant: rc.body.merchant, total: rc.body.total_amount, tax: rc.body.tax_amount, date: rc.body.receipt_date, items: (rc.body.items || []).length, engine: rc.body.ocr_engine, thumbBytes: (rc.body.thumb || '').length }));
    check('receipt row: photo id, thumbnail, lines', Boolean(rc.body && rc.body.file_id && rc.body.thumb && (rc.body.items || []).length >= 5));

    // 4. open from the list and from the card
    await page.evaluate(() => navigateTo('transactions'));
    await page.waitForSelector('.tx-receipt-btn', { timeout: 20000 });
    await shot(page, 'list');
    await page.click('.tx-receipt-btn');
    await page.waitForSelector('#fm-receipt-viewer .fm-receipt-viewer-img:not(.is-thumb)', { timeout: 30000 });
    const full = await page.evaluate(() => { const i = document.querySelector('#fm-receipt-viewer .fm-receipt-viewer-img'); return i && i.complete ? { w: i.naturalWidth, h: i.naturalHeight, src: i.src.slice(0, 5) } : null; });
    await page.waitForTimeout(500);
    check('list icon opens the full photo (decrypted in the browser)', full && full.w >= 800 && full.src === 'blob:', JSON.stringify(full));
    await shot(page, 'viewer');
    await page.click('.fm-receipt-viewer-close');
    await page.click(`tr[data-open-tx="${tx.id}"] .tx-cell-date`);
    await page.waitForSelector('#transaction-modal-receipt-open img', { timeout: 20000 });
    const amt = await page.inputValue('#transaction-modal-amount');
    check('card shows the attached receipt thumbnail; amount 28.50', amt === '28.5' || amt === '28.50', amt);
    await shot(page, 'card');
    await page.click('#transaction-modal-receipt-open');
    await page.waitForSelector('#fm-receipt-viewer .fm-receipt-viewer-img:not(.is-thumb)', { timeout: 30000 });
    check('card thumbnail opens the full photo', true);
    await page.click('.fm-receipt-viewer-close');
    await page.click('#transaction-modal-cancel');
    // 4b. split: one line moved to another category -> two transactions, one receipt, sum = total.
    await page.click('#add-transaction-btn');
    await page.waitForSelector('#transaction-modal-receipt', { timeout: 15000 });
    await page.selectOption('#transaction-modal-account', String(accId)).catch(() => {});
    await page.setInputFiles('#transaction-modal-receipt-file', RECEIPT);
    await page.waitForSelector('#transaction-modal-receipt-status.is-ok', { timeout: 120000 });
    await page.evaluate(() => { const d = document.querySelector('.fm-receipt-details'); if (d) d.open = true; });
    const cat0 = page.locator('.fm-receipt-line-cat').first();
    await cat0.fill('Household Supplies');
    await cat0.dispatchEvent('change');
    await page.evaluate(() => { const d = document.querySelector('.fm-receipt-details'); if (d) d.open = true; });
    const splitOn = await page.isChecked('#transaction-modal-receipt-split');
    check('split offered and on after a line got another category', splitOn);
    await page.evaluate(() => document.getElementById('transaction-modal-receipt-split').scrollIntoView({ block: 'center' }));
    await shot(page, 'split');
    await page.click('#transaction-modal-form button[type=submit]');
    await page.waitForSelector('#transaction-modal-backdrop', { state: 'detached', timeout: 60000 });
    const list2 = await appApi(page, '/api/transactions?limit=50');
    const arr2 = Array.isArray(list2.body) ? list2.body : ((list2.body && (list2.body.data || list2.body.transactions)) || []);
    const parts = arr2.filter((t) => t.receipt_id && t.receipt_id !== tx.receipt_id);
    const sum = Math.round(parts.reduce((a, t) => a + Number(t.amount), 0) * 100) / 100;
    console.log('split rows:', JSON.stringify(parts.map((t) => ({ amount: t.amount, category: t.category, receipt_id: t.receipt_id, note: t.note }))));
    check('split: one transaction per category, one receipt, together −29.02', parts.length >= 2 && parts.every((p) => p.receipt_id === parts[0].receipt_id) && sum === -29.02, `${parts.length} ${sum}`);

    // 4c. deleting frees the photo (owner's follow-up 05.12): Delete in the card -> the photo is gone, API 404.
    const fileStatus = (id) => page.evaluate(async (fid) => (await fetchWithAuth('/api/vault/files/' + fid)).status, id);
    const deleteInCard = async (id) => {
      await page.evaluate(() => navigateTo('transactions'));
      await page.waitForSelector(`tr[data-open-tx="${id}"]`, { timeout: 20000 });
      await page.click(`tr[data-open-tx="${id}"] .tx-cell-date`);
      await page.waitForSelector('#transaction-modal-delete', { timeout: 20000 });
      const resp = page.waitForResponse((r) => /\/api\/vault\/files\//.test(r.url()) && r.request().method() === 'DELETE', { timeout: 20000 }).catch(() => null);
      await page.click('#transaction-modal-delete');
      await page.waitForSelector('#transaction-modal-backdrop', { state: 'detached', timeout: 30000 });
      return resp;
    };
    const mainFile = rc.body.file_id;
    const splitRc = await appApi(page, `/api/receipts/${parts[0].receipt_id}`);
    const splitFile = splitRc.body && splitRc.body.file_id;
    if (process.env.SERVER_CHECK && userId) {
      const out = execSync(process.env.SERVER_CHECK, { input: `const s=require('sqlite3');const d=new s.Database('/app/data/finman.db',s.OPEN_READONLY);d.all('SELECT encrypted, substr(hex(blob),1,8) head FROM user_files WHERE user_id=?',[${Number(userId)}],(e,f)=>{console.log(JSON.stringify(f));d.close();});`, cwd: '/' }).toString().trim();
      const f = JSON.parse(out.split('\n').pop());
      check('server: two photos (main + split), ciphertext only (FMF1, no JPEG header)', f.length === 2 && f.every((x) => x.encrypted === 1 && x.head === '464D4631'), out);
    }
    check('before delete: both photos answer 200', (await fileStatus(mainFile)) === 200 && (await fileStatus(splitFile)) === 200);
    const delResp = await deleteInCard(tx.id);
    check('delete the transaction in its card -> DELETE of its photo sent', Boolean(delResp) && delResp.status() === 200, delResp && delResp.status());
    const mainAfter = await fileStatus(mainFile);
    check('photo of the deleted transaction: API 404', mainAfter === 404, mainAfter);
    console.log('deleted transaction', tx.id, 'photo', mainFile, '->', mainAfter);
    await deleteInCard(parts[0].id).then(() => null);
    const splitMid = await fileStatus(splitFile);
    check('split: one part deleted, the other still has the receipt -> photo stays (200)', splitMid === 200, splitMid);
    await deleteInCard(parts[1].id);
    await page.waitForTimeout(500);
    const splitAfter = await fileStatus(splitFile);
    check('split: last part deleted -> photo gone (404)', splitAfter === 404, splitAfter);
    if (process.env.SERVER_CHECK && userId) {
      const out = execSync(process.env.SERVER_CHECK, { input: `const s=require('sqlite3');const d=new s.Database('/app/data/finman.db',s.OPEN_READONLY);d.get('SELECT COUNT(*) n FROM user_files WHERE user_id=?',[${Number(userId)}],(e,r)=>{console.log(JSON.stringify({files:r.n}));d.close();});`, cwd: '/' }).toString().trim();
      console.log('server after deletes:', out);
      check('server: no photo rows left for this user after the deletes', JSON.parse(out.split('\n').pop()).files === 0, out);
    }

    const sideways = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check('no sideways scroll', sideways <= 1, sideways);

    // 5. server side
    await page.waitForFunction(() => window.FMVault && FMVault._state && !FMVault._state.engine.dirty && !FMVault._state.pending.length && !FMVault._state.syncing, null, { timeout: 30000 }).catch(() => {});
    await page.waitForTimeout(3000);
    if (process.env.SERVER_CHECK && userId) {
      const js = `const s=require('sqlite3');const d=new s.Database('/app/data/finman.db',s.OPEN_READONLY);const id=${Number(userId)};
d.get('SELECT (SELECT COUNT(*) FROM transactions WHERE user_id=?) tx,(SELECT COUNT(*) FROM receipts WHERE user_id=?) rc',[id,id],(e,r)=>{
 d.all('SELECT encrypted, size, substr(hex(blob),1,8) head FROM user_files WHERE user_id=?',[id],(e2,f)=>{
  d.get('SELECT blob FROM user_vaults WHERE user_id=?',[id],(e3,v)=>{const b=v&&v.blob?Buffer.from(v.blob):Buffer.alloc(0);
   console.log(JSON.stringify({tx:r.tx,rc:r.rc,files:f,vaultHasWalmart:b.includes(Buffer.from('Walmart'))}));d.close();});});});`;
      const out = execSync(process.env.SERVER_CHECK, { input: js, cwd: '/' }).toString().trim();
      console.log('server check:', out);
      const r = JSON.parse(out.split('\n').pop());
      check('server: no plaintext transactions or receipts', r.tx === 0 && r.rc === 0, out);
      check('server: no photos left after the deletes', r.files.length === 0, out);
      check('server: store name not readable in the vault', !r.vaultHasWalmart, out);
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
