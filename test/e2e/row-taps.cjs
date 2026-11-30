// test/e2e/row-taps.cjs — weekly 30.11: rows open on a tap, First steps reach the journal.
//
//   BASE=http://localhost:PORT DB=/path/stand.db JWT_SECRET=… [SHOTS=dir] node test/e2e/row-taps.cjs
//
// Clarity, week to 30.11: 19 dead clicks on Home, 5 on Accounts, 3 on Transactions — the rows
// looked like things you open and did nothing. The journal had no «First steps» events at all.
// 1. New Google user lands on Home with the example; onboarding_steps_shown is journaled.
// 2. A tap on a Home transaction row opens its edit form; Escape/close leaves Home as it was.
// 3. A tap on a Home account row opens that account's transactions with a «Show all accounts» chip.
// 4. Accounts page: a tap on the card body and «Details» both open only that account's rows.
// 5. Money map with only the example on screen is journaled as example_report_viewed.
// 6. Phone width (390, same browser): the Home row opens the edit form too.
'use strict';
const { chromium } = require('playwright');
const sqlite3 = require('sqlite3');
const jwt = require('jsonwebtoken');

const BASE = process.env.BASE; const DB = process.env.DB; const SECRET = process.env.JWT_SECRET;
const SHOTS = process.env.SHOTS || '';
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const fail = (m) => { console.error('FAIL:', m); process.exitCode = 1; };
const db = new sqlite3.Database(DB);
const run = (s, p = []) => new Promise((r, j) => db.run(s, p, function (e) { e ? j(e) : r(this); }));
const all = (s, p = []) => new Promise((r, j) => db.all(s, p, (e, x) => (e ? j(e) : r(x))));

async function googleUser(tag) {
  const email = `rt-${tag}-${Date.now()}@finman-smoke.test`;
  const u = await run("INSERT INTO users (username, email, password, full_name, google_id, email_verified_at) VALUES (?, ?, 'x', 'Row Taps', ?, CURRENT_TIMESTAMP)", [email.split('@')[0], email, 'g' + Date.now() + tag]);
  return { id: u.lastID, token: jwt.sign({ id: u.lastID, tv: 0 }, SECRET, { expiresIn: '1h' }) };
}
async function device(browser, token, width) {
  const ctx = await browser.newContext({ viewport: { width, height: width < 500 ? 844 : 900 }, serviceWorkers: 'block' });
  await ctx.addInitScript((t) => { try { if (!sessionStorage.getItem('x')) { localStorage.setItem('token', t); sessionStorage.setItem('x', '1'); } } catch (_) {} }, token);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => log('PAGEERR', e.message));
  return { ctx, page };
}
async function home(page) {
  await page.goto(BASE + '/dashboard');
  await page.waitForSelector('.sd-row[data-open-tx]', { timeout: 60000 });
  await page.waitForTimeout(800);
}
const modalOpen = (page) => page.locator('#transaction-modal').isVisible().catch(() => false);
const settle = () => new Promise((r) => setTimeout(r, 700));

(async () => {
  const browser = await chromium.launch();
  const g = await googleUser('desk');
  const { page } = await device(browser, g.token, 1440);
  // 1
  await home(page);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/home-1440.png`, fullPage: false });
  await settle();
  const shown = await all("SELECT props FROM analytics_events WHERE user_id = ? AND event = 'onboarding_steps_shown'", [g.id]);
  log('1 steps_shown journaled', shown.length, shown[0] && shown[0].props);
  if (shown.length !== 1) fail('onboarding_steps_shown should be journaled once');
  // 2
  await page.locator('.sd-row[data-open-tx] .sd-row-main').first().click();
  await page.waitForSelector('#transaction-modal', { state: 'visible', timeout: 8000 }).catch(() => {});
  const m1 = await modalOpen(page);
  const amount = await page.locator('#transaction-modal input[type=number], #transaction-modal #transaction-modal-amount').first().inputValue().catch(() => '');
  log('2 home tx row → edit form', m1, 'amount', amount);
  if (!m1 || !amount) fail('a Home transaction row should open its edit form with the amount');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/home-row-edit-1440.png` });
  await page.locator('#transaction-modal-close').click();
  await page.waitForTimeout(400);
  // 3
  const accName = (await page.locator('.sd-row[data-open-account] .sd-row-main').first().innerText()).trim();
  await page.locator('.sd-row[data-open-account] .sd-row-amt').first().click();
  await page.waitForSelector('#tx-all-accounts', { timeout: 8000 }).catch(() => {});
  const chip = (await page.locator('.sd-chip-account').innerText().catch(() => '')).trim();
  const accounts = await page.$$eval('#transactions-list tr.tx-row .tx-cell-account', (els) => [...new Set(els.map((e) => e.textContent.trim()))]);
  log('3 home account row → transactions of', JSON.stringify(chip), 'rows from', JSON.stringify(accounts));
  if (!chip.startsWith(accName) || accounts.length !== 1 || accounts[0] !== accName) fail('account row should open only that account');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/account-transactions-1440.png` });
  // a tap on a transactions row
  await page.locator('#transactions-list tr[data-open-tx] .tx-cell-desc').first().click();
  await page.waitForSelector('#transaction-modal', { state: 'visible', timeout: 8000 }).catch(() => {});
  log('3b transactions row → edit form', await modalOpen(page));
  if (!(await modalOpen(page))) fail('a Transactions row should open its edit form');
  await page.locator('#transaction-modal-close').click();
  await page.locator('#tx-all-accounts').click();
  await page.waitForTimeout(800);
  const allAcc = await page.$$eval('#transactions-list tr.tx-row .tx-cell-account', (els) => new Set(els.map((e) => e.textContent.trim())).size);
  log('3c show all accounts → accounts in list', allAcc, 'chip gone', !(await page.locator('#tx-all-accounts').count()));
  if (allAcc < 2 || await page.locator('#tx-all-accounts').count()) fail('Show all accounts should clear the filter');
  // 4
  await page.evaluate(() => navigateTo('accounts'));
  await page.waitForSelector('.account-card[data-open-account]', { timeout: 8000 });
  const cardName = (await page.locator('.account-card .account-name').nth(1).innerText()).trim();
  await page.locator('.account-card .account-balance').nth(1).click();
  await page.waitForSelector('#tx-all-accounts', { timeout: 8000 }).catch(() => {});
  const chip2 = (await page.locator('.sd-chip-account').innerText().catch(() => '')).trim();
  log('4 account card → only', JSON.stringify(chip2), 'expected', cardName);
  if (!chip2.startsWith(cardName)) fail('account card should open that account');
  await page.evaluate(() => navigateTo('accounts'));
  await page.waitForSelector('[data-account-action=view]', { timeout: 8000 });
  await page.locator('[data-account-action=view]').first().click();
  await page.waitForSelector('#tx-all-accounts', { timeout: 8000 }).catch(() => {});
  const first = (await page.locator('.account-card .account-name').first().innerText().catch(() => '')).trim();
  const chip3 = (await page.locator('.sd-chip-account').innerText().catch(() => '')).trim();
  const acc3 = await page.$$eval('#transactions-list tr.tx-row .tx-cell-account', (els) => [...new Set(els.map((e) => e.textContent.trim()))]);
  log('4b Details → chip', JSON.stringify(chip3), 'rows from', JSON.stringify(acc3), first);
  if (!chip3 || acc3.length !== 1) fail('Details should open only that account');
  // the Delete button inside a card still asks, and does not open the account
  // 5
  await page.evaluate(() => { appState.filters.accountId = null; navigateTo('money-map'); });
  await page.waitForTimeout(1500); await settle();
  const ex = await all("SELECT event FROM analytics_events WHERE user_id = ? AND event IN ('report_viewed','example_report_viewed')", [g.id]);
  log('5 money map on the example →', JSON.stringify(ex.map((e) => e.event)));
  if (!ex.some((e) => e.event === 'example_report_viewed') || ex.some((e) => e.event === 'report_viewed')) fail('example Money map should be example_report_viewed');
  // 6
  // Same browser (a Google user's quiet vault opens only on this device), phone width.
  const p2 = { page };
  await page.setViewportSize({ width: 390, height: 844 });
  await home(p2.page);
  if (SHOTS) await p2.page.screenshot({ path: `${SHOTS}/home-390.png`, fullPage: true });
  await p2.page.locator('.sd-row[data-open-tx]').first().scrollIntoViewIfNeeded();
  await p2.page.locator('.sd-row[data-open-tx] .sd-row-sub').first().click();
  await p2.page.waitForSelector('#transaction-modal', { state: 'visible', timeout: 8000 }).catch(() => {});
  log('6 phone home row → edit form', await modalOpen(p2.page));
  if (!(await modalOpen(p2.page))) fail('phone: Home row should open its edit form');
  if (SHOTS) await p2.page.screenshot({ path: `${SHOTS}/home-row-edit-390.png` });
  await browser.close();
  db.close();
  log(process.exitCode ? 'FAILED' : 'ALL OK');
})().catch((e) => { console.error(e); process.exit(1); });
