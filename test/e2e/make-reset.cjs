// Stand or operator helper for vault-erase.cjs: a one-use reset key for a test account, written
// straight into the database (no letter). Prints nothing secret about anyone else.
//   node make-reset.cjs <db> <email ending in @finman-smoke.test> <sha256 of the key>
'use strict';
const sqlite3 = require('sqlite3');
const [db, email, hash] = process.argv.slice(2);
if (!/@finman-smoke\.test$/.test(email || '') || !/^[0-9a-f]{64}$/.test(hash || '')) throw new Error('test accounts only');
const d = new sqlite3.Database(db);
const iso = (ms) => new Date(Date.now() + ms).toISOString();
d.run(
  `INSERT INTO password_resets (user_id, token_hash, token_version, expires_at, created_at)
   SELECT id, ?, COALESCE(token_version, 0), ?, ? FROM users WHERE lower(email) = lower(?)`,
  [hash, iso(3600e3), iso(0), email],
  function done(err) { if (err) throw err; if (this.changes !== 1) throw new Error('no such test account'); d.close(); });
