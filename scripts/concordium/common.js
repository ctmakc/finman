// Shared settings for the Concordium TESTNET scripts. Keys live outside the repository.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { ConcordiumHdWallet } from '@concordium/web-sdk';
import { ConcordiumGRPCNodeClient } from '@concordium/web-sdk/nodejs';

export const NETWORK = 'Testnet';
export const WALLET_PROXY = 'https://wallet-proxy.testnet.concordium.com';
export const IDP = 0; // "Concordium testnet IP": test identities with made-up data
export const KEY_FILE = process.env.CONCORDIUM_KEY_FILE
  || path.join(os.homedir(), '.config/agent-secrets/concordium-testnet.json');

export async function node() {
  const { credentials: grpc } = await import('@grpc/grpc-js');
  return new ConcordiumGRPCNodeClient('grpc.testnet.concordium.com', 20000, grpc.createSsl());
}

export function load() { return fs.existsSync(KEY_FILE) ? JSON.parse(fs.readFileSync(KEY_FILE, 'utf8')) : null; }
export function save(state) { fs.writeFileSync(KEY_FILE, JSON.stringify(state, null, 1), { mode: 0o600 }); }
export function state() {
  let s = load();
  if (!s) { s = { network: NETWORK, seedHex: crypto.randomBytes(64).toString('hex') }; save(s); }
  return s;
}
export const wallet = (s) => ConcordiumHdWallet.fromHex(s.seedHex, NETWORK);
export async function provider() {
  const list = await (await fetch(`${WALLET_PROXY}/v2/ip_info`)).json();
  const p = list.find((x) => x.ipInfo.ipIdentity === IDP);
  if (!p) throw new Error('test identity provider not found');
  return p;
}
