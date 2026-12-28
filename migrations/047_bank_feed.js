// 047 — bank feed through Plaid, by invitation (28.12.2026, docs/BANK-FEEDS-FREE.md §3). ADDITIVE, idempotent.
//
// Server side (no bank data, no readable token):
//   plaid_items   one row per connected bank. wrapped_token is the Plaid access token under AES-GCM with
//                 a key only the person's open vault can derive; without the browser it opens nothing.
//   plaid_slots   the ledger of production connections (Plaid Trial gives 10 for ever, removing one does
//                 not give it back). No user id: it must survive account deletion. opened_by is a
//                 plain number that is cleared once the slot is used.
// Vault side (lives in the encrypted vault, empty on the server):
//   bank_feeds          a connected bank: name, sync cursor, last update.
//   bank_feed_accounts  the bank's account -> the person's account (NULL = not imported).
//   bank_feed_rows      the bank's operation id -> the row it became, with the values it was written with.
module.exports = {
  name: '047_bank_feed',
  async up(db) {
    await db.run(`CREATE TABLE IF NOT EXISTS plaid_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      link_id TEXT NOT NULL UNIQUE,
      env TEXT NOT NULL,
      item_id TEXT,
      wrapped_token TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT 'active',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users (id)
    )`);
    await db.run('CREATE INDEX IF NOT EXISTS idx_plaid_items_user ON plaid_items (user_id)');
    await db.run(`CREATE TABLE IF NOT EXISTS plaid_slots (
      link_id TEXT PRIMARY KEY,
      env TEXT NOT NULL,
      used INTEGER NOT NULL DEFAULT 0,
      opened_by INTEGER,
      opened_at INTEGER NOT NULL
    )`);
    await db.run(`CREATE TABLE IF NOT EXISTS bank_feeds (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      link_id TEXT NOT NULL,
      name TEXT NOT NULL,
      cursor TEXT,
      last_sync_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (user_id, link_id)
    )`);
    await db.run(`CREATE TABLE IF NOT EXISTS bank_feed_accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      link_id TEXT NOT NULL,
      ext_id TEXT NOT NULL,
      name TEXT,
      account_id INTEGER,
      UNIQUE (user_id, link_id, ext_id)
    )`);
    await db.run(`CREATE TABLE IF NOT EXISTS bank_feed_rows (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      link_id TEXT NOT NULL,
      ext_id TEXT NOT NULL,
      account_id INTEGER NOT NULL,
      transaction_id INTEGER,
      own INTEGER NOT NULL DEFAULT 0,
      date TEXT,
      amount REAL,
      description TEXT,
      UNIQUE (user_id, link_id, ext_id)
    )`);
  },
};
