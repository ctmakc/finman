import { AccountAddress } from '@concordium/web-sdk';
import { node, state } from './common.js';
const s=state(), c=await node();
for (const [r,a] of Object.entries(s.accounts)) console.log(r, (await c.getAccountInfo(AccountAddress.fromBase58(a.address))).accountAmount.toString());
process.exit(0);
