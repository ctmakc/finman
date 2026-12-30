// test/ai-plan.test.js — AI Money Plan (проактивный CFO-коучинг).
// Провайдер lib/ai/provider замокан. Проверяем:
//   - GET /api/ai/plan за тарифом 'pro' (free -> 402)
//   - детерминированный каркас плана из реальных данных (цели/долги/сбережения)
//   - planText из ИИ (мок) при настроенном провайдере; null если не настроен
const { makeApp: makeBareApp } = require('./helpers/app');

// AI actions need consent: these suites run as a person who turned AI on.
async function makeApp(...args) {
  const ctx = await makeBareApp(...args);
  await new Promise((resolve, reject) => ctx.db.run(
    'UPDATE users SET ai_opt_in = 1, ai_notice_at = CURRENT_TIMESTAMP',
    (e) => (e ? reject(e) : resolve())
  ));
  return ctx;
}

const mockProvider = {
  _configured: true,
  _reply: 'PLAN:\n1) Save 20%/mo.\n2) Cut Dining by 2000.\n3) Fund Macbook 10000/mo.',
  isConfigured: jest.fn(() => mockProvider._configured),
  chat: jest.fn(async (args) => ({
    text: typeof mockProvider._reply === 'function' ? mockProvider._reply(args) : mockProvider._reply,
  })),
};
jest.mock('../lib/ai/provider', () => mockProvider);

function dbRun(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) {
      if (err) reject(err);
      else resolve({ id: this.lastID, changes: this.changes });
    });
  });
}
async function setTier(db, userId, tier) {
  await dbRun(db, 'UPDATE users SET subscription_tier = ? WHERE id = ?', [tier, userId]);
}

describe('AI Money Plan', () => {
  let ctx;
  let request;
  const today = new Date().toISOString().slice(0, 10); // tx всегда «свежие»

  beforeAll(async () => {
    ctx = await makeApp();
    request = ctx.request;
    const uid = ctx.userId;
    await dbRun(ctx.db, `INSERT INTO user_currency_settings (user_id, base_currency, display_currencies) VALUES (?, 'UAH', '["UAH"]')`, [uid]);
    await dbRun(ctx.db,
      `INSERT INTO accounts (user_id,name,currency,balance,account_type,is_active) VALUES (?,?,?,?,?,1)`,
      [uid, 'Main', 'UAH', 10000, 'card']);
    // доход + расходы (для recentIncome/expense/net)
    await dbRun(ctx.db,
      `INSERT INTO transactions (account_id,user_id,date,amount,type,category) VALUES (1,?,?,?,?,?)`,
      [uid, today, 50000, 'income', 'Salary']);
    for (const [amt, cat] of [[25000, 'Rent'], [15000, 'Dining']]) {
      await dbRun(ctx.db,
        `INSERT INTO transactions (account_id,user_id,date,amount,type,category) VALUES (1,?,?,?,?,?)`,
        [uid, today, amt, 'expense', cat]);
    }
    // цель с конкретной датой; долг с частичной оплатой
    await dbRun(ctx.db,
      `INSERT INTO savings_goals (user_id,name,target_amount,current_amount,currency,target_date,is_active) VALUES (?,?,?,?,?,?,1)`,
      [uid, 'Macbook', 60000, 0, 'UAH', '2026-12-15']);
    await dbRun(ctx.db,
      `INSERT INTO debts (user_id,name,type,amount,paid_amount,currency,start_date,is_active) VALUES (?,?,?,?,?,?,?,1)`,
      [uid, 'Card debt', 'credit', 20000, 5000, 'UAH', today]);
    await setTier(ctx.db, uid, 'pro');
  });

  afterAll(async () => {
    if (ctx) await ctx.close();
  });

  test('free tier -> 402 PAYMENT_REQUIRED', async () => {
    process.env.STRIPE_SECRET_KEY = 'sk_test_gate'; // billing on -> Pro gate active
    await setTier(ctx.db, ctx.userId, 'free');
    const res = await request.get('/api/ai/plan').set('Authorization', `Bearer ${ctx.token}`);
    expect(res.status).toBe(402);
    delete process.env.STRIPE_SECRET_KEY;
    await setTier(ctx.db, ctx.userId, 'pro');
  });

  test('pro -> structured plan from real data + AI planText', async () => {
    const res = await request.get('/api/ai/plan').set('Authorization', `Bearer ${ctx.token}`);
    expect(res.status).toBe(200);
    const { plan, planText, aiConfigured } = res.body.data;
    expect(aiConfigured).toBe(true);
    expect(plan.monthlyIncome).toBeGreaterThan(0);
    expect(plan.targetSavingsRate).toBeGreaterThanOrEqual(20);
    // долги: остаток = amount - paid_amount
    expect(plan.debts).toHaveLength(1);
    expect(plan.debts[0].remaining).toBe(15000);
    expect(plan.totalDebt).toBe(15000);
    // цель присутствует
    expect(plan.goals).toHaveLength(1);
    expect(plan.goals[0].name).toBe('Macbook');
    expect(plan.goals[0].remaining).toBe(60000);
    // ИИ-текст из мока
    expect(typeof planText).toBe('string');
    expect(planText.length).toBeGreaterThan(0);
    expect(mockProvider.chat).toHaveBeenCalled();
  });

  test('goal funding math is deterministic (fixed now)', async () => {
    const aiService = require('../services/aiService');
    const result = await aiService.buildFinancialPlan(ctx.userId, { now: new Date('2026-06-15') });
    // 60000 remaining, 6 месяцев до 2026-12-15 -> 10000/мес
    expect(result.plan.goals[0].monthsLeft).toBe(6);
    expect(result.plan.goals[0].monthlyNeeded).toBe(10000);
  });

  test('provider not configured -> scaffold still returned, planText null', async () => {
    mockProvider._configured = false;
    const res = await request.get('/api/ai/plan').set('Authorization', `Bearer ${ctx.token}`);
    expect(res.status).toBe(200);
    expect(res.body.data.aiConfigured).toBe(false);
    expect(res.body.data.planText).toBeNull();
    expect(res.body.data.plan.monthlyIncome).toBeGreaterThan(0);
    mockProvider._configured = true;
  });
});

describe('a usual month is an average of full months, not a pile of the last rows', () => {
  let ctx;
  afterEach(async () => { if (ctx) await ctx.close(); ctx = null; });
  const seed = async (rows) => {
    ctx = await makeApp();
    const uid = ctx.userId;
    const acc = await dbRun(ctx.db, `INSERT INTO accounts (user_id,name,currency,balance,account_type,is_active) VALUES (?,'Main','CAD',0,'checking',1)`, [uid]);
    for (const [date, amount, type, category] of rows) {
      await dbRun(ctx.db, `INSERT INTO transactions (account_id,user_id,date,description,amount,type,category) VALUES (?,?,?,'x',?,?,?)`, [acc.id, uid, date, amount, type, category]);
    }
    return { uid, ai: require('../services/aiService') };
  };
  const month = (m) => [[`${m}-01`, 3000, 'income', 'Salary'], [`${m}-02`, -1000, 'expense', 'Housing'], [`${m}-10`, -300, 'expense', 'Groceries']];

  test('four equal months: 1,700 a month is left, 10% off groceries is 30', async () => {
    const { uid, ai } = await seed([...month('2026-09'), ...month('2026-10'), ...month('2026-11'), ...month('2026-12')]);
    const now = new Date(2026, 11, 22);
    const { plan } = await ai.buildFinancialPlan(uid, { now });
    expect(plan).toMatchObject({ currency: 'CAD', monthlyIncome: 3000, monthlyExpense: 1300, monthlyNet: 1700, savingsGap: 0, basis: { from: '2026-09', to: '2026-11', months: 3, soFar: false } });
    const { result } = await ai.simulateScenario(uid, { cuts: [{ category: 'Groceries', percent: 10 }] }, { now });
    expect(result.cuts[0].monthlySaved).toBe(30);
    expect(result.scenario.monthlyNet).toBe(1730);
  });

  test('a statement that starts at the end of a month does not pass for a full month', async () => {
    const { uid, ai } = await seed([['2026-11-28', 2650, 'income', 'Salary'], ...month('2026-12')]);
    const { plan } = await ai.buildFinancialPlan(uid, { now: new Date(2026, 11, 22) });
    expect(plan).toMatchObject({ monthlyIncome: 3000, monthlyNet: 1700, basis: { to: '2026-12', soFar: true } });
  });

  test('a second account that starts late makes that month partial, older data or not', async () => {
    const { uid, ai } = await seed([...month('2026-10'), ...month('2026-12')]);
    const b = await dbRun(ctx.db, `INSERT INTO accounts (user_id,name,currency,balance,account_type,is_active) VALUES (?,'Card','CAD',0,'checking',1)`, [uid]);
    await dbRun(ctx.db, `INSERT INTO transactions (account_id,user_id,date,description,amount,type,category) VALUES (?,?,'2026-11-28','x',2650,'income','Salary')`, [b.id, uid]);
    const { plan } = await ai.buildFinancialPlan(uid, { now: new Date(2026, 11, 22) });
    expect(plan).toMatchObject({ monthlyNet: 1700, basis: { from: '2026-10', to: '2026-10' } });
  });

  test('an empty month in between counts as a month', async () => {
    const { uid, ai } = await seed([...month('2026-09'), ...month('2026-11')]);
    const { plan } = await ai.buildFinancialPlan(uid, { now: new Date(2026, 11, 22) });
    expect(plan).toMatchObject({ monthlyIncome: 2000, basis: { months: 3 } });
  });
});
