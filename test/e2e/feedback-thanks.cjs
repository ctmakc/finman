// test/e2e/feedback-thanks.cjs — owner 05.12: after an idea is sent the dialog itself says thank you.
//
//   BASE=http://localhost:3091 OUT=dir [EMAIL=… PASS=…] node test/e2e/feedback-thanks.cjs
//
// register (or sign in) → app → Feedback → Idea → Send → the thank-you screen in the dialog
// (shots 390 and 1440, dialog open and the whole page) → GET /api/feedback/admin is not needed:
// the POST answer must say from=user. Registers one @finman-smoke.test person unless EMAIL is given.
'use strict';
const { chromium } = require('playwright');
const BASE = process.env.BASE, OUT = process.env.OUT || '.';
const PW = process.env.PASS || 'FbThanks-1205-pass-xyz';
const COMMENT = process.env.COMMENT || 'QA 1205: an item description field would help';
async function open(page) {
  const t0 = Date.now();
  while (Date.now() - t0 < 90000) {
    if (await page.locator('#main-content .page-header, #main-content h1').count()) return;
    if (await page.locator('#fmv-rktext').count()) { await page.check('#fmv-saved'); await page.click('.fmv-go'); }
    else if (await page.locator('.fmv-pw-new').count()) await page.click('.fmv-pw-new');
    else if (await page.locator('#fmv-secret2').count() && await page.locator('#fmv-secret2').isVisible()) {
      await page.fill('#fmv-secret', PW); await page.fill('#fmv-secret2', PW); await page.click('.fmv-form button[type=submit]');
    } else if (await page.locator('#fmv-secret').count() && await page.locator('#fmv-secret').isVisible()) {
      await page.fill('#fmv-secret', PW); await page.click('.fmv-form button[type=submit]');
    }
    await page.waitForTimeout(400);
  }
  throw new Error('app did not open');
}
(async () => {
  const browser = await chromium.launch();
  const email = process.env.REGISTER_EMAIL || process.env.EMAIL || `fb-thanks-${Date.now()}@finman-smoke.test`;
  let first = !process.env.EMAIL;
  const out = {};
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
    await page.evaluate(() => window.FMFeedback.open('idea', 'menu'));
    await page.waitForSelector('#fb-comment');
    await page.fill('#fb-comment', COMMENT + ' (' + w + ')');
    const [resp] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith('/api/feedback') && r.request().method() === 'POST'),
      page.click('#fb-submit'),
    ]);
    const body = await resp.json();
    await page.waitForSelector('.fb-done');
    await page.waitForTimeout(400);
    out[w] = { status: resp.status(), id: body.id, from: body.from, mailed: body.mailed, text: (await page.locator('.fb-done').innerText()).replace(/\s+/g, ' ').trim() };
    await page.screenshot({ path: `${OUT}/fb-thanks-${w}.png` });
    await page.screenshot({ path: `${OUT}/fb-thanks-${w}-full.png`, fullPage: true });
    await page.click('.fb-done .btn');
    await page.waitForTimeout(400);
    out[w].closed = !(await page.locator('.fb-done').count());
    await ctx.close();
  }
  await browser.close();
  console.log(JSON.stringify({ email, out }, null, 1));
  const ok = Object.values(out).every((o) => o.status === 201 && o.from === 'user' && (!process.env.EXPECT_MAILED || o.mailed === true) && /Thank you for making Finman better/.test(o.text) && o.closed);
  console.log(ok ? 'ALL OK' : 'FAILED');
  process.exit(ok ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
