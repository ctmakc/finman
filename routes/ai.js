// routes/ai.js — F4 AI Financial CFO (+ Wave-2: streaming, autocat, summary).
// Монтируется в server.js как: apiAuthMiddleware, requireTier('pro'), aiRoutes
// => к моменту хендлера req.user уже заполнен и тариф >= pro проверен.
//
// Эндпоинты:
//   POST /api/ai/chat         body { conversationId?, message } -> { conversationId, reply, messages }
//   POST /api/ai/chat/stream  body { conversationId?, message } -> text/event-stream (SSE)
//                             события: start | chunk | done | error
//   GET  /api/ai/insights     -> { analysis, insight }   (анализ трат, заземлённый на данные)
//   GET  /api/ai/categorize   -> { suggestions, categories, uncategorizedCount, aiUsed }
//   POST /api/ai/categorize   body { accepted: [{transactionId, category}] } -> { applied, appliedIds }
//   GET  /api/ai/summary      ?month=YYYY-MM -> { month, stats, narrative, aiUsed }
//   GET  /api/ai/conversations              -> список разговоров пользователя
//   GET  /api/ai/digest                     -> { digest, alerts }  deterministic signals (PORT_PLAN A8)
//   GET  /api/ai/alerts                     -> { alerts }
//   GET  /api/ai/insights/monthly ?month=YYYY-MM&refresh=1 -> { insight, cached, aiUsed }  (cached in ai_insights)
//   GET  /api/ai/insights/weekly            -> { brief, totalSpent, totalEarned, transactionCount, aiUsed }
//   GET  /api/ai/conversations/:id          -> разговор с сообщениями
//   GET  /api/ai/opt-in                     -> { optIn, needsNotice, aiConfigured, provider, own }
//   POST /api/ai/opt-in  body { enabled, notice } -> { optIn, needsNotice }
//
// AI consent (users.ai_opt_in + ai_notice_at): nothing goes to the AI provider until the
// person turned AI on from the screen that says what is sent (POST /opt-in with
// enabled:true AND notice:true). Opening the AI page or pressing an AI button does not
// turn it on: the dashboard stories stay deterministic, the AI actions answer 403
// AI_CONSENT_REQUIRED.
//
// Если AI-провайдер не настроен — корректный 503 AI_NOT_CONFIGURED (через AppError).
// Ошибки бросаются как AppError и форматируются центральным errorHandler.

const express = require('express');
const router = express.Router();

const { ok } = require('../lib/respond');
const { AppError } = require('../middleware/error');
const aiService = require('../services/aiService');
const provider = require('../lib/ai/provider');
const AiConversation = require('../models/aiConversation');
const User = require('../models/user');
const insights = require('../services/financialInsights');

// Обёртка для async-хендлеров: пробрасывает ошибки в errorHandler.
function wrap(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

// Guard for every action that sends data to the provider. Without a provider there is
// nothing to send, so the deterministic answers stay available.
async function requireConsent(req) {
  if (!provider.isConfigured()) return;
  if (!(await User.getAiOptIn(req.user.id))) {
    throw new AppError(403, 'AI_CONSENT_REQUIRED', 'Turn on AI features first: the AI page shows what is sent.');
  }
}

// GET /api/ai/opt-in — whether the user's data may be sent, and to whom.
router.get(
  '/opt-in',
  wrap(async (req, res) => {
    const state = await User.getAiState(req.user.id);
    const info = typeof provider.describe === 'function' ? provider.describe() : {};
    return ok(res, {
      ...state,
      aiConfigured: provider.isConfigured(),
      provider: info.provider,
      own: Boolean(info.own),
    });
  })
);

// POST /api/ai/opt-in — body { enabled: boolean, notice: boolean }.
// Turning on needs notice:true (the explanation was on screen). A cached older page that
// posts a bare { enabled: true } when the AI tab opens changes nothing.
router.post(
  '/opt-in',
  wrap(async (req, res) => {
    const body = req.body || {};
    if (typeof body.enabled !== 'boolean') {
      throw new AppError(400, 'INVALID_BODY', 'Field "enabled" must be a boolean');
    }
    if (!body.enabled || body.notice === true) {
      await User.setAiOptIn(req.user.id, body.enabled);
    }
    return ok(res, await User.getAiState(req.user.id));
  })
);

// POST /api/ai/chat — диалог с CFO.
router.post(
  '/chat',
  wrap(async (req, res) => {
    const { conversationId, message } = req.body || {};
    if (!message || !String(message).trim()) {
      throw new AppError(400, 'EMPTY_MESSAGE', 'Field "message" is required');
    }
    if (String(message).length > 8000) {
      throw new AppError(400, 'MESSAGE_TOO_LONG', 'Message is too long (max 8000 characters)');
    }
    if (!provider.isConfigured()) {
      throw new AppError(503, 'AI_NOT_CONFIGURED', 'AI provider not configured');
    }
    await requireConsent(req);
    const result = await aiService.chat(req.user.id, conversationId, message);
    return ok(res, result);
  })
);

// POST /api/ai/chat/stream — потоковый диалог через Server-Sent Events.
// Тело: { conversationId?, message }. Ответ: text/event-stream.
// События (каждое — `event: <name>\ndata: <json>\n\n`):
//   start { conversationId }
//   chunk { text }            (несколько; склейка даёт полный ответ)
//   done  { conversationId, reply }
//   error { code, message }   (если генерация упала после открытия потока)
// Валидацию входа/конфиг провайдера делаем ДО открытия SSE, чтобы вернуть
// нормальный JSON-код ошибки (400/503) через errorHandler.
router.post(
  '/chat/stream',
  wrap(async (req, res) => {
    const { conversationId, message } = req.body || {};
    if (!message || !String(message).trim()) {
      throw new AppError(400, 'EMPTY_MESSAGE', 'Field "message" is required');
    }
    if (String(message).length > 8000) {
      throw new AppError(400, 'MESSAGE_TOO_LONG', 'Message is too long (max 8000 characters)');
    }
    if (!provider.isConfigured()) {
      throw new AppError(503, 'AI_NOT_CONFIGURED', 'AI provider not configured');
    }
    await requireConsent(req);

    // Client disconnect -> abort the upstream generation (no tokens burnt for nobody,
    // nothing half-written saved). res 'close' before the response finished = client gone
    // (req 'close' fires once the body is consumed on modern Node, so it is not usable).
    const ac = new AbortController();
    res.on('close', () => {
      if (!res.writableFinished) ac.abort();
    });

    // Открываем SSE-поток.
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    if (typeof res.flushHeaders === 'function') res.flushHeaders();

    const send = (event, data) => {
      if (ac.signal.aborted || res.writableEnded) return;
      res.write(`event: ${event}\n`);
      res.write(`data: ${JSON.stringify(data)}\n\n`);
    };

    try {
      await aiService.chatStream(req.user.id, conversationId, message, {
        signal: ac.signal,
        onStart: ({ conversationId: cid }) => send('start', { conversationId: cid }),
        onChunk: (text) => send('chunk', { text }),
        onDone: ({ conversationId: cid, reply }) =>
          send('done', { conversationId: cid, reply }),
      });
    } catch (err) {
      // Поток уже открыт — отдаём ошибку как SSE-событие, затем закрываем.
      send('error', {
        code: err.code || 'AI_STREAM_FAILED',
        message: err.message || 'Streaming failed',
      });
    } finally {
      if (!res.writableEnded) res.end();
    }
  })
);

// GET /api/ai/categorize — предложения авто-категоризации (без записи в БД).
router.get(
  '/categorize',
  wrap(async (req, res) => {
    await requireConsent(req);
    const result = await aiService.autoCategorize(req.user.id);
    return ok(res, result);
  })
);

// POST /api/ai/categorize — применить ПРИНЯТЫЕ назначения категорий.
// Тело: { accepted: [{ transactionId, category }, ...] }.
router.post(
  '/categorize',
  wrap(async (req, res) => {
    const accepted = (req.body && req.body.accepted) || [];
    if (!Array.isArray(accepted)) {
      throw new AppError(400, 'INVALID_BODY', 'Field "accepted" must be an array');
    }
    const result = await aiService.applyCategorizations(req.user.id, accepted);
    return ok(res, result);
  })
);

// GET /api/ai/summary — месячная «история денег».
// Query: month=YYYY-MM (опционально; по умолчанию текущий месяц).
router.get(
  '/summary',
  wrap(async (req, res) => {
    const month = (req.query && req.query.month) || undefined;
    await requireConsent(req);
    const result = await aiService.monthlyNarrative(req.user.id, month);
    return ok(res, result);
  })
);

// --- PORT_PLAN A8: grounded digest + proactive alerts + monthly/weekly stories --------
// Deterministic endpoints work without an AI provider; the story endpoints degrade
// to a deterministic text (aiUsed:false) when no provider is configured.

// GET /api/ai/digest — the full deterministic digest + derived alerts.
router.get(
  '/digest',
  wrap(async (req, res) => {
    const digest = await insights.buildDigest(req.user.id);
    return ok(res, { digest, alerts: insights.deriveAlerts(digest) });
  })
);

// GET /api/ai/alerts — ranked actionable alerts only (for the dashboard strip).
router.get(
  '/alerts',
  wrap(async (req, res) => {
    const digest = await insights.buildDigest(req.user.id);
    return ok(res, { alerts: insights.deriveAlerts(digest), period: digest.period });
  })
);

// GET /api/ai/insights/monthly — monthly financial story, cached per user+month in ai_insights.
// Query: month=YYYY-MM (default: current month), refresh=1 to regenerate.
router.get(
  '/insights/monthly',
  wrap(async (req, res) => {
    const q = req.query || {};
    if (q.month !== undefined && !/^\d{4}-(0[1-9]|1[0-2])$/.test(String(q.month))) {
      throw new AppError(400, 'INVALID_MONTH', 'Query "month" must be YYYY-MM (month 01-12)');
    }
    const { optIn: aiOptIn, needsNotice } = await User.getAiState(req.user.id);
    const result = await insights.monthlyInsight(req.user.id, {
      month: q.month,
      refresh: q.refresh === '1' || q.refresh === 'true',
      allowAi: aiOptIn,
    });
    return ok(res, { ...result, aiConfigured: provider.isConfigured(), aiOptIn, needsNotice });
  })
);

// GET /api/ai/insights/weekly — last-7-days brief grounded on the digest.
router.get(
  '/insights/weekly',
  wrap(async (req, res) => {
    const { optIn: aiOptIn, needsNotice } = await User.getAiState(req.user.id);
    const result = await insights.weeklyBrief(req.user.id, { allowAi: aiOptIn });
    return ok(res, { ...result, aiConfigured: provider.isConfigured(), aiOptIn, needsNotice });
  })
);

// GET /api/ai/insights — анализ трат + (если провайдер настроен) ИИ-инсайт.
router.get(
  '/insights',
  wrap(async (req, res) => {
    await requireConsent(req);
    const result = await aiService.analyzeSpending(req.user.id);
    return ok(res, {
      analysis: result.analysis,
      insight: result.insight,
      aiConfigured: provider.isConfigured(),
    });
  })
);

// GET /api/ai/plan — проактивный финансовый план (CFO-коучинг): целевые сбережения,
// сокращения по категориям, финансирование целей, стратегия долгов, топ-3 действия.
router.get(
  '/plan',
  wrap(async (req, res) => {
    await requireConsent(req);
    const result = await aiService.buildFinancialPlan(req.user.id);
    return ok(res, {
      plan: result.plan,
      planText: result.planText,
      aiConfigured: provider.isConfigured(),
    });
  })
);

// POST /api/ai/whatif — симуляция «что если»: cuts[{category,percent}] + extraMonthlySaving.
router.post(
  '/whatif',
  wrap(async (req, res) => {
    const body = req.body || {};
    const scenario = {
      cuts: Array.isArray(body.cuts) ? body.cuts : [],
      extraMonthlySaving: body.extraMonthlySaving,
    };
    await requireConsent(req);
    const out = await aiService.simulateScenario(req.user.id, scenario);
    return ok(res, {
      result: out.result,
      narrative: out.narrative,
      aiConfigured: provider.isConfigured(),
    });
  })
);

// GET /api/ai/conversations — список разговоров пользователя.
router.get(
  '/conversations',
  wrap(async (req, res) => {
    const conversations = await AiConversation.findByUser(req.user.id);
    return ok(res, conversations);
  })
);

// GET /api/ai/conversations/:id — разговор с сообщениями (с проверкой владения).
router.get(
  '/conversations/:id',
  wrap(async (req, res) => {
    const conversation = await AiConversation.findById(req.params.id);
    if (!conversation) {
      throw new AppError(404, 'CONVERSATION_NOT_FOUND', 'Conversation not found');
    }
    if (conversation.user_id !== req.user.id) {
      throw new AppError(403, 'FORBIDDEN', 'Not your conversation');
    }
    const full = await AiConversation.getWithMessages(conversation.id);
    return ok(res, full);
  })
);

module.exports = router;
