// 040 — a receipt photo attached to a transaction (ADDITIVE, idempotent). Owner 05.12:
// «when adding a transaction — pick a picture from the gallery or take a photo, the receipt is
// read, spread into the fields, you correct it, and the receipt stays attached to the transaction».
//
// - transactions.receipt_id: the receipt the transaction came from (one receipt may feed several
//   transactions when its lines were spread across categories).
// - receipts.file_id / thumb / tax_amount / subtotal / supplier / ocr_engine: the photo itself is
//   kept apart from the vault (user_files, below) so the vault stays small; the row keeps a small
//   thumbnail for the transaction card.
// - user_files (server table): the photo as AES-256-GCM ciphertext made in the browser with the
//   vault key ("FMF1" | iv | ct); the server cannot open it. Legacy (unencrypted) accounts store
//   the plain image. Vault accounts get the columns in the browser engine; user_files there is
//   an unused empty table.
module.exports = {
  name: '040_receipt_attach',
  async up(db, { columnExists }) {
    if (!(await columnExists(db, 'transactions', 'receipt_id'))) {
      await db.run('ALTER TABLE transactions ADD COLUMN receipt_id INTEGER');
    }
    for (const [col, type] of [['file_id', 'TEXT'], ['thumb', 'TEXT'], ['tax_amount', 'REAL'], ['subtotal', 'REAL'], ['supplier', 'TEXT'], ['ocr_engine', 'TEXT']]) {
      if (!(await columnExists(db, 'receipts', col))) await db.run(`ALTER TABLE receipts ADD COLUMN ${col} ${type}`);
    }
    await db.run('CREATE INDEX IF NOT EXISTS idx_transactions_receipt ON transactions (receipt_id)');
    await db.run(`
      CREATE TABLE IF NOT EXISTS user_files (
        id TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        kind TEXT NOT NULL DEFAULT 'receipt',
        mime TEXT,
        encrypted INTEGER NOT NULL DEFAULT 1,
        size INTEGER NOT NULL,
        blob BLOB NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);
    await db.run('CREATE INDEX IF NOT EXISTS idx_user_files_user ON user_files (user_id)');
  },
};
