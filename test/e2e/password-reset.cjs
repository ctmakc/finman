// test/e2e/password-reset.cjs — «Forgot password?» in a real Chromium on a stand (never on prod).
//   BASE=http://127.0.0.1:PORT MAIL=/path/mail.jsonl SHOTS=dir node test/e2e/password-reset.cjs
// MAIL = one JSON per letter ({to,subject,text}); the stand is started with a stubbed mail provider.
// Two browsers of one person: the phone keeps its records through the reset and unlocks them for the laptop.
'use strict';
const { chromium } = require('playwright');
const fs = require('fs');
const { BASE, MAIL, SHOTS = '/tmp/reset-shots' } = process.env;
fs.mkdirSync(SHOTS, { recursive: true });
const email = `reset${Date.now()}@example.com`;
const OLD = 'old-Violet-7312', NEW = 'new-Harbour-9941';
const t0 = Date.now();
const ok = (cond, what) => { if (!cond) throw new Error('FAILED: ' + what); console.log(((Date.now() - t0) / 1000).toFixed(1) + 's ok', what); };
const letters = () => (fs.existsSync(MAIL) ? fs.readFileSync(MAIL, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
const resetLink = async () => {
  for (let i = 0; i < 50; i += 1) {
    const m = letters().filter((x) => x.to.includes(email) && /#reset=/.test(x.text)).pop();
    if (m) return m.text.match(/https?:\S+#reset=\S+/)[0];
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('no letter');
};
const signIn = async (page, password) => {
  await page.click('.auth-tab[data-tab="login"]');
  await page.fill('#login-username', email); await page.fill('#login-password', password);
  await page.click('#login-form button[type=submit]');
};
const inApp = (page) => page.waitForFunction(() => window.FMVault && window.FMVault.status().mode === 'vault', null, { timeout: 30000 });
const api = (page, path, body) => page.evaluate(async ([p, b]) => {
  const r = await window.fetchWithAuth(p, b ? { method: 'POST', body: JSON.stringify(b) } : {});
  return r.json();
}, [path, body]);

(async () => {
  const browser = await chromium.launch();
  const mk = async (viewport) => {
    const c = await browser.newContext({ viewport, serviceWorkers: 'block' });
    const p = await c.newPage();
    p.on('pageerror', (e) => console.log('pageerror:', e.message));
    return p;
  };
  const phone = await mk({ width: 390, height: 844 });
  await phone.goto(BASE);
  await phone.fill('#register-email', email); await phone.fill('#register-password', OLD);
  await phone.click('#register-form button[type=submit]');
  await inApp(phone);
  await api(phone, '/api/accounts', { name: 'Reset proof', type: 'checking', currency: 'CAD', balance: 41 });
  await phone.evaluate(() => window.FMVault.syncNow());
  ok(JSON.stringify(await api(phone, '/api/accounts')).includes('Reset proof'), 'phone: account created, vault open');

  // The laptop asks for a link.
  const laptop = await mk({ width: 1440, height: 900 });
  await laptop.goto(BASE);
  await laptop.click('.auth-tab[data-tab="login"]');
  await laptop.fill('#login-username', email);
  await laptop.screenshot({ path: `${SHOTS}/1-login-1440.png` });
  await laptop.click('#forgot-link');
  ok(await laptop.inputValue('#forgot-email') === email, 'the typed address is carried over');
  await laptop.screenshot({ path: `${SHOTS}/2-forgot-1440.png` });
  await laptop.click('#forgot-form button[type=submit]');
  await laptop.waitForFunction(() => document.getElementById('forgot-done').textContent);
  await laptop.screenshot({ path: `${SHOTS}/3-sent-1440.png` });
  const link = (await resetLink()).replace(/^https?:\/\/[^/]+/, BASE);

  await laptop.goto(link);
  await laptop.waitForSelector('#reset-password', { state: 'visible' });
  ok(!laptop.url().includes('reset='), 'the key is gone from the address bar');
  ok(await laptop.isVisible('#reset-vault'), 'the note about encrypted records is shown');
  await laptop.screenshot({ path: `${SHOTS}/4-new-1440.png` });
  await laptop.fill('#reset-password', 'short'); await laptop.click('#reset-submit');
  ok((await laptop.textContent('#reset-error')).length > 0, 'a short password is refused with a message');
  let sent = '';
  laptop.on('request', (r) => { if (/reset-password$/.test(r.url()) && r.method() === 'POST') sent = r.postData(); });
  await laptop.fill('#reset-password', NEW); await laptop.click('#reset-submit');
  await laptop.waitForFunction(() => document.getElementById('login-notice').textContent);
  ok(sent && !sent.includes(NEW), 'the raw password never leaves the browser');
  await laptop.screenshot({ path: `${SHOTS}/5-done-1440.png` });

  // New password signs in, the records ask for the old password / recovery key.
  await signIn(laptop, OLD);
  await laptop.waitForFunction(() => document.getElementById('login-error').textContent);
  ok(true, 'the old password no longer signs in');
  await signIn(laptop, NEW);
  await laptop.waitForSelector('#fmv-secret');
  await laptop.screenshot({ path: `${SHOTS}/6-locked-1440.png` });
  ok(true, 'laptop: signed in, records still locked');

  // The phone: its session has ended, its device key must not.
  await phone.evaluate(() => window.fetchWithAuth('/api/auth/me').catch(() => {}));
  await phone.waitForSelector('#login-form', { state: 'attached' });
  ok(!(await phone.evaluate(() => localStorage.getItem('token'))), 'phone: signed out by the reset');
  await signIn(phone, NEW);
  await inApp(phone);
  ok(JSON.stringify(await api(phone, '/api/accounts')).includes('Reset proof'), 'phone: records open with the new password');

  await laptop.fill('#fmv-secret', NEW); await laptop.click('.fmv-form button[type=submit]');
  await inApp(laptop);
  ok(JSON.stringify(await api(laptop, '/api/accounts')).includes('Reset proof'), 'laptop: the new password now opens the records too');

  // Used link, in the phone layout and Ukrainian.
  const other = await mk({ width: 390, height: 844 });
  await other.goto(link.replace('lang=en', 'lang=uk'));
  await other.waitForSelector('#reset-again', { state: 'visible' });
  ok(/вже використане/.test(await other.textContent('#reset-error')), 'the used link is refused, in Ukrainian');
  await other.screenshot({ path: `${SHOTS}/7-used-390.png` });
  await other.click('#reset-again');
  await other.screenshot({ path: `${SHOTS}/8-forgot-390.png` });
  await other.click('.auth-form:not(.hidden) [data-back]');
  await other.screenshot({ path: `${SHOTS}/9-login-390.png` });
  ok(new URL(other.url()).pathname === '/', 'back to sign-in');
  // Deliberate sign-out still removes the device key.
  await phone.evaluate(async () => { window.logout(); await new Promise((r) => setTimeout(r, 1500)); });
  const left = await phone.evaluate(() => new Promise((res) => {
    const q = indexedDB.open('finman-vault', 1);
    q.onsuccess = () => { const k = q.result.transaction('kv').objectStore('kv').getAllKeys(); k.onsuccess = () => res(k.result.filter((x) => x.startsWith('dk:'))); };
  }));
  ok(left.length === 0, '«Sign out» erases the device key as before');
  await browser.close();
  console.log('ALL OK');
})().catch((e) => { console.error(e); process.exit(1); });
