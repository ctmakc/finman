// 044 — password reset links (ADDITIVE, idempotent).
//
// A link carries a random key; only its SHA-256 is stored, so a copy of the database cannot be
// turned into working links. A key expires (expires_at), works once (used_at) and stops working
// when the password changes by any other route (token_version = users.token_version at issue time).
// services/passwordReset.js owns the rows; services/accountDeletion.js sweeps them by user_id.
module.exports = {
  name: '044_password_resets',
  async up(db) {
    await db.run(`
      CREATE TABLE IF NOT EXISTS password_resets (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash TEXT UNIQUE,
        token_version INTEGER NOT NULL DEFAULT 0,
        expires_at TEXT NOT NULL,
        used_at TEXT,
        created_at TEXT NOT NULL
      )
    `);
    await db.run('CREATE INDEX IF NOT EXISTS idx_password_resets_user ON password_resets (user_id, created_at)');
  },
};
