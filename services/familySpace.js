// services/familySpace.js — family spaces (server only, migration 041). The server decides who is in
// a family and stores ciphertext; names, amounts and the family key are never readable here.
'use strict';

const crypto = require('crypto');
const { query, get, run, transaction } = require('../db/database');

const MAX_MEMBERS = 5;
const MAX_OPEN_INVITES = 10;
const INVITE_DAYS = 7;
const MAX_DOC = 2 * 1024 * 1024;
const ID_RE = /^[a-f0-9]{32}$/;
const WRAP_RE = /^w1\.[A-Za-z0-9+/=]{16}\.[A-Za-z0-9+/=]{64}$/; // 12-byte iv, 32-byte key + 16-byte tag
const MAGIC = Buffer.from('FMD1');

class FamilyError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
const wrapOk = (w) => { if (!WRAP_RE.test(String(w || ''))) throw new FamilyError(400, 'BAD_KEY', 'The wrapped key is missing or malformed'); return String(w); };

const memberRow = (uid) => get('SELECT * FROM family_space_members WHERE user_id = ?', [uid]);
async function needMember(uid) {
  const m = await memberRow(uid);
  if (!m) throw new FamilyError(404, 'NO_FAMILY', 'You are not in a family');
  return m;
}
async function needOwner(uid) {
  const m = await needMember(uid);
  const s = await get('SELECT * FROM family_spaces WHERE id = ?', [m.space_id]);
  if (!s || s.owner_id !== uid) throw new FamilyError(403, 'OWNER_ONLY', 'Only the person who created the family can do this');
  return s;
}

async function state(uid) {
  const m = await memberRow(uid);
  if (!m) return { space: null };
  const s = await get('SELECT * FROM family_spaces WHERE id = ?', [m.space_id]);
  const members = await query(
    'SELECT user_id, doc_version, doc_updated_at, joined_at FROM family_space_members WHERE space_id = ? ORDER BY joined_at, user_id', [s.id]);
  const owner = s.owner_id === uid;
  const invites = owner
    ? await query(`SELECT id, created_at, expires_at FROM family_space_invites
                    WHERE space_id = ? AND used_at IS NULL AND expires_at > datetime('now') ORDER BY created_at DESC`, [s.id])
    : [];
  return {
    space: { id: s.id, owner_id: s.owner_id, is_owner: owner, created_at: s.created_at, max_members: MAX_MEMBERS },
    me: uid, wrapped_key: m.wrapped_key, members, invites,
  };
}

async function create(uid, wrappedKey) {
  const w = wrapOk(wrappedKey);
  const id = crypto.randomBytes(16).toString('hex');
  await transaction(async () => {
    if (await memberRow(uid)) throw new FamilyError(409, 'ALREADY_IN_FAMILY', 'You are already in a family');
    await run('INSERT INTO family_spaces (id, owner_id) VALUES (?, ?)', [id, uid]);
    await run('INSERT INTO family_space_members (user_id, space_id, wrapped_key) VALUES (?, ?, ?)', [uid, id, w]);
  });
  return state(uid);
}

async function invite(uid, body) {
  const s = await needOwner(uid);
  const id = String((body && body.id) || '');
  if (!ID_RE.test(id)) throw new FamilyError(400, 'BAD_INVITE', 'The invite id is malformed');
  const w = wrapOk(body.wrapped_key);
  await transaction(async () => {
    const n = await get('SELECT COUNT(*) AS n FROM family_space_members WHERE space_id = ?', [s.id]);
    if (n.n >= MAX_MEMBERS) throw new FamilyError(409, 'FAMILY_FULL', `A family has up to ${MAX_MEMBERS} members`);
    const open = await get(`SELECT COUNT(*) AS n FROM family_space_invites WHERE space_id = ? AND used_at IS NULL AND expires_at > datetime('now')`, [s.id]);
    if (open.n >= MAX_OPEN_INVITES) throw new FamilyError(409, 'TOO_MANY_INVITES', 'Too many open invites. Cancel one first.');
    if (await get('SELECT 1 AS x FROM family_space_invites WHERE id = ?', [id])) throw new FamilyError(409, 'BAD_INVITE', 'This invite already exists');
    await run(`INSERT INTO family_space_invites (id, space_id, created_by, wrapped_key, expires_at) VALUES (?, ?, ?, ?, datetime('now', ?))`,
      [id, s.id, uid, w, `+${INVITE_DAYS} days`]);
  });
  return get('SELECT id, created_at, expires_at FROM family_space_invites WHERE id = ?', [id]);
}

async function cancelInvite(uid, id) {
  const s = await needOwner(uid);
  const r = await run('DELETE FROM family_space_invites WHERE id = ? AND space_id = ? AND used_at IS NULL', [String(id), s.id]);
  if (!r.changes) throw new FamilyError(404, 'INVITE_GONE', 'This invite no longer exists');
  return { ok: true };
}

// The same answer for an unknown, used, cancelled or expired invite.
async function openInvite(id) {
  const i = ID_RE.test(String(id || '')) && await get(
    `SELECT * FROM family_space_invites WHERE id = ? AND used_at IS NULL AND expires_at > datetime('now')`, [String(id)]);
  if (!i) throw new FamilyError(404, 'INVITE_GONE', 'This invite was already used, cancelled or has expired. Ask for a new link.');
  return i;
}
async function peekInvite(uid, id) {
  const i = await openInvite(id);
  const m = await memberRow(uid);
  return { id: i.id, space_id: i.space_id, wrapped_key: i.wrapped_key, expires_at: i.expires_at, already: m ? (m.space_id === i.space_id ? 'same' : 'other') : null };
}

async function join(uid, body) {
  const w = wrapOk(body && body.wrapped_key);
  await transaction(async () => {
    const i = await openInvite(body.invite);
    const m = await memberRow(uid);
    if (m) throw new FamilyError(409, 'ALREADY_IN_FAMILY', 'You are already in a family. Leave it first to join another one.');
    const n = await get('SELECT COUNT(*) AS n FROM family_space_members WHERE space_id = ?', [i.space_id]);
    if (n.n >= MAX_MEMBERS) throw new FamilyError(409, 'FAMILY_FULL', `This family already has ${MAX_MEMBERS} members`);
    await run('INSERT INTO family_space_members (user_id, space_id, wrapped_key) VALUES (?, ?, ?)', [uid, i.space_id, w]);
    await run('UPDATE family_space_invites SET used_at = CURRENT_TIMESTAMP WHERE id = ?', [i.id]);
  });
  return state(uid);
}

async function docs(uid) {
  const m = await needMember(uid);
  const rows = await query('SELECT user_id, doc, doc_version, doc_updated_at FROM family_space_members WHERE space_id = ?', [m.space_id]);
  const former = await query('SELECT user_id, doc FROM family_space_former WHERE space_id = ? ORDER BY user_id', [m.space_id]);
  return {
    docs: rows.map((r) => ({ user_id: r.user_id, version: r.doc_version, updated_at: r.doc_updated_at, doc: r.doc ? Buffer.from(r.doc).toString('base64') : null })),
    former: former.map((r) => ({ user_id: r.user_id, doc: Buffer.from(r.doc).toString('base64') })),
  };
}

function sealedOk(value) {
  const buf = Buffer.from(String(value || ''), 'base64');
  if (buf.length < 32 || !buf.subarray(0, 4).equals(MAGIC)) throw new FamilyError(400, 'NOT_ENCRYPTED', 'Only an encrypted family document is accepted');
  if (buf.length > MAX_DOC) throw new FamilyError(413, 'TOO_LARGE', 'Too much to share at once. Share fewer accounts.');
  return buf;
}
// Shared costs and paybacks of somebody who is leaving: without them the sums of the others change.
const keepLedger = (spaceId, uid, buf) => run(
  `INSERT INTO family_space_former (space_id, user_id, doc) VALUES (?, ?, ?)
   ON CONFLICT (space_id, user_id) DO UPDATE SET doc = excluded.doc, left_at = CURRENT_TIMESTAMP`, [spaceId, uid, buf]);

// Each member writes only their own document; `version` is the one it was built on (two devices).
async function putDoc(uid, body) {
  const m = await needMember(uid);
  const buf = sealedOk(body && body.doc);
  const r = await run(
    `UPDATE family_space_members SET doc = ?, doc_version = doc_version + 1, doc_updated_at = CURRENT_TIMESTAMP
      WHERE user_id = ? AND space_id = ? AND doc_version = ?`, [buf, uid, m.space_id, Number(body.version)]);
  if (!r.changes) throw new FamilyError(409, 'VERSION_CONFLICT', 'Another device saved first');
  return { version: Number(body.version) + 1 };
}

// Runs inside the caller's transaction (account deletion has its own).
async function dropMember(uid) {
  const m = await memberRow(uid);
  if (!m) return;
  await run('DELETE FROM family_space_members WHERE user_id = ?', [uid]);
  const s = await get('SELECT * FROM family_spaces WHERE id = ?', [m.space_id]);
  if (!s || s.owner_id !== uid) return;
  const next = await get('SELECT user_id FROM family_space_members WHERE space_id = ? ORDER BY joined_at, user_id LIMIT 1', [s.id]);
  await run('DELETE FROM family_space_invites WHERE space_id = ?', [s.id]);
  if (next) await run('UPDATE family_spaces SET owner_id = ? WHERE id = ?', [next.user_id, s.id]);
  else {
    await run('DELETE FROM family_space_former WHERE space_id = ?', [s.id]);
    await run('DELETE FROM family_spaces WHERE id = ?', [s.id]);
  }
}

async function leave(uid, body) {
  const m = await needMember(uid);
  const ledger = body && body.ledger ? sealedOk(body.ledger) : null;
  await transaction(async () => {
    if (ledger) await keepLedger(m.space_id, uid, ledger);
    await dropMember(uid);
  });
  return { ok: true };
}

async function removeMember(uid, other, body) {
  const s = await needOwner(uid);
  const id = Number(other);
  if (id === uid) throw new FamilyError(400, 'USE_LEAVE', 'To leave the family yourself, use Leave');
  const ledger = body && body.ledger ? sealedOk(body.ledger) : null;
  await transaction(async () => {
    const r = await run('DELETE FROM family_space_members WHERE user_id = ? AND space_id = ?', [id, s.id]);
    if (!r.changes) throw new FamilyError(404, 'NOT_A_MEMBER', 'This person is not in the family');
    if (ledger) await keepLedger(s.id, id, ledger);
    // Open links stop working too: the removed person may have seen one.
    await run('DELETE FROM family_space_invites WHERE space_id = ? AND used_at IS NULL', [s.id]);
  });
  return { ok: true };
}

module.exports = { state, create, invite, cancelInvite, peekInvite, join, docs, putDoc, leave, removeMember, dropMember, FamilyError, MAX_MEMBERS, MAX_DOC };
