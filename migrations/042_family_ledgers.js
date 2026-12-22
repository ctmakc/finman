// 042 — what stays when somebody leaves a family (ADDITIVE, idempotent). 22.12: a person who had
// paid everything back and left took their entries along, and the others saw the old debt again.
// Now their shared costs and paybacks stay as one encrypted document (same key and format as
// family_space_members.doc, without accounts, transactions or budgets). Deleting the Finman
// account deletes it too.
module.exports = {
  name: '042_family_ledgers',
  async up(db) {
    await db.run(`
      CREATE TABLE IF NOT EXISTS family_space_former (
        space_id TEXT NOT NULL REFERENCES family_spaces(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        doc BLOB NOT NULL,
        left_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (space_id, user_id)
      )
    `);
  },
};
