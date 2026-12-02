// Step 2: write one audit-log hash to the Concordium testnet and read it back.
// Usage: node 2-anchor.js <64 hex characters> <row number>
import { Transaction, TransactionExpiry, DataBlob, AccountAddress, buildBasicAccountSigner } from '@concordium/web-sdk';
import { node, state, wallet, IDP } from './common.js';
const [hash, seq] = process.argv.slice(2);
if (!/^[0-9a-f]{64}$/.test(hash || '') || !/^\d+$/.test(seq || '')) { console.error('usage: node 2-anchor.js <sha256 hex> <row number>'); process.exit(2); }
const s = state(); const c = await node(); const a = s.accounts.agent;
const sender = AccountAddress.fromBase58(a.address);
const bytes = new Uint8Array(Buffer.concat([Buffer.from('FINMAN1'), Buffer.from(Number(seq).toString(16).padStart(8, '0'), 'hex'), Buffer.from(hash, 'hex')]));
const tx = Transaction.registerData({ data: new DataBlob(bytes.buffer) })
  .addMetadata({ sender, nonce: (await c.getNextAccountNonce(sender)).nonce, expiry: TransactionExpiry.futureMinutes(5) }).build();
const signed = await Transaction.signAndFinalize(tx, buildBasicAccountSigner(wallet(s).getAccountSigningKey(IDP, 0, a.credNumber).toString('hex')));
const h = await c.sendTransaction(signed);
const done = await c.waitForTransactionFinalization(h, 120000);
const sum = done.summary; const onChain = sum.dataRegistered && sum.dataRegistered.data;
console.log(JSON.stringify({ tx: h.toString(), block: done.blockHash.toString(), type: sum.transactionType, outcome: onChain === undefined ? sum : undefined, matches: JSON.stringify(onChain || '').includes(hash), explorer: `https://ccdexplorer.io/testnet/transaction/${h}` }, null, 1));
process.exit(0);
