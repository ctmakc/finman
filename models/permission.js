// models/permission.js — who may see an account. Nothing grants access any more: the first family
// (/api/family) was removed on 22.12.2026, people share through routes/familySpace.js. The checks
// stay, so a row granted earlier keeps working.
const { query, get } = require('../db/database');

class AccountPermission {
  // Получение прав пользователя для счета
  static async getPermissions(accountId, userId) {
    // Сначала проверяем, владелец ли это
    const account = await get(
      `SELECT user_id FROM accounts WHERE id = ?`,
      [accountId]
    );

    if (!account) return null;

    if (account.user_id === userId) {
      return {
        isOwner: true,
        canView: true,
        canEdit: true,
        canDelete: true,
        canAddTransactions: true
      };
    }

    const permission = await get(
      `SELECT * FROM account_permissions WHERE account_id = ? AND user_id = ?`,
      [accountId, userId]
    );

    if (!permission) return null;

    return {
      isOwner: false,
      canView: !!permission.can_view,
      canEdit: !!permission.can_edit,
      canDelete: !!permission.can_delete,
      canAddTransactions: !!permission.can_add_transactions
    };
  }

  // Получение всех доступных счетов пользователя (свои + расшаренные)
  static async getAccessibleAccounts(userId) {
    // Свои счета
    const ownAccounts = await query(
      `SELECT a.*, 1 as is_owner, 1 as can_view, 1 as can_edit, 1 as can_delete, 1 as can_add_transactions
       FROM accounts a
       WHERE a.user_id = ? AND a.is_active = 1`,
      [userId]
    );

    // Расшаренные счета
    const sharedAccounts = await query(
      `SELECT a.*, 0 as is_owner, ap.can_view, ap.can_edit, ap.can_delete, ap.can_add_transactions,
              u.username as owner_username
       FROM accounts a
       JOIN account_permissions ap ON a.id = ap.account_id
       JOIN users u ON a.user_id = u.id
       WHERE ap.user_id = ? AND ap.can_view = 1 AND a.is_active = 1`,
      [userId]
    );

    return {
      own: ownAccounts,
      shared: sharedAccounts,
      all: [...ownAccounts, ...sharedAccounts]
    };
  }
}

module.exports = { AccountPermission };
