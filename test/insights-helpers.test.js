// test/insights-helpers.test.js — pure helpers of financialInsights: which month a request
// means (normalizeMonth), the date that stands for it (anchorForMonth), its English label
// (periodLabel) and the no-AI weekly brief (fallbackWeeklyBrief). Dates are built with the
// local Date constructor so the checks hold in any TZ. No provider is called.
const path = require('path');
const os = require('os');
const fs = require('fs');

const DB_FILE = path.join(os.tmpdir(), `finman-insights-helpers-${process.pid}.db`);
process.env.NODE_ENV = 'test';
process.env.DATABASE_PATH = DB_FILE;
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-fixed';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-session-secret-fixed';

const { _internal: fi } = require('../services/financialInsights');

afterAll(async () => {
  try { await require('../db/database').closeDatabase(); } catch (_) { /* ignore */ }
  for (const f of [DB_FILE, `${DB_FILE}-wal`, `${DB_FILE}-shm`]) {
    try { fs.unlinkSync(f); } catch (_) { /* ignore */ }
  }
});

const NOW = new Date(2026, 11, 5, 15, 30); // 5 Dec 2026, 15:30 local

describe('normalizeMonth', () => {
  test('a valid YYYY-MM is kept', () => {
    expect(fi.normalizeMonth('2026-10', NOW)).toBe('2026-10');
    expect(fi.normalizeMonth('2025-01', NOW)).toBe('2025-01');
  });

  test.each([['2026-13'], ['2026-00'], ['2026-1'], ['26-10'], ['2026-10-01'], ['October'], [''], [null], [undefined], [202610]])(
    '%p falls back to the current month',
    (m) => {
      expect(fi.normalizeMonth(m, NOW)).toBe('2026-12');
    }
  );

  test('the current month uses local time (just after midnight on 1 January)', () => {
    expect(fi.normalizeMonth(undefined, new Date(2027, 0, 1, 0, 5))).toBe('2027-01');
  });
});

describe('anchorForMonth', () => {
  test('the current month keeps the real "now" (projections use today)', () => {
    expect(fi.anchorForMonth('2026-12', NOW)).toBe(NOW);
  });

  test.each([
    ['2026-11', 2026, 11, 30],
    ['2026-02', 2026, 2, 28],
    ['2024-02', 2024, 2, 29], // leap year
    ['2025-12', 2025, 12, 31], // previous year
    ['2026-01', 2026, 1, 31],
  ])('a past month %s is anchored on its last day', (m, y, mo, d) => {
    const a = fi.anchorForMonth(m, NOW);
    expect([a.getFullYear(), a.getMonth() + 1, a.getDate()]).toEqual([y, mo, d]);
  });
});

describe('periodLabel', () => {
  test.each([
    ['2026-10', 'October 2026'],
    ['2026-01', 'January 2026'],
    ['2026-12', 'December 2026'],
  ])('%s -> %s', (p, label) => {
    expect(fi.periodLabel(p)).toBe(label);
  });

  test('anything that is not a real YYYY-MM is returned as is; empty stays empty', () => {
    expect(fi.periodLabel('2026-13')).toBe('2026-13');
    expect(fi.periodLabel('2026-00')).toBe('2026-00');
    expect(fi.periodLabel('2026-W49')).toBe('2026-W49');
    expect(fi.periodLabel('')).toBe('');
    expect(fi.periodLabel(null)).toBe('');
    expect(fi.periodLabel(undefined)).toBe('');
  });
});

describe('fallbackWeeklyBrief', () => {
  test('an empty week says so, whatever the totals', () => {
    expect(fi.fallbackWeeklyBrief({ transactionCount: 0, totalSpent: 50, totalEarned: 0 })).toBe('No transactions in the last 7 days.');
  });

  test('a full week names the totals, the top category and the busiest day, from the numbers given', () => {
    const brief = fi.fallbackWeeklyBrief({
      transactionCount: 12,
      totalSpent: 842.5,
      totalEarned: 2450,
      topCategory: { category: 'Groceries', total: 310.2 },
      busiestDay: { date: '2026-12-03', spent: 401.15 },
    });
    expect(brief).toBe(
      'Last 7 days: 12 transactions, spent 842.5, earned 2450. ' +
        'Most of it went to Groceries (310.2). ' +
        'Busiest day: 2026-12-03 with 401.15 spent.'
    );
  });

  test('a week with income only has no category or busiest-day sentence', () => {
    const brief = fi.fallbackWeeklyBrief({ transactionCount: 2, totalSpent: 0, totalEarned: 2450, topCategory: null, busiestDay: null });
    expect(brief).toBe('Last 7 days: 2 transactions, spent 0, earned 2450.');
  });
});
