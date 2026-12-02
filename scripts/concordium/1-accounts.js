// Step 1: a TEST identity with made-up data, three test accounts and free test coins.
// Safe to run again: finished steps are skipped. Never put real personal data here.
import {
  createIdentityRequestWithKeys, createCredentialPayloadNoSeed, signCredentialTransaction, serializeCredentialDeploymentPayload,
  getAccountAddress, AttributesKeys, TransactionExpiry,
} from '@concordium/web-sdk';
import { node, state, save, wallet, provider, IDP, NETWORK, WALLET_PROXY } from './common.js';

const ROLES = ['agent', 'buyer', 'sponsor']; // credNumber 0, 1, 2
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const s = state(); const w = wallet(s); const p = await provider(); const c = await node();
const global = await c.getCryptographicParameters();
const keys = {
  idCredSec: w.getIdCredSec(IDP, 0).toString('hex'), prfKey: w.getPrfKey(IDP, 0).toString('hex'),
  blindingRandomness: w.getSignatureBlindingRandomness(IDP, 0).toString('hex'),
};

async function issueIdentity() {
  const idObjectRequest = createIdentityRequestWithKeys({ arsInfos: p.arsInfos, arThreshold: Math.min(Object.keys(p.arsInfos).length - 1, 255), ipInfo: p.ipInfo, globalContext: global, ...keys });
  const q = new URLSearchParams({ scope: 'identity', response_type: 'code', redirect_uri: 'http://localhost/confirm-identity', state: JSON.stringify({ idObjectRequest }) });
  const form = await fetch(`${p.metadata.issuanceStart}?${q}`);
  const html = await form.text();
  const body = new URLSearchParams();
  for (const m of html.matchAll(/<input\s+type="hidden"\s+name="([^"]+)"\s+value="([^"]*)"/g)) body.set(m[1], m[2]);
  const year = new Date().getFullYear() + 1;
  Object.entries({ firstName: 'Testa', lastName: 'Agentson', sex: '1', dob: '19900101', countryOfResidence: 'DK', nationality: 'DK',
    idDocType: '1', idDocNo: 'TEST000001', idDocIssuer: 'DK', idDocIssuedAt: '20240101', idDocExpiresAt: '20340101', nationalIdNo: 'TEST1', taxIdNo: 'TEST2',
    expiry: `${year}-06` }).forEach(([k, v]) => body.set(k, v));
  let url = new URL('/api/submit', form.url); let r = await fetch(url, { method: 'POST', body, redirect: 'manual' });
  for (let i = 0; i < 6; i += 1) {
    const loc = r.headers.get('location');
    if (!loc) throw new Error(`identity form answered ${r.status}: ${(await r.text()).slice(0, 400)}`);
    if (loc.includes('code_uri=')) return decodeURIComponent(loc.split('code_uri=')[1]);
    url = new URL(loc, url); r = await fetch(url, { redirect: 'manual' });
  }
  throw new Error('too many redirects');
}

if (!s.identity) {
  const codeUri = await issueIdentity();
  for (let i = 0; i < 30 && !s.identity; i += 1) {
    const t = await (await fetch(codeUri)).json().catch(() => ({}));
    if (t.status === 'done') { s.identity = t.token.identityObject.value; save(s); } else if (t.status === 'error') throw new Error(t.detail); else await sleep(4000);
  }
  if (!s.identity) throw new Error('identity is not ready yet, run again');
  console.log('test identity issued');
}

s.accounts = s.accounts || {};
for (const [credNumber, role] of ROLES.entries()) {
  if (s.accounts[role]) continue;
  const attributeRandomness = {};
  for (const k of Object.keys(AttributesKeys).filter((x) => Number.isNaN(Number(x)))) attributeRandomness[k] = w.getAttributeCommitmentRandomness(IDP, 0, credNumber, AttributesKeys[k]).toString('hex');
  const payload = createCredentialPayloadNoSeed({
    revealedAttributes: [], idObject: s.identity, globalContext: global, credNumber, ipInfo: p.ipInfo, arsInfos: p.arsInfos, attributeRandomness,
    credentialPublicKeys: { keys: { 0: { schemeId: 'Ed25519', verifyKey: w.getAccountPublicKey(IDP, 0, credNumber).toString('hex') } }, threshold: 1 },
    idCredSec: keys.idCredSec, prfKey: keys.prfKey, sigRetrievelRandomness: keys.blindingRandomness,
  }, TransactionExpiry.fromDate(new Date(Date.now() + 360000)));
  const sig = await signCredentialTransaction(payload, w.getAccountSigningKey(IDP, 0, credNumber).toString('hex'));
  const tx = await c.sendCredentialDeploymentTransaction(serializeCredentialDeploymentPayload([sig], payload), payload.expiry);
  await c.waitForTransactionFinalization(tx, 120000);
  s.accounts[role] = { address: getAccountAddress(payload.unsignedCdi.credId).address, credNumber, deployTx: tx.toString() }; save(s);
  console.log(role, s.accounts[role].address, 'created in', tx.toString());
}

for (const role of ROLES) {
  const a = s.accounts[role];
  if (a.faucet) continue;
  const r = await fetch(`${WALLET_PROXY}/v0/testnetGTUDrop/${a.address}`, { method: 'PUT' });
  const t = await r.text();
  console.log(role, 'faucet', r.status, t.slice(0, 200));
  if (r.ok) { a.faucet = JSON.parse(t).submissionId; save(s); }
}
console.log(NETWORK, 'done');
process.exit(0);
