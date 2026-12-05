// test/lib-helpers-extra.test.js — small lib helpers without direct tests elsewhere:
// dates.toISO / isValidYMD, bodyFields.snakeToCamel, txFilter.cashflowOnly (executed
// against an in-memory SQLite DB) and activityRules (generic events, SKIP, RULES).
const sqlite3 = require('sqlite3');
const dates = require('../lib/dates');
const { snakeToCamel } = require('../lib/bodyFields');
const { cashflowOnly, OPENING_CATEGORIES } = require('../lib/txFilter');
const { eventFor, isActivityEvent, SKIP, RULES, VERB } = require('../lib/activityRules');

describe('lib/dates toISO', () => {
  test('formats the UTC calendar date of a Date', () => {
    expect(dates.toISO(new Date(Date.UTC(2026, 1, 28)))).toBe('2026-02-28');
    expect(dates.toISO(new Date(Date.UTC(2026, 1, 28, 23, 59, 59)))).toBe('2026-02-28');
    expect(dates.toISO(new Date(Date.UTC(2024, 1, 29)))).toBe('2024-02-29');
  });

  test('uses UTC, not the offset of the source timestamp', () => {
    // 00:30 in Kyiv (UTC+2) on 1 March is still 28 February in UTC.
    expect(dates.toISO(new Date('2026-03-01T00:30:00+02:00'))).toBe('2026-02-28');
    // 22:30 in Toronto (UTC-5) on 31 Dec is already 1 January in UTC.
    expect(dates.toISO(new Date('2026-12-31T22:30:00-05:00'))).toBe('2027-01-01');
  });

  test('round-trips with parseISO', () => {
    for (const iso of ['2026-01-01', '2026-12-31', '2028-02-29', '1999-07-04']) {
      expect(dates.toISO(dates.parseISO(iso))).toBe(iso);
    }
  });
});

describe('lib/dates isValidYMD', () => {
  test.each(['2026-01-01', '2026-12-31', '2024-02-29', '2000-02-29', '2026-04-30'])('%s is a real date', (v) => {
    expect(dates.isValidYMD(v)).toBe(true);
  });

  test.each([
    '2026-02-29', // not a leap year
    '1900-02-29', // century, not a leap year
    '2026-02-31',
    '2026-04-31',
    '2026-13-01',
    '2026-00-10',
    '2026-01-00',
    '2026-01-32',
  ])('%s is not a calendar date', (v) => {
    expect(dates.isValidYMD(v)).toBe(false);
  });

  test.each([
    '2026-1-01', '26-01-01', '2026/01/01', ' 2026-01-01', '2026-01-01 ', '2026-01-01T00:00:00Z',
    '01-01-2026', 'yesterday', '', null, undefined, 20260101,
  ])('%p has the wrong shape', (v) => {
    expect(dates.isValidYMD(v)).toBe(false);
  });
});

describe('lib/bodyFields snakeToCamel', () => {
  test.each([
    ['target_amount', 'targetAmount'],
    ['due_date', 'dueDate'],
    ['day_of_month', 'dayOfMonth'],
    ['address_line_2', 'addressLine2'],
    ['already', 'already'],
    ['alreadyCamel', 'alreadyCamel'],
    ['', ''],
  ])('%p -> %p', (input, expected) => {
    expect(snakeToCamel(input)).toBe(expected);
  });

  test('only lower-case letters/digits after "_" are converted; edges are left alone', () => {
    expect(snakeToCamel('_private')).toBe('Private');
    expect(snakeToCamel('trailing_')).toBe('trailing_');
    expect(snakeToCamel('double__under')).toBe('double_Under');
    expect(snakeToCamel('upper_Case')).toBe('upper_Case');
  });

  test('non-strings are stringified', () => {
    expect(snakeToCamel(12)).toBe('12');
    expect(snakeToCamel(null)).toBe('null');
  });
});

describe('lib/txFilter cashflowOnly', () => {
  test('fragment shape: starts with AND, one placeholder per legacy opening category', () => {
    const { sql, params } = cashflowOnly();
    expect(sql.trim().startsWith('AND ')).toBe(true);
    expect(sql).toContain("type IN ('income', 'expense')");
    expect((sql.match(/\?/g) || []).length).toBe(OPENING_CATEGORIES.length);
    expect(params).toEqual(OPENING_CATEGORIES);
    expect(params).not.toBe(OPENING_CATEGORIES); // a copy: callers may push more params
  });

  test('alias prefixes every column', () => {
    const { sql } = cashflowOnly('t');
    expect(sql).toContain("t.type IN ('income', 'expense')");
    expect(sql).toContain("COALESCE(t.category, '')");
    expect(cashflowOnly().sql).not.toContain('t.');
  });

  describe('executed against SQLite', () => {
    let db;
    const all = (sql, params = []) => new Promise((resolve, reject) => {
      db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows)));
    });
    const exec = (sql) => new Promise((resolve, reject) => {
      db.exec(sql, (err) => (err ? reject(err) : resolve()));
    });

    beforeAll(async () => {
      db = new sqlite3.Database(':memory:');
      await exec(`
        CREATE TABLE transactions (id INTEGER PRIMARY KEY, account_id INTEGER, type TEXT, category TEXT, amount REAL);
        INSERT INTO transactions (id, account_id, type, category, amount) VALUES
          (1, 1, 'opening',  'Opening balance',   5000),
          (2, 1, 'income',   'Salary',            2690),
          (3, 1, 'expense',  'Groceries',        -120.5),
          (4, 1, 'transfer', 'Transfer',         -300),
          (5, 2, 'transfer', 'Transfer',          300),
          (6, 2, 'income',   'Начальный баланс', 1000),
          (7, 2, 'income',   'Opening Balance',   250),
          (8, 2, 'income',   'Початковий баланс', 75),
          (9, 2, 'expense',  NULL,               -9.99),
          (10, 2, 'expense', 'Rent',            -1850);
      `);
    });

    afterAll(() => new Promise((resolve) => db.close(() => resolve())));

    test('only real income/expense rows survive; opening, transfer and legacy opening rows are excluded', async () => {
      const f = cashflowOnly();
      const rows = await all(`SELECT id FROM transactions WHERE 1 = 1${f.sql} ORDER BY id`, f.params);
      expect(rows.map((r) => r.id)).toEqual([2, 3, 9, 10]);
    });

    test('NULL category is kept (COALESCE), so uncategorised expenses still count', async () => {
      const f = cashflowOnly();
      const rows = await all(`SELECT id FROM transactions WHERE category IS NULL${f.sql}`, f.params);
      expect(rows.map((r) => r.id)).toEqual([9]);
    });

    test('aggregates: cash-flow total excludes 5000 opening + 1325 legacy opening; account balance still includes them', async () => {
      const f = cashflowOnly('t');
      const [{ net }] = await all(`SELECT ROUND(SUM(t.amount), 2) AS net FROM transactions t WHERE 1 = 1${f.sql}`, f.params);
      expect(net).toBe(709.51); // 2690 - 120.5 - 9.99 - 1850
      const [{ income }] = await all(
        `SELECT SUM(t.amount) AS income FROM transactions t WHERE t.type = 'income'${f.sql}`, f.params,
      );
      expect(income).toBe(2690);
      const [{ bal }] = await all('SELECT SUM(amount) AS bal FROM transactions WHERE account_id = 1');
      expect(bal).toBe(5000 + 2690 - 120.5 - 300);
    });

    test('works with extra params appended after the fragment', async () => {
      const f = cashflowOnly('t');
      const rows = await all(
        `SELECT t.id FROM transactions t WHERE t.account_id = ?${f.sql} AND t.amount < ? ORDER BY t.id`,
        [2, ...f.params, 0],
      );
      expect(rows.map((r) => r.id)).toEqual([9, 10]);
    });
  });
});

describe('lib/activityRules eventFor: generic <area>_<verb> naming', () => {
  test.each([
    ['POST', '/api/budgets', 'budget_created'],
    ['PUT', '/api/goals/5', 'goal_updated'],
    ['PATCH', '/api/goals/5', 'goal_updated'],
    ['DELETE', '/api/debts/7', 'debt_deleted'],
    ['POST', '/api/recurring-rules', 'recurring_rule_created'], // non-alnum -> "_", trailing s dropped
    ['PUT', '/api/settings', 'setting_updated'],
    ['POST', '/api/subscriptions/3/pause', 'subscription_created'], // area = 1st segment after /api
  ])('%s %s -> %s', (method, p, expected) => {
    expect(eventFor(method, p, true)).toBe(expected);
  });

  test('every generic name passes isActivityEvent (the browser may report it)', () => {
    for (const [m, p] of [['POST', '/api/budgets'], ['DELETE', '/api/debts/1'], ['PATCH', '/api/recurring-rules/2']]) {
      expect(isActivityEvent(eventFor(m, p, true))).toBe(true);
    }
  });

  test('failed write -> null for generic and string rules', () => {
    expect(eventFor('POST', '/api/budgets', false)).toBeNull();
    expect(eventFor('POST', '/api/transactions', false)).toBeNull();
    expect(eventFor('POST', '/api/transactions/transfer', false)).toBeNull();
    expect(eventFor('POST', '/api/onboarding/demo', false)).toBeNull();
  });

  test('function rules decide on failure themselves', () => {
    expect(eventFor('POST', '/api/transactions/import', true)).toBe('import_done');
    expect(eventFor('POST', '/api/transactions/import', false)).toBe('import_failed');
    expect(eventFor('POST', '/api/bank-api/import/preview', true)).toBe('import_preview');
    expect(eventFor('POST', '/api/bank-api/import/commit', false)).toBe('import_failed');
  });

  test('reads and unknown methods are never events', () => {
    for (const m of ['GET', 'HEAD', 'OPTIONS', 'TRACE', 'post']) {
      expect(eventFor(m, '/api/budgets', true)).toBeNull();
      expect(eventFor(m, '/api/transactions/import', false)).toBeNull();
    }
  });

  test('a rule only matches its own method; otherwise the generic name applies', () => {
    expect(eventFor('POST', '/api/onboarding/demo', true)).toBe('demo_loaded');
    expect(eventFor('DELETE', '/api/onboarding/demo', true)).toBe('demo_removed');
    expect(eventFor('PUT', '/api/onboarding/demo', true)).toBe('onboarding_updated');
    expect(eventFor('DELETE', '/api/transactions/12', true)).toBe('transaction_deleted');
  });

  test('wildcard null rules silence whole areas for every write method', () => {
    for (const m of ['POST', 'PUT', 'DELETE']) {
      expect(eventFor(m, '/api/feedback', true)).toBeNull();
      expect(eventFor(m, '/api/feedback/5', true)).toBeNull();
      expect(eventFor(m, '/api/statements/9', true)).toBeNull();
    }
    expect(eventFor('POST', '/api/invoices/preview', true)).toBeNull();
  });

  test('prefix rules: ai, receipts and bank connect', () => {
    expect(eventFor('POST', '/api/ai/chat', true)).toBe('ai_used');
    expect(eventFor('POST', '/api/receipts/scan', true)).toBe('receipt_scanned');
    expect(eventFor('POST', '/api/bank-api/connect/plaid', true)).toBe('bank_connect');
    expect(eventFor('POST', '/api/invoices/12/status', true)).toBe('invoice_status_changed');
    expect(eventFor('POST', '/api/invoices/12/duplicate', true)).toBe('invoice_duplicated');
    expect(eventFor('POST', '/api/invoices/profiles/4/share', true)).toBe('invoice_template_shared');
  });

  test('paths without an area yield nothing', () => {
    expect(eventFor('POST', '/api', true)).toBeNull();
    expect(eventFor('POST', '/api/', true)).toBeNull();
    expect(eventFor('POST', '', true)).toBeNull();
  });
});

describe('lib/activityRules SKIP', () => {
  test.each([
    '/api/auth', '/api/auth/login', '/api/t', '/api/t/me', '/api/billing/webhook', '/api/billing/webhook/stripe',
    '/api/health', '/api/sync/run', '/api/engagement/ping', '/api/vault', '/api/vault/blob',
  ])('%s is skipped', (p) => {
    expect(SKIP.test(p)).toBe(true);
  });

  test.each([
    '/api/authors', '/api/tags', '/api/transactions', '/api/billing/checkout', '/api/sync/runner',
    '/api/vaults', '/api/healthcheck', '/auth/login', '/api/accounts/auth',
  ])('%s is not skipped (segment boundary respected)', (p) => {
    expect(SKIP.test(p)).toBe(false);
  });
});

describe('lib/activityRules RULES / isActivityEvent', () => {
  test('every rule is [RegExp, method, event] with a known method and anchored path', () => {
    expect(RULES.length).toBeGreaterThan(10);
    for (const [re, m, ev] of RULES) {
      expect(re).toBeInstanceOf(RegExp);
      expect(re.source.startsWith('^\\/api\\/')).toBe(true);
      expect(m === '*' || Object.prototype.hasOwnProperty.call(VERB, m)).toBe(true);
      expect(['string', 'function']).toContain(typeof ev);
    }
  });

  test('every literal rule event is accepted from the browser', () => {
    for (const [, , ev] of RULES) {
      if (typeof ev === 'string') expect(isActivityEvent(ev)).toBe(true);
    }
  });

  test('generic pattern: lower-case area, known verb suffix, bounded length', () => {
    expect(isActivityEvent('goal_created')).toBe(true);
    expect(isActivityEvent('recurring_rule_deleted')).toBe(true);
    expect(isActivityEvent('budget_action')).toBe(true);
    expect(isActivityEvent('Budget_created')).toBe(false);
    expect(isActivityEvent('x_created')).toBe(false); // area needs 2+ chars
    expect(isActivityEvent('budget_archived')).toBe(false);
    expect(isActivityEvent('budget_created; drop table users')).toBe(false);
    expect(isActivityEvent(`${'a'.repeat(31)}_created`)).toBe(true);
    expect(isActivityEvent(`${'a'.repeat(32)}_created`)).toBe(false);
  });

  test('server-only and junk names are rejected', () => {
    for (const n of ['email_sent', 'badge_earned', 'sign_up', '', null, undefined, 42]) {
      expect(isActivityEvent(n)).toBe(false);
    }
  });
});
