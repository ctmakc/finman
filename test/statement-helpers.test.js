// test/statement-helpers.test.js — the pure parts of the Statement Agent:
//   look.js    normalizeLook / align / markUnsure  (second look at photo amounts)
//   agent.js   detectKind / parseJson / normalizeRows
//   plan.js    plan30 / payee                      (30-day estimate from proven rows)
//   pdfText.js linesOf / amountsOnPage             (text layer -> lines, grounding set)
// No model is called and no PDF worker is spawned.
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-fixed';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-session-secret-fixed';

const look = require('../services/statement/look');
const agent = require('../services/statement/agent');
const { plan30, payee } = require('../services/statement/plan');
const { linesOf, amountsOnPage } = require('../services/statement/pdfText');
const { toCents } = require('../services/statement/proof');

describe('look.normalizeLook', () => {
  test('keeps readable amounts in printed order as cents; drops hidden, missing and garbage', () => {
    const out = look.normalizeLook({
      rows: [
        { description: 'PAYROLL', page: 1, amount_text: '1,234.56', legible: 'clear' },
        { description: 'RENT', page: 1, amount_text: null, legible: 'hidden' },
        { description: 'GROCERY', page: 1, amount_text: '(84.50)', legible: 'partial' },
        { description: 'COVERED', page: 1, amount_text: '12.30', legible: 'hidden' }, // a sticker over it
        { description: 'SMUDGE', page: 2, amount_text: 'abc', legible: 'clear' },
        { description: 'ODD', page: 2, amount_text: '5.00', legible: 'maybe' }, // unknown label -> partial
        null,
      ],
    });
    expect(out).toEqual([
      { cents: 123456, legible: 'clear' },
      { cents: -8450, legible: 'partial' },
      { cents: 500, legible: 'partial' },
    ]);
  });

  test('a broken answer is null; an answer with only hidden amounts is an empty list', () => {
    expect(look.normalizeLook(null)).toBeNull();
    expect(look.normalizeLook({})).toBeNull();
    expect(look.normalizeLook({ rows: [] })).toBeNull();
    expect(look.normalizeLook({ rows: 'nope' })).toBeNull();
    expect(look.normalizeLook({ rows: [{ amount_text: null, legible: 'hidden' }] })).toEqual([]);
  });
});

describe('look.align / markUnsure', () => {
  test('align matches amounts by absolute value in order; a covered amount does not shift the rest', () => {
    const rows = [{ cents: -8450 }, { cents: -120000 }, { cents: 265000 }, { cents: -5600 }];
    const seen = [{ cents: 8450 }, { cents: 265000 }, { cents: 5600 }]; // RENT was covered
    expect(look.align(rows, seen)).toEqual([0, -1, 1, 2]);
  });

  test('align ignores rows without an amount and refuses huge inputs', () => {
    expect(look.align([{ cents: null }, { cents: 100 }], [{ cents: 100 }])).toEqual([-1, 0]);
    const big = Array.from({ length: 2001 }, () => ({ cents: 1 }));
    expect(look.align(big, big)).toBeNull();
  });

  test('markUnsure labels not_seen / partial in place and skips derived and unclear rows', () => {
    const rows = [
      { cents: -8450 },
      { cents: -120000, derived: true }, // worked out from balances: has its own label
      { cents: 265000 },
      { cents: -5600 },
      { cents: null, unclear: true },
      { cents: 999, unsure: 'stale' }, // a previous label is replaced
    ];
    const seen = [{ cents: 8450, legible: 'clear' }, { cents: 265000, legible: 'partial' }, { cents: 5600, legible: 'clear' }];
    expect(look.markUnsure(rows, seen)).toEqual([2, 5]);
    expect(rows.map((r) => r.unsure)).toEqual([undefined, undefined, 'partial', undefined, undefined, 'not_seen']);
  });

  test('markUnsure returns null when the readings cannot be compared', () => {
    const big = Array.from({ length: 2001 }, () => ({ cents: 1 }));
    expect(look.markUnsure(big, big)).toBeNull();
  });
});

describe('agent.detectKind', () => {
  test('by magic bytes: PDF, JPEG, PNG, WEBP (whatever the declared mime)', () => {
    expect(agent.detectKind(Buffer.from('%PDF-1.7\n'), 'application/octet-stream')).toEqual({ kind: 'pdf', mime: 'application/pdf' });
    expect(agent.detectKind(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]), 'application/pdf')).toEqual({ kind: 'image', mime: 'image/jpeg' });
    expect(agent.detectKind(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toEqual({ kind: 'image', mime: 'image/png' });
    const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x24, 0, 0, 0]), Buffer.from('WEBPVP8 ')]);
    expect(agent.detectKind(webp)).toEqual({ kind: 'image', mime: 'image/webp' });
  });

  test('unknown bytes fall back to an image mime the browser declared', () => {
    expect(agent.detectKind(Buffer.from('????????'), 'image/png')).toEqual({ kind: 'image', mime: 'image/png' });
  });

  test('a CSV or a RIFF that is not WEBP is refused with STATEMENT_TYPE (400), naming the file', () => {
    let err;
    try { agent.detectKind(Buffer.from('Date,Amount\n2026-10-01,5'), 'text/csv', 'statement.csv'); } catch (e) { err = e; }
    expect(err).toBeInstanceOf(agent.StatementError);
    expect(err.code).toBe('STATEMENT_TYPE');
    expect(err.status).toBe(400);
    expect(err.message).toContain('"statement.csv" is not one');
    const wav = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0, 0, 0, 0]), Buffer.from('WAVEfmt ')]);
    expect(() => agent.detectKind(wav, 'audio/wav')).toThrow(/Upload a PDF, JPG, PNG or WEBP statement$/);
  });
});

describe('agent.parseJson', () => {
  test('strips ```json fences and prose around the object', () => {
    expect(agent.parseJson('```json\n{"rows":[{"amount":"-84.50"}]}\n```')).toEqual({ rows: [{ amount: '-84.50' }] });
    expect(agent.parseJson('Here is the statement: {"a":{"b":2}} — done')).toEqual({ a: { b: 2 } });
  });

  test('no object or broken JSON is null', () => {
    for (const t of ['no json here', '{broken', '}{', '', null, undefined]) expect(agent.parseJson(t)).toBeNull();
  });
});

describe('agent.normalizeRows', () => {
  test('amounts and balances become cents; descriptions are squashed; pages default', () => {
    const rows = agent.normalizeRows([
      { date: '2026-10-02', description: '  GROCERY\n MART   #12 ', amount: '-84.50', balance: '915.50', page: 2 },
      { date: '2026-10-05', description: 'RENT', amount: '(1,200.00)', balance: '-284.50' },
      { date: '2026-10-07', description: 'REFUND', amount: '12.30 CR', page: '3' },
      { date: '2026-10-09', description: 'FEE', amount: '1.234,50', balance: '', page: 0 },
    ], 4);
    expect(rows.map(({ cents, balance_cents, page, unclear, description }) => ({ cents, balance_cents, page, unclear, description }))).toEqual([
      { cents: -8450, balance_cents: 91550, page: 2, unclear: false, description: 'GROCERY MART #12' },
      { cents: -120000, balance_cents: -28450, page: 4, unclear: false, description: 'RENT' },
      { cents: 1230, balance_cents: null, page: 3, unclear: false, description: 'REFUND' },
      { cents: 123450, balance_cents: null, page: 4, unclear: false, description: 'FEE' },
    ]);
    expect(rows[0].date).toBe('2026-10-02');
    expect(rows[0].date_raw).toBeUndefined();
  });

  test('a non-calendar or non-ISO date is kept raw; a missing amount is unclear', () => {
    const [feb30, slash, empty] = agent.normalizeRows([
      { date: '2026-02-30', description: '', amount: null },
      { date: '02/10/2026', description: 'X', amount: '5' },
      null,
    ]);
    expect(feb30).toMatchObject({ date: null, date_raw: '2026-02-30', description: 'Transaction', cents: null, unclear: true, page: 1 });
    expect(slash).toMatchObject({ date: null, date_raw: '02/10/2026', cents: 500, unclear: false });
    expect(empty).toMatchObject({ date: null, date_raw: null, cents: null, unclear: true });
  });

  test('the model saying unclear wins even with an amount; at most 2000 rows; non-arrays are empty', () => {
    expect(agent.normalizeRows([{ date: '2026-10-01', amount: '5.00', unclear: true }])[0].unclear).toBe(true);
    expect(agent.normalizeRows(Array.from({ length: 2500 }, () => ({ amount: '1' })))).toHaveLength(2000);
    expect(agent.normalizeRows('rows')).toEqual([]);
    expect(agent.normalizeRows(undefined)).toEqual([]);
  });
});

describe('plan.payee', () => {
  test('drops store numbers, phone numbers and punctuation; keeps the first three words', () => {
    expect(payee('NETFLIX.COM 866-579-7172')).toBe('netflix com');
    expect(payee('Tim Hortons #1234 Ottawa ON')).toBe('tim hortons ottawa');
    expect(payee('POS PURCHASE 04/10 LOBLAWS #1012')).toBe('pos purchase loblaws');
    expect(payee('E-TRANSFER *1234567 John')).toBe('e transfer john');
    expect(payee("McDonald's 4021")).toBe("mcdonald's");
    expect(payee(null)).toBe('');
  });
});

describe('plan.plan30', () => {
  const ROWS = [
    { date: '2026-10-01', description: 'RENT E-TRANSFER', cents: -150000, category: 'Housing' },
    { date: '2026-10-02', description: 'PAYROLL DEPOSIT', cents: 250000 },
    { date: '2026-10-05', description: 'GOODLIFE FITNESS 1234', cents: -4999, category: 'Health' },
    { date: '2026-10-07', description: 'LOBLAWS #1012', cents: -8450, category: 'Groceries' },
    { date: '2026-10-14', description: 'LOBLAWS #1012', cents: -8450, category: 'Groceries' },
    { date: '2026-10-16', description: 'PAYROLL DEPOSIT', cents: 250000 },
    { date: '2026-10-20', description: 'BOOK STORE 55', cents: -3000 },
    { date: '2026-10-25', description: 'BOOK STORE 55', cents: -3050 },
    { date: '2026-10-30', description: 'UNREADABLE', cents: null },
  ];
  const META = { closing_cents: 400000, period_start: '2026-10-01', period_end: '2026-10-30', statement_type: 'bank', currency: 'CAD' };

  test('a 30-day bank statement: totals, bills (bill words or a steady repeat), top categories', () => {
    const p = plan30(ROWS, META);
    expect(p).toMatchObject({
      estimate: true,
      basis_days: 30,
      currency: 'CAD',
      income_30d_cents: 500000,
      spending_30d_cents: 177949,
      net_30d_cents: 322051,
      bills_30d_cents: 161049,
      start_balance_cents: 400000,
      projected_balance_cents: 722051,
      flexible_per_day_cents: Math.floor((500000 - 161049) / 30),
    });
    // Rent and gym by their words; the book store twice for about the same amount;
    // Loblaws twice for the same amount is groceries, not a bill.
    expect(p.bills).toEqual([
      { payee: 'RENT E-TRANSFER', times: 1, cents_30d: 150000 },
      { payee: 'BOOK STORE 55', times: 2, cents_30d: 6050 },
      { payee: 'GOODLIFE FITNESS 1234', times: 1, cents_30d: 4999 },
    ]);
    expect(p.top_categories).toEqual([
      { category: 'Housing', cents_30d: 150000, share: 84 },
      { category: 'Groceries', cents_30d: 16900, share: 9 },
      { category: 'Other', cents_30d: 6050, share: 3 },
      { category: 'Health', cents_30d: 4999, share: 3 },
    ]);
  });

  test('a card statement gets no balance projection', () => {
    const p = plan30(ROWS, { ...META, statement_type: 'card' });
    expect(p.start_balance_cents).toBeUndefined();
    expect(p.projected_balance_cents).toBeUndefined();
    expect(p.flexible_per_day_cents).toBeUndefined();
    expect(p.income_30d_cents).toBe(500000);
  });

  test('a 60-day span halves to 30 days; under 7 days counts as 30; dates come from rows without a period', () => {
    const two = plan30([{ date: '2026-09-01', description: 'X', cents: -6000 }, { date: '2026-10-30', description: 'Y', cents: 12000 }], {});
    expect(two).toMatchObject({ basis_days: 60, income_30d_cents: 6000, spending_30d_cents: 3000, net_30d_cents: 3000, currency: null });
    const short = plan30([{ date: '2026-10-01', description: 'X', cents: -6000 }, { date: '2026-10-03', description: 'Y', cents: 12000 }], {});
    expect(short.basis_days).toBe(30);
    expect(short.spending_30d_cents).toBe(6000);
  });

  test('spending never goes below zero per day when bills exceed income', () => {
    const p = plan30([{ date: '2026-10-01', description: 'RENT', cents: -200000 }, { date: '2026-10-15', description: 'PAY', cents: 100000 }], META);
    expect(p.flexible_per_day_cents).toBe(0);
    expect(p.projected_balance_cents).toBe(400000 - 100000);
  });

  // Bug: services/statement/plan.js:10 — payee() keeps only [a-z&' ], so every Cyrillic
  // description (Ukrainian / Russian statements) becomes the same empty payee "". Two
  // different shops with a similar amount then pass the "same payee twice" test and are
  // reported as one repeating bill named after the first shop.
  test('different Cyrillic payees stay apart; an empty payee is not "the same payee"', () => {
    expect(payee('АТБ-Маркет 1234')).not.toBe(payee('Сільпо'));
    expect(payee('Сільпо #0042 Київ')).toBe('сільпо київ');
    expect(plan30([{ date: '2026-10-01', description: '#1234', cents: -10000 }, { date: '2026-10-15', description: '5678-90', cents: -10000 }],
      { period_start: '2026-10-01', period_end: '2026-10-30' }).bills).toEqual([]);
    const p = plan30(
      [
        { date: '2026-10-01', description: 'АТБ-Маркет', cents: -10000 },
        { date: '2026-10-15', description: 'Сільпо', cents: -10050 },
      ],
      { period_start: '2026-10-01', period_end: '2026-10-30' }
    );
    expect(p.bills).toEqual([]);
  });
});

describe('pdfText.linesOf', () => {
  const item = (str, x, y, width, h = 10) => ({ str, transform: [h, 0, 0, h, x, y], width });

  test('one baseline per line, top to bottom; columns keep their position; blank items dropped', () => {
    const lines = linesOf([
      item('Date', 50, 700, 20),
      item('Description', 100, 700, 55),
      item('Amount', 300, 700, 30),
      item('-84.50', 300, 681, 30), // 1pt lower baseline: same line
      item('GROCERY MART', 100, 680, 60),
      item('2026-10-02', 50, 680, 50),
      item('   ', 10, 600, 5),
      item('Page 1', 50, 100, 30),
    ]);
    expect(lines).toHaveLength(3);
    expect(lines[0].startsWith('Date')).toBe(true);
    expect(lines[1]).toMatch(/^2026-10-02 GROCERY MART\s+-84\.50$/);
    expect(lines[2]).toBe('Page 1');
    // "-84.50" stands under "Amount" like `pdftotext -layout`.
    expect(lines[1].indexOf('-84.50')).toBe(lines[0].indexOf('Amount'));
  });

  test('no items, or only blank ones, give no lines', () => {
    expect(linesOf([])).toEqual([]);
    expect(linesOf([{ str: '  ' }, { str: null }, null])).toEqual([]);
  });
});

describe('pdfText.amountsOnPage', () => {
  test('every printed amount is in the set as absolute cents (parentheses, minus, $, thousands)', () => {
    const set = amountsOnPage(
      'Opening balance $1,000.00\n2026-10-02 GROCERY MART (84.50) 915.50\nRENT 1 200,00 −284.50\nPAYROLL 2,650.00 2,365.50',
      toCents
    );
    for (const c of [100000, 8450, 91550, 120000, 28450, 265000, 236550]) expect(set.has(c)).toBe(true);
    expect(set.has(-8450)).toBe(false);
    expect(set.has(99999)).toBe(false);
  });

  test('an empty page has no amounts', () => {
    expect(amountsOnPage('', toCents).size).toBe(0);
    expect(amountsOnPage(null, toCents).size).toBe(0);
  });
});
