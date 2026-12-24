// services/appAccess.js — everything that lets an AI app or a script into an account:
// personal access tokens, OAuth codes and tokens of the MCP connector, and the vault
// keys wrapped for them. Used after a password reset (services/passwordReset.js) and when
// a vault is erased (services/vaultErase.js). Runs inside the caller's transaction.
const { run } = require('../db/database');

async function revokeAll(userId) {
  for (const table of ['personal_access_tokens', 'oauth_tokens', 'oauth_codes', 'vault_grants']) {
    await run(`DELETE FROM ${table} WHERE user_id = ?`, [userId]);
  }
}

module.exports = { revokeAll };
