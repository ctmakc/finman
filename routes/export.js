const express = require('express');
const router = express.Router();
const passport = require('passport');
const { query, run, transaction } = require('../db/database');
const { defaultCurrency: DEFAULT_CURRENCY } = require('../config/config');
const Account = require('../models/account');
const Transaction = require('../models/transaction');
const backupService = require('../services/backupService');
const ledgerExport = require('../services/ledgerExport');
const { AppError } = require('../middleware/error');
const { parseCsv, fingerprintOf } = require('../services/csvImportService');
const { commitPrepared } = require('../services/importCommit');
const { csvText, unguardFormula } = require('../lib/csvSafe');

const authenticate = passport.authenticate('jwt', { session: false });
router.use(authenticate);

// ==================== ПОЛНЫЙ БЭКАП / ВОССТАНОВЛЕНИЕ (wave-2) ====================
//
// GET  /api/export/backup  — скачать полный JSON-бэкап всех данных пользователя
// POST /api/export/restore — восстановить/слить данные из JSON-бэкапа
// GET  /api/export/csv     — выгрузить ВСЕ данные одним CSV-файлом
//
// JSON — это формат для точного round-trip (export -> import). CSV — человеко-
// читаемый «всё-в-одном» дамп.

// Полный JSON-бэкап (скачивание файлом).
router.get('/backup', async (req, res, next) => {
  try {
    const backup = await backupService.exportAll(req.user.id);
    const stamp = new Date().toISOString().split('T')[0];
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename=finman_full_backup_${stamp}.json`
    );
    res.send(JSON.stringify(backup, null, 2));
  } catch (error) {
    next(error);
  }
});

// Восстановление из JSON-бэкапа. Тело — сам объект бэкапа (или { backup: {...} }).
router.post('/restore', express.json({ limit: '25mb' }), async (req, res, next) => {
  try {
    const body = req.body;
    if (!body || typeof body !== 'object') {
      throw new AppError(400, 'INVALID_BACKUP', 'Request body must be a backup object');
    }
    // Поддерживаем как «голый» бэкап, так и обёртку { backup: {...} }.
    const payload = body.tables ? body : body.backup;
    const result = await backupService.importAll(req.user.id, payload);
    res.json({
      success: true,
      message: 'Restore completed',
      data: result,
    });
  } catch (error) {
    next(error);
  }
});

// CSV «всё-в-одном» (скачивание файлом).
router.get('/csv', async (req, res, next) => {
  try {
    const csv = await backupService.exportCsv(req.user.id);
    const stamp = new Date().toISOString().split('T')[0];
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename=finman_all_data_${stamp}.csv`
    );
    res.send(csv);
  } catch (error) {
    next(error);
  }
});

router.get('/transactions/csv', async (req, res) => {
  try {
    const { startDate, endDate, accountId } = req.query;
    let sql = `SELECT t.id, t.date, t.description, t.category, t.amount, t.type, a.name as account_name, a.currency, t.note,
      t.subcategory, t.supplier
      FROM transactions t LEFT JOIN accounts a ON t.account_id = a.id WHERE t.user_id = ?`;
    const params = [req.user.id];
    if (startDate) { sql += ' AND t.date >= ?'; params.push(startDate); }
    if (endDate) { sql += ' AND t.date <= ?'; params.push(endDate); }
    if (accountId) { sql += ' AND t.account_id = ?'; params.push(accountId); }
    sql += ' ORDER BY t.date DESC';
    const transactions = await query(sql, params);
    const tagMap = await require('../models/tag').namesFor(transactions.map((t) => t.id));
    const q = (v) => (v ? csvText(v) : '');
    // Note and the newer columns go last: our own CSV import reads the first five columns by position.
    const headers = ['Date', 'Description', 'Category', 'Amount', 'Type', 'Account', 'Currency', 'Note', 'Subcategory', 'Supplier', 'Tags'];
    const rows = transactions.map(t => [
      t.date, csvText(t.description), csvText(t.category),
      t.amount, t.type === 'income' ? 'Income' : 'Expense', csvText(t.account_name), t.currency || DEFAULT_CURRENCY,
      q(t.note), q(t.subcategory), q(t.supplier), q((tagMap.get(t.id) || []).join(', '))
    ]);
    const csv = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename=transactions_' + new Date().toISOString().split('T')[0] + '.csv');
    res.send('\ufeff' + csv);
  } catch (error) { console.error(error); res.status(500).json({ message: 'Server error' }); }
});

router.get('/accounts/csv', async (req, res) => {
  try {
    const accounts = await query('SELECT name, account_number, bank_name, balance, currency, account_type, created_at FROM accounts WHERE user_id = ? AND is_active = 1', [req.user.id]);
    const headers = ['Name', 'Number', 'Bank', 'Balance', 'Currency', 'Type', 'Created'];
    const rows = accounts.map(a => [csvText(a.name), csvText(a.account_number), csvText(a.bank_name), a.balance, a.currency || DEFAULT_CURRENCY, a.account_type || '', a.created_at]);
    const csv = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename=accounts_' + new Date().toISOString().split('T')[0] + '.csv');
    res.send('\ufeff' + csv);
  } catch (error) { console.error(error); res.status(500).json({ message: 'Server error' }); }
});

router.get('/full/json', async (req, res) => {
  try {
    const userId = req.user.id;
    const [accounts, transactions, budgets, goals, debts] = await Promise.all([
      query('SELECT * FROM accounts WHERE user_id = ? AND is_active = 1', [userId]),
      query('SELECT * FROM transactions WHERE user_id = ?', [userId]),
      query('SELECT * FROM budgets WHERE user_id = ? AND is_active = 1', [userId]),
      query('SELECT * FROM savings_goals WHERE user_id = ? AND is_active = 1', [userId]),
      query('SELECT * FROM debts WHERE user_id = ? AND is_active = 1', [userId])
    ]);
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', 'attachment; filename=finman_backup_' + new Date().toISOString().split('T')[0] + '.json');
    res.json({ exportDate: new Date().toISOString(), accounts, transactions, budgets, savingsGoals: goals, debts });
  } catch (error) { console.error(error); res.status(500).json({ message: 'Server error' }); }
});

// Импорт CSV (формат нашего же экспорта /transactions/csv). Счёт должен
// принадлежать пользователю; строки идут через importCommit.commitPrepared —
// знак по типу (Расход < 0, Доход > 0), баланс счёта двигается на сумму
// импорта, всё в одной транзакции БД.
router.post('/transactions/csv', express.text({ type: 'text/csv', limit: '10mb' }), async (req, res) => {
  try {
    const { accountId } = req.query;
    if (!accountId) return res.status(400).json({ message: 'Account is required' });
    const account = await Account.findById(accountId, req.user.id);
    if (!account) return res.status(404).json({ message: 'Account not found' });

    // A real CSV parser: our own export quotes text cells, split(',') moved the columns on a comma.
    const lines = parseCsv(String(req.body || ''), ',').slice(1);
    const rows = [];
    for (const parts of lines) {
      if (parts.length < 4) continue;
      const [date, description, category, amount, type] = parts;
      const num = parseFloat(amount);
      if (!date || !Number.isFinite(num)) continue;
      rows.push({
        accountId: account.id,
        userId: req.user.id,
        date: date.trim(),
        description: unguardFormula(description),
        category: unguardFormula(category).trim() || 'Other',
        amount: num,
        // Type column: English, Russian or Ukrainian label (legacy exports).
        type: type && /income|доход|дохід/i.test(type) ? 'income' : 'expense'
      });
    }
    // The same file sent again adds only what the account does not hold yet.
    const prepared = rows.map((r) => {
      const amount = Transaction.signedAmount(r.amount, r.type);
      return { ...r, amount, fingerprint: fingerprintOf(r.date, amount, r.description) };
    });
    const { inserted, skipped } = await commitPrepared(account, req.user.id, prepared);
    res.json({ imported: inserted, skipped });
  } catch (error) { console.error(error); res.status(500).json({ message: 'Server error' }); }
});

router.post('/full/json', express.json({ limit: '10mb' }), async (req, res) => {
  try {
    const data = req.body || {}, userId = req.user.id, results = { accounts: 0, budgets: 0, goals: 0, debts: 0 };
    // Все вставки — одной транзакцией БД (иначе чужие bare run() попадают в
    // середину нашей серии и ROLLBACK кого-то другого может их снести).
    await transaction(async () => {
      if (Array.isArray(data.accounts)) for (const a of data.accounts) { try { await run('INSERT INTO accounts (user_id, name, bank_name, currency, balance, account_type) VALUES (?, ?, ?, ?, ?, ?)', [userId, a.name, a.bank_name, a.currency, a.balance, a.account_type]); results.accounts++; } catch(e){} }
      if (Array.isArray(data.budgets)) for (const b of data.budgets) { try { await run('INSERT INTO budgets (user_id, name, category, amount, period, start_date, currency) VALUES (?, ?, ?, ?, ?, ?, ?)', [userId, b.name, b.category, b.amount, b.period, b.start_date, b.currency]); results.budgets++; } catch(e){} }
      if (Array.isArray(data.savingsGoals)) for (const g of data.savingsGoals) { try { await run('INSERT INTO savings_goals (user_id, name, target_amount, current_amount, currency, target_date) VALUES (?, ?, ?, ?, ?, ?)', [userId, g.name, g.target_amount, g.current_amount || 0, g.currency, g.target_date]); results.goals++; } catch(e){} }
      if (Array.isArray(data.debts)) for (const d of data.debts) { try { await run('INSERT INTO debts (user_id, name, type, amount, paid_amount, currency, start_date, due_date) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [userId, d.name, d.type, d.amount, d.paid_amount || 0, d.currency, d.start_date, d.due_date]); results.debts++; } catch(e){} }
    });
    res.json({ message: 'Import completed', results });
  } catch (error) { console.error(error); res.status(500).json({ message: 'Server error' }); }
});

// Beancount (plain-text double-entry) export — anti-lock-in / Fava-friendly.
// GET /api/export/beancount -> text/plain download of all accounts + txns.
router.get('/beancount', async (req, res) => {
  try {
    const text = await ledgerExport.toBeancount(req.user.id);
    const stamp = new Date().toISOString().split('T')[0];
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename=finman_${stamp}.beancount`
    );
    res.send(text);
  } catch (error) {
    console.error(error);
    res.status(500).json({ message: 'Server error' });
  }
});

module.exports = router;
