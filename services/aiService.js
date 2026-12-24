// ==================== AI FINANCIAL CFO — SERVICE ====================
// Строит финансовый контекст пользователя ИЗ ЕГО РЕАЛЬНЫХ ДАННЫХ
// (транзакции, бюджеты, цели, чистая стоимость, топ-категории трат) и
// общается с провайдер-агностичным LLM (lib/ai/provider) под промптом CFO,
// заземлённым ТОЛЬКО на эти данные. Сообщения сохраняются в ai_conversations/
// ai_messages через models/aiConversation.
//
// Контракт провайдера: provider.chat({ system, messages, maxTokens }) -> { text }
// provider.isConfigured() -> bool. Если не настроен — бросаем AppError(503).

const { query, get, run } = require('../db/database');
const money = require('../lib/money');
const chatSearch = require('../lib/chatSearch');
const provider = require('../lib/ai/provider');
const { AppError } = require('../middleware/error');
const AiConversation = require('../models/aiConversation');
const insights = require('./financialInsights');
const fx = require('../lib/fx');
const dates = require('../lib/dates');
const { cashflowOnly } = require('../lib/txFilter');
const { partialMonths } = require('../lib/fullMonths');
const logger = require('../lib/logger');

// Сколько последних транзакций и сообщений тянуть в контекст.
const RECENT_TX_LIMIT = 30;
const TOP_CATEGORIES_LIMIT = 8;
const PERIOD_DAYS = 90;
const HISTORY_MESSAGE_LIMIT = 20;

// Wave-2: авто-категоризация и месячная сводка.
const AUTOCAT_TX_LIMIT = 50; // сколько неразмеченных транзакций обрабатывать за раз
const STREAM_CHUNK_SIZE = 60; // размер чанка при эмуляции стриминга (символы)

// --------------------------------------------------------------------------
// Сбор сырых данных пользователя (всё параметризовано, фильтр по user_id).
// --------------------------------------------------------------------------

// Every total the CFO names is in the person's base currency: 25,000 UAH + 2,650 CAD is not «27650».
// Adds `base` = |amount| in that currency.
async function withBase(userId, rows, field = 'amount') {
  const conv = await fx.converterForUser(userId);
  const out = [];
  for (const r of rows) out.push({ ...r, base: await conv.convert(Math.abs(Number(r[field]) || 0), r.currency) });
  return { rows: out, currency: conv.baseCurrency };
}

// Goals and debts keep their own currency; to compare them with the monthly net we need the rate.
async function ratesToBase(conv, rows) {
  const map = new Map();
  for (const r of rows) {
    if (!map.has(r.currency)) map.set(r.currency, (await conv.convert(1000000, r.currency)) / 1000000);
  }
  return (currency) => (map.has(currency) ? map.get(currency) : 1);
}

async function getRecentTransactions(userId, limit = RECENT_TX_LIMIT) {
  return query(
    `SELECT t.id, t.date, t.description, t.category, t.amount, t.type,
            a.name AS account_name, a.currency AS currency
       FROM transactions t
       LEFT JOIN accounts a ON t.account_id = a.id
      WHERE t.user_id = ?
      ORDER BY t.date DESC, t.id DESC
      LIMIT ?`,
    [userId, limit]
  );
}

async function getBudgets(userId) {
  return query(
    `SELECT id, name, category, amount, spent, period, currency
       FROM budgets
      WHERE user_id = ? AND is_active = 1
      ORDER BY amount DESC`,
    [userId]
  );
}

async function getGoals(userId) {
  return query(
    `SELECT id, name, target_amount, current_amount, currency, target_date, is_completed
       FROM savings_goals
      WHERE user_id = ? AND is_active = 1
      ORDER BY created_at DESC`,
    [userId]
  );
}

async function getDebts(userId) {
  return query(
    `SELECT id, name, type, amount, paid_amount, currency, due_date, is_paid
       FROM debts
      WHERE user_id = ? AND is_active = 1
      ORDER BY amount DESC`,
    [userId]
  );
}

async function getAccounts(userId) {
  return query(
    `SELECT id, name, currency, balance, account_type
       FROM accounts
      WHERE user_id = ? AND is_active = 1
      ORDER BY balance DESC`,
    [userId]
  );
}

// Последний снимок чистой стоимости, если есть.
async function getLatestNetWorth(userId) {
  return get(
    `SELECT total_assets, total_liabilities, net_worth, snapshot_date
       FROM networth_snapshots
      WHERE user_id = ?
      ORDER BY snapshot_date DESC, id DESC
      LIMIT 1`,
    [userId]
  );
}

// The one period behind income, expense and categories: 90 days up to the newest entry (not up to
// today: a statement uploaded in December may end in October). Before 22.12 income came from the
// last 30 rows and categories from all time, so a category could exceed the whole expense.
async function spendingPeriod(userId) {
  const cf = cashflowOnly();
  const r = await get(`SELECT MIN(date) AS a, MAX(date) AS b FROM transactions WHERE user_id = ? AND date <= date('now', '+1 day')${cf.sql}`, [userId, ...cf.params]);
  if (!r || !r.b) return null;
  const first = String(r.a).slice(0, 10); const to = String(r.b).slice(0, 10);
  const from = dates.addDaysISO(to, 1 - PERIOD_DAYS);
  return { from: from < first ? first : from, to };
}
async function periodTotals(userId, period) {
  if (!period) return { income: 0, expense: 0, count: 0 };
  const cf = cashflowOnly('t');
  const raw = await query(
    `SELECT t.type, a.currency AS currency, SUM(ABS(t.amount)) AS total, COUNT(*) AS n
       FROM transactions t LEFT JOIN accounts a ON a.id = t.account_id
      WHERE t.user_id = ? AND substr(t.date, 1, 10) BETWEEN ? AND ?${cf.sql} GROUP BY t.type, a.currency`,
    [userId, period.from, period.to, ...cf.params]);
  const { rows } = await withBase(userId, raw, 'total');
  const of = (type) => money.round(money.sum(rows.filter((r) => r.type === type).map((r) => r.base)));
  return { income: of('income'), expense: of('expense'), count: rows.reduce((n, r) => n + r.n, 0) };
}

// Топ-категории расходов за период (только type='expense').
async function getTopSpendingCategories(userId, limit = TOP_CATEGORIES_LIMIT, period = undefined) {
  const p = period === undefined ? await spendingPeriod(userId) : period;
  if (!p) return [];
  const cf = cashflowOnly('t');
  const raw = await query(
    `SELECT COALESCE(t.category, 'Uncategorized') AS category, a.currency AS currency,
            SUM(ABS(t.amount)) AS total, COUNT(*) AS tx_count
       FROM transactions t
       LEFT JOIN accounts a ON a.id = t.account_id
      WHERE t.user_id = ? AND t.type = 'expense' AND substr(t.date, 1, 10) BETWEEN ? AND ?${cf.sql}
      GROUP BY COALESCE(t.category, 'Uncategorized'), a.currency`,
    [userId, p.from, p.to, ...cf.params]
  );
  const { rows } = await withBase(userId, raw, 'total');
  const byCategory = new Map();
  for (const r of rows) {
    const c = byCategory.get(r.category) || { category: r.category, total: 0, txCount: 0 };
    c.total = money.add(c.total, r.base);
    c.txCount += r.tx_count;
    byCategory.set(r.category, c);
  }
  return [...byCategory.values()].map((c) => ({ ...c, total: money.round(c.total) })).sort((a, b) => b.total - a.total).slice(0, limit);
}

// --------------------------------------------------------------------------
// buildFinancialContext — компактная сводка реальных данных пользователя.
// Возвращает структуру + готовый текст для system-промпта.
// --------------------------------------------------------------------------

async function buildFinancialContext(userId) {
  const period = await spendingPeriod(userId);
  const [
    transactions,
    budgets,
    goals,
    debts,
    accounts,
    netWorth,
    topCategories,
    flow,
  ] = await Promise.all([
    getRecentTransactions(userId),
    getBudgets(userId),
    getGoals(userId),
    getDebts(userId),
    getAccounts(userId),
    getLatestNetWorth(userId),
    getTopSpendingCategories(userId, TOP_CATEGORIES_LIMIT, period),
    periodTotals(userId, period),
  ]);

  const totalIncome = flow.income;
  const totalExpense = flow.expense;
  const netFlow = money.sub(totalIncome, totalExpense);

  const balances = await withBase(userId, accounts, 'balance');
  const currency = balances.currency;
  const totalBalance = money.round(money.sum(balances.rows.map((a) => (Number(a.balance) < 0 ? -a.base : a.base))));

  const summary = {
    currency,
    period,
    recentTransactionsCount: flow.count,
    recentIncome: totalIncome,
    recentExpense: totalExpense,
    recentNetFlow: netFlow,
    totalAccountBalance: totalBalance,
    accountsCount: accounts.length,
    budgetsCount: budgets.length,
    goalsCount: goals.length,
    debtsCount: debts.length,
  };

  const context = {
    summary,
    accounts: accounts.map((a) => ({
      name: a.name,
      balance: money.round(a.balance),
      currency: a.currency,
      type: a.account_type,
    })),
    transactions: transactions.map((t) => ({
      date: t.date,
      description: t.description,
      category: t.category,
      amount: money.round(t.amount),
      type: t.type,
      account: t.account_name,
      currency: t.currency,
    })),
    topSpendingCategories: topCategories,
    budgets: budgets.map((b) => ({
      name: b.name,
      category: b.category,
      amount: money.round(b.amount),
      spent: money.round(b.spent),
      remaining: money.sub(b.amount, b.spent),
      period: b.period,
      currency: b.currency,
    })),
    goals: goals.map((g) => ({
      name: g.name,
      target: money.round(g.target_amount),
      current: money.round(g.current_amount),
      remaining: money.sub(g.target_amount, g.current_amount),
      currency: g.currency,
      targetDate: g.target_date,
      completed: Boolean(g.is_completed),
    })),
    debts: debts.map((d) => ({
      name: d.name,
      type: d.type,
      amount: money.round(d.amount),
      paid: money.round(d.paid_amount),
      remaining: money.sub(d.amount, d.paid_amount),
      currency: d.currency,
      dueDate: d.due_date,
      paid_off: Boolean(d.is_paid),
    })),
    netWorth: netWorth
      ? {
          totalAssets: money.round(netWorth.total_assets),
          totalLiabilities: money.round(netWorth.total_liabilities),
          netWorth: money.round(netWorth.net_worth),
          asOf: netWorth.snapshot_date,
        }
      : null,
  };

  // PORT_PLAN A8: the deterministic FINANCIAL DIGEST comes first in the grounding block,
  // so the CFO's numbers (deltas, anomalies, projections) are pre-computed, never guessed.
  context.digest = null;
  context.digestText = '';
  try {
    context.digest = await insights.buildDigest(userId);
    context.digestText = insights.digestToPrompt(context.digest);
  } catch (err) {
    logger.warn({ err: err && err.message, userId }, 'aiService: digest grounding skipped');
  }
  context.snapshotText = renderContextText(context);
  context.text = [context.digestText, context.snapshotText].filter(Boolean).join('\n\n');
  return context;
}

// Человекочитаемая компактная сводка для system-промпта.
function renderContextText(ctx) {
  const lines = [];
  const s = ctx.summary;

  lines.push('=== USER FINANCIAL SNAPSHOT (real data) ===');
  lines.push(
    `Accounts: ${s.accountsCount}, total balance: ${s.totalAccountBalance} ${s.currency}`
  );
  lines.push(
    `${s.period ? `From ${s.period.from} to ${s.period.to}` : 'So far'} (${s.recentTransactionsCount} transactions, all in ${s.currency}): income ${s.recentIncome}, expense ${s.recentExpense}, net ${s.recentNetFlow}`
  );

  if (ctx.netWorth) {
    lines.push(
      `Net worth (as of ${ctx.netWorth.asOf}): ${ctx.netWorth.netWorth} (assets ${ctx.netWorth.totalAssets}, liabilities ${ctx.netWorth.totalLiabilities})`
    );
  }

  if (ctx.accounts.length) {
    lines.push('\nAccounts:');
    ctx.accounts.forEach((a) => {
      lines.push(`- ${a.name}: ${a.balance} ${a.currency || ''} (${a.type || 'account'})`);
    });
  }

  if (ctx.topSpendingCategories.length) {
    lines.push('\nTop spending categories, the same period:');
    ctx.topSpendingCategories.forEach((c) => {
      lines.push(`- ${c.category}: ${c.total} (${c.txCount} tx)`);
    });
  }

  if (ctx.budgets.length) {
    lines.push('\nBudgets:');
    ctx.budgets.forEach((b) => {
      lines.push(
        `- ${b.name}${b.category ? ` [${b.category}]` : ''}: spent ${b.spent}/${b.amount} ${b.currency || ''} (remaining ${b.remaining})`
      );
    });
  }

  if (ctx.goals.length) {
    lines.push('\nSavings goals:');
    ctx.goals.forEach((g) => {
      lines.push(
        `- ${g.name}: ${g.current}/${g.target} ${g.currency || ''}${g.targetDate ? ` by ${g.targetDate}` : ''}${g.completed ? ' (DONE)' : ''}`
      );
    });
  }

  if (ctx.debts.length) {
    lines.push('\nDebts:');
    ctx.debts.forEach((d) => {
      lines.push(
        `- ${d.name} [${d.type}]: paid ${d.paid}/${d.amount} ${d.currency || ''} (remaining ${d.remaining})${d.dueDate ? ` due ${d.dueDate}` : ''}`
      );
    });
  }

  if (ctx.transactions.length) {
    lines.push('\nRecent transactions:');
    ctx.transactions.slice(0, 15).forEach((t) => {
      lines.push(
        `- ${t.date} ${t.type === 'income' ? '+' : '-'}${Math.abs(t.amount)} ${t.currency || ''} ${t.category || 'uncat'} "${t.description || ''}"`
      );
    });
  }

  return lines.join('\n');
}

// --------------------------------------------------------------------------
// System-промпт CFO. Жёстко заземляем ИИ на предоставленные данные.
// --------------------------------------------------------------------------

// AI CFO tips (services/cfoTips.js) appended to the snapshot: the chat then
// answers from the same computed facts the dashboard and the weekly email show.
async function withTips(userId, text) {
  try {
    const t = require('./cfoTips').toContext(await require('./cfoTips').tips(userId, { limit: 5 }));
    return t ? `${text}\n\n${t}` : text;
  } catch (_) {
    return text;
  }
}

// Rows the question is about, from the whole history (lib/chatSearch.js).
async function withFound(userId, message, text) {
  try {
    const rows = await query(
      `SELECT t.date, t.type, t.amount, a.currency AS currency, t.description, t.category, t.subcategory, t.supplier, t.note
         FROM transactions t LEFT JOIN accounts a ON a.id = t.account_id
        WHERE t.user_id = ? AND t.type IN ('income', 'expense') ORDER BY t.date DESC, t.id DESC`, [userId]);
    const found = chatSearch.toPrompt(chatSearch.search(message, rows), rows.length);
    return found ? `${text}\n\n${found}` : text;
  } catch (err) {
    logger.warn({ err: err && err.message, userId }, 'aiService: transaction search skipped');
    return text;
  }
}

function buildSystemPrompt(contextText) {
  return [
    insights.GROUNDING_SYSTEM,
    'You are the user\'s personal AI Financial CFO inside a personal-finance app.',
    'Speak like a pragmatic, friendly chief financial officer: concise, specific, actionable.',
    'CRITICAL GROUNDING RULES:',
    '- Use ONLY the financial data provided below. Do NOT invent numbers, accounts, transactions, or balances.',
    '- If the data needed to answer is missing, say so plainly and suggest what the user should add or track.',
    '- Reference concrete figures from the snapshot when giving advice.',
    '- Never give regulated investment, tax, or legal advice as guarantees; frame as general guidance.',
    '- Keep answers short unless the user asks for detail. Prefer bullet points for recommendations.',
    '',
    contextText,
  ].join('\n');
}

// --------------------------------------------------------------------------
// analyzeSpending — детерминированная аналитика трат + (опционально) ИИ-инсайт.
// Возвращает { context, analysis, insight } — insight может быть null, если
// провайдер не настроен (аналитика всё равно полезна без сети).
// --------------------------------------------------------------------------

async function analyzeSpending(userId) {
  const context = await buildFinancialContext(userId);

  const top = context.topSpendingCategories;
  const totalSpent = context.summary.recentExpense;
  const rest = money.round(totalSpent - money.sum(top.map((c) => c.total)));
  const analysis = {
    currency: context.summary.currency,
    totalSpent,
    topCategories: top.map((c) => ({
      category: c.category,
      total: c.total,
      txCount: c.txCount,
      sharePercent:
        totalSpent > 0 ? money.round((c.total / totalSpent) * 100) : 0,
    })),
    otherSpent: rest > 0 ? rest : 0, // categories past the listed ones: the list adds up to the expense
    period: context.summary.period,
    recentCount: context.summary.recentTransactionsCount,
    recentIncome: context.summary.recentIncome,
    recentExpense: context.summary.recentExpense,
    recentNetFlow: context.summary.recentNetFlow,
    savingsRate:
      context.summary.recentIncome > 0
        ? money.round(
            (context.summary.recentNetFlow / context.summary.recentIncome) * 100
          )
        : 0,
    budgetsOverLimit: context.budgets
      .filter((b) => b.spent > b.amount)
      .map((b) => b.name),
  };

  let insight = null;
  if (provider.isConfigured()) {
    const system = buildSystemPrompt(context.text);
    const userMsg =
      'Analyze my recent spending. Identify the 3 biggest opportunities to save money, ' +
      'flag any budgets I am overspending, and give one concrete next action. ' +
      'Base everything strictly on my data above.';
    const result = await provider.chat({
      system,
      messages: [{ role: 'user', content: userMsg }],
      maxTokens: 800,
    });
    insight = (result && result.text) || '';
  }

  return { context: context.text, analysis, insight };
}

// --------------------------------------------------------------------------
// chat — разговор с CFO. Сохраняет user+assistant сообщения в БД.
//   userId         — владелец
//   conversationId — существующий разговор (опционально; иначе создаём новый)
//   message        — текст пользователя
// Возвращает { conversationId, reply, messages } .
// --------------------------------------------------------------------------

async function chat(userId, conversationId, message) {
  if (!message || !String(message).trim()) {
    throw new AppError(400, 'EMPTY_MESSAGE', 'Message must not be empty');
  }
  if (!provider.isConfigured()) {
    throw new AppError(503, 'AI_NOT_CONFIGURED', 'AI provider not configured');
  }

  // Резолвим/создаём разговор; проверяем владение, если передан id.
  let conversation = null;
  if (conversationId) {
    conversation = await AiConversation.findById(conversationId);
    if (!conversation) {
      throw new AppError(404, 'CONVERSATION_NOT_FOUND', 'Conversation not found');
    }
    if (conversation.user_id !== userId) {
      throw new AppError(403, 'FORBIDDEN', 'Not your conversation');
    }
  } else {
    const title = String(message).trim().slice(0, 60);
    conversation = await AiConversation.create(userId, title);
  }

  // Сохраняем сообщение пользователя.
  await AiConversation.addMessage(conversation.id, 'user', String(message));

  // Собираем свежий контекст + историю переписки.
  const context = await buildFinancialContext(userId);
  const system = buildSystemPrompt(await withFound(userId, String(message), await withTips(userId, context.text)));

  const history = await AiConversation.getMessages(conversation.id);
  const promptMessages = history
    .slice(-HISTORY_MESSAGE_LIMIT)
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .map((m) => ({ role: m.role, content: m.content }));

  // Запрос к провайдеру.
  const result = await provider.chat({
    system,
    messages: promptMessages,
    maxTokens: 900,
  });
  const reply = (result && result.text) || '';

  // Сохраняем ответ ассистента.
  await AiConversation.addMessage(conversation.id, 'assistant', reply);

  const messages = await AiConversation.getMessages(conversation.id);
  return { conversationId: conversation.id, reply, messages };
}

// --------------------------------------------------------------------------
// chatStream — как chat(), но отдаёт ответ ПОТОКОВО через колбэки.
// Провайдер сам по себе не стримит (chat() -> {text}), поэтому мы получаем
// финальный текст и режем его на чанки, эмулируя токен-за-токеном вывод.
// Структура сделана под реальный стриминг: если провайдер однажды получит
// provider.chatStream({...}, onChunk), достаточно подменить блок генерации.
//
//   userId, conversationId, message — как в chat()
//   callbacks: {
//     onStart?({ conversationId }),
//     onChunk(textPiece),
//     onDone({ conversationId, reply, messages }),
//   }
//   callbacks.signal?: AbortSignal — клиент ушёл: апстрим отменяется, ответ ассистента
//     НЕ сохраняется, onDone не вызывается; возвращается { conversationId, aborted: true }.
// Возвращает { conversationId, reply, messages } (то же, что chat()).
// Сообщения сохраняются в БД ПОСЛЕ полной генерации (как и в chat()).
// --------------------------------------------------------------------------

async function chatStream(userId, conversationId, message, callbacks = {}) {
  const onStart = typeof callbacks.onStart === 'function' ? callbacks.onStart : () => {};
  const onChunk = typeof callbacks.onChunk === 'function' ? callbacks.onChunk : () => {};
  const onDone = typeof callbacks.onDone === 'function' ? callbacks.onDone : () => {};
  const signal = callbacks.signal || null;
  const aborted = () => Boolean(signal && signal.aborted);

  if (!message || !String(message).trim()) {
    throw new AppError(400, 'EMPTY_MESSAGE', 'Message must not be empty');
  }
  if (!provider.isConfigured()) {
    throw new AppError(503, 'AI_NOT_CONFIGURED', 'AI provider not configured');
  }

  // Резолвим/создаём разговор; проверяем владение, если передан id.
  let conversation = null;
  if (conversationId) {
    conversation = await AiConversation.findById(conversationId);
    if (!conversation) {
      throw new AppError(404, 'CONVERSATION_NOT_FOUND', 'Conversation not found');
    }
    if (conversation.user_id !== userId) {
      throw new AppError(403, 'FORBIDDEN', 'Not your conversation');
    }
  } else {
    const title = String(message).trim().slice(0, 60);
    conversation = await AiConversation.create(userId, title);
  }

  onStart({ conversationId: conversation.id });

  await AiConversation.addMessage(conversation.id, 'user', String(message));

  const context = await buildFinancialContext(userId);
  const system = buildSystemPrompt(await withFound(userId, String(message), await withTips(userId, context.text)));

  const history = await AiConversation.getMessages(conversation.id);
  const promptMessages = history
    .slice(-HISTORY_MESSAGE_LIMIT)
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .map((m) => ({ role: m.role, content: m.content }));

  if (aborted()) return { conversationId: conversation.id, aborted: true };

  let reply = '';
  if (typeof provider.chatStream === 'function') {
    // Real token streaming. The provider itself falls back to chunking when the
    // selected backend has no stream path, so callers see one contract.
    try {
      const result = await provider.chatStream(
        { system, messages: promptMessages, maxTokens: 900, signal: signal || undefined },
        onChunk
      );
      reply = (result && result.text) || '';
    } catch (err) {
      if (aborted()) return { conversationId: conversation.id, aborted: true };
      throw err;
    }
  } else {
    // Legacy provider contract (chat() only): emulate streaming by chunking the final text.
    const result = await provider.chat({
      system,
      messages: promptMessages,
      maxTokens: 900,
    });
    reply = (result && result.text) || '';
    for (const piece of chunkText(reply, STREAM_CHUNK_SIZE)) {
      if (aborted()) break;
      onChunk(piece);
    }
  }

  if (aborted()) return { conversationId: conversation.id, aborted: true };

  await AiConversation.addMessage(conversation.id, 'assistant', reply);
  const messages = await AiConversation.getMessages(conversation.id);

  const done = { conversationId: conversation.id, reply, messages };
  onDone(done);
  return done;
}

// Нарезка текста на чанки фиксированного размера (по символам, без потери данных).
function chunkText(text, size = STREAM_CHUNK_SIZE) {
  const str = String(text == null ? '' : text);
  const n = Math.max(1, Number(size) || STREAM_CHUNK_SIZE);
  const chunks = [];
  for (let i = 0; i < str.length; i += n) {
    chunks.push(str.slice(i, i + n));
  }
  return chunks;
}

// --------------------------------------------------------------------------
// autoCategorize — для неразмеченных транзакций (category IS NULL/'') просит
// LLM назначить категорию ИЗ существующих категорий пользователя.
//
// Заземление: список валидных категорий формируется из таблицы categories
// (плюс категории, реально встречающиеся в транзакциях пользователя). LLM
// возвращает строгий JSON-маппинг tx_id -> category_name; всё, что не входит
// в разрешённый список, отбрасывается. НИЧЕГО не пишем в БД — только suggestions.
//
// Возвращает {
//   suggestions: [{ transactionId, description, amount, type, suggestedCategory }],
//   categories: [<allowed category names>],
//   uncategorizedCount,
//   aiUsed: bool
// }
// --------------------------------------------------------------------------

async function getUserCategoryNames(userId) {
  // Категории из справочника пользователя.
  const fromTable = await query(
    `SELECT DISTINCT name FROM categories WHERE user_id = ? AND name IS NOT NULL AND TRIM(name) <> ''`,
    [userId]
  );
  // Категории, реально использованные в транзакциях (на случай пустого справочника).
  const fromTx = await query(
    `SELECT DISTINCT category AS name FROM transactions
      WHERE user_id = ? AND category IS NOT NULL AND TRIM(category) <> ''`,
    [userId]
  );
  const set = new Map(); // lowercase -> original casing (первое вхождение)
  for (const r of [...fromTable, ...fromTx]) {
    const name = String(r.name || '').trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (!set.has(key)) set.set(key, name);
  }
  return [...set.values()];
}

async function getUncategorizedTransactions(userId, limit = AUTOCAT_TX_LIMIT) {
  return query(
    `SELECT id, date, description, amount, type
       FROM transactions
      WHERE user_id = ?
        AND (category IS NULL OR TRIM(category) = '')
      ORDER BY date DESC, id DESC
      LIMIT ?`,
    [userId, limit]
  );
}

async function autoCategorize(userId, opts = {}) {
  const limit = opts.limit || AUTOCAT_TX_LIMIT;
  const categories = await getUserCategoryNames(userId);
  const uncategorized = await getUncategorizedTransactions(userId, limit);

  const base = {
    suggestions: [],
    categories,
    uncategorizedCount: uncategorized.length,
    aiUsed: false,
  };

  // Нечего размечать или некуда размечать — возвращаем пусто без обращения к LLM.
  if (!uncategorized.length || !categories.length) {
    return base;
  }
  if (!provider.isConfigured()) {
    throw new AppError(503, 'AI_NOT_CONFIGURED', 'AI provider not configured');
  }

  // Разрешённый набор (lowercase -> канон. написание) для строгой валидации.
  const allowed = new Map(categories.map((c) => [c.toLowerCase(), c]));

  const system = [
    'You are a precise transaction categorizer for a personal-finance app.',
    'You will receive a fixed list of ALLOWED categories and a list of transactions.',
    'Assign each transaction the single best-fitting category STRICTLY from the allowed list.',
    'RULES:',
    '- Use ONLY category names from the allowed list, copied verbatim.',
    '- If no allowed category fits a transaction, omit it from the output.',
    '- Do NOT invent categories. Do NOT add commentary.',
    '- Respond with ONLY a JSON object mapping transaction id (as string) to category name.',
    '  Example: {"12":"Groceries","15":"Transport"}',
  ].join('\n');

  const allowedList = categories.map((c) => `- ${c}`).join('\n');
  const txList = uncategorized
    .map(
      (t) =>
        `#${t.id} | ${t.date} | ${t.type} | ${money.round(t.amount)} | ${String(t.description || '').slice(0, 80)}`
    )
    .join('\n');

  const userMsg = [
    'ALLOWED CATEGORIES:',
    allowedList,
    '',
    'TRANSACTIONS (id | date | type | amount | description):',
    txList,
    '',
    'Return ONLY the JSON object mapping transaction id to an allowed category name.',
  ].join('\n');

  const result = await provider.chat({
    system,
    messages: [{ role: 'user', content: userMsg }],
    maxTokens: 1000,
  });

  const mapping = parseCategoryMapping((result && result.text) || '');

  // Индексируем неразмеченные для обогащения предложений и проверки принадлежности.
  const byId = new Map(uncategorized.map((t) => [String(t.id), t]));
  const suggestions = [];
  for (const [txId, rawCat] of Object.entries(mapping)) {
    const tx = byId.get(String(txId));
    if (!tx) continue; // не наша/не из этого батча транзакция — игнор
    const canonical = allowed.get(String(rawCat || '').toLowerCase());
    if (!canonical) continue; // категория вне разрешённого списка — отбрасываем
    suggestions.push({
      transactionId: tx.id,
      description: tx.description,
      amount: money.round(tx.amount),
      type: tx.type,
      suggestedCategory: canonical,
    });
  }

  return { ...base, suggestions, aiUsed: true };
}

// Робастный парсер JSON-ответа модели: вытаскивает первый JSON-объект,
// терпит обрамляющий текст и ```json fences```. Возвращает {} при провале.
function parseCategoryMapping(text) {
  if (!text) return {};
  let raw = String(text).trim();
  // снять markdown-ограждение, если есть
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) raw = fence[1].trim();
  // если вокруг JSON есть мусор — берём от первой { до последней }
  if (raw[0] !== '{') {
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    if (start === -1 || end === -1 || end <= start) return {};
    raw = raw.slice(start, end + 1);
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    return {};
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  const out = {};
  for (const [k, v] of Object.entries(parsed)) {
    if (v == null) continue;
    out[String(k)] = String(v);
  }
  return out;
}

// --------------------------------------------------------------------------
// applyCategorizations — применяет ПРИНЯТЫЕ пользователем назначения к БД.
// Принимает массив [{ transactionId, category }]; для каждой пары:
//   - проверяем, что транзакция принадлежит userId И сейчас не размечена
//     (защита от перетирания существующих категорий и от чужих транзакций),
//   - обновляем category параметризованным UPDATE.
// Возвращает { applied: <число>, appliedIds: [...] }.
// --------------------------------------------------------------------------

async function applyCategorizations(userId, accepted = []) {
  if (!Array.isArray(accepted) || !accepted.length) {
    return { applied: 0, appliedIds: [] };
  }

  const appliedIds = [];
  for (const item of accepted) {
    if (!item) continue;
    const txId = item.transactionId;
    const category = item.category != null ? String(item.category).trim() : '';
    if (txId == null || !category) continue;

    // Применяем только к НЕразмеченным транзакциям этого пользователя.
    const res = await run(
      `UPDATE transactions
          SET category = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND user_id = ?
          AND (category IS NULL OR TRIM(category) = '')`,
      [category, txId, userId]
    );
    if (res && res.changes > 0) {
      appliedIds.push(Number(txId));
    }
  }

  return { applied: appliedIds.length, appliedIds };
}

// --------------------------------------------------------------------------
// monthlyNarrative — короткая «история денег» за месяц на естественном языке.
//   month — 'YYYY-MM' (по умолчанию текущий календарный месяц UTC).
// Сначала детерминированно собираем факты ИЗ реальных транзакций месяца
// (доход/расход/нетто/топ-категории/крупнейшая трата), затем (если провайдер
// настроен) просим LLM рассказать короткую историю, заземлённую на эти факты.
//
// Возвращает { month, stats, narrative, aiUsed }.
// narrative — текст модели, либо детерминированный фолбэк без сети.
// --------------------------------------------------------------------------

function normalizeMonth(month) {
  const m = String(month || '').trim();
  if (/^\d{4}-\d{2}$/.test(m)) return m;
  const now = new Date();
  const y = now.getUTCFullYear();
  const mo = String(now.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${mo}`;
}

async function getMonthTransactions(userId, month) {
  // SQLite: t.date хранится как TEXT 'YYYY-MM-DD...'; матчим префикс месяца.
  return query(
    `SELECT t.id, t.date, t.description, t.category, t.amount, t.type, a.currency AS currency
       FROM transactions t
       LEFT JOIN accounts a ON a.id = t.account_id
      WHERE t.user_id = ?
        AND substr(t.date, 1, 7) = ?
      ORDER BY t.date ASC, t.id ASC`,
    [userId, month]
  );
}

async function buildMonthStats(userId, month) {
  const { rows: txs, currency } = await withBase(userId, await getMonthTransactions(userId, month));

  const incomeList = txs.filter((t) => t.type === 'income').map((t) => t.base);
  const expenseList = txs.filter((t) => t.type === 'expense').map((t) => t.base);

  const totalIncome = money.sum(incomeList);
  const totalExpense = money.sum(expenseList);
  const netFlow = money.sub(totalIncome, totalExpense);

  // Топ-категории расходов за месяц.
  const catMap = new Map();
  for (const t of txs) {
    if (t.type !== 'expense') continue;
    const cat = (t.category && String(t.category).trim()) || 'Uncategorized';
    const prev = catMap.get(cat) || { total: 0, count: 0 };
    catMap.set(cat, {
      total: money.add(prev.total, t.base),
      count: prev.count + 1,
    });
  }
  const topCategories = [...catMap.entries()]
    .map(([category, v]) => ({ category, total: money.round(v.total), txCount: v.count }))
    .sort((a, b) => b.total - a.total)
    .slice(0, TOP_CATEGORIES_LIMIT);

  // Крупнейшая отдельная трата месяца.
  let largestExpense = null;
  for (const t of txs) {
    if (t.type !== 'expense') continue;
    const amt = t.base;
    if (!largestExpense || amt > largestExpense.amount) {
      largestExpense = {
        amount: money.round(amt),
        description: t.description,
        category: (t.category && String(t.category).trim()) || 'Uncategorized',
        date: t.date,
      };
    }
  }

  const savingsRate =
    totalIncome > 0 ? money.round((netFlow / totalIncome) * 100) : 0;

  return {
    currency,
    transactionsCount: txs.length,
    totalIncome,
    totalExpense,
    netFlow,
    savingsRate,
    topCategories,
    largestExpense,
  };
}

function renderNarrativeFallback(month, stats) {
  if (!stats.transactionsCount) {
    return `No transactions recorded for ${month}. Add some activity to get a money story.`;
  }
  const cash = (v) => `${Number(v).toLocaleString('en-CA', { maximumFractionDigits: 2 })} ${stats.currency}`;
  const parts = [];
  parts.push(
    `In ${month} you earned ${cash(stats.totalIncome)} and spent ${cash(stats.totalExpense)}, ` +
      `for a net ${stats.netFlow >= 0 ? 'surplus' : 'shortfall'} of ${cash(Math.abs(stats.netFlow))} (savings rate ${stats.savingsRate}%).`
  );
  if (stats.topCategories.length) {
    const top = stats.topCategories[0];
    parts.push(`Your biggest spending category was ${top.category} at ${cash(top.total)}.`);
  }
  if (stats.largestExpense) {
    parts.push(
      `The single largest expense was ${cash(stats.largestExpense.amount)} on "${stats.largestExpense.description || stats.largestExpense.category}".`
    );
  }
  return parts.join(' ');
}

async function monthlyNarrative(userId, month) {
  const normMonth = normalizeMonth(month);
  const stats = await buildMonthStats(userId, normMonth);

  let narrative = renderNarrativeFallback(normMonth, stats);
  let aiUsed = false;

  if (stats.transactionsCount && provider.isConfigured()) {
    const factLines = [
      `Month: ${normMonth}`,
      `All amounts are in ${stats.currency}`,
      `Income: ${stats.totalIncome}`,
      `Expense: ${stats.totalExpense}`,
      `Net: ${stats.netFlow}`,
      `Savings rate: ${stats.savingsRate}%`,
      `Transactions: ${stats.transactionsCount}`,
    ];
    if (stats.topCategories.length) {
      factLines.push('Top spending categories:');
      stats.topCategories.forEach((c) =>
        factLines.push(`- ${c.category}: ${c.total} (${c.txCount} tx)`)
      );
    }
    if (stats.largestExpense) {
      factLines.push(
        `Largest expense: ${stats.largestExpense.amount} on "${stats.largestExpense.description || ''}" [${stats.largestExpense.category}]`
      );
    }

    const system = [
      "You are the user's personal AI Financial CFO. Write a SHORT monthly money story.",
      'GROUNDING RULES:',
      '- Use ONLY the facts/numbers provided below. Do NOT invent figures.',
      '- 3-5 sentences, warm but pragmatic, plain language (no markdown headings).',
      '- Mention the net result, the top spending area, and one concrete suggestion.',
      '',
      factLines.join('\n'),
    ].join('\n');

    const result = await provider.chat({
      system,
      messages: [
        { role: 'user', content: `Tell me the story of my money in ${normMonth}.` },
      ],
      maxTokens: 500,
    });
    const text = (result && result.text || '').trim();
    if (text) {
      narrative = text;
      aiUsed = true;
    }
  }

  return { month: normMonth, stats, narrative, aiUsed };
}

// --------------------------------------------------------------------------
// buildFinancialPlan — проактивный, структурированный финансовый ПЛАН (CFO-коучинг):
// целевая норма сбережений, конкретные сокращения по категориям, график
// финансирования целей, стратегия погашения долгов и топ-3 действия на месяц.
// Это НЕ реактивный чат и НЕ просто аналитика — это план действий.
// Возвращает { context, plan, planText }. planText=null если провайдер не настроен
// (детерминированный каркас plan полезен и без сети). `now` опционален (для тестов).
// --------------------------------------------------------------------------
function monthsBetween(from, to) {
  const a = from instanceof Date ? from : new Date(from);
  const b = to instanceof Date ? to : new Date(to);
  if (isNaN(a.getTime()) || isNaN(b.getTime())) return null;
  return (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth());
}

// What a usual month looks like: the average of up to three last full months, in the base currency.
// The plan used to call «the last 30 transactions» a month: four months of +1,700 read as 6,800/mo (22.12).
// A month the data starts in the middle of is not full; with no full month, the current one so far counts.
async function usualMonth(userId, reference = new Date()) {
  const cf = cashflowOnly('t');
  const raw = await query(
    `SELECT substr(t.date, 1, 7) AS month, t.type AS type, COALESCE(t.category, 'Uncategorized') AS category,
            a.currency AS currency, SUM(ABS(t.amount)) AS total, COUNT(*) AS tx_count, MIN(t.date) AS first
       FROM transactions t
       LEFT JOIN accounts a ON a.id = t.account_id
      WHERE t.user_id = ?${cf.sql}
      GROUP BY substr(t.date, 1, 7), t.type, COALESCE(t.category, 'Uncategorized'), a.currency`,
    [userId, ...cf.params]
  );
  const { rows, currency } = await withBase(userId, raw, 'total');
  const thisMonth = `${reference.getFullYear()}-${String(reference.getMonth() + 1).padStart(2, '0')}`;
  const index = (m) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1;
  const past = rows.filter((r) => r.month <= thisMonth);
  const first = past.map((r) => String(r.first)).sort()[0] || '';
  const partial = await partialMonths(userId); // a card added on the 28th makes that month partial too
  const full = [...new Set(past.map((r) => r.month))].sort().filter((m) => m < thisMonth && !partial.has(m));
  let from; let to;
  if (full.length) {
    to = full[full.length - 1];
    from = full.find((m) => index(m) > index(to) - 3);
  } else {
    from = to = past.some((r) => r.month === thisMonth) ? thisMonth : (first.slice(0, 7) || thisMonth);
  }
  const months = index(to) - index(from) + 1;
  let income = 0; let expense = 0;
  const cats = new Map();
  for (const r of past) {
    if (r.month < from || r.month > to) continue;
    if (r.type === 'income') { income = money.add(income, r.base); continue; }
    expense = money.add(expense, r.base);
    const c = cats.get(r.category) || { category: r.category, total: 0, txCount: 0 };
    c.total = money.add(c.total, r.base);
    c.txCount += r.tx_count;
    cats.set(r.category, c);
  }
  income = money.round(income / months);
  expense = money.round(expense / months);
  return {
    currency, income, expense, net: money.sub(income, expense),
    categories: [...cats.values()].map((c) => ({ ...c, total: money.round(c.total / months) })).sort((a, b) => b.total - a.total),
    basis: { from, to, months, soFar: to === thisMonth },
  };
}

// The same month in words for the model, so its text and the figures on screen agree.
function monthFacts(m) {
  const span = m.basis.soFar ? `${m.basis.to} so far` : `average of ${m.basis.from} to ${m.basis.to}`;
  return `My usual month (${span}, ${m.currency}): income ${m.income}, expense ${m.expense}, net ${m.net}. ` +
    `By category: ${m.categories.slice(0, TOP_CATEGORIES_LIMIT).map((c) => `${c.category} ${c.total}`).join(', ') || 'none'}.`;
}

async function buildFinancialPlan(userId, { now } = {}) {
  const reference = now ? (now instanceof Date ? now : new Date(now)) : new Date();
  const context = await buildFinancialContext(userId);
  const [goals, debts, month] = await Promise.all([
    getGoals(userId),
    getDebts(userId),
    usualMonth(userId, reference),
  ]);
  const { income, expense, net, basis } = month;
  const topCategories = month.categories.slice(0, TOP_CATEGORIES_LIMIT);
  const currentSavingsRate = income > 0 ? money.round((net / income) * 100) : 0;
  // Тянемся к 20% сбережений (или держим текущий, если он уже выше).
  const targetSavingsRate = Math.max(currentSavingsRate, 20);
  // Already above the target: keep the present sum itself, a rounded rate asked to «cut 0.14».
  const targetMonthlySavings = currentSavingsRate >= 20 ? net : money.round((income * targetSavingsRate) / 100);
  const savingsGap = money.round(targetMonthlySavings - net); // >0 => нужно ужаться

  // Финансирование целей: сколько в месяц нужно, чтобы успеть к target_date.
  const conv = await fx.converterForUser(userId);
  const rate = await ratesToBase(conv, [...goals, ...debts]);
  const goalPlans = goals
    .filter((g) => !g.is_completed)
    .map((g) => {
      const remaining = money.sub(g.target_amount, g.current_amount || 0);
      const months = g.target_date ? monthsBetween(reference, g.target_date) : null;
      const monthlyNeeded = months && months > 0 ? money.round(remaining / months) : null;
      return {
        name: g.name,
        currency: g.currency,
        remaining,
        targetDate: g.target_date || null,
        monthsLeft: months,
        monthlyNeeded,
        onTrackHint: monthlyNeeded === null ? 'no-date' : (monthlyNeeded * rate(g.currency) <= net ? 'affordable' : 'stretch'),
      };
    });

  // Стратегия долгов: остаток = amount - paid_amount, по убыванию остатка.
  const debtPlans = debts
    .filter((d) => !d.is_paid)
    .map((d) => ({
      name: d.name,
      type: d.type,
      currency: d.currency,
      remaining: money.round(money.sub(d.amount, d.paid_amount || 0)),
      dueDate: d.due_date || null,
    }))
    .sort((a, b) => b.remaining * rate(b.currency) - a.remaining * rate(a.currency));

  const plan = {
    currency: conv.baseCurrency,
    basis,
    monthlyIncome: income,
    monthlyExpense: expense,
    monthlyNet: net,
    currentSavingsRate,
    targetSavingsRate,
    targetMonthlySavings,
    savingsGap,
    goals: goalPlans,
    debts: debtPlans,
    totalDebt: money.round(money.sum(debtPlans.map((d) => d.remaining * rate(d.currency)))),
    topCategories,
  };

  let planText = null;
  if (provider.isConfigured()) {
    const system = buildSystemPrompt(context.text);
    const userMsg = [
      'Build me a concrete, prioritized MONTHLY FINANCIAL PLAN based STRICTLY on my data above.',
      monthFacts(month),
      'Structure it as short sections with bullet points:',
      '1) Savings target — recommend a monthly savings amount and rate, and whether I am on track.',
      '2) Where to cut — 2-3 SPECIFIC spending categories to trim, each with a concrete amount and a realistic new target.',
      '3) Goals — for each savings goal, how much per month to hit it on time (or flag if the date is unrealistic).',
      '4) Debt strategy — the order to pay off my debts and why.',
      '5) Top 3 actions to take THIS month, most impactful first.',
      'Use my real numbers and currency. Be specific, encouraging, and brief.',
    ].join('\n');
    const result = await provider.chat({
      system,
      messages: [{ role: 'user', content: userMsg }],
      maxTokens: 1100,
    });
    planText = (result && result.text) || '';
  }

  return { context: context.text, plan, planText };
}

// --------------------------------------------------------------------------
// simulateScenario — «что если»: пользователь урезает категории на % и/или
// откладывает доп. сумму в месяц; считаем влияние на расходы/сбережения и на
// сроки достижения целей, плюс короткий ИИ-комментарий.
//   scenario = { cuts: [{ category, percent }], extraMonthlySaving }
// Возвращает { result, narrative }. narrative=null без провайдера / без изменений.
// --------------------------------------------------------------------------
async function simulateScenario(userId, scenario = {}, { now } = {}) {
  const reference = now ? (now instanceof Date ? now : new Date(now)) : new Date();
  const context = await buildFinancialContext(userId);
  const [goals, month] = await Promise.all([getGoals(userId), usualMonth(userId, reference)]);
  const { income, expense, net, basis } = month;
  const topCategories = month.categories;

  const catSpend = {};
  topCategories.forEach((c) => { catSpend[c.category] = c.total; });

  const cuts = Array.isArray(scenario.cuts) ? scenario.cuts : [];
  const extraMonthlySaving = Math.max(0, Number(scenario.extraMonthlySaving) || 0);

  let totalCut = 0;
  const appliedCuts = cuts.map((cut) => {
    const category = cut.category;
    const percent = Math.max(0, Math.min(100, Number(cut.percent) || 0));
    const currentSpend = money.round(catSpend[category] || 0);
    const monthlySaved = money.round((currentSpend * percent) / 100);
    totalCut = money.round(totalCut + monthlySaved);
    return { category, percent, currentSpend, monthlySaved };
  });

  const monthlyFreed = money.round(totalCut + extraMonthlySaving);
  const newExpense = money.round(expense - totalCut);
  const newNet = money.round(net + monthlyFreed);
  const baselineRate = income > 0 ? money.round((net / income) * 100) : 0;
  const newRate = income > 0 ? money.round((newNet / income) * 100) : 0;

  const conv = await fx.converterForUser(userId);
  const rate = await ratesToBase(conv, goals);
  const goalImpact = goals
    .filter((g) => !g.is_completed)
    .map((g) => {
      const remaining = money.sub(g.target_amount, g.current_amount || 0);
      const inBase = remaining * rate(g.currency);
      const monthsBaseline = net > 0 ? Math.ceil(inBase / net) : null;
      const monthsScenario = newNet > 0 ? Math.ceil(inBase / newNet) : null;
      const monthsToDate = g.target_date ? monthsBetween(reference, g.target_date) : null;
      const requiredByDate = monthsToDate && monthsToDate > 0 ? money.round(remaining / monthsToDate) : null;
      return {
        name: g.name,
        currency: g.currency,
        remaining,
        monthsBaseline,
        monthsScenario,
        monthsSaved: monthsBaseline !== null && monthsScenario !== null ? monthsBaseline - monthsScenario : null,
        requiredByDate,
        feasibleByDate: requiredByDate === null ? null : requiredByDate * rate(g.currency) <= newNet,
      };
    });

  const result = {
    currency: conv.baseCurrency,
    basis,
    income,
    baseline: { monthlyExpense: expense, monthlyNet: net, savingsRate: baselineRate },
    scenario: { monthlyExpense: newExpense, monthlyNet: newNet, savingsRate: newRate, monthlyFreed },
    cuts: appliedCuts,
    extraMonthlySaving,
    goals: goalImpact,
  };

  let narrative = null;
  if (provider.isConfigured() && (appliedCuts.length || extraMonthlySaving)) {
    const system = buildSystemPrompt(context.text);
    const changes = appliedCuts
      .map((c) => `cut ${c.category} by ${c.percent}% (saves ${c.monthlySaved})`)
      .concat(extraMonthlySaving ? [`save an extra ${extraMonthlySaving}/month`] : [])
      .join('; ');
    const userMsg =
      `${monthFacts(month)} WHAT-IF scenario: if I ${changes}, my monthly savings would change from ${net} to ${newNet} ` +
      `(rate ${baselineRate}% -> ${newRate}%). In 2-3 short sentences, tell me the impact on my goals and ` +
      `whether this is worth it. Use my real numbers, be encouraging and concrete.`;
    const r = await provider.chat({
      system,
      messages: [{ role: 'user', content: userMsg }],
      maxTokens: 500,
    });
    narrative = (r && r.text) || '';
  }

  return { result, narrative };
}

module.exports = {
  buildFinancialContext,
  buildFinancialPlan,
  simulateScenario,
  buildSystemPrompt,
  analyzeSpending,
  chat,
  // Wave-2: стриминг, авто-категоризация, месячная сводка
  chatStream,
  autoCategorize,
  applyCategorizations,
  monthlyNarrative,
  // экспорт внутренних хелперов для тестов/повторного использования
  getRecentTransactions,
  getTopSpendingCategories,
  getUncategorizedTransactions,
  getUserCategoryNames,
  buildMonthStats,
  chunkText,
  parseCategoryMapping,
};
