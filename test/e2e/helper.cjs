// test/e2e/helper.cjs — «Ask Finman» on a real browser: the button is on every page, the chat
// answers 3 app questions from the help base (with a go-button) and 2 money questions from the
// person's own data, at 360×699 and 1440×900.
//
//   BASE=http://127.0.0.1:3471 [OUT=dir] [EMAIL=…@finman-smoke.test PASS=…] node test/e2e/helper.cjs
//
// Analytics stay off: ?fm_qa=1 marks the browser as QA (no Clarity / OpenPanel), the address is a
// test address (server journal marks it test), GA/Clarity/pixel requests are aborted anyway.
// Without EMAIL it registers a fresh @finman-smoke.test person per width; delete them afterwards.
'use strict';
const { chromium } = require('playwright');

const BASE = process.env.BASE;
const OUT = process.env.OUT || '';
const PW = process.env.PASS || 'Helper-1204-pass-xyz';
const PAGES = ['dashboard', 'transactions', 'accounts', 'budgets', 'goals', 'money-map', 'settings', 'my-ai', 'invoices', 'debts', 'week', 'connect-ai'];
const QUESTIONS = [
  { page: 'dashboard', q: 'How do I delete the demo data?', expect: /demo/i, go: true },
  { page: 'dashboard', q: 'How much did I spend this month?', expect: /spent .*this month/i, go: true },
  { page: 'transactions', q: 'How do I import a bank statement?', expect: /statement/i, go: true },
  { page: 'transactions', q: 'Where does my money go?', expect: /where your money went/i, go: true },
  { page: 'transactions', q: 'How do I connect my own ChatGPT or Claude?', expect: /(key|chatgpt|claude)/i, go: true },
];
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

async function answerPrompts(page, until) {
  const t0 = Date.now();
  while (Date.now() - t0 < 90000) {
    if (await page.locator(until).count()) return;
    if (await page.locator('#fmv-rktext').count()) { await page.check('#fmv-saved'); await page.click('.fmv-go'); }
    else if (await page.locator('.fmv-pw-new').count()) await page.click('.fmv-pw-new');
    else if (await page.locator('#fmv-secret2').count()) { await page.fill('#fmv-secret', PW); await page.fill('#fmv-secret2', PW); await page.click('.fmv-form button[type=submit]'); }
    else if (await page.locator('#fmv-secret').count() && await page.locator('#fmv-secret').isVisible()) { await page.fill('#fmv-secret', PW); await page.click('.fmv-form button[type=submit]'); }
    await page.waitForTimeout(400);
  }
  throw new Error('app did not open');
}

async function run(browser, w) {
  const mobile = w < 500;
  const ctx = await browser.newContext({ viewport: { width: w, height: mobile ? 699 : 900 }, isMobile: mobile, hasTouch: mobile, serviceWorkers: 'block' });
  await ctx.route(/(google-analytics|googletagmanager|clarity\.ms|facebook\.net|connect\.facebook|openpanel)/, (r) => r.abort());
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(BASE + '/?fm_qa=1');
  if (process.env.EMAIL) {
    await page.click('.auth-tab[data-tab="login"]').catch(() => {});
    await page.fill('#login-username', process.env.EMAIL);
    await page.fill('#login-password', PW);
    await page.click('#login-form button[type=submit]');
  } else {
    await page.click('.auth-tab[data-tab="register"]');
    await page.fill('#register-email', `helper-${w}-${Date.now()}@finman-smoke.test`);
    await page.fill('#register-password', PW);
    await page.click('#register-form button[type=submit]');
  }
  await answerPrompts(page, '#main-content h1, #main-content .page-header');
  const fails = [];

  // 1. the button on every page, visible and not covered
  for (const p of PAGES) {
    await page.evaluate((p) => navigateTo(p), p);
    await page.waitForTimeout(1200);
    const ok = await page.evaluate(() => {
      const b = document.getElementById('fh-fab');
      if (!b || b.hidden) return 'missing';
      const r = b.getBoundingClientRect();
      if (r.width < 40 || r.height < 40) return 'too small';
      if (r.right > innerWidth || r.bottom > innerHeight) return 'off screen';
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return top && b.contains(top) ? 'ok' : 'covered by ' + (top && (top.id || top.className));
    });
    if (ok !== 'ok') fails.push(`${w} ${p}: button ${ok}`);
  }

  // 2. five questions
  let i = 0;
  for (const t of QUESTIONS) {
    i += 1;
    await page.evaluate((p) => navigateTo(p), t.page);
    await page.waitForTimeout(1500);
    if (!(await page.locator('#fh-panel').isVisible())) await page.click('#fh-fab');
    await page.waitForSelector('#fh-panel:not([hidden])');
    const before = await page.locator('.fh-bot').count();
    await page.fill('#fh-input', t.q);
    await page.click('#fh-send');
    await page.waitForFunction((n) => document.querySelectorAll('.fh-bot:not(.fh-wait)').length > n, before, { timeout: 30000 });
    const last = page.locator('.fh-bot:not(.fh-wait)').last();
    const text = (await last.innerText()).replace(/\s+/g, ' ');
    const hasGo = await last.locator('.fh-go').count();
    const sub = await page.locator('#fh-sub').innerText();
    log(`${w} Q${i} [${t.page}] ${t.q}\n   → ${text.slice(0, 300)}${hasGo ? ' [go]' : ''}`);
    if (!t.expect.test(text)) fails.push(`${w} Q${i}: answer does not match ${t.expect}`);
    // the month's spending must be the same number Home shows in «Went out»
    if (/spend .*this month/i.test(t.q)) {
      const homeOut = await page.evaluate(() => { const d = document.querySelector('dd.out'); return d ? d.textContent.trim() : ''; });
      if (!homeOut || !text.includes(homeOut.replace(/^[−-]/, ''))) fails.push(`${w} Q${i}: Home says went out ${homeOut}, the helper says «${text.slice(0, 80)}»`);
      else log(`   Home «Went out» ${homeOut} = the helper's number`);
    }
    if (t.go && !hasGo) fails.push(`${w} Q${i}: no go-button`);
    if (!sub.includes(t.page === 'dashboard' ? 'Home' : 'Transactions')) fails.push(`${w} Q${i}: page not named in the header (${sub})`);
    if (OUT) await page.screenshot({ path: `${OUT}/helper-${w}-q${i}.png` });
    // keep the chat for the next question on the same page; a new page closes it on the phone
  }

  // 3. a go-button really opens its page
  const go = page.locator('.fh-bot .fh-go').last();
  const target = await go.getAttribute('data-fh-go');
  await go.click();
  await page.waitForTimeout(1500);
  const now = await page.evaluate(() => appState.currentPage);
  if (now !== target) fails.push(`${w}: go-button led to ${now}, expected ${target}`);
  if (mobile && await page.locator('#fh-panel').isVisible()) fails.push(`${w}: chat stayed open over the page on the phone`);

  if (errors.length) fails.push(`${w}: page errors ${errors.slice(0, 3).join(' | ')}`);
  await ctx.close();
  return fails;
}

(async () => {
  const browser = await chromium.launch();
  let fails = [];
  for (const w of (process.env.WIDTHS || '360,1440').split(',').map(Number)) fails = fails.concat(await run(browser, w));
  await browser.close();
  if (fails.length) { console.log('FAIL\n' + fails.join('\n')); process.exit(1); }
  console.log('PASS');
})().catch((e) => { console.error(e); process.exit(1); });
