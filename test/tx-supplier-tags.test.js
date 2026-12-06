// test/tx-supplier-tags.test.js — owner 05.12: «Household Supplies under Shopping, one more level
// below… tags… a supplier field, so I can see how much I paid Amazon, Rogers in a year».
// Supplier (stored or read from the bank description), nested categories (category + subcategory),
// tags, rules that set a subcategory, the yearly breakdown sorted by amount, exports, MCP, an old
// vault upgraded in the browser engine — and the import dedupe still keyed on the bank description.
'use strict';

const crypto = require('crypto');
const { makeApp } = require('./helpers/app');

const auth = (t) => ({ Authorization: `Bearer ${t}` });
let rpcId = 0;

describe('lib: supplier and category path', () => {
  const { detectSupplier, supplierKey, cleanSupplier } = require('../lib/supplier');
  const { splitPath, cleanSubcategory, joinPath } = require('../lib/categoryPath');

  test('known merchants by their statement spellings, others cleaned of card noise', () => {
    expect(detectSupplier('AMZN Mktp CA*2K4L19 WWW.AMAZON.CAON')).toBe('Amazon');
    expect(detectSupplier('AMAZON.CA*AB12C3 AMAZON.CA ON')).toBe('Amazon');
    expect(detectSupplier('ROGERS ******1234')).toBe('Rogers');
    expect(detectSupplier('FARM BOY #12 OTTAWA ON')).toBe('Farm Boy');
    expect(detectSupplier('CDN TIRE STORE #00123')).toBe('Canadian Tire');
    expect(detectSupplier('CINEPLEX ODEON #9083')).toBe('Cineplex');
    expect(detectSupplier('HYDRO OTTAWA PAP')).toBe('Hydro Ottawa');
    expect(detectSupplier('UBER *EATS PENDING')).toBe('Uber Eats');
    expect(detectSupplier('SHELLY S DINER')).not.toBe('Shell');
    expect(detectSupplier('POS PURCHASE 1234 LOCAL BAKERY KANATA ON')).toBe('Local Bakery Kanata');
    expect(detectSupplier('')).toBeNull();
    expect(supplierKey(' Amazon ')).toBe('amazon');
    expect(cleanSupplier(undefined)).toBeUndefined();
    expect(cleanSupplier('  ')).toBeNull();
  });

  test('a path splits into the top level and the levels under it', () => {
    expect(splitPath('Shopping › Household Supplies › Towels')).toEqual({ category: 'Shopping', subcategory: 'Household Supplies › Towels' });
    expect(splitPath('Shopping>Household Supplies')).toEqual({ category: 'Shopping', subcategory: 'Household Supplies' });
    expect(splitPath('Gas/Fuel')).toEqual({ category: 'Gas/Fuel', subcategory: null });
    expect(cleanSubcategory(' Household Supplies >  Towels ')).toBe('Household Supplies › Towels');
    expect(cleanSubcategory('')).toBeNull();
    expect(joinPath('Shopping', 'Household Supplies')).toBe('Shopping › Household Supplies');
  });
});

describe('supplier, subcategories, tags on the server', () => {
  let ctx; let token; let acc; let amazonId;

  beforeAll(async () => {
    ctx = await makeApp();
    token = ctx.token;
    const a = await ctx.request.post('/api/accounts').set(auth(token)).send({ name: 'Visa', currency: 'CAD', balance: 0 });
    expect(a.status).toBe(201);
    acc = a.body.id;
    const c = await ctx.request.post('/api/bank-api/import/commit').set(auth(token)).send({
      accountId: acc,
      rows: [
        { date: '2026-03-01', description: 'AMAZON.CA*AB12C3 AMAZON.CA ON', amount: -48.97, category: 'Shopping', type: 'expense' },
        { date: '2026-04-01', description: 'AMZN Mktp CA*77QQ', amount: -20.03, category: 'Shopping', type: 'expense' },
        { date: '2026-03-05', description: 'ROGERS ******1234', amount: -95.00, category: 'Bills', type: 'expense' },
        { date: '2026-03-07', description: 'FARM BOY #12 OTTAWA ON', amount: -61.20, category: 'Groceries', type: 'expense' },
        { date: '2025-12-30', description: 'ROGERS ******1234', amount: -95.00, category: 'Bills', type: 'expense' },
      ],
    });
    expect(c.status).toBe(200);
    expect(c.body.inserted).toBe(5);
  });
  afterAll(async () => { if (ctx) await ctx.close(); });

  const list = async (q = '') => (await ctx.request.get(`/api/transactions${q}`).set(auth(token))).body;

  test('imported rows show the supplier read from the description; the description stays', async () => {
    const rows = await list();
    const amazon = rows.find((t) => /AB12C3/.test(t.description));
    amazonId = amazon.id;
    expect(amazon).toMatchObject({ supplier: 'Amazon', description: 'AMAZON.CA*AB12C3 AMAZON.CA ON', tags: [] });
    expect(amazon.supplier_auto).toBeUndefined(); // stored at import
    expect(rows.find((t) => /ROGERS/.test(t.description)).supplier).toBe('Rogers');
  });

  test('the card saves supplier, a three-level category and tags; balance and row count unchanged', async () => {
    const before = await list();
    const bal = (await ctx.request.get(`/api/accounts/${acc}`).set(auth(token))).body.balance;
    const u = await ctx.request.put(`/api/transactions/${amazonId}`).set(auth(token)).send({
      accountId: acc, type: 'expense', amount: -48.97, date: '2026-03-01', description: 'AMAZON.CA*AB12C3 AMAZON.CA ON',
      category: 'Shopping', subcategory: 'Household Supplies › Towels', supplier: 'Amazon', tags: ['towels', ' Cottage ', 'towels'],
    });
    expect(u.status).toBe(200);
    expect(u.body).toMatchObject({ category: 'Shopping', subcategory: 'Household Supplies › Towels', supplier: 'Amazon', description: 'AMAZON.CA*AB12C3 AMAZON.CA ON' });
    expect(u.body.supplier_auto).toBeUndefined();
    expect(u.body.tags.sort()).toEqual(['Cottage', 'towels']);
    expect((await list()).length).toBe(before.length);
    expect((await ctx.request.get(`/api/accounts/${acc}`).set(auth(token))).body.balance).toBe(bal);

    // A path typed into the category field does the same; a new top level clears the old subcategory.
    const p = await ctx.request.put(`/api/transactions/${amazonId}`).set(auth(token)).send({ category: 'Shopping > Household Supplies > Towels' });
    expect(p.body).toMatchObject({ category: 'Shopping', subcategory: 'Household Supplies › Towels' });
    const g = await ctx.request.put(`/api/transactions/${amazonId}`).set(auth(token)).send({ category: 'Gifts' });
    expect(g.body).toMatchObject({ category: 'Gifts', subcategory: null });
    const back = await ctx.request.put(`/api/transactions/${amazonId}`).set(auth(token)).send({ category: 'Shopping', subcategory: 'Household Supplies › Towels' });
    expect(back.body.subcategory).toBe('Household Supplies › Towels');
    expect(back.body.tags.sort()).toEqual(['Cottage', 'towels']); // tags not sent -> kept
  });

  test('re-importing the statement is still a duplicate (dedupe keys on the bank description)', async () => {
    const again = await ctx.request.post('/api/bank-api/import/commit').set(auth(token)).send({
      accountId: acc,
      rows: [{ date: '2026-03-01', description: 'AMAZON.CA*AB12C3 AMAZON.CA ON', amount: -48.97, category: 'Shopping', type: 'expense' }],
    });
    expect(again.body).toMatchObject({ inserted: 0, skipped: 1 });
  });

  test('filters: by tag, by supplier, by a category branch; search finds supplier and tag', async () => {
    expect((await list('?tag=TOWELS')).map((t) => t.id)).toEqual([amazonId]);
    // Imported rows store the supplier read from the description, so the filter finds them all.
    expect((await list('?supplier=amazon')).map((t) => t.id).sort()).toEqual((await list()).filter((t) => /AMAZON|AMZN/.test(t.description)).map((t) => t.id).sort());
    expect((await list('?supplier=rogers'))).toHaveLength(2);
    expect((await list(`?category=${encodeURIComponent('Shopping › Household Supplies')}`)).map((t) => t.id)).toEqual([amazonId]);
    expect((await list(`?category=${encodeURIComponent('Shopping › Household')}`))).toHaveLength(0);
    expect((await list('?search=cottage')).map((t) => t.id)).toEqual([amazonId]);
    expect((await list('?search=Towels')).map((t) => t.id)).toEqual([amazonId]);
  });

  test('a new transaction gets the supplier from its description, tags by name, category path', async () => {
    const r = await ctx.request.post('/api/transactions').set(auth(token)).send({
      accountId: acc, type: 'expense', amount: 12.5, date: '2026-05-02', description: 'CINEPLEX ODEON #9083',
      category: 'Entertainment › Movies', tags: 'date night, popcorn',
    });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ supplier: 'Cineplex', category: 'Entertainment', subcategory: 'Movies' });
    const row = (await list()).find((t) => t.id === r.body.id);
    expect(row.tags.sort()).toEqual(['date night', 'popcorn']);
  });

  test('rules set a subcategory: a path rule refines an already categorized row; supplier rules match', async () => {
    const farm = (await list()).find((t) => /FARM BOY/.test(t.description));
    const rule = await ctx.request.post('/api/rules').set(auth(token))
      .send({ match_field: 'supplier', match_op: 'equals', match_value: 'Farm Boy', set_category: 'Groceries › Fresh' });
    expect(rule.status).toBeLessThan(300);
    // An old plain rule matching first must not stop the deeper one.
    await ctx.request.post('/api/rules').set(auth(token)).send({ match_field: 'description', match_op: 'contains', match_value: 'ROGERS', set_category: 'Bills', priority: 1 });
    await ctx.request.post('/api/rules').set(auth(token)).send({ match_field: 'supplier', match_op: 'equals', match_value: 'Rogers', set_category: 'Bills › Phone', priority: 5 });
    const run = await ctx.request.post('/api/rules/apply').set(auth(token)).send({});
    expect(run.status).toBe(200);
    const rows = await list();
    expect(rows.find((t) => t.id === farm.id)).toMatchObject({ category: 'Groceries', subcategory: 'Fresh' });
    expect(rows.filter((t) => /ROGERS/.test(t.description)).every((t) => t.category === 'Bills' && t.subcategory === 'Phone')).toBe(true);
    // A row whose category is another top level is left alone; one with a subcategory too.
    expect(rows.find((t) => t.id === amazonId)).toMatchObject({ category: 'Shopping', subcategory: 'Household Supplies › Towels' });

    // A note rule with a path sets both levels when the note is written.
    await ctx.request.post('/api/rules').set(auth(token)).send({ match_field: 'note', match_op: 'contains', match_value: 'paper towels', set_category: 'Shopping › Household Supplies › Towels' });
    const other = rows.find((t) => /77QQ/.test(t.description));
    const n = await ctx.request.put(`/api/transactions/${other.id}`).set(auth(token)).send({ category: 'Shopping', note: 'paper towels' });
    expect(n.body).toMatchObject({ category: 'Shopping', subcategory: 'Household Supplies › Towels' });
  });

  test('breakdown for 2026: by supplier sorted by amount, by category as a tree, by tag', async () => {
    const q = (by, extra = '') => ctx.request.get(`/api/reports/breakdown?by=${by}&start=2026-01-01&end=2026-12-31${extra}`).set(auth(token));
    const s = await q('supplier');
    expect(s.status).toBe(200);
    expect(s.body.rows.map((r) => [r.name, r.total, r.count])).toEqual([
      ['Rogers', 95, 1], ['Amazon', 69, 2], ['Farm Boy', 61.2, 1], ['Cineplex', 12.5, 1],
    ]);
    expect(s.body.total).toBe(237.7);
    const byName = await q('supplier', '&sort=name&dir=asc');
    expect(byName.body.rows.map((r) => r.name)).toEqual(['Amazon', 'Cineplex', 'Farm Boy', 'Rogers']);

    const c = await q('category');
    const shop = c.body.rows.findIndex((r) => r.name === 'Shopping' && r.depth === 0);
    expect(c.body.rows[shop]).toMatchObject({ total: 69, count: 2 });
    expect(c.body.rows[shop + 1]).toMatchObject({ name: 'Household Supplies', depth: 1, total: 69, path: 'Shopping › Household Supplies' });
    expect(c.body.rows[shop + 2]).toMatchObject({ name: 'Towels', depth: 2, total: 69, path: 'Shopping › Household Supplies › Towels' });
    expect(c.body.rows.filter((r) => r.depth === 0).map((r) => r.name)).toEqual(['Bills', 'Shopping', 'Groceries', 'Entertainment']);

    const t = await q('tag');
    expect(t.body.rows[0]).toMatchObject({ name: 'Cottage', total: 48.97 });
    expect(t.body.rows.find((r) => r.name === 'towels').total).toBe(48.97);
    expect(t.body.rows[t.body.rows.length - 1]).toMatchObject({ name: 'Untagged', untagged: true });
  });

  test('CSV export carries subcategory, supplier, tags after the old columns', async () => {
    const c = await ctx.request.get('/api/export/transactions/csv').set(auth(token));
    const lines = c.text.replace(/^﻿/, '').split('\n');
    expect(lines[0].split(',').slice(0, 5)).toEqual(['Date', 'Description', 'Category', 'Amount', 'Type']);
    expect(lines.find((l) => l.includes('AB12C3'))).toMatch(/"Household Supplies › Towels","Amazon","Cottage, towels"$/);
  });

  test('MCP: list shows supplier/subcategory/tags; add and update write them', async () => {
    const reg = await ctx.request.post('/oauth/register').send({ client_name: 'Claude', redirect_uris: ['https://claude.ai/api/mcp/auth_callback'] });
    const verifier = crypto.randomBytes(32).toString('base64url');
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    const params = { response_type: 'code', client_id: reg.body.client_id, redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
      code_challenge: challenge, code_challenge_method: 'S256', state: 's', scope: 'finman', resource: 'https://app.finman.money/mcp' };
    const d = await ctx.request.post('/api/oauth/authorize/decision').set(auth(token)).send({ params, approve: true });
    const code = new URL(d.body.redirect).searchParams.get('code');
    const tk = await ctx.request.post('/oauth/token').type('form').send({ grant_type: 'authorization_code', code,
      redirect_uri: 'https://claude.ai/api/mcp/auth_callback', client_id: reg.body.client_id, code_verifier: verifier, resource: 'https://app.finman.money/mcp' });
    const mcp = tk.body.access_token;
    const tool = async (name, args) => {
      const r = await ctx.request.post('/mcp').set(auth(mcp)).send({ jsonrpc: '2.0', id: ++rpcId, method: 'tools/call', params: { name, arguments: args } });
      expect(r.status).toBe(200);
      return r.body.result.structuredContent;
    };
    const found = await tool('list_transactions', { supplier: 'Amazon', search: 'AB12C3' });
    expect(found.transactions[0]).toMatchObject({ supplier: 'Amazon', subcategory: 'Household Supplies › Towels' });
    expect(found.transactions[0].tags.sort()).toEqual(['Cottage', 'towels']);
    const added = await tool('add_transaction', { account_id: acc, amount: 9, type: 'expense', description: 'TIM HORTONS #2231', category: 'Food › Coffee', tags: ['work'] });
    expect(added.transaction).toMatchObject({ supplier: 'Tim Hortons', category: 'Food', subcategory: 'Coffee', tags: ['work'] });
    const upd = await tool('update_transaction', { transaction_id: added.transaction.id, supplier: 'Tims', tags: [] });
    expect(upd.transaction.supplier).toBe('Tims');
    expect(upd.transaction.tags).toBeUndefined();
  });
});

describe('supplier and subcategory in the browser vault engine', () => {
  const path = require('path');
  let FE; let SQL;
  const USER = { id: 78, email: 'supplier-vault@example.test', username: 'suppliervault', full_name: 'Supplier Vault', timezone: 'America/Toronto', subscription_tier: 'free' };
  const call = async (eng, method, url, body) => {
    const r = await eng.handle({ method, url, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    let json = null; try { json = JSON.parse(r.body); } catch (_) { /* not json */ }
    return { ...r, json };
  };

  beforeAll(async () => {
    FE = require(path.join(__dirname, '..', 'engine', 'dist', 'engine.node.cjs'));
    SQL = await require('sql.js')();
  }, 60000);

  test('a vault saved before 039 gets the columns on open, old rows get their supplier; tags and breakdown work', async () => {
    const eng = await FE.open({ SQL, bytes: null, user: USER });
    const a = await call(eng, 'POST', '/api/accounts', { name: 'Visa', currency: 'CAD', balance: 0 });
    const t = await call(eng, 'POST', '/api/transactions', { accountId: a.json.id, amount: 30, type: 'expense', category: 'Shopping', description: 'AMAZON.CA', date: '2026-12-01', note: 'kept note' });
    expect(t.status).toBe(201);
    eng.sqlDb.exec('DROP INDEX IF EXISTS idx_transactions_user_supplier');
    eng.sqlDb.exec('ALTER TABLE transactions DROP COLUMN supplier');
    eng.sqlDb.exec('ALTER TABLE transactions DROP COLUMN subcategory');
    eng.sqlDb.exec("DELETE FROM schema_migrations WHERE name = '039_tx_supplier_subcategory'");
    const old = eng.export();
    eng.close();

    const v = await FE.open({ SQL, bytes: old, user: USER });
    expect(v.query("SELECT supplier, note, description FROM transactions WHERE id = ?", [t.json.id])).toEqual([{ supplier: 'Amazon', note: 'kept note', description: 'AMAZON.CA' }]);
    const u = await call(v, 'PUT', `/api/transactions/${t.json.id}`, { category: 'Shopping › Household Supplies › Towels', tags: ['towels'] });
    expect(u.status).toBe(200);
    expect(u.json).toMatchObject({ supplier: 'Amazon', category: 'Shopping', subcategory: 'Household Supplies › Towels', tags: ['towels'], note: 'kept note' });
    const b = await call(v, 'GET', '/api/reports/breakdown?by=supplier&start=2026-01-01&end=2026-12-31');
    expect(b.status).toBe(200);
    expect(b.json.rows[0]).toMatchObject({ name: 'Amazon', total: 30 });
    v.close();
  });
});
