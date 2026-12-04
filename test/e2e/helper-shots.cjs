// test/e2e/helper-shots.cjs — proof shots for a release: whole pages at 390 and 1440 with the
// «Ask Finman» button, and the chat open over Home and Transactions.
//   BASE=https://app.finman.money OUT=dir [EMAIL=… PASS=…] node test/e2e/helper-shots.cjs
// Registers one @finman-smoke.test person unless EMAIL is given; prints the address to delete after.
'use strict';
const { chromium } = require('playwright');
const BASE = process.env.BASE, OUT = process.env.OUT || '.';
const PW = process.env.PASS || 'HelperShots-1204-pass-xyz';
async function open(page) {
  const t0 = Date.now();
  while (Date.now() - t0 < 90000) {
    if (await page.locator('#main-content .page-header, #main-content h1').count()) return;
    if (await page.locator('#fmv-rktext').count()) { await page.check('#fmv-saved'); await page.click('.fmv-go'); }
    else if (await page.locator('.fmv-pw-new').count()) await page.click('.fmv-pw-new');
    else if (await page.locator('#fmv-secret').count() && await page.locator('#fmv-secret').isVisible()) { await page.fill('#fmv-secret', PW); await page.click('.fmv-form button[type=submit]'); }
    await page.waitForTimeout(400);
  }
  throw new Error('app did not open');
}
(async () => {
  const browser = await chromium.launch();
  const email = process.env.EMAIL || `helper-shots-${Date.now()}@finman-smoke.test`;
  let first = !process.env.EMAIL;
  for (const w of [390, 1440]) {
    const mobile = w < 500;
    const ctx = await browser.newContext({ viewport: { width: w, height: mobile ? 844 : 900 }, isMobile: mobile, hasTouch: mobile, serviceWorkers: 'block' });
    await ctx.route(/(google-analytics|googletagmanager|clarity\.ms|facebook\.net|openpanel)/, (r) => r.abort());
    const page = await ctx.newPage();
    await page.goto(BASE + '/?fm_qa=1');
    if (first) {
      await page.click('.auth-tab[data-tab="register"]');
      await page.fill('#register-email', email); await page.fill('#register-password', PW);
      await page.click('#register-form button[type=submit]');
      first = false;
    } else {
      await page.click('.auth-tab[data-tab="login"]').catch(() => {});
      await page.fill('#login-username', email); await page.fill('#login-password', PW);
      await page.click('#login-form button[type=submit]');
    }
    await open(page);
    for (const p of ['dashboard', 'transactions']) {
      await page.evaluate((p) => navigateTo(p), p); await page.waitForTimeout(2500);
      await page.screenshot({ path: `${OUT}/live-${w}-${p}-full.png`, fullPage: true });
      await page.click('#fh-fab'); await page.waitForTimeout(500);
      await page.screenshot({ path: `${OUT}/live-${w}-${p}-helper.png` });
      await page.click('#fh-close');
    }
    await ctx.close();
  }
  await browser.close();
  console.log('shots done; test person:', email);
})().catch((e) => { console.error(e); process.exit(1); });
