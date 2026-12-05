// test/demo-starter-rows.test.js — lib/demoStarter.buildDemoRows (pure part of
// "Explore with demo data"). The module imports db/database, which opens a SQLite
// file at require time, so DATABASE_PATH points at a throwaway temp file first.
const fs = require('fs');
const os = require('os');
const path = require('path');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'demo-starter-rows-'));
process.env.NODE_ENV = 'test';
process.env.DATABASE_PATH = path.join(TMP, 'finance.db');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-fixed';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-session-secret-fixed';

const { buildDemoRows } = require('../lib/demoStarter');

afterAll(async () => {
  // Close the handle db/database opened at require time before removing its directory,
  // otherwise a late SQLITE_IOERR surfaces in whichever test file runs next.
  try { await require('../db/database').closeDatabase(); } catch (_) { /* ignore */ }
  fs.rmSync(TMP, { recursive: true, force: true });
});

const addDays = (iso, n) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const daysOf = (today) => Array.from({ length: 90 }, (_, i) => addDays(today, i - 89));
const dom = (iso) => Number(iso.slice(8, 10));

// A few "today" values: mid-month, year boundary, leap February, a 1st and a 15th.
const TODAYS = ['2026-12-05', '2027-01-02', '2028-03-01', '2026-10-15', '2026-07-31'];
const SEEDS = [1, 42, 2654435761, 0xdeadbeef];

describe('lib/demoStarter buildDemoRows', () => {
  test('deterministic: same today + seed -> identical rows', () => {
    for (const today of TODAYS) {
      for (const seed of SEEDS) {
        expect(buildDemoRows(today, seed)).toEqual(buildDemoRows(today, seed));
      }
    }
  });

  test('different seeds give a different household (random parts vary)', () => {
    const a = buildDemoRows('2026-12-05', 1);
    const b = buildDemoRows('2026-12-05', 2);
    expect(a.card).not.toEqual(b.card);
    // ...while fixed bills stay identical.
    const fixed = (rows) => rows.filter((r) => r.category === 'Subscriptions');
    expect(fixed(a.card)).toEqual(fixed(b.card));
  });

  test.each(TODAYS)('today=%s: every row lies in the 90-day window ending today, in date order', (today) => {
    const start = addDays(today, -89);
    for (const seed of SEEDS) {
      const { chq, card } = buildDemoRows(today, seed);
      for (const list of [chq, card]) {
        expect(list.length).toBeGreaterThan(0);
        for (const r of list) {
          expect(r.date >= start && r.date <= today).toBe(true);
          expect(r.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        }
        const sorted = [...list].map((r) => r.date).sort();
        expect(list.map((r) => r.date)).toEqual(sorted);
      }
    }
  });

  test('signs match type, no zero-amount rows, amounts in whole cents', () => {
    for (const today of TODAYS) {
      for (const seed of SEEDS) {
        const { chq, card } = buildDemoRows(today, seed);
        for (const r of [...chq, ...card]) {
          expect(r.amount).not.toBe(0);
          if (r.type === 'income') expect(r.amount).toBeGreaterThan(0);
          else {
            expect(r.type).toBe('expense');
            expect(r.amount).toBeLessThan(0);
          }
          expect(Math.round(r.amount * 100) / 100).toBe(r.amount);
          expect(Object.keys(r).sort()).toEqual(['amount', 'category', 'date', 'description', 'type']);
        }
      }
    }
  });

  test('the card-payment placeholder (amount 0, category Transfer) is dropped', () => {
    for (const today of TODAYS) {
      const { chq, card } = buildDemoRows(today, 7);
      expect([...chq, ...card].some((r) => r.category === 'Transfer')).toBe(false);
      expect([...chq, ...card].some((r) => /CARD PAYMENT/.test(r.description))).toBe(false);
    }
  });

  test.each(TODAYS)('today=%s: salary 2690 on every 1st and 15th in the window, and only then', (today) => {
    const { chq, card } = buildDemoRows(today, 99);
    const salary = chq.filter((r) => r.category === 'Salary');
    const expectedDates = daysOf(today).filter((d) => dom(d) === 1 || dom(d) === 15);
    expect(salary.map((r) => r.date)).toEqual(expectedDates);
    for (const r of salary) {
      expect(r.amount).toBe(2690);
      expect(r.type).toBe('income');
    }
    // Salary is the only income in the demo and lives on the chequing account.
    expect([...chq, ...card].filter((r) => r.type === 'income')).toEqual(salary);
  });

  test('a "today" that is the 1st or 15th already shows this month\'s pay', () => {
    for (const today of ['2028-03-01', '2026-10-15']) {
      const { chq } = buildDemoRows(today, 3);
      expect(chq.some((r) => r.date === today && r.category === 'Salary')).toBe(true);
    }
  });

  test('fixed bills land on their day of month with fixed amounts', () => {
    const today = '2026-12-05';
    const { chq, card } = buildDemoRows(today, 5);
    const days = daysOf(today);
    const onDay = (n) => days.filter((d) => dom(d) === n);

    const rent = chq.filter((r) => r.category === 'Housing');
    expect(rent.map((r) => r.date)).toEqual(onDay(1));
    rent.forEach((r) => expect(r.amount).toBe(-1850));

    const tfsa = chq.filter((r) => r.category === 'Investments');
    expect(tfsa.map((r) => r.date)).toEqual(onDay(25));
    tfsa.forEach((r) => expect(r.amount).toBe(-300));

    const hydro = chq.filter((r) => r.category === 'Utilities');
    expect(hydro.map((r) => r.date)).toEqual(onDay(3));
    hydro.forEach((r) => {
      expect(r.amount).toBeLessThanOrEqual(-78);
      expect(r.amount).toBeGreaterThanOrEqual(-112);
    });

    const netflix = card.filter((r) => r.description === 'NETFLIX.COM');
    expect(netflix.map((r) => r.date)).toEqual(onDay(9));
    netflix.forEach((r) => expect(r.amount).toBe(-20.99));

    const phone = card.filter((r) => r.category === 'Phone & Internet');
    expect(phone.map((r) => r.date)).toEqual(onDay(5));
    phone.forEach((r) => expect(r.amount).toBe(-85));
  });

  test('weekly patterns: groceries only on Tue/Sat, fuel only on Sunday, coffee only on weekdays', () => {
    const { card } = buildDemoRows('2026-12-05', 11);
    const dow = (iso) => new Date(`${iso}T00:00:00Z`).getUTCDay();
    const groceries = card.filter((r) => r.category === 'Groceries');
    const fuel = card.filter((r) => r.category === 'Fuel');
    expect(groceries.length).toBeGreaterThan(20); // two a week for ~13 weeks
    groceries.forEach((r) => expect([2, 6]).toContain(dow(r.date)));
    expect(fuel.length).toBeGreaterThanOrEqual(12);
    fuel.forEach((r) => expect(dow(r.date)).toBe(0));
    card.filter((r) => r.category === 'Food & Dining').forEach((r) => {
      const d = dow(r.date);
      expect(d >= 1 && d <= 5).toBe(true);
    });
  });

  test('random amounts stay inside their documented ranges', () => {
    const ranges = { Groceries: [46, 168], Fuel: [48, 72], Shopping: [24, 140], Entertainment: [22, 74], Transport: [20, 50] };
    for (const seed of SEEDS) {
      const { card } = buildDemoRows('2026-12-05', seed);
      for (const r of card) {
        const range = ranges[r.category];
        if (!range) continue;
        expect(-r.amount).toBeGreaterThanOrEqual(range[0]);
        expect(-r.amount).toBeLessThanOrEqual(range[1]);
      }
    }
  });
});
