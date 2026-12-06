// 037 — the person's own note on a transaction (ADDITIVE, idempotent).
//
// Finman idea 05.12 (from /transactions on a phone): «Amazon» from the bank says nothing about
// what was bought, and editing the description breaks duplicate detection on the next import
// (the import fingerprint is date|amount|description, services/csvImportService.fingerprintOf).
// `note` is a separate field the person fills in: shown under the description, searched,
// matched by category rules (match_field 'note'), exported. Import and dedupe never read it.
// Vault accounts get the column in the browser engine (engine/src/schema.js runs this file).
module.exports = {
  name: '037_transaction_note',
  async up(db, { columnExists }) {
    if (!(await columnExists(db, 'transactions', 'note'))) {
      await db.run(`ALTER TABLE transactions ADD COLUMN note TEXT`);
    }
  },
};
