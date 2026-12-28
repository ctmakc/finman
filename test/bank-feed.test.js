// test/bank-feed.test.js — the vault side of the bank feed (services/bankFeed.js) inside the engine:
// import, the same answer twice, rows from a statement, changes and removals at the bank.
'use strict';

const path = require('path');
const initSqlJs = require('sql.js');

const ROOT = path.join(__dirname, '..');
const LINK = 'ab'.repeat(16);
let FE; let SQL; let eng;

async function call(method, url, body) {
  const r = await eng.handle({ method, url, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, json: typeof r.body === 'string' ? JSON.parse(r.body) : null };
}
const acc = (ext, o = {}) => ({ ext, name: 'Chequing', mask: '0001', type: 'depository', subtype: 'checking', currency: 'CAD', balance: 100, ...o });
const tx = (ext, amount, date, name, o = {}) => ({ ext, acct: 'a1', amount, date, name, currency: 'CAD', pending: false, ...o });
const rows = () => eng.query('SELECT id, date, amount, type, description, category, account_id FROM transactions ORDER BY id');
const setup = (accounts, link = LINK) => call('POST', '/api/bank-feed/setup', { link, name: 'Test Bank', accounts });
const cursor = () => eng.query('SELECT cursor FROM bank_feeds')[0].cursor;
const apply = (o) => call('POST', '/api/bank-feed/apply', { link: LINK, from: cursor(), cursor: `c${Math.random()}`, added: [], modified: [], removed: [], accounts: [], ...o });

beforeAll(async () => {
  FE = require(path.join(ROOT, 'engine', 'dist', 'engine.node.cjs'));
  SQL = await initSqlJs();
}, 120000);
beforeEach(async () => { eng = await FE.open({ SQL, bytes: null, user: { id: 42, email: 'v@example.test', username: 'v', full_name: 'V', timezone: 'America/Toronto', subscription_tier: 'free' } }); });
afterEach(() => eng.close());

test('the address belongs to the vault, Plaid ones to the server', () => {
  expect(FE.isLocal('POST', '/api/bank-feed/apply')).toBe(true);
  expect(FE.isLocal('POST', '/api/plaid/sync')).toBe(false);
});

test('new accounts, signs, balances, categories; pending operations wait', async () => {
  const s = await setup([{ ...acc('a1'), create: true }, { ...acc('a2', { name: 'Visa', mask: '9', type: 'credit', subtype: 'credit card', balance: 410 }), create: true }, acc('a3', { name: 'Skip' })]);
  expect(s.json.created).toBe(2);
  const r = await apply({
    added: [tx('t1', 6.33, '2026-12-01', 'Uber 0725'), tx('t2', -2500, '2026-12-02', 'ACME CO', { group: 'INCOME_WAGES' }), tx('t3', 12, '2026-12-03', 'ZQX', { pending: true }),
      tx('t4', 40, '2026-12-04', 'ZQX 77', { acct: 'a2', group: 'GENERAL_MERCHANDISE_OTHER' }), tx('t5', 1, '2026-12-04', 'x', { acct: 'a3' }), tx('t6', 1, '2026-02-31', 'bad day')],
    accounts: [acc('a1', { balance: 123.45 }), acc('a2', { type: 'credit', balance: 450 })],
  });
  expect(r.json).toMatchObject({ inserted: 3, pending: 1, notImported: 1, rejected: 1 });
  expect(rows().map((x) => [x.amount, x.type, x.category])).toEqual([[-6.33, 'expense', 'Transport'], [2500, 'income', 'Salary'], [-40, 'expense', 'Shopping']]);
  expect(eng.query('SELECT name, balance, account_type FROM accounts ORDER BY id')).toEqual([
    { name: 'Chequing ····0001', balance: 123.45, account_type: 'checking' }, { name: 'Visa ····9', balance: -450, account_type: 'credit' }]);
});

test('the same answer again, and a full re-read from the start, add nothing', async () => {
  await setup([{ ...acc('a1'), create: true }]);
  const added = [tx('t1', 4.5, '2026-12-01', 'COFFEE'), tx('t2', 4.5, '2026-12-01', 'COFFEE'), tx('t2', 4.5, '2026-12-01', 'COFFEE')];
  expect((await apply({ added })).json).toMatchObject({ inserted: 2 }); // two real coffees, one of them listed twice
  const c = cursor();
  // The first tab repeats its request with the old cursor.
  expect((await call('POST', '/api/bank-feed/apply', { link: LINK, from: null, cursor: 'old', added })).json).toMatchObject({ stale: true, inserted: 0 });
  expect(cursor()).toBe(c);
  expect((await apply({ added })).json).toMatchObject({ inserted: 0, matched: 0, known: 3 });
  expect(rows()).toHaveLength(2);
});

test('rows already imported from a statement or typed by hand are recognised, one for one', async () => {
  const a = (await call('POST', '/api/accounts', { name: 'My TD', currency: 'CAD', balance: 0 })).json;
  await call('POST', '/api/bank-api/import/commit', { accountId: a.id, rows: [
    { date: '2026-12-01', description: 'COFFEE SHOP', amount: -4.5 }, { date: '2026-12-01', description: 'POS PURCHASE 88', amount: -4.5 }, { date: '2026-12-02', description: 'RENT', amount: -900 }] });
  await setup([{ ...acc('a1'), accountId: a.id }]);
  const r = await apply({ added: [tx('t0', 4.5, '2026-12-01', 'Tims'), tx('t1', 4.5, '2026-12-01', 'Coffee Shop'), tx('t2', 4.5, '2026-12-01', 'Third one'), tx('t3', 900, '2026-12-02', 'E-TRANSFER RENT')] });
  expect(r.json).toMatchObject({ matched: 3, inserted: 1 });
  expect(rows()).toHaveLength(4);
  // The statement again, after the feed: nothing doubles either way.
  await call('POST', '/api/bank-api/import/commit', { accountId: a.id, rows: [{ date: '2026-12-02', description: 'RENT', amount: -900 }] });
  expect(rows()).toHaveLength(4);
  // The bank takes back operations: the person's own rows stay.
  expect((await apply({ removed: [{ ext: 't3' }, { ext: 't1' }] })).json.removed).toBe(0);
  expect(rows()).toHaveLength(4);
});

test('modified and removed: only what the feed wrote and the person did not change', async () => {
  await setup([{ ...acc('a1'), create: true }]);
  await apply({ added: [tx('t1', 10, '2026-12-01', 'HOTEL'), tx('t2', 20, '2026-12-01', 'SHOP'), tx('t3', 30, '2026-12-01', 'GONE'), tx('t4', 40, '2026-12-01', 'MINE')] });
  const [one, two, , four] = rows();
  await call('PUT', `/api/transactions/${two.id}`, { description: 'Birthday gift', category: 'Shopping', amount: 20, type: 'expense', date: '2026-12-01', accountId: two.account_id });
  await call('DELETE', `/api/transactions/${four.id}`);
  const r = await apply({ modified: [tx('t1', 12.5, '2026-12-02', 'HOTEL FINAL'), tx('t2', 21, '2026-12-01', 'SHOP #2'), tx('t4', 41, '2026-12-01', 'MINE')], removed: [{ ext: 't3' }, { ext: 'never-seen' }] });
  expect(r.json).toMatchObject({ updated: 2, removed: 1, inserted: 0 });
  expect(rows().map((x) => [x.id, x.date, x.amount, x.description])).toEqual([[one.id, '2026-12-02', -12.5, 'HOTEL FINAL'], [two.id, '2026-12-01', -21, 'Birthday gift']]);
});

test('an account chosen later brings its history; the others do not double', async () => {
  await setup([{ ...acc('a1'), create: true }, acc('a2', { name: 'Savings' })]);
  const added = [tx('t1', 1, '2026-12-01', 'A'), tx('t2', 2, '2026-12-01', 'B', { acct: 'a2' })];
  await apply({ added });
  const [f] = (await call('GET', '/api/bank-feed')).json.feeds;
  await setup([{ ...acc('a1'), accountId: f.accounts[0].accountId }, { ...acc('a2'), create: true }]);
  expect(cursor()).toBeNull();
  expect((await apply({ added })).json).toMatchObject({ known: 1, inserted: 1 });
});

test('refusals: another currency, one account twice, a foreign or demo account; nothing half-written', async () => {
  const usd = (await call('POST', '/api/accounts', { name: 'US', currency: 'USD', balance: 0 })).json;
  const cad = (await call('POST', '/api/accounts', { name: 'CA', currency: 'CAD', balance: 0 })).json;
  expect((await setup([{ ...acc('a0'), create: true }, { ...acc('a1'), accountId: usd.id }])).json.code).toBe('FEED_CURRENCY');
  expect((await setup([{ ...acc('a1'), accountId: cad.id }, { ...acc('a2'), accountId: cad.id }])).json.code).toBe('FEED_TWICE');
  expect((await setup([{ ...acc('a1'), accountId: 9999 }])).json.code).toBe('FEED_ACCOUNT');
  expect((await setup([{ ...acc('a1'), create: true }], '../x')).json.code).toBe('FEED_LINK');
  expect(eng.query('SELECT COUNT(*) AS n FROM bank_feeds')[0].n).toBe(0);
  expect(eng.query('SELECT COUNT(*) AS n FROM accounts')[0].n).toBe(2);
});

test('disconnect leaves the transactions; a vault saved before the feed is brought up to date', async () => {
  await setup([{ ...acc('a1'), create: true }]);
  await apply({ added: [tx('t1', 1, '2026-12-01', 'A')] });
  expect((await call('POST', '/api/bank-feed/remove', { link: LINK })).status).toBe(200);
  expect(rows()).toHaveLength(1);
  expect((await call('GET', '/api/bank-feed')).json.feeds).toEqual([]);
  for (const t of ['bank_feeds', 'bank_feed_accounts', 'bank_feed_rows', 'plaid_items', 'plaid_slots']) eng.query(`DROP TABLE ${t}`);
  eng.query("DELETE FROM schema_migrations WHERE name = '047_bank_feed'");
  const old = eng;
  eng = await FE.open({ SQL, bytes: old.export(), user: { id: 42, email: 'v@example.test', username: 'v', full_name: 'V', timezone: 'America/Toronto', subscription_tier: 'free' } });
  old.close();
  expect((await call('GET', '/api/bank-feed')).json).toEqual({ feeds: [] });
  expect(rows()).toHaveLength(1);
});
