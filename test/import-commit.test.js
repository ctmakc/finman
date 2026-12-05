// test/import-commit.test.js — services/importCommit.js: row validation/normalisation
// (prepareRows, isCalendarDate), the multiset dedupe (consumeExisting) and commitPrepared
// against a fresh temp SQLite DB (dedupe, balance delta, options).
const { makeApp } = require('./helpers/app');

let ctx;
let ic;
let csv;
let database;

beforeAll(async () => {
  ctx = await makeApp();
  // makeApp resets the module registry: take the copies bound to the temp DB.
  ic = require('../services/importCommit');
  csv = require('../services/csvImportService');
  database = require('../db/database');
});

afterAll(async () => {
  if (ctx) await ctx.close();
});

describe('isCalendarDate', () => {
  test.each([
    ['2026-01-31', true],
    ['2024-02-29', true],
    ['2026-02-29', false],
    ['2026-02-31', false],
    ['2026-04-31', false],
    ['2026-13-01', false],
    ['2026-00-10', false],
    ['nonsense', false],
  ])('%s -> %p', (iso, ok) => {
    expect(ic.isCalendarDate(iso)).toBe(ok);
  });
});

describe('consumeExisting', () => {
  test('each stored copy matches one incoming row', () => {
    const counts = new Map([['a', 2]]);
    expect(ic.consumeExisting(counts, 'a')).toBe(true);
    expect(ic.consumeExisting(counts, 'a')).toBe(true);
    expect(ic.consumeExisting(counts, 'a')).toBe(false);
    expect(counts.get('a')).toBe(0);
  });

  test('unknown fingerprint is not consumed and not added', () => {
    const counts = new Map();
    expect(ic.consumeExisting(counts, 'zz')).toBe(false);
    expect(counts.has('zz')).toBe(false);
  });
});

describe('prepareRows', () => {
  test('type decides the sign, otherwise the sign decides the type', () => {
    const { prepared, errors } = ic.prepareRows([
      { date: '2026-03-01', amount: 50, type: 'expense', description: 'a' },
      { date: '2026-03-01', amount: -50, type: 'income', description: 'b' },
      { date: '2026-03-01', amount: -12.5, description: 'c' },
      { date: '2026-03-01', amount: '7.25', description: 'd' },
      { date: '2026-03-01', amount: -3, type: 'transfer', description: 'e' },
    ]);
    expect(errors).toEqual([]);
    expect(prepared.map((r) => [r.amount, r.type])).toEqual([
      [-50, 'expense'],
      [50, 'income'],
      [-12.5, 'expense'],
      [7.25, 'income'],
      [-3, 'expense'],
    ]);
  });

  test('amounts round to cents; zero is income 0 (never -0)', () => {
    const { prepared } = ic.prepareRows([
      { date: '2026-03-01', amount: 0.1 + 0.2 },
      { date: '2026-03-01', amount: 10.005 },
      { date: '2026-03-01', amount: -0 },
      { date: '2026-03-01', amount: 0, type: 'expense' },
    ]);
    expect(prepared[0].amount).toBe(0.3);
    expect(prepared[1].amount).toBe(10.01);
    expect(Object.is(prepared[2].amount, 0)).toBe(true);
    expect(prepared[2].type).toBe('income');
    expect(Object.is(prepared[3].amount, 0)).toBe(true);
  });

  test('description and category are cleaned, with defaults', () => {
    const { prepared } = ic.prepareRows([
      { date: '2026-03-01', amount: -1, description: '  TIM\t HORTONS \n #12 ', category: '  Food  ' },
      { date: '2026-03-01', amount: -1 },
      { date: '2026-03-01', amount: -1, description: 'x'.repeat(600), category: '   ' },
      { date: '2026-03-01', amount: -1, category: 'c'.repeat(150) },
    ]);
    expect(prepared[0]).toMatchObject({ description: 'TIM HORTONS #12', category: 'Food' });
    expect(prepared[1]).toMatchObject({ description: 'Transaction', category: 'Other' });
    expect(prepared[2].description).toHaveLength(500);
    expect(prepared[2].category).toBe('Other');
    expect(prepared[3].category).toHaveLength(100);
  });

  test('fingerprint is (date, signed amount, description) as the CSV preview computes it', () => {
    const { prepared } = ic.prepareRows([{ date: '2026-03-01', amount: 4.5, type: 'expense', description: 'Coffee  Shop' }]);
    expect(prepared[0].fingerprint).toBe(csv.fingerprintOf('2026-03-01', -4.5, 'Coffee Shop'));
    expect(prepared[0].fingerprint).toBe(csv.fingerprintOf('2026-03-01', -4.5, 'coffee shop'));
  });

  test('bad dates and amounts are reported with 1-based row numbers and skipped', () => {
    const { prepared, errors } = ic.prepareRows([
      { date: '2026-02-30', amount: 1 },
      { date: '01/03/2026', amount: 1 },
      { date: '', amount: 1 },
      { date: '2026-03-01', amount: 'abc' },
      { date: '2026-03-01', amount: undefined },
      { date: '2026-03-01', amount: Infinity },
      { date: ' 2026-03-02 ', amount: -1, description: 'ok' },
    ]);
    expect(errors).toEqual([
      { index: 0, message: 'Row 1: invalid date "2026-02-30"' },
      { index: 1, message: 'Row 2: invalid date "01/03/2026"' },
      { index: 2, message: 'Row 3: invalid date ""' },
      { index: 3, message: 'Row 4: invalid amount "abc"' },
      { index: 4, message: 'Row 5: invalid amount "undefined"' },
      { index: 5, message: 'Row 6: invalid amount "Infinity"' },
    ]);
    expect(prepared).toHaveLength(1);
    expect(prepared[0]).toMatchObject({ date: '2026-03-02', amount: -1, description: 'ok' });
  });

  // BUG: prepareRows checks the amount with Number.isFinite(Number(r.amount)), and
  // Number('') === Number(null) === 0. A row with a blank or null amount (POST
  // /api/bank-api/import/commit takes rows from the client) passes validation and is written
  // as a 0.00 "income" transaction instead of being rejected as "invalid amount".
  test.skip('bug: blank or null amount is imported as a 0.00 income row instead of being rejected', () => {
    const { prepared, errors } = ic.prepareRows([
      { date: '2026-03-01', amount: '', description: 'blank' },
      { date: '2026-03-01', amount: null, description: 'null' },
      { date: '2026-03-01', amount: '   ', description: 'spaces' },
    ]);
    expect(prepared).toEqual([]);
    expect(errors.map((e) => e.index)).toEqual([0, 1, 2]);
  });

  // BUG (consequence of lib/money.js round() being sign-asymmetric: round(12.345) = 12.35,
  // round(-12.345) = -12.34). The same expense of 12.345 gives -12.34 when sent signed and
  // -12.35 when sent as a positive amount with type "expense", so the two forms get different
  // amounts and different fingerprints, and dedupe misses the duplicate.
  test.skip('bug: signed and typed forms of the same half-cent expense round differently', () => {
    const { prepared } = ic.prepareRows([
      { date: '2026-03-01', amount: -12.345, description: 'x' },
      { date: '2026-03-01', amount: 12.345, type: 'expense', description: 'x' },
    ]);
    expect(prepared[0].amount).toBe(prepared[1].amount);
    expect(prepared[0].fingerprint).toBe(prepared[1].fingerprint);
  });
});

describe('commitPrepared (temp SQLite DB)', () => {
  async function newAccount(balance = 100) {
    const r = await database.run(
      `INSERT INTO accounts (user_id, name, currency, balance, is_active) VALUES (?, ?, 'CAD', ?, 1)`,
      [ctx.userId, `Acc ${Math.random()}`, balance]
    );
    return { id: r.id };
  }
  const balanceOf = async (id) => (await database.get('SELECT balance FROM accounts WHERE id = ?', [id])).balance;
  const txOf = (id) => database.query('SELECT date, description, category, amount, type FROM transactions WHERE account_id = ? ORDER BY id', [id]);

  test('inserts rows and moves the balance once by the inserted sum', async () => {
    const acc = await newAccount(100);
    const { prepared } = ic.prepareRows([
      { date: '2026-03-01', amount: -10.1, description: 'Coffee' },
      { date: '2026-03-02', amount: 2000, description: 'Salary', category: 'Salary' },
      { date: '2026-03-03', amount: 0.2, type: 'expense', description: 'Fee' },
    ]);
    const out = await ic.commitPrepared(acc, ctx.userId, prepared);
    expect(out).toEqual({ inserted: 3, skipped: 0, delta: 1989.7 });
    expect(await balanceOf(acc.id)).toBe(2089.7);
    expect(await txOf(acc.id)).toEqual([
      { date: '2026-03-01', description: 'Coffee', category: 'Other', amount: -10.1, type: 'expense' },
      { date: '2026-03-02', description: 'Salary', category: 'Salary', amount: 2000, type: 'income' },
      { date: '2026-03-03', description: 'Fee', category: 'Other', amount: -0.2, type: 'expense' },
    ]);
  });

  test('dedupe is a multiset: two identical coffees both import, re-import skips both, a third new one imports', async () => {
    const acc = await newAccount(0);
    const coffee = { date: '2026-03-05', amount: -3.5, description: 'Tim Hortons' };
    const first = await ic.commitPrepared(acc, ctx.userId, ic.prepareRows([coffee, coffee]).prepared);
    expect(first).toEqual({ inserted: 2, skipped: 0, delta: -7 });

    const again = await ic.commitPrepared(acc, ctx.userId, ic.prepareRows([coffee, coffee]).prepared);
    expect(again).toEqual({ inserted: 0, skipped: 2, delta: 0 });

    const three = await ic.commitPrepared(acc, ctx.userId, ic.prepareRows([coffee, coffee, { ...coffee, description: '  TIM  hortons ' }]).prepared);
    expect(three).toEqual({ inserted: 1, skipped: 2, delta: -3.5 });
    expect(await txOf(acc.id)).toHaveLength(3);
    expect(await balanceOf(acc.id)).toBe(-10.5);
  });

  test('dedupe only looks at this account', async () => {
    const a = await newAccount(0);
    const b = await newAccount(0);
    const rows = ic.prepareRows([{ date: '2026-03-06', amount: -9, description: 'Same' }]).prepared;
    await ic.commitPrepared(a, ctx.userId, rows);
    expect(await ic.commitPrepared(b, ctx.userId, rows)).toEqual({ inserted: 1, skipped: 0, delta: -9 });
  });

  test('skipDuplicates:false imports duplicates anyway', async () => {
    const acc = await newAccount(0);
    const rows = ic.prepareRows([{ date: '2026-03-07', amount: -1, description: 'Dup' }]).prepared;
    await ic.commitPrepared(acc, ctx.userId, rows);
    expect(await ic.commitPrepared(acc, ctx.userId, rows, { skipDuplicates: false })).toEqual({ inserted: 1, skipped: 0, delta: -1 });
    expect(await txOf(acc.id)).toHaveLength(2);
  });

  test('updateBalance:false inserts rows, leaves the balance and reports delta 0', async () => {
    const acc = await newAccount(50);
    const rows = ic.prepareRows([{ date: '2026-03-08', amount: -20, description: 'X' }]).prepared;
    expect(await ic.commitPrepared(acc, ctx.userId, rows, { updateBalance: false })).toEqual({ inserted: 1, skipped: 0, delta: 0 });
    expect(await balanceOf(acc.id)).toBe(50);
    expect(await txOf(acc.id)).toHaveLength(1);
  });

  test('float sums stay exact in the balance', async () => {
    const acc = await newAccount(0.1);
    const rows = ic.prepareRows([
      { date: '2026-03-09', amount: 0.1, description: 'a' },
      { date: '2026-03-09', amount: 0.2, description: 'b' },
    ]).prepared;
    expect((await ic.commitPrepared(acc, ctx.userId, rows)).delta).toBe(0.3);
    expect(await balanceOf(acc.id)).toBe(0.4);
  });

  test('another user\'s rows with the same fingerprint do not count as existing', async () => {
    const acc = await newAccount(0);
    const other = await database.run(
      `INSERT INTO users (username, email, password) VALUES ('other', 'other@example.com', 'x')`
    );
    await database.run(
      `INSERT INTO transactions (account_id, user_id, date, description, category, amount, type) VALUES (?, ?, '2026-03-10', 'Shared', 'Other', -5, 'expense')`,
      [acc.id, other.id]
    );
    const rows = ic.prepareRows([{ date: '2026-03-10', amount: -5, description: 'Shared' }]).prepared;
    expect(await ic.commitPrepared(acc, ctx.userId, rows)).toEqual({ inserted: 1, skipped: 0, delta: -5 });
  });
});
