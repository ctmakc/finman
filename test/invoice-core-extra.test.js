// test/invoice-core-extra.test.js — pure invoice helpers not covered by test/invoices.test.js:
// numbering tokens, amount in words, dates, quantities, PayPal.me names, pay amounts, placeholders.
const core = require('../services/invoice/core');

describe('renderNumber', () => {
  test('INNOVA style {DD}-{MM}-{YY}-{N} takes the issue date and the free counter', () => {
    expect(core.renderNumber('{DD}-{MM}-{YY}-{N}', '2026-11-13', { n: 2 })).toBe('13-11-26-2');
    expect(core.renderNumber('{DD}-{MM}-{YY}-{N}', '2026-11-13')).toBe('13-11-26-1');
  });

  test('{YYYY} is not eaten by {YY}; {SEQn} pads the running counter', () => {
    expect(core.renderNumber('INV-{YYYY}-{SEQ4}', '2026-01-05', { seq: 42 })).toBe('INV-2026-0042');
    expect(core.renderNumber('{YY}{MM}/{SEQ3}', '2026-01-05', { seq: 7 })).toBe('2601/007');
    // padding never truncates a counter wider than the width
    expect(core.renderNumber('{SEQ3}', '2026-01-05', { seq: 12345 })).toBe('12345');
    // every occurrence is replaced
    expect(core.renderNumber('{SEQ3}/{SEQ}', '2026-01-05', { seq: 7 })).toBe('007/7');
  });

  test('empty format falls back to {SEQ}; text without tokens passes through', () => {
    expect(core.renderNumber(null, '2026-01-05', { seq: 9 })).toBe('9');
    expect(core.renderNumber('', '2026-01-05', { seq: 3 })).toBe('3');
    expect(core.renderNumber('FIXED', '2026-01-05', { seq: 3 })).toBe('FIXED');
  });

  test('an invalid issue date uses today instead of throwing', () => {
    const out = core.renderNumber('{YYYY}-{MM}-{DD}', '2026-02-30');
    expect(out).toBe(core.today());
  });
});

describe('numberToWords', () => {
  test.each([
    [0, 'zero'],
    [7, 'seven'],
    [13, 'thirteen'],
    [20, 'twenty'],
    [42, 'forty-two'],
    [100, 'one hundred'],
    [110, 'one hundred ten'],
    [999, 'nine hundred ninety-nine'],
    [1001, 'one thousand one'],
    [1695, 'one thousand six hundred ninety-five'],
    [1000000, 'one million'],
    [2000000017, 'two billion seventeen'],
    [1e12 + 1, 'one trillion one'],
  ])('%p -> %p', (n, words) => {
    expect(core.numberToWords(n)).toBe(words);
  });

  test('drops the sign and the fraction (cents are spelled separately)', () => {
    expect(core.numberToWords(-45.9)).toBe('forty-five');
    expect(core.numberToWords(0.99)).toBe('zero');
  });
});

describe('fmtQty', () => {
  test('integers stay integers, fractions round to 3 places', () => {
    expect(core.fmtQty(3)).toBe('3');
    expect(core.fmtQty('2.5')).toBe('2.5');
    expect(core.fmtQty(1.23456)).toBe('1.235');
    expect(core.fmtQty(0.0005)).toBe('0.001');
    expect(core.fmtQty(-1.5)).toBe('-1.5');
  });

  test('non-numbers give an empty string', () => {
    expect(core.fmtQty('x')).toBe('');
    expect(core.fmtQty(undefined)).toBe('');
    expect(core.fmtQty(Infinity)).toBe('');
  });
});

describe('dates', () => {
  test('parseYmd accepts real calendar dates only', () => {
    expect(core.parseYmd('2024-02-29').toISOString()).toBe('2024-02-29T00:00:00.000Z');
    expect(core.parseYmd('2026-02-29')).toBeNull();
    expect(core.parseYmd('2026-04-31')).toBeNull();
    expect(core.parseYmd('2026-1-01')).toBeNull();
    expect(core.parseYmd('2026-01-01T00:00:00Z')).toBeNull();
    expect(core.parseYmd(null)).toBeNull();
    expect(core.parseYmd('')).toBeNull();
  });

  test('addDays crosses months, years and leap days', () => {
    expect(core.addDays('2026-11-13', 30)).toBe('2026-12-13');
    expect(core.addDays('2026-12-25', 10)).toBe('2027-01-04');
    expect(core.addDays('2024-02-28', 1)).toBe('2024-02-29');
    expect(core.addDays('2026-02-28', 1)).toBe('2026-03-01');
    expect(core.addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(core.addDays('2026-03-08', 0)).toBe('2026-03-08');
  });

  test('daysBetween is signed and whole, including across a DST change', () => {
    expect(core.daysBetween('2026-03-01', '2026-03-31')).toBe(30);
    expect(core.daysBetween('2026-03-31', '2026-03-01')).toBe(-30);
    expect(core.daysBetween('2026-03-07', '2026-03-09')).toBe(2); // DST weekend in Toronto
    expect(core.daysBetween('2026-01-01', '2027-01-01')).toBe(365);
    expect(core.daysBetween('2024-01-01', '2025-01-01')).toBe(366);
  });

  test('longDate / dayMonthYear / dmy formats', () => {
    expect(core.longDate('2026-11-13')).toBe('November 13, 2026');
    expect(core.longDate('2026-01-05')).toBe('January 5, 2026');
    expect(core.dayMonthYear('2026-11-13')).toBe('13 November 2026');
    expect(core.dayMonthYear('2026-01-05')).toBe('5 January 2026');
    expect(core.dmy('2026-11-13')).toBe('13.11.2026');
    expect(core.dmy('2026-01-05')).toBe('05.01.2026');
  });

  test('formatters return an empty string for an invalid date', () => {
    for (const bad of ['2026-02-30', 'tomorrow', '', null]) {
      expect(core.longDate(bad)).toBe('');
      expect(core.dayMonthYear(bad)).toBe('');
      expect(core.dmy(bad)).toBe('');
    }
  });
});

describe('paypalName', () => {
  test.each([
    ['jane', 'jane'],
    ['  @jane  ', 'jane'],
    ['paypal.me/jane', 'jane'],
    ['https://paypal.me/jane/', 'jane'],
    ['https://www.paypal.com/paypalme/jane', 'jane'],
    ['HTTPS://PayPal.Me/Jane.Doe', 'Jane.Doe'],
    ['jane_doe-1', 'jane_doe-1'],
  ])('%p -> %p', (input, name) => {
    expect(core.paypalName(input)).toBe(name);
  });

  test.each([
    ['jane doe'],
    ['https://evil.example/jane'],
    ['https://paypal.me/jane/50'], // a link with an amount is not a bare name
    [''],
    [null],
    ['a'.repeat(41)],
    ['<script>'],
    ['jane"onmouseover'],
  ])('%p -> null', (input) => {
    expect(core.paypalName(input)).toBeNull();
  });
});

describe('payAmount', () => {
  test('whole amounts without decimals, otherwise two decimals', () => {
    expect(core.payAmount(100)).toBe('1');
    expect(core.payAmount(169500)).toBe('1695');
    expect(core.payAmount(150)).toBe('1.50');
    expect(core.payAmount(169505)).toBe('1695.05');
    expect(core.payAmount(5)).toBe('0.05');
    expect(core.payAmount(0)).toBe('0');
  });
});

describe('fill', () => {
  test('replaces known placeholders, keeps unknown and null ones as written', () => {
    expect(core.fill('Invoice {number} for {client} {x}', { number: 'A-1', client: null }))
      .toBe('Invoice A-1 for {client} {x}');
  });

  test('zero and empty string are real values', () => {
    expect(core.fill('{a}|{b}', { a: 0, b: '' })).toBe('0|');
  });

  test('values are inserted literally ($-patterns are not expanded)', () => {
    expect(core.fill('Pay {amount}', { amount: "$& $1 $'" })).toBe("Pay $& $1 $'");
  });

  test('null text gives an empty string; non-word braces are left alone', () => {
    expect(core.fill(null, {})).toBe('');
    expect(core.fill('{a-b} { a }', { 'a-b': 1, a: 2 })).toBe('{a-b} { a }');
  });
});
