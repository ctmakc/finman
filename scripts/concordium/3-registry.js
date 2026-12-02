// Step 3: register the agent card on the Concordium testnet, or update its hash.
// Usage: node 3-registry.js register <card url>
//        node 3-registry.js update <card url> <agent id>
// The hosted MCP service builds the contract input; signing happens here, the key never leaves.
import crypto from 'node:crypto';
import { Transaction, TransactionExpiry, AccountAddress, ContractAddress, ReceiveName, Energy, CcdAmount, Parameter, buildBasicAccountSigner } from '@concordium/web-sdk';
import { node, state, wallet, IDP } from './common.js';
const [cmd, url, id] = process.argv.slice(2);
if (!['register', 'update'].includes(cmd) || !/^https:/.test(url || '') || (cmd === 'update' && !/^\d+$/.test(id || ''))) { console.error('see usage'); process.exit(2); }
const s = state(); const c = await node(); const a = s.accounts.agent;
const card = Buffer.from(await (await fetch(url)).arrayBuffer());
JSON.parse(card.toString());
const hash = crypto.createHash('sha256').update(card).digest('hex');

async function mcp(name, args) {
  const r = await fetch('https://agent-registry-mcp.concordium.com/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: { network: 'testnet', ...args } } }) });
  const t = await r.text(); const b = JSON.parse(t.slice(t.indexOf('{'))).result;
  if (b.isError) throw new Error(b.content[0].text);
  return JSON.parse(b.content[0].text);
}
const call = cmd === 'register'
  ? await mcp('build_register', { sender: a.address, agent_uri: url, metadata_hash_hex: hash })
  : await mcp('build_set_agent_uri', { sender: a.address, token_id: id, agent_uri: url, metadata_hash_hex: hash });
const EXPECT = cmd === 'register' ? 'CIS-8004.register' : 'CIS-8004.setAgentURI';
if (call.contract_address.index !== 12802 || call.receive_name !== EXPECT) throw new Error(`unexpected call ${call.receive_name}`);
const sender = AccountAddress.fromBase58(a.address);
const tx = Transaction.updateContract({ amount: CcdAmount.zero(), address: ContractAddress.create(12802, 0), receiveName: ReceiveName.fromString(call.receive_name),
  message: Parameter.fromHexString(call.parameter_hex) }, Energy.create(call.suggested_energy))
  .addMetadata({ sender, nonce: (await c.getNextAccountNonce(sender)).nonce, expiry: TransactionExpiry.futureMinutes(5) }).build();
const signed = await Transaction.signAndFinalize(tx, buildBasicAccountSigner(wallet(s).getAccountSigningKey(IDP, 0, a.credNumber).toString('hex')));
const h = await c.sendTransaction(signed);
const done = await c.waitForTransactionFinalization(h, 120000);
console.log(JSON.stringify({ tx: h.toString(), cardHash: hash, type: done.summary.transactionType, reject: done.summary.rejectReason, explorer: `https://ccdexplorer.io/testnet/transaction/${h}` }, null, 1));
console.log(JSON.stringify(done.summary.events || [], (k, v) => (typeof v === 'bigint' ? v.toString() : v)).slice(0, 1500));
process.exit(0);
