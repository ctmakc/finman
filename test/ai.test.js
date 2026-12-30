// test/ai.test.js — F4 AI Financial CFO.
// Провайдер lib/ai/provider замокан (jest.mock), сети нет. Проверяем:
//   - buildFinancialContext включает реальные засеянные транзакции/бюджеты/цели
//   - POST /api/ai/chat сохраняет user+assistant сообщения в БД (через мок)
//   - GET /api/ai/insights возвращает анализ трат
//   - ненастроенный провайдер -> 503 AI_NOT_CONFIGURED
//   - тариф ниже 'pro' -> 402 (гейт Foundation), pro -> доступ
//
// ВАЖНО: harness сбрасывает require-кэш lib/* на каждый makeApp(), но jest.mock
// перехватывает модуль в реестре jest независимо от кэша, поэтому и route, и
// service получают именно мок.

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

// Управляемый мок провайдера. Тесты переключают isConfigured/ответ.
const mockProvider = {
  _configured: true,
  _reply: 'Mocked CFO reply',
  isConfigured: jest.fn(() => mockProvider._configured),
  chat: jest.fn(async () => ({ text: mockProvider._reply })),
};

jest.mock('../lib/ai/provider', () => mockProvider);

// --- helpers ---------------------------------------------------------------

// Промис-обёртки над raw sqlite3 handle из harness.
function dbRun(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function (err) {
      if (err) reject(err);
      else resolve({ id: this.lastID, changes: this.changes });
    });
  });
}
function dbAll(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows)));
  });
}

async function setTier(db, userId, tier) {
  await dbRun(db, 'UPDATE users SET subscription_tier = ? WHERE id = ?', [tier, userId]);
}

// Сеем реальные финансовые данные пользователя.
async function seedFinance(db, userId) {
  // totals come in the person's base currency
  await dbRun(db, `INSERT INTO user_currency_settings (user_id, base_currency, display_currencies) VALUES (?, 'UAH', '["UAH"]')`, [userId]);
  const acc = await dbRun(
    db,
    `INSERT INTO accounts (user_id, name, currency, balance, account_type, is_active)
     VALUES (?, ?, ?, ?, ?, 1)`,
    [userId, 'Main Card', 'UAH', 5000, 'card']
  );
  const accountId = acc.id;

  const txs = [
    ['2026-06-01', 'Salary June', 'Income', 40000, 'income'],
    ['2026-06-02', 'Silpo groceries', 'Groceries', -1200, 'expense'],
    ['2026-06-03', 'Netflix', 'Entertainment', -350, 'expense'],
    ['2026-06-04', 'More groceries', 'Groceries', -800, 'expense'],
    ['2026-06-05', 'Uber rides', 'Transport', -500, 'expense'],
  ];
  for (const [date, description, category, amount, type] of txs) {
    await dbRun(
      db,
      `INSERT INTO transactions (account_id, user_id, date, description, category, amount, type)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [accountId, userId, date, description, category, amount, type]
    );
  }

  await dbRun(
    db,
    `INSERT INTO budgets (user_id, name, category, amount, spent, period, start_date, is_active)
     VALUES (?, ?, ?, ?, ?, 'monthly', '2026-06-01', 1)`,
    [userId, 'Groceries Budget', 'Groceries', 1500, 2000]
  );

  await dbRun(
    db,
    `INSERT INTO savings_goals (user_id, name, target_amount, current_amount, currency, is_active)
     VALUES (?, ?, ?, ?, 'UAH', 1)`,
    [userId, 'Emergency Fund', 100000, 25000]
  );

  return { accountId };
}

// --- tests -----------------------------------------------------------------

describe('AI Financial CFO — context builder', () => {
  let ctx;
  beforeEach(() => {
    mockProvider._configured = true;
    mockProvider._reply = 'Mocked CFO reply';
    mockProvider.isConfigured.mockClear();
    mockProvider.chat.mockClear();
  });
  afterEach(async () => {
    if (ctx) await ctx.close();
    ctx = null;
  });

  test('buildFinancialContext includes real seeded transactions, budgets, goals', async () => {
    ctx = await makeApp();
    await seedFinance(ctx.db, ctx.userId);

    // Сервис резолвится через require — берём свежий после makeApp().
    const aiService = require('../services/aiService');
    const context = await aiService.buildFinancialContext(ctx.userId);

    // Транзакции реальны
    expect(context.transactions.length).toBeGreaterThanOrEqual(5);
    const descriptions = context.transactions.map((t) => t.description);
    expect(descriptions).toContain('Silpo groceries');
    expect(descriptions).toContain('Salary June');

    // Топ-категории посчитаны (Groceries = 1200 + 800 = 2000)
    const groceries = context.topSpendingCategories.find((c) => c.category === 'Groceries');
    expect(groceries).toBeTruthy();
    expect(groceries.total).toBe(2000);

    // Бюджеты/цели присутствуют
    expect(context.budgets.map((b) => b.name)).toContain('Groceries Budget');
    expect(context.goals.map((g) => g.name)).toContain('Emergency Fund');

    // Текстовая сводка содержит реальные числа/имена
    expect(context.text).toContain('Salary June');
    expect(context.text).toContain('Groceries');

    // Агрегаты
    expect(context.summary.recentIncome).toBe(40000);
    expect(context.summary.recentExpense).toBe(2850); // 1200+350+800+500
  });

  test('income, expense and categories cover one period, and the categories add up to the expense', async () => {
    ctx = await makeApp();
    const acc = await dbRun(ctx.db, `INSERT INTO accounts (user_id, name, currency, balance, account_type, is_active) VALUES (?, 'A', 'CAD', 0, 'checking', 1)`, [ctx.userId]);
    const tx = (date, category, amount, type) => dbRun(ctx.db, `INSERT INTO transactions (account_id, user_id, date, description, category, amount, type) VALUES (?, ?, ?, 'x', ?, ?, ?)`, [acc.id, ctx.userId, date, category, amount, type]);
    await tx('2026-01-10', 'Rent', -9000, 'expense'); // older than 90 days before the newest entry
    await tx('2026-01-10', 'Salary', 7000, 'income');
    await tx('2026-06-02', 'Salary', 3000, 'income');
    await tx('2026-06-02', 'Opening balance', 500, 'opening');
    for (let i = 0; i < 40; i += 1) await tx('2026-06-' + String(1 + (i % 28)).padStart(2, '0'), 'Cat' + (i % 10), -10, 'expense'); // more than 30 rows, more than 8 categories
    const { analysis } = await require('../services/aiService').analyzeSpending(ctx.userId);
    expect(analysis.period).toEqual({ from: '2026-03-31', to: '2026-06-28' });
    expect(analysis).toMatchObject({ recentIncome: 3000, recentExpense: 400, totalSpent: 400, otherSpent: 80, recentCount: 41 });
    expect(analysis.topCategories).toHaveLength(8);
    expect(analysis.topCategories.reduce((n, c) => n + c.total, 0) + analysis.otherSpent).toBe(analysis.recentExpense);
    expect(analysis.topCategories.map((c) => c.category)).not.toContain('Rent');
  });

  test('hryvnia and dollars are not added up as if they were the same money', async () => {
    ctx = await makeApp();
    const add = (cur, amount, type) => dbRun(ctx.db, `INSERT INTO accounts (user_id, name, currency, balance, account_type, is_active) VALUES (?, ?, ?, ?, 'checking', 1)`, [ctx.userId, cur, cur, amount])
      .then((a) => dbRun(ctx.db, `INSERT INTO transactions (account_id, user_id, date, description, category, amount, type) VALUES (?, ?, '2026-05-10', 'Pay', 'Salary', ?, ?)`, [a.id, ctx.userId, amount, type]));
    await add('CAD', 2650, 'income');
    await add('UAH', 25000, 'income');
    const aiService = require('../services/aiService');
    const conv = await require('../lib/fx').converterForUser(ctx.userId);
    const want = 2650 + await conv.convert(25000, 'UAH');
    expect(want).toBeLessThan(5000);
    const { summary } = await aiService.buildFinancialContext(ctx.userId);
    expect(summary).toMatchObject({ currency: 'CAD' });
    expect(summary.recentIncome).toBeCloseTo(want, 2);
    expect(summary.totalAccountBalance).toBeCloseTo(want, 2);
  });
});

describe('AI Financial CFO — chat endpoint', () => {
  let ctx;
  beforeEach(() => {
    mockProvider._configured = true;
    mockProvider._reply = 'Mocked CFO reply';
    mockProvider.isConfigured.mockClear();
    mockProvider.chat.mockClear();
  });
  afterEach(async () => {
    if (ctx) await ctx.close();
    ctx = null;
  });

  test('POST /api/ai/chat persists user + assistant messages and returns reply', async () => {
    ctx = await makeApp();
    await setTier(ctx.db, ctx.userId, 'pro');
    await seedFinance(ctx.db, ctx.userId);

    const res = await ctx.request
      .post('/api/ai/chat')
      .set('Authorization', 'Bearer ' + ctx.token)
      .send({ message: 'How am I doing this month?' });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.reply).toBe('Mocked CFO reply');
    expect(res.body.data.conversationId).toBeTruthy();

    // Провайдер получил system-промпт и сообщения
    expect(mockProvider.chat).toHaveBeenCalledTimes(1);
    const callArg = mockProvider.chat.mock.calls[0][0];
    expect(typeof callArg.system).toBe('string');
    expect(callArg.system).toContain('CFO');
    expect(Array.isArray(callArg.messages)).toBe(true);

    // Сообщения сохранены в БД (user + assistant)
    const rows = await dbAll(
      ctx.db,
      'SELECT role, content FROM ai_messages WHERE conversation_id = ? ORDER BY id ASC',
      [res.body.data.conversationId]
    );
    expect(rows.length).toBe(2);
    expect(rows[0].role).toBe('user');
    expect(rows[0].content).toBe('How am I doing this month?');
    expect(rows[1].role).toBe('assistant');
    expect(rows[1].content).toBe('Mocked CFO reply');
  });

  test('second message reuses the same conversation', async () => {
    ctx = await makeApp();
    await setTier(ctx.db, ctx.userId, 'pro');
    await seedFinance(ctx.db, ctx.userId);

    const first = await ctx.request
      .post('/api/ai/chat')
      .set('Authorization', 'Bearer ' + ctx.token)
      .send({ message: 'First question' });
    const conversationId = first.body.data.conversationId;

    const second = await ctx.request
      .post('/api/ai/chat')
      .set('Authorization', 'Bearer ' + ctx.token)
      .send({ conversationId, message: 'Follow up question' });

    expect(second.status).toBe(200);
    expect(second.body.data.conversationId).toBe(conversationId);

    const rows = await dbAll(
      ctx.db,
      'SELECT role FROM ai_messages WHERE conversation_id = ?',
      [conversationId]
    );
    expect(rows.length).toBe(4); // 2 user + 2 assistant
  });

  test('empty message -> 400', async () => {
    ctx = await makeApp();
    await setTier(ctx.db, ctx.userId, 'pro');

    const res = await ctx.request
      .post('/api/ai/chat')
      .set('Authorization', 'Bearer ' + ctx.token)
      .send({ message: '   ' });

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('EMPTY_MESSAGE');
  });

  test('cannot chat in another user conversation -> 403', async () => {
    ctx = await makeApp();
    await setTier(ctx.db, ctx.userId, 'pro');

    // Чужой разговор
    const otherUser = await dbRun(
      ctx.db,
      `INSERT INTO users (username, email, password) VALUES ('intruder','i@e.com','x')`
    );
    const otherConv = await dbRun(
      ctx.db,
      `INSERT INTO ai_conversations (user_id, title) VALUES (?, 'theirs')`,
      [otherUser.id]
    );

    const res = await ctx.request
      .post('/api/ai/chat')
      .set('Authorization', 'Bearer ' + ctx.token)
      .send({ conversationId: otherConv.id, message: 'sneaky' });

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });
});

describe('AI Financial CFO — insights endpoint', () => {
  let ctx;
  beforeEach(() => {
    mockProvider._configured = true;
    mockProvider._reply = 'Spending insight text';
    mockProvider.isConfigured.mockClear();
    mockProvider.chat.mockClear();
  });
  afterEach(async () => {
    if (ctx) await ctx.close();
    ctx = null;
  });

  test('GET /api/ai/insights returns spending analysis grounded in real data', async () => {
    ctx = await makeApp();
    await setTier(ctx.db, ctx.userId, 'pro');
    await seedFinance(ctx.db, ctx.userId);

    const res = await ctx.request
      .get('/api/ai/insights')
      .set('Authorization', 'Bearer ' + ctx.token);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    const { analysis, insight } = res.body.data;

    expect(analysis.recentIncome).toBe(40000);
    expect(analysis.recentExpense).toBe(2850);
    const groceries = analysis.topCategories.find((c) => c.category === 'Groceries');
    expect(groceries.total).toBe(2000);
    // Бюджет Groceries (1500) превышен тратами spent=2000
    expect(analysis.budgetsOverLimit).toContain('Groceries Budget');
    // ИИ-инсайт пришёл из мока
    expect(insight).toBe('Spending insight text');
  });
});

describe('AI Financial CFO — provider/tier gating', () => {
  let ctx;
  afterEach(async () => {
    if (ctx) await ctx.close();
    ctx = null;
    mockProvider._configured = true;
  });

  test('unconfigured provider -> 503 AI_NOT_CONFIGURED on chat', async () => {
    mockProvider._configured = false;
    ctx = await makeApp();
    await setTier(ctx.db, ctx.userId, 'pro');

    const res = await ctx.request
      .post('/api/ai/chat')
      .set('Authorization', 'Bearer ' + ctx.token)
      .send({ message: 'hi' });

    expect(res.status).toBe(503);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('AI_NOT_CONFIGURED');
  });

  test('free tier WITHOUT billing configured -> AI open to every authenticated user (PORT_PLAN A7)', async () => {
    mockProvider._configured = true;
    ctx = await makeApp();
    const orig = process.env.STRIPE_SECRET_KEY;
    delete process.env.STRIPE_SECRET_KEY;
    try {
      const res = await ctx.request
        .post('/api/ai/chat')
        .set('Authorization', 'Bearer ' + ctx.token)
        .send({ message: 'hi' });
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
    } finally {
      if (orig !== undefined) process.env.STRIPE_SECRET_KEY = orig;
    }
  });

  test('free tier -> 402 PAYMENT_REQUIRED (Foundation gate)', async () => {
    process.env.STRIPE_SECRET_KEY = 'sk_test_gate'; // billing on -> Pro gate active
    mockProvider._configured = true;
    ctx = await makeApp();
    // Не повышаем тариф — остаётся free.

    const res = await ctx.request
      .post('/api/ai/chat')
      .set('Authorization', 'Bearer ' + ctx.token)
      .send({ message: 'hi' });

    expect(res.status).toBe(402);
    delete process.env.STRIPE_SECRET_KEY;
    expect(res.body.error.code).toBe('PAYMENT_REQUIRED');
  });
});
