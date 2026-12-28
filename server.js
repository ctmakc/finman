const express = require('express');
const path = require('path');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const session = require('express-session');
const passport = require('passport');
const jwt = require('jsonwebtoken');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { initDatabase, closeDatabase } = require('./db/database');
const config = require('./config/config');
const dotenv = require('dotenv');

// Загрузка переменных окружения
dotenv.config();

// Foundation: shared infra
const pinoHttp = require('pino-http');
const logger = require('./lib/logger');
const validateEnv = require('./lib/validateEnv');
const { requireTier } = require('./middleware/requireTier');
const { notFound, errorHandler } = require('./middleware/error');

// Fail-fast в проде, предупреждение в dev по обязательным секретам.
validateEnv();

// Импорт маршрутов API
const authRoutes = require('./routes/auth');
const accountsRoutes = require('./routes/accounts');
const transactionsRoutes = require('./routes/transactions');
const bankApiRoutes = require('./routes/bank-api');
const budgetsRoutes = require('./routes/budgets');
const recurringRoutes = require('./routes/recurring');
const currencyRoutes = require('./routes/currency');
const goalsRoutes = require('./routes/goals');
const debtsRoutes = require('./routes/debts');
const splitRoutes = require('./routes/split');
const notificationsRoutes = require('./routes/notifications');
const investmentsRoutes = require('./routes/investments');
const analyticsRoutes = require('./routes/analytics');
const exportRoutes = require('./routes/export');
const subscriptionsRoutes = require('./routes/subscriptions');
const networthRoutes = require('./routes/networth');
const receiptsRoutes = require('./routes/receipts');
const reportsRoutes = require('./routes/reports');
const calendarRoutes = require('./routes/calendar');
const widgetsRoutes = require('./routes/widgets');
const forecastRoutes = require('./routes/forecast');

// Foundation: новые роутеры (часть — стабы, заменяются feature-стримами)
const healthRoutes = require('./routes/health');
const aiRoutes = require('./routes/ai');
const billingRoutes = require('./routes/billing');
const syncRoutes = require('./routes/sync');
const anomaliesRoutes = require('./routes/anomalies');
const onboardingRoutes = require('./routes/onboarding');

// Wave-2 feature routers (self-auth внутри роутера).
const rulesRoutes = require('./routes/rules');
const reconcileRoutes = require('./routes/reconcile');
const apiV1Routes = require('./routes/apiV1');
const invoicesRoutes = require('./routes/invoices');

// Настройка Express
const app = express();
const PORT = config.port;

// За Caddy/Docker: первый X-Forwarded-For — реальный клиент. Без этого все
// пользователи делят один rate-limit bucket (IP контейнерной сети) и
// secure-cookie не выставляется за TLS-терминирующим прокси.
app.set('trust proxy', 1);

// Request logging (pino-http). В тестах logger в silent-режиме.
app.use(pinoHttp({ logger }));

// Security middleware
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      // Шрифты self-hosted (public/) или data:-URI — Google Fonts не подключаем.
      styleSrc: ["'self'", "'unsafe-inline'", "data:", "https://cdnjs.cloudflare.com"],
      // 'wasm-unsafe-eval': Finman Vault runs Argon2id (hash-wasm) and SQLite (sql.js) as
      // WebAssembly in the browser. It allows compiling wasm only, not eval() of JS.
      // Microsoft Clarity (owner's word 23.11): tag from www.clarity.ms, script from scripts.clarity.ms.
      scriptSrc: ["'self'", "'unsafe-inline'", "'wasm-unsafe-eval'", "https://cdn.jsdelivr.net", "https://www.clarity.ms", "https://scripts.clarity.ms"],
      // Your AI in vault mode: the browser calls the user's own AI provider directly
      // (OpenAI, Anthropic, Gemini, OpenRouter, DeepSeek, Mistral, Groq, xAI or a custom
      // OpenAI-compatible https address), so any https origin. img-src already allows https:.
      connectSrc: ["'self'", "https:"],
      // UI wave2 держит ~169 inline-обработчиков (onclick=/onchange=). helmet 8
      // по умолчанию ставит script-src-attr 'none' и Chrome их молча блокирует —
      // supertest этого не видит, ломается только браузер.
      scriptSrcAttr: ["'unsafe-inline'"],
      fontSrc: ["'self'", "data:", "https://cdnjs.cloudflare.com"],
      imgSrc: ["'self'", "data:", "blob:", "https:"],
      // Invoice editor shows the PDF preview from a blob: URL in an iframe.
      frameSrc: ["'self'", "blob:"],
      // MMIX Review Kit (review.mmix.biz) and Clarity (*.clarity.ms) are covered by connectSrc "https:" above.
      // (A second connectSrc key here used to override the first and block the user's own AI in vault mode.)
      mediaSrc: ["'self'", "blob:", "https://review.mmix.biz"],
    },
  },
}));

// Rate limiting - общий
const generalLimiter = rateLimit({
  windowMs: config.apiRateLimits.windowMs,
  max: config.apiRateLimits.max,
  message: { error: true, code: 'RATE_LIMIT', message: 'Too many requests. Please try again in a few minutes.' },
  standardHeaders: true,
  legacyHeaders: false,
  // Docker HEALTHCHECK и мониторинг опрашивают /api/health каждые 30с — не считаем.
  skip: (req) => req.method === 'GET' && (req.originalUrl || req.url || '').split('?')[0] === '/api/health',
});

// Rate limiting - AI (LLM-вызовы дорогие): 10 запросов в минуту с IP.
const aiLimiter = rateLimit({
  windowMs: config.aiRateLimits.windowMs,
  max: config.aiRateLimits.max,
  message: { error: true, message: 'Too many AI requests. Please wait a minute.' },
  standardHeaders: true,
  legacyHeaders: false,
  // Детерминированные GET без LLM (дашборд дёргает их на каждом показе) не
  // съедают лимит, иначе 4-й показ дашборда за минуту блокировал AI-чат.
  // /api/ai/my = «Свой ИИ» на ключе пользователя: свой лимит в routes/userAi.js.
  skip: (req) => /^\/my(\/|$)/.test(req.path) || (req.method === 'GET' && /^\/(alerts|digest|opt-in)(\/|$)/.test(req.path)),
});

// Rate limiting for sign-in and sign-up: separate counters; sign-in counts only FAILED
// attempts. One shared counter that also counted successes locked out a real person who
// signed up, signed out and signed in again from the same network (audit B3).
const authLimiter = rateLimit({
  windowMs: config.authRateLimits.windowMs,
  max: config.authRateLimits.max,
  skipSuccessfulRequests: true,
  message: { error: true, code: 'AUTH_RATE_LIMIT', message: 'Too many sign-in attempts. Please wait 15 minutes and try again.' },
  standardHeaders: true,
  legacyHeaders: false,
});
// Sign-up keeps counting successes too (5 new accounts per network per 15 min stops bots).
const registerLimiter = rateLimit({
  windowMs: config.authRateLimits.windowMs,
  max: config.authRateLimits.max,
  message: { error: true, code: 'SIGNUP_RATE_LIMIT', message: 'Too many sign-up attempts. Please wait 15 minutes and try again.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// Native app sign-in (claim of the Google hand-off, Sign in with Apple) and
// account deletion (password check): own budget, looser than login because the
// app may claim a few times per sign-in (link, browser closed, app resumed).
const appAuthLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: { error: true, message: 'Too many attempts, try again later' },
  standardHeaders: true,
  legacyHeaders: false,
});

// Настройка middleware
// MCP and OAuth endpoints are called by AI apps from anywhere (browser-based MCP clients
// too). They authenticate by Bearer token only, never cookies, so any origin is safe here.
const appCors = cors(config.corsOptions);
const mcpCors = cors({
  origin: '*',
  credentials: false,
  methods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'Mcp-Protocol-Version', 'Mcp-Session-Id', 'Last-Event-ID', 'Accept'],
  exposedHeaders: ['WWW-Authenticate', 'Mcp-Session-Id', 'Mcp-Protocol-Version'],
  maxAge: 86400,
});
const MCP_PUBLIC = /^\/(mcp\/?$|\.well-known\/|oauth\/(token|register|revoke)$)/;
app.use((req, res, next) => (MCP_PUBLIC.test(req.path) ? mcpCors : appCors)(req, res, next));
// Stripe webhook требует СЫРОЕ тело для проверки подписи — монтируем raw ДО json-парсера.
app.use('/api/billing/webhook', express.raw({ type: '*/*' }));
// Relay to the self-hosted OpenPanel: raw body, so ДО json-парсера.
const trackRoutes = require('./routes/track');
app.use('/op', trackRoutes.opRelay);
// Finman Vault: the encrypted file (raw, PUT /blob) and the first upload (JSON with
// blob_b64, /setup) may exceed the 10 MB default — own parsers, ДО общего json-парсера.
app.put('/api/vault/blob', express.raw({ type: () => true, limit: '25mb' }));
app.post('/api/vault/setup', express.json({ limit: '35mb' }));
// Receipt photos (ciphertext from the browser for vault accounts): raw, ≤ 8 MB checked in the router.
app.put('/api/vault/files/:id', express.raw({ type: () => true, limit: '9mb' }));
app.use('/api/vault', (err, req, res, next) => {
  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({ error: true, code: 'TOO_LARGE', message: 'Vault is too large' });
  }
  return next(err);
});
app.post('/api/family-space/rotate', express.json({ limit: '40mb' })); // every member's document at once
// Backup restore takes up to 25 MB (routes/export.js); the 10 MB parser below would answer 413 first.
app.post('/api/export/restore', express.json({ limit: '25mb' }));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(cookieParser());
// Сессия нужна только Passport (OAuth-рукопожатие); API ходит по JWT Bearer.
// Имя/домен/path совпадают с продом, чтобы cookie app.finman.money не потерялась.
app.use(session({
  name: config.sessionCookieName,
  secret: config.sessionSecret,
  resave: false,
  saveUninitialized: false,
  cookie: {
    secure: config.environment === 'production',
    httpOnly: true,
    // lax, not strict: the only session user is the Google OAuth handshake,
    // and its state must survive the top-level redirect back from Google.
    sameSite: 'lax',
    path: '/',
    domain: config.cookieDomain,
    expires: false,
    maxAge: 24 * 60 * 60 * 1000 // 24 часа
  }
}));

// Применение rate limiting
app.use('/api/', generalLimiter);
app.use('/api/auth/login', authLimiter);
app.use('/api/auth/register', registerLimiter);
// prelogin precedes every password sign-in: its own budget (same window), otherwise it
// would eat half of the 5 login attempts.
const preloginLimiter = rateLimit({
  windowMs: config.authRateLimits.windowMs,
  max: config.authRateLimits.max * 6,
  message: { error: true, code: 'AUTH_RATE_LIMIT', message: 'Too many sign-in attempts. Please wait 15 minutes and try again.' },
  standardHeaders: true,
  legacyHeaders: false,
});
app.use('/api/auth/prelogin', preloginLimiter);
// «Forgot password?»: letters and link openings have their own budgets, so neither can lock sign-in.
const resetLimiter = (max) => rateLimit({
  windowMs: config.authRateLimits.windowMs,
  max,
  message: { error: true, code: 'RESET_RATE_LIMIT', message: 'Too many attempts. Please wait 15 minutes and try again.' },
  standardHeaders: true,
  legacyHeaders: false,
});
app.use('/api/auth/forgot-password', resetLimiter(config.authRateLimits.max));
app.use('/api/auth/reset-password', resetLimiter(config.authRateLimits.max * 4));
app.use('/api/auth/app/claim', appAuthLimiter);
app.use('/api/auth/apple', appAuthLimiter);
app.use('/api/auth/me', (req, res, next) => (req.method === 'DELETE' ? appAuthLimiter(req, res, next) : next()));
app.use('/api/ai', aiLimiter);

// Инициализация Passport.js
app.use(passport.initialize());
app.use(passport.session());

// Настройка стратегий Passport (локально определены в authService.js)
require('./services/authService');

// Инициализация базы данных.
// При прямом запуске (node server.js) инициализируем здесь.
// При require из тестов харнес сам вызывает initDatabase() до запросов,
// чтобы полностью контролировать жизненный цикл временной БД.
let dbReady = null;
if (require.main === module) {
  // After migrations: optional demo seed for staging (DEMO_SEED_ON_EMPTY=1,
  // lib/demoSeed.js). Seeds only an empty users table; never throws.
  dbReady = initDatabase()
    .then(() => require('./lib/demoSeed').bootHook(logger))
    .catch((err) => {
      // Упавшая миграция — не unhandled rejection с живым, но пустым сервером.
      logger.error({ err }, 'Database initialisation failed');
      process.exit(1);
    });
}

// Статические файлы. index.html и style.css отдаются с ?v=<хеш> на ссылках
// (lib/assetVersion.js): новый релиз = новые URL, кэш SW не подмешает старый CSS.
const assetVersion = require('./lib/assetVersion').create(path.join(__dirname, 'public'));
app.get(['/', '/index.html'], assetVersion.sendIndex);
// The page that opens Plaid (bank feed by invitation): its own CSP, the app's policy has no Plaid in it.
app.get(['/bank-link', '/bank-link.html'], (req, res, next) => {
  const plaid = require('./services/plaid');
  if (!plaid.enabled()) return req.path === '/bank-link' ? next() : next(new (require('./middleware/error').AppError)(404, 'NOT_FOUND', 'Not found'));
  plaid.linkPageHeaders(res);
  return res.sendFile(path.join(__dirname, 'public', 'bank-link.html'));
});
app.use(assetVersion.longCache);
app.get('/css/style.css', assetVersion.styleMiddleware);
app.use('/img', express.static(path.join(__dirname, 'public', 'img'), { index: false, maxAge: '7d' }));
app.use('/vendor/fonts', express.static(path.join(__dirname, 'public', 'vendor', 'fonts'), { index: false, maxAge: '30d' }));
app.use('/vendor/webfonts', express.static(path.join(__dirname, 'public', 'vendor', 'webfonts'), { index: false, maxAge: '30d' }));
app.use(express.static(path.join(__dirname, 'public'), { index: false }));

// Журнал действий пользователя (после успешных изменений; см. middleware/activity.js)
app.use('/api', require('./middleware/activity').activity);
app.use('/api/t', trackRoutes.router);

// Маршруты API
app.use('/api/auth', authRoutes);
app.use('/api/accounts', accountsRoutes);
app.use('/api/transactions', transactionsRoutes);
app.use('/api/bank-api', bankApiRoutes);
// Statement Agent: each upload is one or more AI calls -> its own small limit.
app.use('/api/statements', rateLimit({
  windowMs: 10 * 60 * 1000,
  max: parseInt(process.env.STATEMENT_RATE_MAX, 10) || 20,
  skip: (req) => req.method !== 'POST' || /\/(balances|commit)$/.test(req.path),
  message: { error: true, code: 'STATEMENT_RATE', message: 'Too many statements at once, try again in a few minutes' },
  standardHeaders: true,
  legacyHeaders: false,
}), require('./routes/statements'));
// Bank feed through Plaid, only for PLAID_ALLOWED_USER_IDS (services/plaid.js).
app.use('/api/plaid', require('./routes/plaid'));
app.use('/api/budgets', budgetsRoutes);
app.use('/api/recurring', recurringRoutes);
app.use('/api/currency', currencyRoutes);
app.use('/api/goals', goalsRoutes);
app.use('/api/debts', debtsRoutes);
app.use('/api/split', splitRoutes);
app.use('/api/notifications', notificationsRoutes);
app.use('/api/investments', investmentsRoutes);
app.use('/api/analytics', analyticsRoutes);
app.use('/api/export', exportRoutes);
app.use('/api/subscriptions', subscriptionsRoutes);
app.use('/api/networth', networthRoutes);
app.use('/api/receipts', receiptsRoutes);
app.use('/api/reports', reportsRoutes);
app.use('/api/calendar', calendarRoutes);
app.use('/api/widgets', widgetsRoutes);
app.use('/api/forecast', forecastRoutes);
// Finman Vault (E2E encryption): JWT inside the router.
app.use('/api/vault/files', require('./routes/userFiles'));
app.use('/api/vault', require('./routes/vault'));

// Middleware для проверки аутентификации API
function apiAuthMiddleware(req, res, next) {
  passport.authenticate('jwt', { session: false }, (err, user, info) => {
    if (err) return next(err);
    if (!user) return res.status(401).json({ message: 'Unauthorized' });
    req.user = user;
    next();
  })(req, res, next);
}

// Защищенные маршруты API
app.get('/api/protected', apiAuthMiddleware, (req, res) => {
  res.json({ message: 'This is protected data', user: req.user });
});

// ==================== FOUNDATION: новые роутеры ====================
// Health/Ready смонтированы на /api -> /api/health, /api/ready
app.use('/api', healthRoutes);
// AI: сначала аутентификация (заполняет req.user), затем гейт по тиру 'pro'.
// AI gate (PORT_PLAN A7): the Pro tier is required only while billing is configured;
// without Stripe every authenticated user gets the AI CFO. Evaluated per request so
// the gate follows the live env (tests and runtime config changes).
const requireProForAi = requireTier('pro');
const aiTierGate = (req, res, next) =>
  (require('./services/billingService').isConfigured() ? requireProForAi(req, res, next) : next());
// «Свой ИИ»: ключ пользователя, тариф не нужен — до тарифного шлюза оператора.
app.use('/api/ai/my', apiAuthMiddleware, require('./routes/userAi'));
app.use('/api/ai', apiAuthMiddleware, aiTierGate, aiRoutes);
app.use('/api/billing', billingRoutes);
app.use('/api/sync', syncRoutes);
app.use('/api/anomalies', anomaliesRoutes);
app.use('/api/onboarding', apiAuthMiddleware, onboardingRoutes);
app.use('/api/engagement', apiAuthMiddleware, require('./routes/engagement'));

// Wave-2 feature routers — авторизация настроена ВНУТРИ каждого роутера
// (rules/reconcile: passport-jwt; apiV1: passport-jwt для /tokens + patAuth для данных).
app.use('/api/rules', rulesRoutes);
app.use('/api/reconcile', reconcileRoutes);
app.use('/api/v1', apiV1Routes);
app.use('/api/invoices', invoicesRoutes);
// Public client page of a published invoice (no auth; one token = one invoice).
app.use('/api/invoice-links', require('./routes/invoiceLinks'));
// Family of encrypted accounts: membership + ciphertext only (migration 041).
app.use('/api/family-space', require('./routes/familySpace'));
app.use('/api/invoice-shares', require('./routes/invoiceShares'));
app.use('/i', require('./routes/invoicePublic'));
// Invoice PDFs from AI chats on vault accounts: ciphertext only, key in the link's #fragment.
app.use('/p', require('./routes/pdfDrop'));
// Fonts of the invoice PDF made in the browser for vault accounts (public/js/vault/invoice-pdf.js).
app.use('/vendor/invoice-fonts', express.static(path.join(__dirname, 'assets', 'fonts'), { index: false, maxAge: '30d' }));
// pdf.js for the PDF preview on that page (same origin: the worker must be same-origin).
app.use('/vendor/pdfjs', express.static(path.join(__dirname, 'node_modules', 'pdfjs-dist', 'build'), {
  index: false, maxAge: '7d', setHeaders: (res, f) => { if (f.endsWith('.mjs')) res.setHeader('Content-Type', 'text/javascript'); },
}));
// In-app feedback (rating, surveys, bug reports, exit survey) + the team's admin list.
app.use('/api/feedback', require('./routes/feedback'));
// MCP connector: OAuth 2.1 (discovery, registration, consent, tokens) and the /mcp endpoint.
app.use('/', require('./routes/oauth'));
app.use('/', require('./routes/mcp'));

// Маршрут для всех остальных запросов (SPA) — НЕ перехватываем /api/*,
// чтобы неизвестные API-роуты дошли до notFound + errorHandler.
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  return assetVersion.sendIndex(req, res);
});

// 404 для неизвестных API-маршрутов (форматируется errorHandler-ом).
app.use(notFound);

// Централизованный обработчик ошибок (AppError + unknown) — должен быть ПОСЛЕДНИМ.
app.use(errorHandler);

// Legacy fallback (на случай, если errorHandler делегирует дальше).
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({
    error: true,
    message: process.env.NODE_ENV === 'production'
      ? 'Internal Server Error'
      : err.message
  });
});

// Запуск сервера только при прямом запуске (node server.js).
// При require (тест-харнес) экспортируем app без побочного listen.
let server = null;
if (require.main === module) {
  // Порт открывается только после миграций: иначе первые запросы на свежей
  // или обновлённой БД падали «no such column: timezone» (17 миграций ещё шли).
  dbReady.then(() => {
    server = app.listen(PORT, () => {
      console.log(`Сервер запущен на порту ${PORT}`);
      console.log(`Откройте http://localhost:${PORT} в вашем браузере`);
    });

    // Опциональный фоновый планировщик банковской синхронизации (gated SYNC_ENABLED).
    try {
      const syncScheduler = require('./services/syncScheduler');
      if (syncScheduler.isEnabled()) {
        syncScheduler.start();
        logger.info('Bank sync scheduler started');
      }
    } catch (e) {
      logger.warn({ err: e }, 'Sync scheduler not started');
    }

    // Сводка по новым юзерам (1 и 7 день) + письма-реактивация (LIFECYCLE_EMAILS=1).
    if (process.env.LIFECYCLE_DISABLED !== '1') {
      try {
        require('./services/lifecycle').start();
        logger.info('Lifecycle scheduler started');
      } catch (e) {
        logger.warn({ err: e }, 'Lifecycle scheduler not started');
      }
    }
  });

  const shutdown = () => {
    if (!server) {
      closeDatabase();
      process.exit(0);
    }
    server.close(() => {
      closeDatabase();
      process.exit(0);
    });
  };

  // Graceful shutdown - закрытие БД при завершении процесса
  process.on('SIGTERM', () => {
    console.log('SIGTERM received, shutting down gracefully');
    shutdown();
  });

  process.on('SIGINT', () => {
    console.log('SIGINT received, shutting down gracefully');
    shutdown();
  });

  process.on('uncaughtException', (err) => {
    console.error('Uncaught Exception:', err);
    closeDatabase();
    process.exit(1);
  });
}

// Экспорт для тестов (supertest монтируется на app напрямую).
module.exports = app;
module.exports.app = app;
module.exports.getServer = () => server;
