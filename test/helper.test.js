// test/helper.test.js — «Ask Finman» (04.12): which questions are money questions it counts itself,
// which language the answer is in, and that every help article is complete, points to a real page
// and is found by the questions people actually ask.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function load({ app = false } = {}) {
  const window = { i18n: null };
  const document = { readyState: 'loading', addEventListener() {}, documentElement: { classList: { contains: (c) => app && c === 'is-native' } } };
  const ctx = vm.createContext({ window, document, localStorage: { getItem: () => null }, console, Date, URLSearchParams });
  for (const f of ['helper-kb.js', 'helper.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'js', f), 'utf8'), ctx, { filename: f });
  }
  return window;
}

const w = load();
const H = w.FMHelper;
const KB = w.FMHelpKB;

describe('money questions', () => {
  test.each([
    ['How much did I spend this month?', 'spent', 'this'],
    ['How much did I spend last month?', 'spent', 'last'],
    ['Сколько я потратил в прошлом месяце?', 'spent', 'last'],
    ['Скільки я витратив цього місяця?', 'spent', 'this'],
    ['Where does my money go?', 'top', 'this'],
    ['На що йдуть мої гроші?', 'top', 'this'],
    ['Куда уходят деньги?', 'top', 'this'],
    ['How much money do I have?', 'balance', 'this'],
    ['Сколько у меня денег?', 'balance', 'this'],
    ['What was my biggest expense?', 'biggest', 'this'],
    ['Какие мои самые большие расходы?', 'biggest', 'this'],
    ['How much came in this month?', 'income', 'this'],
  ])('%s → %s', (q, id, period) => {
    expect(H.moneyIntent(q)).toEqual({ id, period });
  });

  test.each([
    'How do I import my expenses?',
    'How do I delete the demo data?',
    'Как подключить свой ChatGPT?',
    'Як імпортувати виписку?',
  ])('how-to is not a money question: %s', (q) => {
    expect(H.moneyIntent(q)).toBeNull();
  });
});

describe('answer language follows the question', () => {
  test.each([
    ['How do I add an account?', 'en'],
    ['Як додати рахунок?', 'uk'],
    ['Как добавить счёт?', 'ru'],
    ['Скільки я витратив?', 'uk'],
    ['Сколько я потратил?', 'ru'],
  ])('%s → %s', (q, l) => { expect(H.langOf(q)).toBe(l); });
});

describe('help base', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'app.js'), 'utf8');
  const renderers = app.slice(app.indexOf('const PAGE_RENDERERS'), app.indexOf('// \'/transactions?page=2\''));

  test('every article is complete in en, uk and ru and points to a real page', () => {
    expect(KB.length).toBeGreaterThanOrEqual(20);
    const ids = new Set();
    for (const a of KB) {
      expect(ids.has(a.id)).toBe(false);
      ids.add(a.id);
      for (const l of ['en', 'uk', 'ru']) {
        expect(a.q[l]).toBeTruthy();
        expect(a.a[l]).toBeTruthy();
        expect(Array.isArray(a.keys[l]) && a.keys[l].length).toBeTruthy();
      }
      if (a.action) {
        const page = a.action.page;
        expect(renderers.includes(`${page}:`) || renderers.includes(`'${page}':`)).toBe(true);
        for (const l of ['en', 'uk', 'ru']) expect(a.action.label[l]).toBeTruthy();
      }
    }
  });

  test('the helper suggests only articles that exist', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'helper.js'), 'utf8');
    const block = src.slice(src.indexOf('const SUGGEST'), src.indexOf('const state'));
    const keysOfSuggest = new Set([...block.matchAll(/^\s+'?([a-z_-]+)'?:/gm)].map((m) => m[1]));
    const used = [...block.matchAll(/'([a-z0-9-]+)'/g)].map((m) => m[1]).filter((id) => !/^m$/.test(id) && !keysOfSuggest.has(id));
    const ids = new Set(KB.map((a) => a.id));
    for (const id of used) expect(ids.has(id)).toBe(true);
  });

  test.each([
    ['How do I delete the demo data?', 'en', 'remove-demo'],
    ['how to remove example data', 'en', 'remove-demo'],
    ['Как удалить демо данные?', 'ru', 'remove-demo'],
    ['Як видалити демо-дані?', 'uk', 'remove-demo'],
    ['How do I import a bank statement?', 'en', 'import-statement'],
    ['Как импортировать выписку из банка?', 'ru', 'import-statement'],
    ['How do I connect my own ChatGPT or Claude?', 'en', 'your-ai'],
    ['Как подключить свой ChatGPT?', 'ru', 'your-ai'],
    ['How do I use Finman from ChatGPT?', 'en', 'connect-ai'],
    ['How do I add Finman as a connector in Claude?', 'en', 'connect-ai'],
    ['How do I add a transaction?', 'en', 'add-transaction'],
    ['How do I create a budget?', 'en', 'budget'],
    ['Як створити бюджет?', 'uk', 'budget'],
    ['How do I edit or delete a transaction?', 'en', 'edit-transaction'],
    ['How do I add an account?', 'en', 'add-account'],
    ['What can you do?', 'en', 'what-can-you-do'],
    ['Забыл пароль, что делать?', 'ru', 'recovery-key'],
    ['Who can see my data?', 'en', 'encryption'],
  ])('%s → %s', (q, l, id) => {
    const hits = H.search(q, l);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0].score).toBeGreaterThanOrEqual(2);
    expect(hits[0].a.id).toBe(id);
  });
});

// App Store 3.1.1 / Play payments policy: the app sells nothing, so its helper names no price and
// no checkout, and never links to the Billing page that native.css hides.
describe('inside the iOS / Android app', () => {
  const A = load({ app: true }).FMHelper;
  const PAY = /USD|\$\s?\d|stripe|checkout|upgrade|billing/i;

  test.each([
    ['How much does the Pro plan cost?', 'en'],
    ['How do I upgrade?', 'en'],
    ['Сколько стоит Finman?', 'ru'],
    ['Скільки коштує Finman?', 'uk'],
  ])('%s → free, no price, no link', async (q, l) => {
    const hit = A.search(q, l)[0].a;
    expect(hit.id).toBe('billing');
    expect(hit.a[l]).not.toMatch(PAY);
    expect(hit.action).toBeNull();
  });

  test('no article mentions a price or a checkout in the app', () => {
    for (const a of KB.map((x) => (x.app ? { ...x, ...x.app } : x))) {
      for (const l of ['en', 'uk', 'ru']) expect(`${a.id}: ${a.a[l]}`).not.toMatch(/Stripe|\d+ USD a month|USD на місяць|USD в месяц/);
      if (a.action) expect(a.action.page).not.toBe('billing');
    }
  });

  test('the website keeps the plans answer', () => {
    expect(H.search('How do I upgrade?', 'en')[0].a.action.page).toBe('billing');
  });
});
