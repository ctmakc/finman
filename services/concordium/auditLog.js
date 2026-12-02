// services/concordium/auditLog.js — a record of AI agent actions that cannot be quietly edited.
//
// Each row contains the hash of the row before it, one chain per user. Changing or removing a row
// in the middle breaks every hash after it. The last hash can be written to Concordium (anchor.js),
// which also makes a full rewrite of the chain, or a cut tail, visible.
// Off unless CONCORDIUM_NETWORK=testnet. Tool arguments are never stored, only a salted hash.
'use strict';

const crypto = require('crypto');
const { run, get, query, transaction } = require('../../db/database');

const GENESIS = '0'.repeat(64);
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

// Same value -> same text, whatever the key order.
function canonical(v) {
  if (v === undefined) return 'null';
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}

const argsHash = (salt, args) => sha(`${salt}|${canonical(args === undefined ? {} : args)}`);
const rowHash = (r) => sha(canonical([r.user_id, r.seq, r.at, r.tool, r.outcome, r.salt, r.args_hash, r.prev_hash]));

function enabled() { return process.env.CONCORDIUM_NETWORK === 'testnet'; }

async function record(userId, tool, args, outcome) {
  if (!enabled()) return null;
  return transaction(async () => {
    const last = await get('SELECT seq, hash FROM agent_audit WHERE user_id = ? ORDER BY seq DESC LIMIT 1', [userId]);
    const salt = crypto.randomBytes(16).toString('hex');
    const row = {
      user_id: userId, seq: last ? last.seq + 1 : 1, at: new Date().toISOString(),
      tool: String(tool).slice(0, 80), outcome: outcome === 'ok' ? 'ok' : 'error',
      salt, args_hash: argsHash(salt, args), prev_hash: last ? last.hash : GENESIS,
    };
    row.hash = rowHash(row);
    await run(
      'INSERT INTO agent_audit (user_id, seq, at, tool, outcome, salt, args_hash, prev_hash, hash) VALUES (?,?,?,?,?,?,?,?,?)',
      [row.user_id, row.seq, row.at, row.tool, row.outcome, row.salt, row.args_hash, row.prev_hash, row.hash],
    );
    return row;
  });
}

async function head(userId) {
  return get('SELECT seq, hash FROM agent_audit WHERE user_id = ? ORDER BY seq DESC LIMIT 1', [userId]);
}

// -> { ok, length, brokenAt, reason }; also checks every anchored hash is still in the chain.
async function verify(userId) {
  const rows = await query('SELECT * FROM agent_audit WHERE user_id = ? ORDER BY seq', [userId]);
  let prev = GENESIS; let n = 0;
  for (const r of rows) {
    n += 1;
    if (r.seq !== n) return { ok: false, length: rows.length, brokenAt: n, reason: 'missing row' };
    if (r.prev_hash !== prev) return { ok: false, length: rows.length, brokenAt: n, reason: 'wrong link' };
    if (rowHash(r) !== r.hash) return { ok: false, length: rows.length, brokenAt: n, reason: 'row changed' };
    prev = r.hash;
  }
  const byseq = new Map(rows.map((r) => [r.seq, r.hash]));
  for (const a of await query('SELECT seq, hash FROM agent_anchors WHERE user_id = ?', [userId])) {
    if (byseq.get(a.seq) !== a.hash) return { ok: false, length: rows.length, brokenAt: a.seq, reason: 'differs from the hash on chain' };
  }
  return { ok: true, length: rows.length, brokenAt: null, reason: null };
}

module.exports = { enabled, record, head, verify, canonical, GENESIS };
