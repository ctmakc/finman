// The agent card published as a file on GitHub (the demo stand filters unknown clients).
// Run `node scripts/concordium/published-card.cjs` from the repo root to rewrite the file.
'use strict';
const path = require('path');
const FILE = path.join(__dirname, 'agent-card.json');
const ENV = {
  CONCORDIUM_NETWORK: 'testnet',
  CONCORDIUM_AGENT_ACCOUNT: '3BiCeEnz5McF9radTH8GRKh3YHHxEFDgFxLCdHk6wf22TaZ2y6',
  CONCORDIUM_AGENT_ID: '1649',
  CONCORDIUM_AGENT_TOKEN: 'ccd:4221332d34e1694168c2a0c0b3fd0f27/cis-2:JyP9W276bKqnnJ9zPd9vJ',
  APP_PUBLIC_URL: 'https://finman.apps.mmix.biz',
  CONCORDIUM_CARD_URL: 'https://raw.githubusercontent.com/ctmakc/finman/feat/concordium-testnet-1202/scripts/concordium/agent-card.json',
};
module.exports = { FILE, ENV };
if (require.main === module) require('fs').writeFileSync(FILE, require('../../services/concordium/agentCard').build(ENV));
