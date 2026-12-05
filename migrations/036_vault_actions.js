// 036 — one-time jobs for the browser engine of an encrypted (vault) account (ADDITIVE, idempotent).
// The server cannot read a vault, so a fix inside someone's data (e.g. «remove the demo set»,
// 05.12 user 94) is queued here; /api/vault/meta hands pending jobs to the browser after unlock,
// the engine runs them, syncs the vault and reports done with row counts only (no content).
module.exports = {
  name: '036_vault_actions',
  async up(db) {
    await db.run(`
      CREATE TABLE IF NOT EXISTS vault_actions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        action TEXT NOT NULL,
        note TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        done_at DATETIME,
        result TEXT
      )
    `);
    await db.run('CREATE INDEX IF NOT EXISTS idx_vault_actions_user ON vault_actions (user_id, done_at)');
  },
};
