// 045 — «Start with an empty vault» (23.12.2026). ADDITIVE, idempotent.
//
// users.vault_generation  goes up every time a person erases a vault they cannot open. A browser
//                         that still holds the key or the encrypted copy of an earlier vault
//                         compares it and drops them (public/js/vault/vault.js).
module.exports = {
  name: '045_vault_generation',
  async up(db, { columnExists }) {
    if (!(await columnExists(db, 'users', 'vault_generation'))) {
      await db.run('ALTER TABLE users ADD COLUMN vault_generation INTEGER NOT NULL DEFAULT 0');
    }
  },
};
