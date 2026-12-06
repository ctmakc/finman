// 039 — supplier and subcategory on a transaction (ADDITIVE, idempotent). Owner 05.12:
// «Household Supplies should be a subcategory under Shopping, and one more below it… plus tags…
// and a supplier field, who we buy from, so I can see how much I paid Amazon, Rogers in a year».
//
// - transactions.supplier: who the money went to. Typed by the person, by a receipt (040), or read
//   from the bank description (lib/supplier.js). Old rows are filled here from their description.
// - transactions.subcategory: the levels under transactions.category, «Household Supplies › Towels».
//   transactions.category keeps the top level, so budgets, analytics and old rules read it as before.
// Tags use the existing tags / transaction_tags tables. Descriptions, notes, amounts are not touched.
const { detectSupplier } = require('../lib/supplier');

module.exports = {
  name: '039_tx_supplier_subcategory',
  async up(db, { columnExists }) {
    if (!(await columnExists(db, 'transactions', 'supplier'))) {
      await db.run('ALTER TABLE transactions ADD COLUMN supplier TEXT');
    }
    if (!(await columnExists(db, 'transactions', 'subcategory'))) {
      await db.run('ALTER TABLE transactions ADD COLUMN subcategory TEXT');
    }
    await db.run('CREATE INDEX IF NOT EXISTS idx_transactions_user_supplier ON transactions (user_id, supplier)');
    const rows = await db.query(
      `SELECT id, description FROM transactions
        WHERE (supplier IS NULL OR supplier = '') AND type IN ('income', 'expense')
          AND description IS NOT NULL AND description != ''`
    );
    for (const r of rows) {
      const s = detectSupplier(r.description);
      if (s) await db.run('UPDATE transactions SET supplier = ? WHERE id = ?', [s, r.id]);
    }
  },
};
