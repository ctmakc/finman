const express = require('express');
const passport = require('passport');
const Account = require('../models/account');
const Transaction = require('../models/transaction');
const { AccountPermission } = require('../models/permission');

const CURRENCY_CODE = /^[A-Za-z]{3,5}$/;
const router = express.Router();

// Middleware для проверки аутентификации
const authenticate = passport.authenticate('jwt', { session: false });

// Получение всех счетов пользователя (свои + расшаренные)
router.get('/', authenticate, async (req, res) => {
  try {
    const includeShared = req.query.includeShared !== 'false';

    if (includeShared) {
      const accounts = await AccountPermission.getAccessibleAccounts(req.user.id);
      res.json(accounts);
    } else {
      const accounts = await Account.findByUserId(req.user.id);
      res.json({ own: accounts, shared: [], all: accounts });
    }
  } catch (error) {
    console.error('Error fetching accounts:', error);
    res.status(500).json({
      error: true,
      message: 'Failed to fetch accounts'
    });
  }
});

// Создание нового счета
router.post('/', authenticate, async (req, res) => {
  try {
    const { 
      name, 
      accountNumber, 
      bankName, 
      currency, 
      balance,
      accountType,
      scope,
      businessName
    } = req.body;
    
    // Проверка обязательных полей
    if (!name) {
      return res.status(400).json({ 
        error: true, 
        message: 'Account name is required' 
      });
    }
    // Код валюты уходит в Intl и в разметку: только ISO-подобные коды
    // (раньше принимался 'US$', а с ним и разметка в символе валюты).
    if (currency !== undefined && currency !== null && currency !== '' && !CURRENCY_CODE.test(String(currency))) {
      return res.status(400).json({ error: true, message: 'Currency must be a 3-5 letter code, e.g. CAD' });
    }
    
    // Создание счета: баланс пишется один раз + одна строка type='opening'
    // в леджер (не доход и не расход) — атомарно.
    const newAccount = await Account.createWithOpeningBalance({
      userId: req.user.id,
      name,
      accountNumber,
      bankName,
      currency: currency ? String(currency).toUpperCase() : currency,
      balance: Number(balance) || 0,
      accountType,
      scope,
      businessName
    });
    
    res.status(201).json(newAccount);
  } catch (error) {
    console.error('Error creating account:', error);
    res.status(500).json({ 
      error: true, 
      message: 'Failed to create account' 
    });
  }
});

// Получение счета по ID (с проверкой прав доступа)
router.get('/:id', authenticate, async (req, res) => {
  try {
    // Сначала проверяем права
    const permissions = await AccountPermission.getPermissions(
      parseInt(req.params.id),
      req.user.id
    );

    if (!permissions || !permissions.canView) {
      return res.status(404).json({
        error: true,
        message: 'Account not found'
      });
    }

    // Если есть права, получаем счет без проверки владельца
    const { get } = require('../db/database');
    const account = await get(
      `SELECT * FROM accounts WHERE id = ? AND is_active = 1`,
      [req.params.id]
    );

    if (!account) {
      return res.status(404).json({
        error: true,
        message: 'Account not found'
      });
    }

    res.json({ ...account, permissions });
  } catch (error) {
    console.error('Error fetching account:', error);
    res.status(500).json({
      error: true,
      message: 'Failed to fetch account'
    });
  }
});

// Обновление счета (с проверкой прав)
router.put('/:id', authenticate, async (req, res) => {
  try {
    // Проверяем права на редактирование
    const permissions = await AccountPermission.getPermissions(
      parseInt(req.params.id),
      req.user.id
    );

    if (!permissions || !permissions.canEdit) {
      return res.status(403).json({
        error: true,
        message: 'Insufficient permissions to edit this account'
      });
    }

    const {
      name,
      accountNumber,
      bankName,
      currency,
      accountType,
      scope,
      businessName
    } = req.body;
    if (scope !== undefined && scope !== null && !['personal', 'business'].includes(String(scope).toLowerCase())) {
      return res.status(400).json({ error: true, message: "scope must be 'personal' or 'business'" });
    }
    if (currency !== undefined && currency !== null && currency !== '' && !CURRENCY_CODE.test(String(currency))) {
      return res.status(400).json({ error: true, message: 'Currency must be a 3-5 letter code, e.g. CAD' });
    }

    // Получаем владельца счета для обновления
    const { get } = require('../db/database');
    const account = await get(`SELECT user_id FROM accounts WHERE id = ?`, [req.params.id]);

    if (!account) {
      return res.status(404).json({
        error: true,
        message: 'Account not found'
      });
    }

    // Обновление счета от имени владельца
    const success = await Account.update(req.params.id, account.user_id, {
      name,
      accountNumber,
      bankName,
      currency: currency ? String(currency).toUpperCase() : currency,
      accountType,
      scope: scope == null ? undefined : scope,
      businessName: businessName == null ? undefined : businessName
    });

    if (success) {
      const updatedAccount = await Account.findById(req.params.id, account.user_id);
      res.json(updatedAccount);
    } else {
      res.status(404).json({
        error: true,
        message: 'Account not found or not updated'
      });
    }
  } catch (error) {
    console.error('Error updating account:', error);
    res.status(500).json({
      error: true,
      message: 'Failed to update account'
    });
  }
});

// Удаление счета (с проверкой прав)
router.delete('/:id', authenticate, async (req, res) => {
  try {
    // Проверяем права на удаление
    const permissions = await AccountPermission.getPermissions(
      parseInt(req.params.id),
      req.user.id
    );

    if (!permissions || !permissions.canDelete) {
      return res.status(403).json({
        error: true,
        message: 'Insufficient permissions to delete this account'
      });
    }

    // Получаем владельца счета для удаления
    const { get } = require('../db/database');
    const account = await get(`SELECT user_id FROM accounts WHERE id = ?`, [req.params.id]);

    if (!account) {
      return res.status(404).json({
        error: true,
        message: 'Account not found'
      });
    }

    // A demo account goes for good with its rows (05.12): a soft delete hid the account and
    // left its demo rows on screen with no «Remove demo data» anywhere.
    const demo = await require('../lib/demoStarter').removeDemoAccount(account.user_id, parseInt(req.params.id, 10));
    if (demo) return res.json({ success: true, message: 'Account deleted', demo: true, transactions: demo.transactions });

    const success = await Account.delete(req.params.id, account.user_id);

    if (success) {
      res.json({
        success: true,
        message: 'Account deleted'
      });
    } else {
      res.status(404).json({
        error: true,
        message: 'Account not found or not deleted'
      });
    }
  } catch (error) {
    console.error('Error deleting account:', error);
    res.status(500).json({
      error: true,
      message: 'Failed to delete account'
    });
  }
});

// Получение транзакций по счету (с проверкой прав)
router.get('/:id/transactions', authenticate, async (req, res) => {
  try {
    // Проверяем права на просмотр
    const permissions = await AccountPermission.getPermissions(
      parseInt(req.params.id),
      req.user.id
    );

    if (!permissions || !permissions.canView) {
      return res.status(404).json({
        error: true,
        message: 'Account not found'
      });
    }

    // Получение параметров запроса
    const {
      startDate,
      endDate,
      category,
      type,
      minAmount,
      maxAmount,
      search,
      page,
      limit,
      sortBy,
      sortOrder
    } = req.query;

    // Получаем владельца счета
    const { get } = require('../db/database');
    const account = await get(`SELECT user_id FROM accounts WHERE id = ?`, [req.params.id]);
    if (!account) {
      return res.status(404).json({
        error: true,
        message: 'Account not found'
      });
    }

    // Получение транзакций (леджер владельца; транзакции контрибьюторов
    // расшаренного счёта хранятся под user_id владельца — см. routes/transactions.js)
    const transactions = await Transaction.findByUserId(account.user_id, {
      accountId: req.params.id,
      startDate,
      endDate,
      category,
      type,
      minAmount,
      maxAmount,
      search,
      page: parseInt(page) || 1,
      limit: parseInt(limit) || 100,
      sortBy,
      sortOrder
    });

    res.json(transactions);
  } catch (error) {
    console.error('Error fetching account transactions:', error);
    res.status(500).json({
      error: true,
      message: 'Failed to fetch account transactions'
    });
  }
});

module.exports = router;