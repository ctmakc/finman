// test/family-core.test.js — the sums of a family (public/js/lib/family-core.js).
'use strict';
const F = require('../public/js/lib/family-core');
const d = (user_id, doc) => ({ user_id, doc });

test('a split never loses a cent', () => {
  expect(F.shares(10000, [7, 3, 5])).toEqual({ 3: 3334, 5: 3333, 7: 3333 });
  for (const c of [1, 2, 99, 1001]) for (const n of [1, 2, 3, 4, 5]) {
    const ids = Array.from({ length: n }, (_, i) => i + 1);
    expect(Object.values(F.shares(c, ids)).reduce((a, b) => a + b, 0)).toBe(c);
  }
});

test('who owes whom, from two documents, with a payment back', () => {
  const docs = [
    d(1, { expenses: [{ cents: 9000, currency: 'CAD', split: [1, 2] }] }),
    d(2, { expenses: [{ cents: 3000, currency: 'CAD', split: [1, 2] }, { cents: 1000, currency: 'USD', split: [1] }], settlements: [{ to: 1, cents: 1000, currency: 'CAD' }] }),
  ];
  expect(F.transfers(docs)).toEqual([
    { from: 2, to: 1, cents: 2000, currency: 'CAD' },
    { from: 1, to: 2, cents: 1000, currency: 'USD' },
  ]);
  docs[1].doc.settlements.push({ to: 1, cents: 2000, currency: 'CAD' });
  expect(F.transfers(docs)).toEqual([{ from: 1, to: 2, cents: 1000, currency: 'USD' }]);
});

test('every balance sums to zero for any mix of three people', () => {
  const docs = [1, 2, 3].map((u) => d(u, { expenses: [{ cents: 1000 * u + 1, currency: 'CAD', split: [1, 2, 3] }, { cents: 777, currency: 'CAD', split: [((u % 3) + 1)] }] }));
  const net = F.balances(docs).CAD;
  expect(Object.values(net).reduce((a, b) => a + b, 0)).toBe(0);
  const after = { ...net };
  for (const t of F.transfers(docs)) { after[t.from] += t.cents; after[t.to] -= t.cents; }
  expect(Object.values(after).every((v) => v === 0)).toBe(true);
});

test('a shared budget counts both people, this month, its own currency, spending only', () => {
  const tx = (o) => ({ date: '2026-12-10', category: 'Groceries', currency: 'CAD', cents: -5000, ...o });
  const docs = [
    d(1, { budgets: [{ id: 'b', category: 'Groceries', currency: 'CAD', cents: 60000 }], tx: [tx(), tx({ date: '2026-11-30' }), tx({ cents: 2000 })] }),
    d(2, { tx: [tx({ cents: -2550, category: 'groceries' }), tx({ currency: 'USD' })] }),
  ];
  expect(F.budgets(docs, '2026-12')).toEqual([{ id: 'b', by: 1, category: 'Groceries', currency: 'CAD', cents: 60000, spent: 7550 }]);
});

test('only the chosen accounts are shared, without private fields', () => {
  const accounts = [{ id: 1, name: 'Joint', currency: 'CAD', balance: 10.1 }, { id: 2, name: 'Private', currency: 'CAD', balance: 99 }];
  const rows = [
    { id: 5, account_id: 1, date: '2026-12-01', amount: -4.35, description: 'Shop', category: 'Groceries', note: 'PRIVATE-NOTE' },
    { id: 6, account_id: 2, date: '2026-12-01', amount: -1, description: 'Gift' },
    { id: 7, account_id: 1, date: '2026-12-01', amount: -100, description: 'To savings', transfer_id: 'x' },
  ];
  const s = F.shareOf(accounts, rows, [1]);
  expect(s.accounts).toEqual([{ id: 1, name: 'Joint', currency: 'CAD', cents: 1010 }]);
  expect(s.tx.map((t) => t.id)).toEqual([5]);
  expect(JSON.stringify(s)).not.toMatch(/PRIVATE-NOTE|Gift|"Private"/);
  expect(F.shareOf(accounts, rows, []).accounts).toEqual([]);
});

test('somebody who paid back and left does not turn into a debt again', () => {
  const a = d(1, { expenses: [{ cents: 9000, currency: 'CAD', split: [1, 2] }], settlements: [{ to: 2, cents: 5000, currency: 'CAD' }] });
  const b = d(2, { name: 'Ben', accounts: [{ id: 1 }], tx: [{ id: 1 }], expenses: [{ cents: 10000, currency: 'CAD', split: [1, 2] }], settlements: [{ to: 1, cents: 4500, currency: 'CAD' }] });
  expect(F.transfers([a, b])).toEqual([]);
  const left = d(2, F.ledger([a, b], 2));
  expect(left.doc).toEqual({ v: 1, name: 'Ben', expenses: b.doc.expenses, settlements: b.doc.settlements });
  expect(F.transfers([a, left], [1, 2])).toEqual([]);
  // a deleted account leaves nothing: its part is dropped on both sides
  expect(F.transfers([a], [1])).toEqual([]);
});

test('what a former member still owes can be marked as returned by the one who got it', () => {
  const a = d(1, { expenses: [{ cents: 9000, currency: 'CAD', split: [1, 2] }] });
  const left = d(2, F.ledger([d(2, { name: 'Ben' })], 2));
  expect(F.transfers([a, left], [1, 2])).toEqual([{ from: 2, to: 1, cents: 4500, currency: 'CAD' }]);
  a.doc.settlements = [{ to: 2, cents: -4500, currency: 'CAD' }];
  expect(F.transfers([a, left], [1, 2])).toEqual([]);
});
