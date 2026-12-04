// test/e2e/helper-own-ai.cjs — a question the help base does not cover goes to the person's own AI
// (Your AI key) with the page they are on, and the AI's answer shows in the helper.
// The «AI» is a stub: an OpenAI-compatible address answered by page.route inside the browser, so
// no real provider, key or money is involved.
//
//   BASE=http://127.0.0.1:3471 node test/e2e/helper-own-ai.cjs
'use strict';
const { chromium } = require('playwright');

const BASE = process.env.BASE;
const PW = 'HelperAi-1204-pass-xyz';
const STUB = 'https://ai-stub.finman-smoke.test/v1';

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  await ctx.route(/(google-analytics|googletagmanager|clarity\.ms|facebook\.net|openpanel)/, (r) => r.abort());
  const asked = [];
  await ctx.route(STUB + '/**', async (route) => {
    const url = route.request().url();
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'content-type': 'application/json' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (url.endsWith('/models')) return route.fulfill({ status: 200, headers, body: JSON.stringify({ data: [{ id: 'stub-model' }] }) });
    let body = {};
    try { body = JSON.parse(route.request().postData() || '{}'); } catch (_) { /* empty */ }
    asked.push(body);
    return route.fulfill({ status: 200, headers, body: JSON.stringify({
      id: 'stub', object: 'chat.completion', model: 'stub-model',
      choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: 'STUB ANSWER: pay the card with the highest rate first.' } }],
    }) });
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(BASE + '/?fm_qa=1');
  await page.click('.auth-tab[data-tab="register"]');
  await page.fill('#register-email', `helper-ai-${Date.now()}@finman-smoke.test`);
  await page.fill('#register-password', PW);
  await page.click('#register-form button[type=submit]');
  const t0 = Date.now();
  while (Date.now() - t0 < 90000) {
    if (await page.locator('#main-content .page-header, #main-content h1').count()) break;
    if (await page.locator('#fmv-rktext').count()) { await page.check('#fmv-saved'); await page.click('.fmv-go'); }
    else if (await page.locator('.fmv-pw-new').count()) await page.click('.fmv-pw-new');
    await page.waitForTimeout(400);
  }
  const added = await page.evaluate(async (base) => {
    const r = await fetch('/api/ai/my/keys', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + localStorage.getItem('token') },
      body: JSON.stringify({ provider: 'custom', key: 'sk-stub-0000000000', base_url: base, model: 'stub-model', label: 'stub' }) });
    return { status: r.status, body: await r.text() };
  }, STUB);
  if (added.status !== 201) throw new Error('key not added: ' + added.status + ' ' + added.body.slice(0, 200));

  await page.evaluate(() => navigateTo('debts'));
  await page.waitForTimeout(1500);
  await page.click('#fh-fab');
  await page.fill('#fh-input', 'Should I pay off my credit card first or save for the car?');
  await page.click('#fh-send');
  await page.waitForFunction(() => /STUB ANSWER|did not answer|did not find/.test((document.querySelector('.fh-bot:not(.fh-wait):last-of-type') || {}).textContent || ''), null, { timeout: 60000 });
  const text = await page.locator('.fh-bot').last().innerText();
  const sent = JSON.stringify(asked[asked.length - 1] || {});
  const fails = [];
  if (!/STUB ANSWER/.test(text)) fails.push('the helper did not show the AI answer: ' + text.slice(0, 200));
  if (!/on the «Debts» page/.test(sent)) fails.push('the AI did not get the page: ' + sent.slice(0, 300));
  if (errors.length) fails.push('page errors: ' + errors.join(' | '));
  if (process.env.OUT) await page.screenshot({ path: process.env.OUT + '/helper-own-ai-1440.png' });
  await browser.close();
  if (fails.length) { console.log('FAIL\n' + fails.join('\n')); process.exit(1); }
  console.log('PASS: own AI answered «' + text.replace(/\s+/g, ' ').slice(0, 80) + '», page sent along');
})().catch((e) => { console.error(e); process.exit(1); });
