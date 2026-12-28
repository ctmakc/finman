// 046 — a second device of a Google/Apple account without a vault password (28.12.2026). ADDITIVE, idempotent.
//
// user_vaults.quiet       1 = the vault key is wrapped by a random secret that only the first device
//                         holds (quiet start), 0 = a vault password / passkey / sign-in password exists,
//                         NULL = unknown (vaults from before the quiet start): the old unlock screen.
// user_vaults.waiting_at  when a second device last stood in front of a quiet vault.
//
// Setting a vault password always shows a recovery key right after it (vault_key_shown), so an
// account without that event is still quiet. A wrong guess is soft: the new screen keeps the way
// to the password field.
module.exports = {
  name: '046_vault_quiet',
  async up(db, { columnExists }) {
    if (await columnExists(db, 'user_vaults', 'quiet')) return;
    await db.run('ALTER TABLE user_vaults ADD COLUMN waiting_at TEXT');
    await db.run('ALTER TABLE user_vaults ADD COLUMN quiet INTEGER');
    await db.run(`UPDATE user_vaults SET quiet = 1
      WHERE created_at >= '2026-11-24'
        AND user_id IN (SELECT id FROM users WHERE (google_id IS NOT NULL OR apple_id IS NOT NULL) AND COALESCE(kdf, 'legacy') <> 'fm1')
        AND user_id NOT IN (SELECT user_id FROM analytics_events WHERE user_id IS NOT NULL AND event IN ('vault_key_shown', 'vault_protected'))`);
  },
};
