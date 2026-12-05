// test/csv-preset-detect.test.js — bank CSV header detection in csvImportService:
// detectPreset (header signatures, order between look-alike banks), autoMapping (generic
// headers in English / Ukrainian / Russian, debit-credit word columns, fee columns) and
// resolveMapping (names / indices -> column indices, currency from the amount header).
// Pure functions; the file-level preview flow is covered by bank-import*.test.js.
const csv = require('../services/csvImportService');

const headerCtx = (headers) => ({ hasHeader: true, headers, columnCount: headers.length, colStats: [], dataRows: [] });
const presetOf = (headers) => {
  const p = csv.detectPreset(headerCtx(headers));
  return p ? p.id : null;
};

describe('detectPreset by header', () => {
  test('RBC: Account Type / Transaction Date / Description 1 / CAD$', () => {
    expect(presetOf(['Account Type', 'Account Number', 'Transaction Date', 'Cheque Number', 'Description 1', 'Description 2', 'CAD$', 'USD$'])).toBe('rbc');
  });

  test('BMO needs the "First Bank Card" column; a lookalike without it is not BMO', () => {
    expect(presetOf(['First Bank Card', 'Transaction Type', 'Date Posted', 'Transaction Amount', 'Description'])).toBe('bmo');
    expect(presetOf(['Item #', 'Card Number', 'Transaction Type', 'Date Posted', 'Transaction Amount', 'Description'])).toBeNull();
  });

  test('Tangerine (Name + Memo) vs Wealthsimple (no Memo) vs EQ Bank (no Transaction column)', () => {
    expect(presetOf(['Date', 'Transaction', 'Name', 'Memo', 'Amount'])).toBe('tangerine');
    expect(presetOf(['date', 'transaction', 'description', 'amount', 'balance', 'currency'])).toBe('wealthsimple');
    expect(presetOf(['Date', 'Description', 'Amount', 'Balance'])).toBe('eqbank');
    // EQ Bank is a narrow export: a six-column file with the same words is generic.
    expect(presetOf(['Date', 'Description', 'Amount', 'Balance', 'Category', 'Notes'])).toBeNull();
  });

  test('Monobank in Ukrainian (Latin "i" and Cyrillic "і") and in English', () => {
    expect(presetOf(['Дата i час операції', 'Деталі операції', 'MCC', 'Сума в валюті картки (UAH)', 'Сума в валюті операції', 'Валюта', 'Курс', 'Сума комісій (UAH)', 'Сума кешбеку (UAH)', 'Залишок після операції'])).toBe('monobank');
    expect(presetOf(['Дата і час операції', 'Деталі операції', 'MCC', 'Сума в валюті картки (UAH)'])).toBe('monobank');
    expect(presetOf(['Date and time', 'Description', 'MCC', 'Card currency amount, (UAH)', 'Operation amount', 'Operation currency', 'Exchange rate', 'Commission, (UAH)', 'Cashback amount, (UAH)', 'Balance'])).toBe('monobank');
  });

  test('Revolut needs the full header set (State included)', () => {
    const full = ['Type', 'Product', 'Started Date', 'Completed Date', 'Description', 'Amount', 'Fee', 'Currency', 'State', 'Balance'];
    expect(presetOf(full)).toBe('revolut');
    expect(presetOf(full.filter((h) => h !== 'State'))).not.toBe('revolut');
  });

  test('Wise by the old "TransferWise ID" and the new "Wise ID" column', () => {
    expect(presetOf(['TransferWise ID', 'Date', 'Amount', 'Currency', 'Description', 'Payment Reference', 'Running Balance'])).toBe('wise');
    expect(presetOf(['Wise ID', 'Date', 'Amount', 'Currency', 'Description'])).toBe('wise');
  });

  test('a PrivatBank export has no preset (it goes through auto-mapping)', () => {
    expect(presetOf(['Дата', 'Категорія', 'Картка', 'Опис операції', 'Сума в валюті картки', 'Валюта картки', 'Сума в валюті транзакції', 'Валюта транзакції', 'Залишок на кінець періоду', 'Валюта залишку'])).toBeNull();
  });

  test('a headerless file without column statistics matches nothing instead of throwing', () => {
    expect(csv.detectPreset({ hasHeader: false, headers: [], columnCount: 5, colStats: [] })).toBeNull();
  });
});

describe('autoMapping (generic headers)', () => {
  test('Ukrainian headers: Дата / Опис / Сума / Валюта / Залишок / Категорія', () => {
    const m = csv.autoMapping(
      ['Дата операції', 'Опис операції', 'Сума', 'Валюта', 'Залишок', 'Категорія'],
      [['01.10.2026', 'АТБ-Маркет', '-845,30', 'UAH', '12 000,00', 'Продукти']],
      true
    );
    expect(m).toMatchObject({ date: 0, description: [1], amount: 2, currency: 3, balance: 4, category: 5, sign: 'signed' });
  });

  test('Russian headers with separate расход / приход columns', () => {
    const m = csv.autoMapping(
      ['Дата', 'Описание', 'Расход', 'Приход', 'Остаток'],
      [['01.10.2026', 'Пятёрочка', '845,30', '', '12 000,00'], ['02.10.2026', 'Зарплата', '', '50 000,00', '62 000,00']],
      true
    );
    expect(m).toMatchObject({ date: 0, description: [1], debit: 2, credit: 3, balance: 4 });
    expect(m.amount == null).toBe(true);
  });

  test('a plain "Amount" wins over "Fee Amount"', () => {
    const m = csv.autoMapping(['Date', 'Description', 'Fee Amount', 'Amount', 'Balance'], [['2026-10-01', 'x', '0.50', '-10.00', '100.00']], true);
    expect(m.amount).toBe(3);
    expect(m.balance).toBe(4);
  });

  test('a "Debit/Credit" column of words becomes the type column, not a money column', () => {
    const m = csv.autoMapping(
      ['Posted Date', 'Payee', 'Debit/Credit', 'Amount'],
      [['10/01/2026', 'LOBLAWS', 'Debit', '84.50'], ['10/02/2026', 'PAYROLL', 'Credit', '2450.00']],
      true
    );
    expect(m).toMatchObject({ date: 0, typeColumn: 2, amount: 3, debit: null, credit: null, description: [1] });
  });

  test('Withdrawals / Deposits money columns; Description preferred over Name', () => {
    const m = csv.autoMapping(
      ['Transaction Date', 'Name', 'Description', 'Withdrawals', 'Deposits', 'Balance'],
      [['2026-10-01', 'n', 'd', '10.00', '', '90.00'], ['2026-10-02', 'n', 'd', '', '20.00', '110.00']],
      true
    );
    expect(m).toMatchObject({ date: 0, description: [2], debit: 3, credit: 4, balance: 5 });
  });

  test('RBC-like "Description 1" + "Description 2" are both description columns', () => {
    const m = csv.autoMapping(['Date', 'Description 1', 'Description 2', 'Amount'], [['2026-10-01', 'PAYROLL', 'ACME', '2450.00']], true);
    expect(m.description).toEqual([1, 2]);
  });

  test('unknown header words fall back to content: the longest text column is the description', () => {
    const m = csv.autoMapping(['Buchung', 'Text', 'Wert'], [['2026-10-01', 'LOBLAWS #1012 TORONTO', '-5.00'], ['2026-10-02', 'TIM HORTONS', '-2.19']], true);
    expect(m).toMatchObject({ date: 0, amount: 2, description: [1] });
  });

  test('headerless: signed amount + running balance', () => {
    const m = csv.autoMapping([], [['2026-10-01', 'LOBLAWS #12', '-84.50', '915.50'], ['2026-10-02', 'PAYROLL DEPOSIT', '2450.00', '3365.50']], false);
    expect(m).toEqual({ date: 0, amount: 2, balance: 3, description: [1], sign: 'signed' });
  });

  test('headerless: money out / money in in alternating columns, then the balance', () => {
    const m = csv.autoMapping([], [['10/01/2026', 'RENT', '1200.00', '', '800.00'], ['10/02/2026', 'PAY', '', '2450.00', '3250.00']], false);
    expect(m).toEqual({ date: 0, debit: 2, credit: 3, balance: 4, description: [1], sign: 'signed' });
  });
});

describe('resolveMapping', () => {
  const RBC = ['Account Type', 'Account Number', 'Transaction Date', 'Cheque Number', 'Description 1', 'Description 2', 'CAD$', 'USD$'];

  test('header names -> indices; description keeps every column that exists', () => {
    const r = csv.resolveMapping({ date: 'Transaction Date', description: ['Description 1', 'Description 2', 'Missing'], amount: 'CAD$', amountAlt: 'USD$' }, RBC, RBC.length);
    expect(r).toEqual({ date: 2, description: [4, 5], amount: 6, amountAlt: 7, sign: 'signed' });
  });

  test('numeric indices pass through; an index past the last column is null', () => {
    const r = csv.resolveMapping({ date: 0, description: 1, debit: 2, credit: 3, balance: 9 }, [], 5);
    expect(r).toEqual({ date: 0, description: [1], debit: 2, credit: 3, balance: null, sign: 'signed' });
  });

  test('for scalar roles an array means "first that exists"', () => {
    const r = csv.resolveMapping({ date: ['Completed Date', 'Started Date'], amount: 'Amount' }, ['Started Date', 'Amount'], 2);
    expect(r.date).toBe(0);
    const both = csv.resolveMapping({ date: ['Completed Date', 'Started Date'] }, ['Started Date', 'Completed Date'], 2);
    expect(both.date).toBe(1);
  });

  test('exact (case / space-insensitive) header beats a partial match', () => {
    const r = csv.resolveMapping({ date: '  DATE  ', amount: 'amount' }, ['date posted', 'Transaction Amount', 'Amount'], 3);
    expect(r.amount).toBe(2);
    expect(r.date).toBe(0); // partial "date posted" when no exact one
  });

  test('Monobank: the currency is read from the amount header "(UAH)"', () => {
    const preset = csv.PRESETS.monobank;
    const headers = ['Дата i час операції', 'Деталі операції', 'MCC', 'Сума в валюті картки (UAH)', 'Сума в валюті операції', 'Валюта'];
    const r = csv.resolveMapping(preset.mapping, headers, headers.length);
    expect(r).toMatchObject({ date: 0, description: [1], mcc: 2, amount: 3, fixedCurrency: 'UAH' });
    const usd = csv.resolveMapping(preset.mapping, ['Date and time', 'Description', 'MCC', 'Card currency amount, (USD)'], 4);
    expect(usd).toMatchObject({ date: 0, amount: 3, fixedCurrency: 'USD' });
  });

  test('fixedCurrency and sign from the mapping are carried; missing columns resolve to null', () => {
    expect(csv.resolveMapping({ date: 'date', amount: 'amount', fixedCurrency: 'EUR', sign: 'debit-positive' }, ['Date', 'Amount (EUR)'], 2))
      .toEqual({ date: 0, amount: 1, fixedCurrency: 'EUR', sign: 'debit-positive' });
    expect(csv.resolveMapping({ date: 'Date', amount: 'Nope', description: 'Nope' }, ['Date'], 1))
      .toEqual({ date: 0, amount: null, description: null, sign: 'signed' });
  });
});
