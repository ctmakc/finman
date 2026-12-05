#!/usr/bin/env node
// scripts/vault-action.js — queue a one-time job for the browser engine of an encrypted account.
//   node scripts/vault-action.js add  --user 94 --action remove_demo --note "why"
//   node scripts/vault-action.js list [--user 94]
// The job runs at the person's next unlock (public/js/vault/vault.js runActions); see migrations/036.
'use strict';
const { query, run, get } = require('../db/database');

const arg = (k) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : undefined; };
const KNOWN = ['remove_demo'];

(async () => {
  const cmd = process.argv[2];
  await run(`CREATE TABLE IF NOT EXISTS vault_actions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      action TEXT NOT NULL, note TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP, done_at DATETIME, result TEXT)`);
  await run('CREATE INDEX IF NOT EXISTS idx_vault_actions_user ON vault_actions (user_id, done_at)');
  if (cmd === 'add') {
    const user = Number(arg('user')); const action = arg('action');
    if (!Number.isInteger(user) || !KNOWN.includes(action)) throw new Error('usage: add --user <id> --action ' + KNOWN.join('|'));
    if (!(await get('SELECT id FROM users WHERE id = ?', [user]))) throw new Error('no user ' + user);
    const dup = await get('SELECT id FROM vault_actions WHERE user_id = ? AND action = ? AND done_at IS NULL', [user, action]);
    if (dup) { console.log(JSON.stringify({ queued: false, pending: dup.id })); return; }
    const r = await run('INSERT INTO vault_actions (user_id, action, note) VALUES (?, ?, ?)', [user, action, arg('note') || null]);
    console.log(JSON.stringify({ queued: true, id: r.id }));
  } else if (cmd === 'list') {
    const u = arg('user');
    const rows = await query(`SELECT * FROM vault_actions ${u ? 'WHERE user_id = ?' : ''} ORDER BY id`, u ? [Number(u)] : []);
    console.log(JSON.stringify(rows, null, 1));
  } else throw new Error('usage: add|list');
})().then(() => process.exit(0), (e) => { console.error(e.message); process.exit(1); });
