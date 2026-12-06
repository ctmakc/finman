// test/tx-note.test.js — the person's own note on a transaction (migrations/037, Finman idea 05.12:
// «Amazon» says nothing about what was bought, and editing the description would break duplicate
// detection). The note is saved, searched, matched by note rules, exported, reachable over MCP,
// and the import dedupe (date|amount|description) does not see it.
'use strict';

const crypto = require('crypto');
const { makeApp } = require('./helpers/app');

const auth = (t) => ({ Authorization: `Bearer ${t}` });
let rpcId = 0;

describe('transaction note', () => {
  let ctx; let token; let acc; let txId;

  beforeAll(async () => {
    ctx = await makeApp();
    token = ctx.token;
    const a = await ctx.request.post('/api/accounts').set(auth(token)).send({ name: 'Visa', currency: 'CAD', balance: 0 });
    expect(a.status).toBe(201);
    acc = a.body.id;
  });
  afterAll(async () => { if (ctx) await ctx.close(); });

  test('cleanNote: undefined keeps, blank clears, text is one trimmed line up to 500 chars', () => {
    const { cleanNote } = require('../lib/txNote');
    expect(cleanNote(undefined)).toBeUndefined();
    expect(cleanNote(null)).toBeNull();
    expect(cleanNote('   ')).toBeNull();
    expect(cleanNote('  paper\n towels\t ')).toBe('paper towels');
    expect(cleanNote('x'.repeat(900))).toHaveLength(500);
  });

  test('import an Amazon row, then the note is saved without touching the bank description', async () => {
    const c = await ctx.request.post('/api/bank-api/import/commit').set(auth(token)).send({
      accountId: acc,
      rows: [{ date: '2026-12-01', description: 'AMAZON.CA*AB12C3 AMAZON.CA ON', amount: -48.97, category: 'Shopping', type: 'expense' }],
    });
    expect(c.status).toBe(200);
    const list = await ctx.request.get('/api/transactions').set(auth(token));
    txId = list.body.find((t) => /AMAZON/.test(t.description)).id;

    // The phone form sends every field back, category unchanged, plus the note.
    const u = await ctx.request.put(`/api/transactions/${txId}`).set(auth(token)).send({
      accountId: acc, type: 'expense', amount: -48.97, date: '2026-12-01', category: 'Shopping',
      description: 'AMAZON.CA*AB12C3 AMAZON.CA ON', note: '  household supplies: paper towels ',
    });
    expect(u.status).toBe(200);
    expect(u.body.note).toBe('household supplies: paper towels');
    expect(u.body.description).toBe('AMAZON.CA*AB12C3 AMAZON.CA ON');
    expect(u.body.category).toBe('Shopping'); // no note rule yet
  });

  test('re-importing the same statement after the note edit is still a duplicate (dedupe unchanged)', async () => {
    const csv = require('../services/csvImportService');
    const ic = require('../services/importCommit');
    const fpBefore = csv.fingerprintOf('2026-12-01', -48.97, 'AMAZON.CA*AB12C3 AMAZON.CA ON');
    const existing = await ic.loadExistingFingerprints(acc, ctx.userId);
    expect(existing.get(fpBefore)).toBe(1);

    const again = await ctx.request.post('/api/bank-api/import/commit').set(auth(token)).send({
      accountId: acc,
      rows: [{ date: '2026-12-01', description: 'AMAZON.CA*AB12C3 AMAZON.CA ON', amount: -48.97, category: 'Shopping', type: 'expense' }],
    });
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ inserted: 0, skipped: 1 });

    // The preview of the same CSV marks the row as an existing duplicate too.
    const file = 'Date,Description,Amount\n2026-12-01,AMAZON.CA*AB12C3 AMAZON.CA ON,-48.97\n2026-12-02,AMAZON.CA*ZZ99 AMAZON.CA ON,-12.00\n';
    const p = await ctx.request.post('/api/bank-api/import/preview').set(auth(token))
      .field('accountId', String(acc)).attach('file', Buffer.from(file), 'amazon.csv');
    expect(p.status).toBe(200);
    const dup = p.body.rows.filter((r) => r.duplicate === 'existing');
    expect(dup).toHaveLength(1);
    expect(dup[0].description).toBe('AMAZON.CA*AB12C3 AMAZON.CA ON');

    const rows = (await ctx.request.get('/api/transactions').set(auth(token))).body.filter((t) => /AB12C3/.test(t.description));
    expect(rows).toHaveLength(1);
    expect(rows[0].note).toBe('household supplies: paper towels');
  });

  test('clearing or changing the note never creates or removes a row and keeps the balance', async () => {
    const before = await ctx.request.get(`/api/accounts/${acc}`).set(auth(token));
    const count = (await ctx.request.get('/api/transactions').set(auth(token))).body.length;
    for (const note of ['', 'cleaning', null, 'household supplies: paper towels']) {
      const r = await ctx.request.put(`/api/transactions/${txId}`).set(auth(token)).send({ note });
      expect(r.status).toBe(200);
      expect(r.body.note).toBe(note ? note : null);
      expect(r.body.description).toBe('AMAZON.CA*AB12C3 AMAZON.CA ON');
      expect(r.body.amount).toBe(-48.97);
    }
    const after = await ctx.request.get(`/api/accounts/${acc}`).set(auth(token));
    const bal = (x) => (x.body.account ? x.body.account.balance : x.body.balance);
    expect(bal(after)).toBe(bal(before));
    expect((await ctx.request.get('/api/transactions').set(auth(token))).body.length).toBe(count);
  });

  test('search finds the row by its note', async () => {
    const r = await ctx.request.get('/api/transactions').query({ search: 'paper towels' }).set(auth(token));
    expect(r.status).toBe(200);
    expect(r.body.map((t) => t.id)).toEqual([txId]);
    const none = await ctx.request.get('/api/transactions').query({ search: 'garden hose' }).set(auth(token));
    expect(none.body).toHaveLength(0);
  });

  test('a note rule sets the category when the note is written and the category is left as it was', async () => {
    const rule = await ctx.request.post('/api/rules').set(auth(token)).send({
      match_field: 'note', match_op: 'contains', match_value: 'household supplies', set_category: 'Household supplies', priority: 10,
    });
    expect(rule.status).toBe(201);
    expect(rule.body.match_field).toBe('note');
    // A description rule on «Amazon» must not take over on a note save.
    await ctx.request.post('/api/rules').set(auth(token)).send({
      match_field: 'description', match_op: 'contains', match_value: 'amazon', set_category: 'Shopping', priority: 1,
    });

    await ctx.request.put(`/api/transactions/${txId}`).set(auth(token)).send({ note: '' });
    const u = await ctx.request.put(`/api/transactions/${txId}`).set(auth(token)).send({
      category: 'Shopping', description: 'AMAZON.CA*AB12C3 AMAZON.CA ON', note: 'Household supplies: dish soap',
    });
    expect(u.status).toBe(200);
    expect(u.body.category).toBe('Household supplies');
    expect(u.body.description).toBe('AMAZON.CA*AB12C3 AMAZON.CA ON');

    // A category the person picks in the same save wins over the rule.
    await ctx.request.put(`/api/transactions/${txId}`).set(auth(token)).send({ note: '' });
    const own = await ctx.request.put(`/api/transactions/${txId}`).set(auth(token)).send({ category: 'Gifts', note: 'household supplies for mom' });
    expect(own.body.category).toBe('Gifts');

    // A new transaction with a note and no category gets the rule's category.
    const n = await ctx.request.post('/api/transactions').set(auth(token)).send({
      accountId: acc, amount: 15, type: 'expense', date: '2026-12-03', description: 'AMAZON MKTPL', note: 'household supplies',
    });
    expect(n.status).toBe(201);
    expect(n.body.category).toBe('Household supplies');
    expect(n.body.note).toBe('household supplies');

    // «Apply rules» to uncategorized rows reads the note as well.
    const raw = await ctx.request.post('/api/transactions').set(auth(token)).send({
      accountId: acc, amount: 9, type: 'expense', date: '2026-12-04', description: 'AMAZON MKTPL 2', category: 'Other',
    });
    await new Promise((res, rej) => ctx.db.run('UPDATE transactions SET note = ? WHERE id = ?', ['household supplies: sponges', raw.body.id], (e) => (e ? rej(e) : res())));
    const rulesEngine = require('../services/rulesEngine');
    const preview = await rulesEngine.applyToUncategorized(ctx.userId, { dryRun: true });
    const s = preview.suggestions.find((x) => x.transactionId === raw.body.id);
    // The description rule (priority 1) matches first here; with it off, the note rule does.
    expect(s.to).toBe('Shopping');
    await new Promise((res, rej) => ctx.db.run("UPDATE category_rules SET is_active = 0 WHERE match_field = 'description'", (e) => (e ? rej(e) : res())));
    const p2 = await rulesEngine.applyToUncategorized(ctx.userId, { dryRun: true });
    expect(p2.suggestions.find((x) => x.transactionId === raw.body.id).to).toBe('Household supplies');
  });

  test('exports carry the note: CSV last column, full JSON, Beancount metadata', async () => {
    const c = await ctx.request.get('/api/export/transactions/csv').set(auth(token));
    expect(c.status).toBe(200);
    const lines = c.text.replace(/^﻿/, '').split('\n');
    expect(lines[0]).toBe('Date,Description,Category,Amount,Type,Account,Currency,Note,Subcategory,Supplier,Tags');
    expect(lines.find((l) => l.includes('AB12C3'))).toMatch(/,"household supplies for mom",/);

    const j = await ctx.request.get('/api/export/full/json').set(auth(token));
    expect(j.body.transactions.find((t) => t.id === txId).note).toBe('household supplies for mom');

    const b = await ctx.request.get('/api/export/beancount').set(auth(token));
    expect(b.text).toContain('  note: "household supplies for mom"');
  });

  test('MCP: list_transactions returns and searches the note; add/update_transaction write it', async () => {
    const reg = await ctx.request.post('/oauth/register').send({ client_name: 'Claude', redirect_uris: ['https://claude.ai/api/mcp/auth_callback'] });
    const verifier = crypto.randomBytes(32).toString('base64url');
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    const params = { response_type: 'code', client_id: reg.body.client_id, redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
      code_challenge: challenge, code_challenge_method: 'S256', state: 's', scope: 'finman', resource: 'https://app.finman.money/mcp' };
    const d = await ctx.request.post('/api/oauth/authorize/decision').set(auth(token)).send({ params, approve: true });
    const code = new URL(d.body.redirect).searchParams.get('code');
    const t = await ctx.request.post('/oauth/token').type('form').send({ grant_type: 'authorization_code', code,
      redirect_uri: 'https://claude.ai/api/mcp/auth_callback', client_id: reg.body.client_id, code_verifier: verifier, resource: 'https://app.finman.money/mcp' });
    expect(t.status).toBe(200);
    const mcp = t.body.access_token;
    const tool = async (name, args) => {
      const r = await ctx.request.post('/mcp').set(auth(mcp)).send({ jsonrpc: '2.0', id: ++rpcId, method: 'tools/call', params: { name, arguments: args } });
      expect(r.status).toBe(200);
      return r.body.result.structuredContent;
    };
    const found = await tool('list_transactions', { search: 'for mom' });
    expect(found.transactions.map((x) => x.id)).toEqual([txId]);
    expect(found.transactions[0].note).toBe('household supplies for mom');

    const added = await tool('add_transaction', { account_id: acc, amount: 7, type: 'expense', description: 'AMAZON', note: 'household supplies: gloves' });
    expect(added.transaction).toMatchObject({ note: 'household supplies: gloves', category: 'Household supplies', description: 'AMAZON' });

    const upd = await tool('update_transaction', { transaction_id: added.transaction.id, note: 'gloves for the garden' });
    expect(upd.transaction.note).toBe('gloves for the garden');
    expect(upd.transaction.description).toBe('AMAZON');
  });
});

describe('transaction note in the browser vault engine', () => {
  const path = require('path');
  let FE; let SQL;
  const USER = { id: 77, email: 'note-vault@example.test', username: 'notevault', full_name: 'Note Vault', timezone: 'America/Toronto', subscription_tier: 'free' };
  const call = async (eng, method, url, body) => {
    const r = await eng.handle({ method, url, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    let json = null; try { json = JSON.parse(r.body); } catch (_) { /* not json */ }
    return { ...r, json };
  };

  beforeAll(async () => {
    FE = require(path.join(__dirname, '..', 'engine', 'dist', 'engine.node.cjs'));
    SQL = await require('sql.js')();
  }, 60000);

  test('a vault saved before 037 gets the column on open; note, search and rule work inside it', async () => {
    const eng = await FE.open({ SQL, bytes: null, user: USER });
    const a = await call(eng, 'POST', '/api/accounts', { name: 'Visa', currency: 'CAD', balance: 0 });
    const t = await call(eng, 'POST', '/api/transactions', { accountId: a.json.id, amount: 30, type: 'expense', category: 'Shopping', description: 'AMAZON.CA', date: '2026-12-01' });
    expect(t.status).toBe(201);
    // Make it an old vault: drop the column and the migration record.
    eng.sqlDb.exec('ALTER TABLE transactions DROP COLUMN note');
    eng.sqlDb.exec("DELETE FROM schema_migrations WHERE name = '037_transaction_note'");
    const old = eng.export();
    eng.close();

    const v = await FE.open({ SQL, bytes: old, user: USER });
    expect(v.query("SELECT name FROM pragma_table_info('transactions') WHERE name = 'note'")).toHaveLength(1);
    await call(v, 'POST', '/api/rules', { match_field: 'note', match_op: 'contains', match_value: 'household', set_category: 'Household supplies' });
    const u = await call(v, 'PUT', `/api/transactions/${t.json.id}`, { category: 'Shopping', description: 'AMAZON.CA', note: 'household supplies' });
    expect(u.status).toBe(200);
    expect(u.json).toMatchObject({ note: 'household supplies', category: 'Household supplies', description: 'AMAZON.CA' });
    const s = await call(v, 'GET', '/api/transactions?search=household');
    expect(s.json.map((x) => x.id)).toEqual([t.json.id]);
    v.close();
  });
});
