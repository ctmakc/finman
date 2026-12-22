// test/statement-target.test.js — which account a statement goes to by default (public/js/lib/statement-target.js).
'use strict';
const { pick } = require('../public/js/lib/statement-target');
const RBC = { id: 1, name: 'RBC Royal Bank', bank_name: 'RBC Royal Bank', currency: 'CAD' };
const TD = { id: 2, name: 'TD Canada Trust ••4321', bank_name: 'TD Canada Trust', currency: 'CAD' };
const MONO = { id: 3, name: 'Mono', bank_name: 'Monobank', currency: 'UAH' };
const PLAIN = { id: 4, name: 'Everyday', bank_name: null, currency: 'CAD' };
const st = (institution, extra) => ({ institution, currency: 'CAD', account_last4: null, ...extra });

test('a statement of another bank asks for a new account', () => {
  expect(pick(st('TD Canada Trust'), [RBC], 1, false)).toBe('__new');
  expect(pick(st('Bank of Montreal'), [RBC, TD], 1, false)).toBe('__new');
});
test('a statement of the same bank finds its account under any spelling', () => {
  expect(pick(st('Royal Bank of Canada'), [TD, RBC], 2, false)).toBe('1');
  expect(pick(st('The Toronto-Dominion Bank'), [RBC, TD], 1, false)).toBe('2');
});
test('two accounts in one bank are told apart by the last digits', () => {
  expect(pick(st('TD Canada Trust', { account_last4: '4321' }), [RBC, TD], 1, false)).toBe('2');
  expect(pick(st('TD Canada Trust', { account_last4: '9999' }), [RBC, TD], 1, false)).toBe('__new');
});
test('the choice of the person wins, except for another currency', () => {
  expect(pick(st('TD Canada Trust'), [RBC, TD], 1, true)).toBe('1');
  expect(pick(st('TD Canada Trust'), [RBC, TD], '__new', true)).toBe('__new');
  expect(pick(st('Monobank', { currency: 'UAH' }), [RBC, MONO], 1, true)).toBe('3');
});
test('no bank in the statement or in the account: as before', () => {
  expect(pick(st(null), [RBC, TD], 1, false)).toBe('1');
  expect(pick(st('TD Canada Trust'), [RBC, PLAIN], 1, false)).toBe('4');
  expect(pick(st('TD Canada Trust', { currency: 'USD' }), [RBC], 1, false)).toBe('__new');
});
