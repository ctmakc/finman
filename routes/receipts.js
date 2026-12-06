const express = require('express');
const router = express.Router();
const passport = require('passport');
const { query, get, run } = require('../db/database');
const { defaultCurrency: DEFAULT_CURRENCY } = require('../config/config');
const ocrService = require('../services/ocrService');
const User = require('../models/user');
const { requireTier } = require('../middleware/requireTier');

const requireProForAi = requireTier('pro');

// Foundation-инфраструктура (feature-detect: если чего-то нет — деградируем мягко).
let logger;
try {
  logger = require('../lib/logger');
} catch (_) {
  logger = { info() {}, warn() {}, error() {} };
}

const authenticate = passport.authenticate('jwt', { session: false });
router.use(authenticate);

// Receipt images go to the LLM vision provider only for users who opted in to AI
// (users.ai_opt_in) and pass the same tier gate as /api/ai (server.js aiTierGate:
// Pro is required while billing is configured). Everyone else gets local tesseract.
async function visionAllowed(req) {
  if (!(await User.getAiOptIn(req.user.id))) return false;
  let billingOn = false;
  try {
    billingOn = require('../services/billingService').isConfigured();
  } catch (_) {
    billingOn = false;
  }
  if (!billingOn) return true;
  return new Promise((resolve) => {
    requireProForAi(req, null, (err) => resolve(!err));
  });
}

// ---------------------------------------------------------------- receipt photo in the form
// Owner 05.12: «when adding a transaction — a picture from the gallery or a photo; the receipt is
// read, spread into the fields, you correct it, and the receipt stays attached».
//
// POST /read    multipart photo + consent=1 (+ categories JSON, today). Always on the server (vault
//               accounts too, engine/routes.js REMOTE_RULES): the instance AI reads the photo, the
//               answer goes back, nothing about the photo is written here — only a 'receipt_read'
//               journal event for the daily cap.
// POST /attach  { file_id, thumb, merchant, supplier, total_amount, tax_amount, subtotal, currency,
//               receipt_date, category, items, ocr_engine } -> { id }. The receipt row (inside the
//               vault for vault accounts); the photo itself is in /api/vault/files/:file_id.
const multer = require('multer');
const receiptReader = require('../services/receiptReader');
const readUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 12 * 1024 * 1024, files: 1 } });
const READ_DAILY = () => parseInt(process.env.RECEIPT_READ_DAILY, 10) || 40;
const FILE_ID_RE = /^[A-Za-z0-9_-]{16,64}$/;

router.post('/read', (req, res) => {
  readUpload.single('file')(req, res, async (err) => {
    if (err) return res.status(400).json({ error: true, code: 'UPLOAD', message: err.code === 'LIMIT_FILE_SIZE' ? 'The photo is larger than 12 MB' : (err.message || 'Upload failed') });
    if (!req.file) return res.status(400).json({ error: true, code: 'UPLOAD', message: 'No photo uploaded' });
    if (String((req.body && req.body.consent) || '') !== '1') {
      return res.status(400).json({ error: true, code: 'RECEIPT_CONSENT', message: 'Reading a receipt with Finman AI needs your consent' });
    }
    const tracker = require('../services/tracker');
    try {
      const used = await get(
        "SELECT COUNT(*) AS n FROM analytics_events WHERE user_id = ? AND event = 'receipt_read' AND created_at >= datetime('now', '-1 day')",
        [req.user.id]
      ).catch(() => null);
      if (used && used.n >= READ_DAILY()) {
        return res.status(429).json({ error: true, code: 'RECEIPT_DAILY_LIMIT', message: `Finman AI reads ${READ_DAILY()} receipts a day per person. Fill in the fields yourself; the photo will still be attached.` });
      }
      let categories = [];
      try { categories = JSON.parse(String((req.body && req.body.categories) || '[]')); } catch (_) { categories = []; }
      const today = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body && req.body.today)) ? req.body.today : undefined;
      const reading = await receiptReader.readReceipt({ buffer: req.file.buffer, mime: req.file.mimetype, categories: Array.isArray(categories) ? categories : [], today });
      tracker.track('receipt_read', { userId: req.user.id, req, test: tracker.isTestEmail(req.user.email),
        props: { engine: reading.engine, items: reading.items.length, ms: reading.ms } });
      return res.json({ reading });
    } catch (e) {
      tracker.track('receipt_read_failed', { userId: req.user.id, req, test: tracker.isTestEmail(req.user.email), props: { code: e.code || 'ERROR' } });
      const status = e.status && e.status >= 400 && e.status < 600 ? e.status : 500;
      if (status >= 500) logger.error({ err: e && e.message }, 'Receipt read failed');
      return res.status(status).json({ error: true, code: e.code || 'RECEIPT_ERROR', message: status >= 500 ? 'The receipt could not be read. Fill in the fields yourself; the photo will still be attached.' : e.message });
    }
  });
});

const numOrNull = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
};
const textOrNull = (v, max) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

router.post('/attach', async (req, res) => {
  try {
    const b = req.body || {};
    const fileId = b.file_id ? String(b.file_id) : null;
    if (fileId && !FILE_ID_RE.test(fileId)) return res.status(400).json({ error: true, code: 'BAD_FILE', message: 'Bad file id' });
    let thumb = typeof b.thumb === 'string' ? b.thumb : null;
    if (thumb && (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(thumb) || thumb.length > 120000)) thumb = null;
    if (!fileId && !thumb) return res.status(400).json({ error: true, code: 'NO_PHOTO', message: 'The receipt photo is missing' });
    const items = Array.isArray(b.items) ? b.items.slice(0, 200).map((it) => ({
      name: textOrNull(it && it.name, 120) || '',
      qty: numOrNull(it && it.qty),
      price: numOrNull(it && it.price),
      category: textOrNull(it && it.category, 60),
    })).filter((it) => it.name) : [];
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(b.receipt_date || '')) ? b.receipt_date : null;
    const engine = ['vision', 'tesseract', 'manual'].includes(b.ocr_engine) ? b.ocr_engine : 'manual';
    const r = await run(
      `INSERT INTO receipts (user_id, file_id, thumb, merchant, supplier, total_amount, tax_amount, subtotal, currency,
         receipt_date, category, items, ocr_status, ocr_engine, is_processed, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
      [req.user.id, fileId, thumb, textOrNull(b.merchant, 80), textOrNull(b.supplier, 120), numOrNull(b.total_amount),
        numOrNull(b.tax_amount), numOrNull(b.subtotal), /^[A-Za-z]{3}$/.test(String(b.currency || '')) ? String(b.currency).toUpperCase() : null,
        date, textOrNull(b.category, 60), JSON.stringify(items), engine === 'manual' ? 'manual' : 'completed', engine, textOrNull(b.notes, 500)]
    );
    return res.status(201).json({ id: r.id, file_id: fileId });
  } catch (error) {
    logger.error({ err: error && error.message }, 'Receipt attach failed');
    return res.status(500).json({ error: true, message: 'Could not save the receipt' });
  }
});

// Photo ids the vault still points at (the browser's sweep of orphaned photos on the server).
router.get('/file-ids', async (req, res) => {
  try {
    const rows = await query('SELECT file_id FROM receipts WHERE user_id = ? AND file_id IS NOT NULL', [req.user.id]);
    res.json({ file_ids: rows.map((r) => r.file_id) });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// Получить все чеки
router.get('/', async (req, res) => {
  try {
    const { status, limit = 50 } = req.query;
    let filter = '';
    if (status === 'pending') filter = 'AND is_processed = 0';
    if (status === 'processed') filter = 'AND is_processed = 1';

    const receipts = await query(
      `SELECT r.*, t.description as transaction_description
       FROM receipts r
       LEFT JOIN transactions t ON r.transaction_id = t.id
       WHERE r.user_id = ? ${filter}
       ORDER BY r.created_at DESC LIMIT ?`,
      [req.user.id, parseInt(limit)]
    );

    res.json(receipts.map(r => ({
      ...r,
      items: JSON.parse(r.items || '[]')
    })));
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// Получить один чек
router.get('/:id', async (req, res) => {
  try {
    const receipt = await get('SELECT * FROM receipts WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
    if (!receipt) return res.status(404).json({ message: 'Receipt not found' });

    res.json({
      ...receipt,
      items: JSON.parse(receipt.items || '[]')
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// Загрузить чек (base64 изображение) + РЕАЛЬНЫЙ OCR (tesseract.js)
router.post('/upload', async (req, res) => {
  try {
    const { image_data, notes } = req.body;

    if (!image_data) {
      return res.status(400).json({ message: 'Image is required' });
    }

    // 1) Сразу сохраняем чек в статусе 'pending' — пользователь видит запись,
    //    даже если OCR займёт время или упадёт.
    const result = await run(
      `INSERT INTO receipts (user_id, image_data, ocr_status, notes) VALUES (?, ?, 'pending', ?)`,
      [req.user.id, image_data, notes]
    );
    const receiptId = result.id;

    // 2) Запускаем РЕАЛЬНЫЙ OCR. processImage никогда не бросает —
    //    на ошибке вернёт ocr_status:'failed'. Делаем await, чтобы ответ
    //    содержал актуальный статус (нет «вечного pending» как в фейке).
    //    Если хочется неблокирующе — см. ниже опцию async=1.
    const wantAsync = req.query.async === '1' || req.body.async === true;
    const vision = await visionAllowed(req);

    if (wantAsync) {
      // Неблокирующий режим: отвечаем сразу, OCR в фоне (async-safe).
      res.status(201).json({ id: receiptId, ocr_status: 'pending', message: 'Receipt uploaded, recognition in progress...' });
      // Не ждём промис — но ошибки гасим, чтобы не уронить процесс.
      processAndStore(receiptId, image_data, { vision }).catch((e) => {
        logger.error({ err: e && e.message, receiptId }, 'Async OCR failed');
      });
      return;
    }

    // Синхронный режим (по умолчанию): дожидаемся OCR и возвращаем результат.
    const ocr = await processAndStore(receiptId, image_data, { vision });
    return res.status(201).json({
      id: receiptId,
      ocr_status: ocr.ocr_status,
      merchant: ocr.merchant,
      total_amount: ocr.total_amount,
      currency: ocr.currency,
      receipt_date: ocr.receipt_date,
      category: ocr.category,
      items: ocr.items,
      message: ocr.ocr_status === 'completed' ? 'Receipt recognised' : 'Could not recognise the receipt, please fill it in manually'
    });
  } catch (error) {
    logger.error({ err: error && error.message }, 'Receipt upload failed');
    res.status(500).json({ message: error.message });
  }
});

/**
 * Прогнать изображение через OCR и записать РЕАЛЬНЫЕ результаты в чек.
 * Возвращает структуру OCR. Никогда не бросает из-за плохого изображения —
 * processImage сам ловит ошибки и ставит ocr_status:'failed'. Падение может
 * прийти только от БД (его обрабатывает вызывающий код / .catch фонового режима).
 */
async function processAndStore(receiptId, imageData, { vision = false } = {}) {
  const ocr = await ocrService.processImage(imageData, { vision: vision === true });

  await run(
    `UPDATE receipts
       SET merchant = ?, total_amount = ?, currency = ?, receipt_date = ?,
           category = ?, items = ?, ocr_raw = ?, ocr_status = ?,
           updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`,
    [
      ocr.merchant,
      ocr.total_amount,
      // Unknown stays NULL (= "the account's currency" at create-transaction); a
      // guessed default would trip the currency check on every non-default account.
      ocr.currency || null,
      ocr.receipt_date,
      ocr.category,
      JSON.stringify(ocr.items || []),
      ocr.ocr_raw,
      ocr.ocr_status,
      receiptId
    ]
  );

  return ocr;
}

// Ручной ввод данных чека
router.post('/manual', async (req, res) => {
  try {
    const { merchant, total_amount, currency, receipt_date, category, items, notes } = req.body;

    const result = await run(
      `INSERT INTO receipts (user_id, merchant, total_amount, currency, receipt_date, category, items, ocr_status, is_processed, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'manual', 1, ?)`,
      [req.user.id, merchant, total_amount, currency ? String(currency).trim().toUpperCase() : null, receipt_date || new Date().toISOString().split('T')[0], category, JSON.stringify(items || []), notes]
    );

    res.status(201).json({ id: result.id, message: 'Receipt added' });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// Обновить данные чека (пользователь корректирует распознанное перед сохранением)
router.put('/:id', async (req, res) => {
  try {
    const receipt = await get('SELECT * FROM receipts WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
    if (!receipt) return res.status(404).json({ message: 'Receipt not found' });

    const { merchant, total_amount, currency, receipt_date, category, items, notes, is_processed } = req.body;

    await run(
      `UPDATE receipts SET merchant = ?, total_amount = ?, currency = ?, receipt_date = ?, category = ?, items = ?, notes = ?, is_processed = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
      [merchant || receipt.merchant, total_amount || receipt.total_amount, currency || receipt.currency, receipt_date || receipt.receipt_date, category || receipt.category, JSON.stringify(items || JSON.parse(receipt.items || '[]')), notes, is_processed !== undefined ? (is_processed ? 1 : 0) : receipt.is_processed, req.params.id]
    );

    res.json({ message: 'Receipt updated' });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// Создать транзакцию из чека
router.post('/:id/create-transaction', async (req, res) => {
  try {
    const receipt = await get('SELECT * FROM receipts WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
    if (!receipt) return res.status(404).json({ message: 'Receipt not found' });

    const { account_id, category } = req.body;

    // Idempotent: one receipt -> at most one transaction (double click, retry, two tabs).
    if (receipt.transaction_id) {
      return res.status(409).json({
        message: 'A transaction was already created from this receipt',
        transaction_id: receipt.transaction_id,
      });
    }

    if (!account_id) {
      return res.status(400).json({ message: 'Account is required' });
    }

    const total = Number(receipt.total_amount);
    if (!Number.isFinite(total) || total <= 0) {
      return res.status(400).json({ message: 'Receipt total must be greater than 0 — correct the receipt first' });
    }

    // Счёт должен принадлежать текущему пользователю (иначе чек B списывал
    // деньги со счёта A). 404 — счёта нет, 403 — чужой.
    const account = await get('SELECT id, user_id, currency FROM accounts WHERE id = ?', [account_id]);
    if (!account) return res.status(404).json({ message: 'Account not found' });
    if (account.user_id !== req.user.id) return res.status(403).json({ message: 'No access to this account' });

    // No silent conversion: a USD receipt must not land as CAD on a CAD account.
    const receiptCur = String(receipt.currency || '').trim().toUpperCase();
    const accountCur = String(account.currency || DEFAULT_CURRENCY).trim().toUpperCase();
    if (receiptCur && receiptCur !== accountCur) {
      return res.status(400).json({
        code: 'CURRENCY_MISMATCH',
        message: `Receipt currency (${receiptCur}) differs from the account currency (${accountCur}). Choose an account in ${receiptCur} or correct the receipt currency.`,
      });
    }

    // Три записи — одной транзакцией БД. Расход хранится со знаком минус
    // (единое правило: дельта баланса = хранимая сумма).
    const { transaction } = require('../db/database');
    const money = require('../lib/money');
    const amount = -Math.abs(money.round(total));
    const CONFLICT = 'RECEIPT_ALREADY_LINKED';
    let txId;
    try {
      txId = await transaction(async () => {
        const txResult = await run(
          `INSERT INTO transactions (user_id, account_id, type, amount, description, category, date)
           VALUES (?, ?, 'expense', ?, ?, ?, ?)`,
          [req.user.id, account_id, amount, receipt.merchant || 'Receipt', category || receipt.category || 'other', receipt.receipt_date || new Date().toISOString().split('T')[0]]
        );
        // Claim the receipt atomically: a concurrent request that got here first wins,
        // this one rolls back its transaction row (no double charge).
        const claim = await run(
          `UPDATE receipts SET transaction_id = ?, is_processed = 1, updated_at = CURRENT_TIMESTAMP
            WHERE id = ? AND user_id = ? AND transaction_id IS NULL`,
          [txResult.id, req.params.id, req.user.id]
        );
        if (!claim.changes) {
          const e = new Error('Receipt already linked to a transaction');
          e.code = CONFLICT;
          throw e;
        }
        await run(
          'UPDATE accounts SET balance = ROUND(balance + ?, 2), updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?',
          [amount, account_id, req.user.id]
        );
        return txResult.id;
      });
    } catch (err) {
      if (err && err.code === CONFLICT) {
        const now = await get('SELECT transaction_id FROM receipts WHERE id = ?', [req.params.id]);
        return res.status(409).json({
          message: 'A transaction was already created from this receipt',
          transaction_id: now ? now.transaction_id : null,
        });
      }
      throw err;
    }

    res.json({ transaction_id: txId, message: 'Transaction created' });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// Удалить чек: transactions keep their rows (unlinked); the photo id comes back for the browser
// to delete the photo on the server.
router.delete('/:id', async (req, res) => {
  try {
    const r = await require('../lib/receiptLink').deleteReceipt(req.user.id, req.params.id);
    res.json({ message: 'Receipt deleted', purged_files: r.file_id ? [r.file_id] : [] });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

// Статистика
router.get('/stats/summary', async (req, res) => {
  try {
    // Фронт (public/js/receipts.js) читает total / processed / pending / totalAmount.
    // Старые имена оставлены для совместимости.
    const agg = await get(
      `SELECT COUNT(*) as total,
              COALESCE(SUM(CASE WHEN is_processed = 1 THEN 1 ELSE 0 END), 0) as processed,
              COALESCE(SUM(CASE WHEN is_processed = 0 THEN 1 ELSE 0 END), 0) as pending,
              COALESCE(SUM(total_amount), 0) as total_amount
       FROM receipts WHERE user_id = ?`,
      [req.user.id]
    );
    const thisMonth = await get(
      `SELECT COUNT(*) as count, COALESCE(SUM(total_amount), 0) as total FROM receipts
       WHERE user_id = ? AND receipt_date >= date('now', 'start of month')`,
      [req.user.id]
    );

    res.json({
      total: agg.total || 0,
      processed: agg.processed || 0,
      pending: agg.pending || 0,
      totalAmount: Math.round((agg.total_amount || 0) * 100) / 100,
      // legacy
      totalReceipts: agg.total || 0,
      pendingReceipts: agg.pending || 0,
      thisMonthCount: thisMonth.count || 0,
      thisMonthTotal: thisMonth.total || 0
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

module.exports = router;
module.exports.processAndStore = processAndStore;
