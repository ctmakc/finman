// test/ledger-export-helpers.test.js — Beancount name/amount helpers of services/ledgerExport.js
// (amountStr, assetAccount, categoryAccount; accountComponent's non-ASCII fallback).
// ledgerExport pulls db/database at require time, so point it at a throw-away SQLite file.
const path = require('path');
const os = require('os');
const fs = require('fs');
const crypto = require('crypto');

const dbFile = path.join(os.tmpdir(), `finman-ledger-helpers-${process.pid}-${crypto.randomBytes(4).toString('hex')}.db`);
process.env.DATABASE_PATH = dbFile;
delete process.env.DEFAULT_CURRENCY;

const { _internal: L } = require('../services/ledgerExport');

afterAll(async () => {
  try { await require('../db/database').closeDatabase(); } catch (_) { /* ignore */ }
  for (const f of [dbFile, `${dbFile}-wal`, `${dbFile}-shm`]) {
    try { fs.unlinkSync(f); } catch (_) { /* ignore */ }
  }
});

// A Beancount account name: Root:Component[:Component…], each component starts with A-Z or 0-9.
const BEAN_ACCOUNT = /^(Assets|Liabilities|Equity|Income|Expenses)(:[A-Z0-9][A-Za-z0-9-]*)+$/;

describe('amountStr', () => {
  test('always two decimals plus the currency', () => {
    expect(L.amountStr(12.5, 'UAH')).toBe('12.50 UAH');
    expect(L.amountStr(7, 'CAD')).toBe('7.00 CAD');
    expect(L.amountStr('7', 'CAD')).toBe('7.00 CAD');
    expect(L.amountStr(-800, 'EUR')).toBe('-800.00 EUR');
  });

  test('float drift and extra decimals are rounded away', () => {
    expect(L.amountStr(0.1 + 0.2, 'CAD')).toBe('0.30 CAD');
    expect(L.amountStr(1234567.891, 'EUR')).toBe('1234567.89 EUR');
    expect(L.amountStr(2.675, 'CAD')).toBe('2.68 CAD');
  });

  test('zero and negative zero print as 0.00 (no "-0.00" posting)', () => {
    expect(L.amountStr(0, 'CAD')).toBe('0.00 CAD');
    expect(L.amountStr(-0, 'CAD')).toBe('0.00 CAD');
  });

  test('non-numbers become 0.00 so the file stays parseable', () => {
    expect(L.amountStr('abc', 'CAD')).toBe('0.00 CAD');
    expect(L.amountStr(NaN, 'CAD')).toBe('0.00 CAD');
  });
});

describe('assetAccount', () => {
  test('uses the account name, sanitised into one component', () => {
    expect(L.assetAccount({ id: 1, name: 'RBC chequing' })).toBe('Assets:RBC-chequing');
    expect(L.assetAccount({ id: 1, name: '  Visa / Infinite (CAD)  ' })).toBe('Assets:Visa-Infinite-CAD');
  });

  test('falls back to the bank name, then to Account<id>', () => {
    expect(L.assetAccount({ id: 5, name: '', bank_name: 'td bank' })).toBe('Assets:Td-bank');
    expect(L.assetAccount({ id: 9 })).toBe('Assets:Account9');
    expect(L.assetAccount(null)).toBe('Assets:Account');
  });

  test('non-ASCII names keep distinct, stable, valid accounts', () => {
    const a = L.assetAccount({ id: 7, name: 'Чековый' });
    const b = L.assetAccount({ id: 7, name: 'Сбережения' });
    expect(a).toMatch(/^Assets:Account7-[0-9a-z]+$/);
    expect(b).toMatch(/^Assets:Account7-[0-9a-z]+$/);
    expect(a).not.toBe(b);
    expect(L.assetAccount({ id: 7, name: 'Чековый' })).toBe(a); // deterministic
  });

  test('every result is a valid Beancount account name', () => {
    for (const acc of [{ id: 1, name: 'ok' }, { id: 2, name: '__x__' }, { id: 3, name: '9 lives' }, { id: 4, name: '€' }, { id: 5, name: 'a.b.c' }]) {
      expect(L.assetAccount(acc)).toMatch(BEAN_ACCOUNT);
    }
  });
});

describe('categoryAccount', () => {
  test('opening balance goes to Equity, not Income/Expenses', () => {
    expect(L.categoryAccount('opening', 'Salary')).toBe('Equity:Opening-Balances');
  });

  test('income -> Income:<Cat>; expense and anything else -> Expenses:<Cat>', () => {
    expect(L.categoryAccount('income', 'salary')).toBe('Income:Salary');
    expect(L.categoryAccount('expense', 'Rent')).toBe('Expenses:Rent');
    expect(L.categoryAccount('transfer', 'Rent')).toBe('Expenses:Rent');
    expect(L.categoryAccount(undefined, 'Rent')).toBe('Expenses:Rent');
  });

  test('category text is sanitised; empty -> Uncategorized', () => {
    expect(L.categoryAccount('expense', 'food & drink')).toBe('Expenses:Food-drink');
    expect(L.categoryAccount('expense', null)).toBe('Expenses:Uncategorized');
    expect(L.categoryAccount('income', '   ')).toBe('Income:Uncategorized');
  });

  test('a non-ASCII category keeps its own leg', () => {
    const food = L.categoryAccount('expense', 'Еда');
    const rent = L.categoryAccount('expense', 'Аренда');
    expect(food).toMatch(/^Expenses:Uncategorized-[0-9a-z]+$/);
    expect(food).not.toBe(rent);
    expect(food).not.toBe('Expenses:Uncategorized');
    expect(food).toMatch(BEAN_ACCOUNT);
  });
});
