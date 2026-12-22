// 041 — family spaces for encrypted accounts (ADDITIVE, idempotent). 22.12: «Family» lived inside
// one person's vault, so nobody else could ever join it. Now the server passes encrypted documents
// between up to five people and cannot read any of them.
//
// - family_space_members.doc: what one member shares (accounts, recent transactions, budgets,
//   shared costs) as AES-256-GCM ciphertext made in the browser with the family key ("FMD1"|iv|ct).
//   Only that member writes it. wrapped_key: the family key wrapped with the member's vault key.
// - family_space_invites: the family key wrapped with the secret from the link's #fragment. The
//   secret never reaches the server. One invite = one person, 7 days.
// In a vault (browser engine) these are unused empty tables.
module.exports = {
  name: '041_family_spaces',
  async up(db) {
    await db.run(`
      CREATE TABLE IF NOT EXISTS family_spaces (
        id TEXT PRIMARY KEY,
        owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);
    // user_id UNIQUE: one family per person.
    await db.run(`
      CREATE TABLE IF NOT EXISTS family_space_members (
        user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        space_id TEXT NOT NULL REFERENCES family_spaces(id) ON DELETE CASCADE,
        wrapped_key TEXT NOT NULL,
        doc BLOB,
        doc_version INTEGER NOT NULL DEFAULT 0,
        doc_updated_at DATETIME,
        joined_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);
    await db.run('CREATE INDEX IF NOT EXISTS idx_family_space_members_space ON family_space_members (space_id)');
    await db.run(`
      CREATE TABLE IF NOT EXISTS family_space_invites (
        id TEXT PRIMARY KEY,
        space_id TEXT NOT NULL REFERENCES family_spaces(id) ON DELETE CASCADE,
        created_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        wrapped_key TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        expires_at DATETIME NOT NULL,
        used_at DATETIME
      )
    `);
    await db.run('CREATE INDEX IF NOT EXISTS idx_family_space_invites_space ON family_space_invites (space_id)');
  },
};
