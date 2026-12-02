// services/concordium/agentCard.js — the public card of the Finman agent for the Concordium Agent Registry.
// The registry stores a hash of this exact text, so the bytes must not change between requests.
// Off (404) unless CONCORDIUM_NETWORK=testnet and the owner account is set.
'use strict';

const TESTNET = 'ccd:4221332d34e1694168c2a0c0b3fd0f27';
const REGISTRY = `${TESTNET}:12802.0`;
const KEY_REGISTRY = `${TESTNET}:12801.0`;
const MCP_SERVICE = 'https://agent-registry-mcp.concordium.com';
const ACCOUNT_RE = /^[1-9A-HJ-NP-Za-km-z]{50}$/;

function build(env = process.env) {
  const owner = env.CONCORDIUM_AGENT_ACCOUNT || '';
  if (env.CONCORDIUM_NETWORK !== 'testnet' || !ACCOUNT_RE.test(owner)) return null;
  const base = (env.APP_PUBLIC_URL || 'https://app.finman.money').replace(/\/+$/, '');
  const tokenId = /^\d+$/.test(env.CONCORDIUM_AGENT_ID || '') ? Number(env.CONCORDIUM_AGENT_ID) : null;
  const tokenAddress = env.CONCORDIUM_AGENT_TOKEN || null;
  const card = {
    type: 'https://eips.ethereum.org/EIPS/eip-8004#registration-v1',
    name: 'Finman',
    description: 'Money assistant for households and small businesses. It works with the accounts, transactions, invoices and statements of the person who connected it.',
    image: `${base}/icons/icon-512.png`,
    version: '1.0.0',
    provider: { organization: 'INNOVA CONSULT LTD.', url: 'https://finman.money' },
    url: env.CONCORDIUM_CARD_URL || `${base}/.well-known/agent-card.json`,
    services: [{ name: 'MCP', endpoint: `${base}/mcp`, version: '2025-11-25' }],
    supportedInterfaces: [],
    x402Support: false,
    active: true,
    registrations: tokenId === null ? [] : [{ agentId: tokenId, agentRegistry: REGISTRY }],
    defaultInputModes: ['application/json'],
    defaultOutputModes: ['application/json'],
    skills: [
      { id: 'spending-summary', name: 'Spending summary', description: 'Totals by category for a period.', tags: ['finance'] },
      { id: 'invoices', name: 'Invoices', description: 'Create invoices and record payments.', tags: ['finance', 'invoices'] },
    ],
    capabilities: {
      streaming: false,
      pushNotifications: false,
      extensions: [{
        uri: 'https://docs.concordium.com/a2a-extensions/concordium-badge/v1',
        description: 'Verified by Concordium badge — on-chain agent identity in a CIS-8004 registry',
        required: false,
        params: {
          tokenAddress,
          owner: { account: `${TESTNET}:${owner}` },
          agentWallet: `${TESTNET}:${owner}`,
          contracts: { cis8004: REGISTRY, cis8: KEY_REGISTRY },
          verify: 'Resolve tokenAddress via CIS-8004 agent_of; confirm owner + status=Active + card SHA-256 == metadata_hash.',
          verification: { service: 'Concordium Agent Registry', verifyUrl: `${MCP_SERVICE}/v1/badge-check/${owner}`, mcp: `${MCP_SERVICE}/mcp` },
        },
      }],
    },
  };
  return `${JSON.stringify(card, null, 2)}\n`;
}

module.exports = { build };
