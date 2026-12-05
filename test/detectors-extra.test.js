// test/detectors-extra.test.js — pure helpers of the deterministic detectors:
// subscription cadence (subscriptionDetector), category rules (rulesEngine),
// anomaly outliers / duplicate charges (anomalyService) and MCC categories
// (importCategorizer). No HTTP, no AI; the services only open a throw-away
// SQLite file at import because they share db/database.js.
const path = require('path');
const os = require('os');
const fs = require('fs');

const DB_FILE = path.join(os.tmpdir(), `finman-detectors-extra-${process.pid}.db`);
process.env.NODE_ENV = 'test';
process.env.DATABASE_PATH = DB_FILE;
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-fixed';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-session-secret-fixed';

const { classifyFrequency, median } = require('../services/subscriptionDetector');
const { ruleMatches, firstMatch, isUncategorized } = require('../services/rulesEngine');
const { _internals: anomaly } = require('../services/anomalyService');
const { categorizeByMcc, CATEGORY } = require('../services/importCategorizer');

afterAll(async () => {
  try { await require('../db/database').closeDatabase(); } catch (_) { /* ignore */ }
  for (const f of [DB_FILE, `${DB_FILE}-wal`, `${DB_FILE}-shm`]) {
    try { fs.unlinkSync(f); } catch (_) { /* ignore */ }
  }
});

describe('subscriptionDetector.median', () => {
  test('empty list is 0, odd count takes the middle, even count averages the two middles', () => {
    expect(median([])).toBe(0);
    expect(median([199])).toBe(199);
    expect(median([31, 28, 30])).toBe(30); // unsorted input
    expect(median([28, 31])).toBe(29.5);
    expect(median([10, 1, 3, 2])).toBe(2.5);
  });

  test('does not reorder the caller array', () => {
    const gaps = [31, 28, 30];
    median(gaps);
    expect(gaps).toEqual([31, 28, 30]);
  });
});

describe('subscriptionDetector.classifyFrequency', () => {
  test.each([
    [6, 'weekly', 4.345],
    [7, 'weekly', 4.345],
    [9, 'weekly', 4.345],
    [12, 'biweekly', 2.17],
    [14, 'biweekly', 2.17],
    [16, 'biweekly', 2.17],
    [25, 'monthly', 1],
    [29.5, 'monthly', 1], // Feb/Mar median of 28 and 31
    [31, 'monthly', 1],
    [35, 'monthly', 1],
    [80, 'quarterly', 1 / 3],
    [91, 'quarterly', 1 / 3],
    [100, 'quarterly', 1 / 3],
    [330, 'yearly', 1 / 12],
    [365, 'yearly', 1 / 12],
    [400, 'yearly', 1 / 12],
  ])('a %p-day gap is %s (%p per month)', (gap, cycle, perMonth) => {
    expect(classifyFrequency(gap)).toEqual({ cycle, perMonth });
  });

  test.each([0, 1, 5, 10, 11, 17, 21, 24, 36, 60, 79, 101, 200, 329, 401, 730])(
    'a %p-day gap between the bands is irregular (null)',
    (gap) => {
      expect(classifyFrequency(gap)).toBeNull();
    }
  );

  test('a weekly charge costs about 4.3 times its price per month, a yearly one a twelfth', () => {
    expect(Math.round(9.99 * classifyFrequency(7).perMonth * 100) / 100).toBe(43.41);
    expect(Math.round(119.88 * classifyFrequency(365).perMonth * 100) / 100).toBe(9.99);
  });
});

describe('rulesEngine.isUncategorized', () => {
  test('null, empty and every placeholder spelling count as uncategorized', () => {
    for (const c of [null, undefined, '', '   ', 'Other', ' other ', 'OTHER', 'Uncategorized', 'Прочее', 'ПРОЧЕЕ', 'Без категории', 'без категории']) {
      expect(isUncategorized(c)).toBe(true);
    }
  });

  test('a real category is categorized', () => {
    for (const c of ['Groceries', 'Продукты', 'Food & Dining', 'Others', 'Other income', 0]) {
      expect(isUncategorized(c)).toBe(false);
    }
  });
});

describe('rulesEngine.ruleMatches', () => {
  const rule = (match_field, match_op, match_value) => ({ match_field, match_op, match_value });

  test('description contains is case-insensitive, Cyrillic too', () => {
    expect(ruleMatches(rule('description', 'contains', 'netflix'), { description: 'NETFLIX.COM 866-579-7172' })).toBe(true);
    expect(ruleMatches(rule('description', 'contains', 'СІЛЬПО'), { description: 'Сільпо Київ Хрещатик' })).toBe(true);
    expect(ruleMatches(rule('description', 'contains', 'АТБ'), { description: 'Сільпо Київ' })).toBe(false);
  });

  test('an empty contains value never matches everything', () => {
    expect(ruleMatches(rule('description', 'contains', ''), { description: 'TIM HORTONS #1234' })).toBe(false);
    expect(ruleMatches(rule('description', 'contains', null), { description: 'TIM HORTONS #1234' })).toBe(false);
  });

  test('equals compares the whole field case-insensitively; a missing field is the empty string', () => {
    expect(ruleMatches(rule('category', 'equals', 'other'), { category: 'Other' })).toBe(true);
    expect(ruleMatches(rule('description', 'equals', 'uber'), { description: 'UBER *TRIP' })).toBe(false);
    expect(ruleMatches(rule('description', 'equals', ''), { description: null })).toBe(true);
  });

  test('description regex is case-insensitive; an invalid pattern is a non-match, not a throw', () => {
    expect(ruleMatches(rule('description', 'regex', '^uber\\s*\\*?trip'), { description: 'UBER *TRIP HELP.UBER.COM' })).toBe(true);
    expect(ruleMatches(rule('description', 'regex', '^uber\\s*\\*?trip'), { description: 'UBER EATS' })).toBe(false);
    expect(() => ruleMatches(rule('description', 'regex', '(unclosed'), { description: 'x' })).not.toThrow();
    expect(ruleMatches(rule('description', 'regex', '(unclosed'), { description: '(unclosed' })).toBe(false);
  });

  test('amount compares absolute values: expenses are stored negative, rules are written positive', () => {
    expect(ruleMatches(rule('amount', 'gt', '100'), { amount: -150.25 })).toBe(true);
    expect(ruleMatches(rule('amount', 'gt', '-100'), { amount: -150.25 })).toBe(true);
    expect(ruleMatches(rule('amount', 'lt', '100'), { amount: -150.25 })).toBe(false);
    expect(ruleMatches(rule('amount', 'lt', 20), { amount: -9.99 })).toBe(true);
    expect(ruleMatches(rule('amount', 'equals', '199.99'), { amount: -199.99 })).toBe(true);
    expect(ruleMatches(rule('amount', 'equals', '199.98'), { amount: -199.99 })).toBe(false);
    expect(ruleMatches(rule('amount', 'gt', 100), { amount: 100 })).toBe(false); // strict
  });

  test('amount contains looks inside the printed absolute amount', () => {
    expect(ruleMatches(rule('amount', 'contains', '50'), { amount: -150.5 })).toBe(true);
    expect(ruleMatches(rule('amount', 'contains', '7'), { amount: -150.5 })).toBe(false);
  });

  test('a non-numeric amount value or amount, or an unknown operator, never matches', () => {
    expect(ruleMatches(rule('amount', 'gt', 'lots'), { amount: -500 })).toBe(false);
    expect(ruleMatches(rule('amount', 'gt', '10'), { amount: 'n/a' })).toBe(false);
    expect(ruleMatches(rule('amount', 'between', '10'), { amount: -50 })).toBe(false);
    expect(ruleMatches(rule('description', 'startsWith', 'tim'), { description: 'tim hortons' })).toBe(false);
  });

  // Bug: services/rulesEngine.js:49 returns false whenever Number(match_value) is not finite,
  // before the switch. A real regex such as "^1\d\d$" is never a number, so the `regex` case
  // for the amount field (line 59) is unreachable: an "amount regex" rule (allowed by
  // models/categoryRule MATCH_OPS) silently never matches anything.
  test.skip('bug: amount regex rules never match (non-numeric pattern returns early)', () => {
    expect(ruleMatches(rule('amount', 'regex', '^1\\d\\d$'), { amount: -150 })).toBe(true);
    expect(ruleMatches(rule('amount', 'regex', '\\.99$'), { amount: -9.99 })).toBe(true);
    expect(ruleMatches(rule('amount', 'regex', '^1\\d\\d$'), { amount: -1500 })).toBe(false);
  });
});

describe('rulesEngine.firstMatch', () => {
  const rules = [
    { id: 1, match_field: 'description', match_op: 'contains', match_value: 'uber eats', set_category: 'Food & Dining' },
    { id: 2, match_field: 'description', match_op: 'contains', match_value: 'uber', set_category: 'Transport' },
    { id: 3, match_field: 'amount', match_op: 'gt', match_value: '1000', set_category: 'Big' },
  ];

  test('the first rule in the given order wins', () => {
    expect(firstMatch(rules, { description: 'UBER EATS TORONTO', amount: -25 }).id).toBe(1);
    expect(firstMatch(rules, { description: 'UBER *TRIP', amount: -18 }).id).toBe(2);
    expect(firstMatch([...rules].reverse(), { description: 'UBER EATS TORONTO', amount: -25 }).id).toBe(2);
    expect(firstMatch(rules, { description: 'RENT', amount: -1650 }).set_category).toBe('Big');
  });

  test('no rules or no hit is null', () => {
    expect(firstMatch([], { description: 'anything' })).toBeNull();
    expect(firstMatch(rules, { description: 'LYFT RIDE', amount: -12 })).toBeNull();
  });
});

describe('anomalyService.detectAmountOutliers', () => {
  const cfg = { ...anomaly.DEFAULTS };
  const tx = (id, amount, category, extra = {}) => ({ id, amount, category, type: 'expense', date: '2026-10-01', description: 'x', ...extra });

  test('a 900 grocery bill among ~50 ones is flagged by z-score', () => {
    const normal = [-50, -55, -48, -52, -51, -49, -53, -50, -47, -54].map((a, i) => tx(i + 1, a, 'Groceries'));
    const out = anomaly.detectAmountOutliers([...normal, tx(11, -900, 'Groceries', { date: '2026-10-20' })], cfg);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      transactionId: 11,
      type: 'amount_outlier',
      category: 'Groceries',
      amount: -900,
      date: '2026-10-20',
      severity: 'low',
    });
    expect(out[0].zScore).toBeGreaterThanOrEqual(3);
    expect(out[0].reason).toContain('900');
  });

  test('categories with fewer than minSamplesForStats transactions are not judged', () => {
    const out = anomaly.detectAmountOutliers([tx(1, -5, 'Coffee'), tx(2, -5, 'Coffee'), tx(3, -500, 'Coffee')], cfg);
    expect(out).toEqual([]);
  });

  test('identical amounts (no spread) flag nothing', () => {
    expect(anomaly.detectAmountOutliers([1, 2, 3, 4, 5].map((i) => tx(i, -9.99, 'Subscriptions')), cfg)).toEqual([]);
  });

  test('opening balances and income are ignored by default; uncategorized rows are a group of their own', () => {
    const rows = [
      tx(1, -10, null), tx(2, -11, null), tx(3, -10, null), tx(4, -12, null), tx(5, -10, null), tx(6, -11, null),
      { id: 7, amount: 50000, type: 'opening', category: 'Opening balance', date: '2026-10-01' },
      { id: 8, amount: 9000, type: 'income', category: null, date: '2026-10-01' },
    ];
    expect(anomaly.detectAmountOutliers(rows, cfg)).toEqual([]);
    const withSpike = [...rows, tx(9, -400, null), tx(10, -10, null), tx(11, -11, null), tx(12, -10, null), tx(13, -12, null), tx(14, -10, null), tx(15, -11, null)];
    const out = anomaly.detectAmountOutliers(withSpike, cfg);
    expect(out.map((a) => a.transactionId)).toEqual([9]);
    expect(out[0].category).toBeNull();
    expect(out[0].reason).toContain('"uncategorized"');
  });

  test('a big outlier is medium (|z|>=4) or high (|z|>=5)', () => {
    const base = Array.from({ length: 40 }, (_, i) => tx(i + 1, i % 2 ? -10 : -12, 'Fuel'));
    const out = anomaly.detectAmountOutliers([...base, tx(99, -1000, 'Fuel')], cfg);
    expect(out).toHaveLength(1);
    expect(out[0].zScore).toBeGreaterThanOrEqual(5);
    expect(out[0].severity).toBe('high');
  });
});

describe('anomalyService.detectDuplicates', () => {
  const cfg = { ...anomaly.DEFAULTS };
  const tx = (id, amount, date, description) => ({ id, amount, date, description, type: amount < 0 ? 'expense' : 'income' });

  test('same merchant and amount within 3 days: the later one is flagged, high within a day', () => {
    const out = anomaly.detectDuplicates([
      tx(1, -199, '2026-10-01', 'Netflix'),
      tx(2, -199, '2026-10-02', '  NETFLIX '), // trimmed + case-insensitive
      tx(3, -199, '2026-10-05', 'Netflix'),
      tx(4, -199, '2026-11-01', 'Netflix'), // a month later: a renewal, not a duplicate
    ], cfg);
    expect(out.map((a) => [a.transactionId, a.duplicateOf, a.severity])).toEqual([
      [2, 1, 'high'],
      [3, 2, 'medium'],
    ]);
    expect(out[0]).toMatchObject({ type: 'duplicate_charge', amount: -199, date: '2026-10-02' });
  });

  test('a refund of the same size is not a duplicate of the charge', () => {
    expect(anomaly.detectDuplicates([tx(1, -45.67, '2026-10-01', 'AMAZON.CA'), tx(2, 45.67, '2026-10-02', 'AMAZON.CA')], cfg)).toEqual([]);
  });

  test('different amounts, empty descriptions and zero amounts are never duplicates', () => {
    expect(anomaly.detectDuplicates([
      tx(1, -12.5, '2026-10-01', 'TIM HORTONS'), tx(2, -12.51, '2026-10-01', 'TIM HORTONS'),
      tx(3, -10, '2026-10-01', ''), tx(4, -10, '2026-10-01', '   '),
      tx(5, -0.001, '2026-10-01', 'ROUNDING'), tx(6, -0.004, '2026-10-01', 'ROUNDING'),
    ], cfg)).toEqual([]);
  });

  test('same day: the lower id is the original even when rows come newest-first', () => {
    const out = anomaly.detectDuplicates([tx(20, -5, '2026-10-01', 'Tim'), tx(10, -5, '2026-10-01', 'Tim')], cfg);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ transactionId: 20, duplicateOf: 10, severity: 'high' });
  });

  test('an unparseable date is never within the window; the window is configurable', () => {
    expect(anomaly.detectDuplicates([tx(1, -5, 'not a date', 'Tim'), tx(2, -5, '2026-10-01', 'Tim')], cfg)).toEqual([]);
    const pair = [tx(1, -80, '2026-10-01', 'PRESTO'), tx(2, -80, '2026-10-06', 'PRESTO')];
    expect(anomaly.detectDuplicates(pair, cfg)).toEqual([]);
    expect(anomaly.detectDuplicates(pair, { ...cfg, duplicateWindowDays: 7 }).map((a) => a.transactionId)).toEqual([2]);
  });
});

describe('importCategorizer.categorizeByMcc', () => {
  test('exact ISO 18245 codes (numbers or Monobank strings)', () => {
    expect(categorizeByMcc(5411)).toBe(CATEGORY.groceries);
    expect(categorizeByMcc('5411')).toBe('Groceries');
    expect(categorizeByMcc(5814)).toBe('Food & Dining');
    expect(categorizeByMcc(4121)).toBe('Transport'); // taxi / Uklon
    expect(categorizeByMcc(5541)).toBe('Fuel');
    expect(categorizeByMcc(5912)).toBe('Health'); // pharmacy
    expect(categorizeByMcc(4814)).toBe('Phone & Internet');
    expect(categorizeByMcc(4900)).toBe('Utilities');
    expect(categorizeByMcc(6011)).toBe('Cash');
    expect(categorizeByMcc(4829)).toBe('Transfer');
    expect(categorizeByMcc(7011)).toBe('Travel');
    expect(categorizeByMcc(8211)).toBe('Education');
    expect(categorizeByMcc(9311)).toBe('Taxes & Government');
    expect(categorizeByMcc(6300)).toBe('Bank Fees');
    expect(categorizeByMcc(7399)).toBe('Other');
  });

  test('ranges: airlines, car rental, hotels, clothing, misc retail, entertainment, medical', () => {
    expect(categorizeByMcc(3100)).toBe('Travel');
    expect(categorizeByMcc(3351)).toBe('Travel');
    expect(categorizeByMcc(3441)).toBe('Travel');
    expect(categorizeByMcc(3600)).toBe('Travel');
    expect(categorizeByMcc(5655)).toBe('Shopping');
    expect(categorizeByMcc(5950)).toBe('Shopping');
    expect(categorizeByMcc(7850)).toBe('Entertainment');
    expect(categorizeByMcc(8075)).toBe('Health');
  });

  test('unknown or non-numeric codes fall back to Other', () => {
    for (const m of [1234, 3300, 3500, 5300, 'abc', undefined, NaN]) {
      expect(categorizeByMcc(m)).toBe(CATEGORY.other);
    }
  });

  test('every category name is a non-empty English label, unique per key', () => {
    const labels = Object.values(CATEGORY);
    expect(labels.every((l) => typeof l === 'string' && /^[A-Z]/.test(l))).toBe(true);
    expect(new Set(labels).size).toBe(labels.length);
    expect(CATEGORY.other).toBe('Other');
  });
});
