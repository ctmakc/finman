// test/currency-daily.test.js — one table of rates a day, no mix of sources.
'use strict';
const { makeApp } = require('./helpers/app');
const NBU = [{ cc: 'USD', rate: 45.1318 }, { cc: 'CAD', rate: 31.4234 }, { cc: 'EUR', rate: 48.3037 }, { cc: 'XAU', rate: 9 }, { cc: 'GBP', rate: 0 }];

describe('exchange rates', () => {
  let ctx; let Currency; let svc;
  beforeEach(async () => { ctx = await makeApp(); Currency = require('../models/currency'); svc = require('../services/currencyService'); svc._resetRefresh(); });
  afterEach(async () => { jest.restoreAllMocks(); await ctx.close(); });

  test('every pair follows the bank, though January fallbacks are stored', async () => {
    await svc.ensureRates(['CAD', 'EUR', 'UAH'], { live: false });
    expect(await Currency.saveNbuTable(NBU)).toBe(3);
    expect(await Currency.getRate('CAD', 'UAH')).toBeCloseTo(31.4234, 6);
    expect(await Currency.getRate('UAH', 'CAD')).toBeCloseTo(1 / 31.4234, 8);
    expect(await Currency.getRate('UAH', 'USD')).toBeCloseTo(1 / 45.1318, 8);
    expect(await Currency.getRate('EUR', 'CAD')).toBeCloseTo(48.3037 / 31.4234, 6);
    const usd = await Currency.getRatesForCurrency('USD'); // what the browser asks for
    expect(usd.UAH / usd.CAD).toBeCloseTo(31.4234, 4);
  });

  test('the table is fetched once a day, by one request, and a refusal is not hammered', async () => {
    const fetch = jest.spyOn(Currency, 'fetchRatesFromNBU').mockImplementation(async () => { await Currency.saveNbuTable(NBU); return { success: true }; });
    await Promise.all([svc.refreshDaily({ live: true }), svc.refreshDaily({ live: true })]);
    await svc.refreshDaily({ live: true });
    expect(fetch).toHaveBeenCalledTimes(1);
    fetch.mockImplementation(async () => ({ success: false }));
    const later = Date.now() + 3 * 864e5;
    await svc.refreshDaily({ live: true, now: later });
    await svc.refreshDaily({ live: true, now: later + 60000 });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(await Currency.getRate('CAD', 'UAH')).toBeCloseTo(31.4234, 6);
  });

  test('a slow bank does not hold the answer', async () => {
    jest.spyOn(Currency, 'fetchRatesFromNBU').mockImplementation(() => new Promise(() => {}));
    const t = Date.now();
    expect(await svc.refreshDaily({ live: true, waitMs: 50 })).toBe(false);
    expect(Date.now() - t).toBeLessThan(3000);
  });
});
