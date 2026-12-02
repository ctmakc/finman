// 036 — tamper-evident record of what AI agents did through /mcp (ADDITIVE, idempotent).
// Holds no amounts, names or tool arguments: only the tool name, the outcome and a salted hash.
// agent_anchors: a chain head that was written to the Concordium testnet.
module.exports = {
  name: '036_agent_audit',
  async up(db) {
    await db.run(`
      CREATE TABLE IF NOT EXISTS agent_audit (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        at TEXT NOT NULL,
        tool TEXT NOT NULL,
        outcome TEXT NOT NULL,
        salt TEXT NOT NULL,
        args_hash TEXT NOT NULL,
        prev_hash TEXT NOT NULL,
        hash TEXT NOT NULL,
        UNIQUE (user_id, seq)
      )
    `);
    await db.run(`
      CREATE TABLE IF NOT EXISTS agent_anchors (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        hash TEXT NOT NULL,
        network TEXT NOT NULL,
        tx_hash TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);
  },
};
