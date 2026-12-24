/** @jest-environment node */
// The AI CFO chat finds purchases older than the 15 rows of its summary (debt D6).
const { search, parse } = require('../lib/chatSearch');
const { makeApp } = require('./helpers/app');

jest.mock('../lib/ai/provider', () => ({
  isConfigured: () => true,
  chat: jest.fn(async () => ({ text: 'ok' })),
}));
jest.setTimeout(60000);

const row = (date, amount, description, extra = {}) => ({ date, type: 'expense', amount: -amount, currency: 'CAD', description, category: 'Shopping', ...extra });

test('words, amounts and months of the question find the rows', () => {
  const rows = [row('2026-11-03', 4.5, 'Coffee'), row('2026-03-14', 899.99, 'Sony headphones'), row('2026-03-02', 40, 'Fuel'), row('2025-07-01', 1200, 'Телевизор LG')];
  expect(search('When did I buy the headphones?', rows).rows.map((r) => r.date)).toEqual(['2026-03-14']);
  expect(search('Сколько стоил телевизора?', rows).rows).toHaveLength(1);
  expect(search('what was the 899.99 payment', rows).rows[0].description).toBe('Sony headphones');
  expect(search('how much did I spend in March', rows)).toMatchObject({ count: 2, totals: { 'expense CAD': 939.99 } });
  expect(search('How are you?', rows)).toBeNull();
  expect(parse('May I save more?').months).toEqual([]);
});

test('the chat hands the model a purchase that is far older than the last 15', async () => {
  const ctx = await makeApp();
  try {
    const db = require('../db/database');
    const provider = require('../lib/ai/provider');
    const acc = await db.run(`INSERT INTO accounts (user_id, name, currency, balance) VALUES (?, 'Main', 'CAD', 0)`, [ctx.userId]);
    const add = (date, amount, description) => db.run(
      `INSERT INTO transactions (user_id, account_id, date, description, category, amount, type) VALUES (?, ?, ?, ?, 'Shopping', ?, 'expense')`,
      [ctx.userId, acc.id, date, description, -amount]);
    await add('2026-02-09', 349, 'Dyson vacuum');
    for (let i = 1; i <= 25; i += 1) await add(`2026-11-${String(i).padStart(2, '0')}`, i, `Coffee ${i}`);
    await require('../services/aiService').chat(ctx.userId, null, 'When did I buy the vacuum and for how much?');
    const { system } = provider.chat.mock.calls[provider.chat.mock.calls.length - 1][0];
    expect(system).toMatch(/MATCHING THIS QUESTION[\s\S]*2026-02-09 -349 CAD Shopping "Dyson vacuum"/);
  } finally { await ctx.close(); }
});
