// test/money-rounding.test.js — lib/money beyond test/foundation.test.js:
// coercion of bad input, negatives, totals, and sign symmetry of round().
const money = require('../lib/money');

describe('lib/money round', () => {
  test('rounds half up for positive amounts, including float-representation edge cases', () => {
    expect(money.round(12.345)).toBe(12.35);
    expect(money.round(1.005)).toBe(1.01); // 1.005 is 1.00499999... in binary
    expect(money.round(0.125)).toBe(0.13);
    expect(money.round(2.675)).toBe(2.68);
    expect(money.round(19.994)).toBe(19.99);
  });

  test('numeric strings are parsed, non-finite / garbage -> 0', () => {
    expect(money.round('2.499')).toBe(2.5);
    expect(money.round('  10  ')).toBe(10);
    expect(money.round('abc')).toBe(0);
    expect(money.round(undefined)).toBe(0);
    expect(money.round(NaN)).toBe(0);
    expect(money.round(Infinity)).toBe(0);
    expect(money.round(-Infinity)).toBe(0);
    expect(money.round(null)).toBe(0);
  });

  test('negative amounts that are not on a half-cent boundary round normally', () => {
    expect(money.round(-12.344)).toBe(-12.34);
    expect(money.round(-12.346)).toBe(-12.35);
    expect(money.round(-0.004)).toBe(0); // not -0: Intl prints that as "-$0.00"
  });

  // BUG: round() adds +Number.EPSILON and uses Math.round, which rounds .5 toward
  // +Infinity. Positive half-cents round away from zero, negative ones toward zero,
  // so an expense (stored negative) of 12.345 becomes -12.34 while the same income
  // becomes +12.35. Expected: round(-x) === -round(x).
  test('round() is sign-symmetric on half-cents (expense rounds like income)', () => {
    expect(money.round(-12.345)).toBe(-12.35);
    expect(money.round(-1.005)).toBe(-1.01);
    expect(money.round(-0.125)).toBe(-0.13);
    for (const x of [12.345, 1.005, 0.125, 2.675]) {
      expect(money.round(-x)).toBe(-money.round(x));
    }
  });
});

describe('lib/money add / sub / mul / div / sum', () => {
  test('add accepts any number of args and treats null/undefined/"" as 0', () => {
    expect(money.add()).toBe(0);
    expect(money.add('1.1', null, undefined, '2.2')).toBe(3.3);
    expect(money.add(100, -30.25, -69.75)).toBe(0);
    expect(money.add(0.1, 0.1, 0.1)).toBe(0.3);
  });

  test('add of many small float amounts does not drift', () => {
    const tenCents = Array(1000).fill(0.1);
    expect(money.add(...tenCents)).toBe(100);
  });

  test('sub handles missing operands and negatives', () => {
    expect(money.sub(null, 5)).toBe(-5);
    expect(money.sub(5)).toBe(5);
    expect(money.sub(-10.1, -0.2)).toBe(-9.9);
    expect(money.sub(1.15, 0.05)).toBe(1.1);
  });

  test('mul rounds the product to cents', () => {
    expect(money.mul(19.99, 3)).toBe(59.97);
    expect(money.mul(100, 0.13)).toBe(13); // 13.000000000000002 in raw float
    expect(money.mul(2.5, null)).toBe(0);
    expect(money.mul(-4.2, 3)).toBe(-12.6);
  });

  test('div: zero, non-numeric or missing divisor -> 0; otherwise rounded quotient', () => {
    expect(money.div(10, 0)).toBe(0);
    expect(money.div(10, 'abc')).toBe(0);
    expect(money.div(10)).toBe(0);
    expect(money.div(-10, 3)).toBe(-3.33);
    expect(money.div(100, '4')).toBe(25);
    expect(money.div(null, 4)).toBe(0);
  });

  test('sum: non-arrays -> 0, holes and strings are coerced', () => {
    expect(money.sum(null)).toBe(0);
    expect(money.sum({ length: 2, 0: 1, 1: 2 })).toBe(0);
    expect(money.sum([])).toBe(0);
    expect(money.sum([1, null, '2.5', undefined])).toBe(3.5);
    expect(money.sum([2690, -1850, -85, -20.99, -11.99])).toBe(722.02);
  });
});
