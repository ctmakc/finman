// services/vaultErase.js — «Start with an empty vault»: the person signs in but cannot open
// their records (a reset password, no recovery key, no device that still has them). The
// ciphertext nobody can read any more and everything bound to its key is deleted; the
// account, the sign-in and the plan stay. The browser then builds a new vault.
const { run, transaction } = require('../db/database');
const appAccess = require('./appAccess');
const familySpace = require('./familySpace');

async function erase(userId) {
  await transaction(async () => {
    await appAccess.revokeAll(userId);
    // Receipt photos, queued in-vault jobs, invoice PDFs and public invoice links of the old records.
    for (const table of ['user_files', 'vault_actions', 'mcp_pdf_drops', 'invoice_links', 'user_vaults']) {
      await run(`DELETE FROM ${table} WHERE user_id = ?`, [userId]);
    }
    // The family key was wrapped with the old vault key: leave, the others keep their family.
    await familySpace.dropMember(userId);
    // New token_version: every other signed-in device signs in again before it can write.
    await run(`UPDATE users SET vault_state = 'none', vault_generation = COALESCE(vault_generation, 0) + 1,
               token_version = COALESCE(token_version, 0) + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [userId]);
  });
}

module.exports = { erase };
