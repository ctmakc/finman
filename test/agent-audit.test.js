// test/agent-audit.test.js — the agent action record: off by default, no private data, edits are visible.
const { makeApp } = require('./helpers/app');

const dbRun = (db, sql, p = []) => new Promise((res, rej) => db.run(sql, p, (e) => (e ? rej(e) : res())));
const dbAll = (db, sql, p = []) => new Promise((res, rej) => db.all(sql, p, (e, r) => (e ? rej(e) : res(r))));

describe('agent audit log', () => {
  let ctx; let log;
  beforeAll(async () => { ctx = await makeApp(); log = require('../services/concordium/auditLog'); });
  afterAll(async () => { delete process.env.CONCORDIUM_NETWORK; await ctx.close(); });
  beforeEach(async () => {
    process.env.CONCORDIUM_NETWORK = 'testnet';
    await dbRun(ctx.db, 'DELETE FROM agent_anchors'); await dbRun(ctx.db, 'DELETE FROM agent_audit');
  });
  const three = async () => { for (const t of ['list_accounts', 'add_transaction', 'get_spending_summary']) await log.record(ctx.userId, t, { a: t }, 'ok'); };

  test('writes nothing unless the testnet is switched on', async () => {
    delete process.env.CONCORDIUM_NETWORK;
    expect(await log.record(ctx.userId, 'list_accounts', {}, 'ok')).toBeNull();
    expect(await dbAll(ctx.db, 'SELECT * FROM agent_audit')).toHaveLength(0);
  });

  test('an untouched chain verifies', async () => {
    await three();
    expect(await log.verify(ctx.userId)).toEqual({ ok: true, length: 3, brokenAt: null, reason: null });
  });

  test('arguments are not stored', async () => {
    await log.record(ctx.userId, 'add_transaction', { amount: 4321, description: 'secret shop' }, 'ok');
    const dump = JSON.stringify(await dbAll(ctx.db, 'SELECT * FROM agent_audit'));
    expect(dump).not.toMatch(/4321|secret shop/);
  });

  test('a changed row is found', async () => {
    await three();
    await dbRun(ctx.db, "UPDATE agent_audit SET tool = 'list_accounts' WHERE seq = 2");
    expect(await log.verify(ctx.userId)).toMatchObject({ ok: false, brokenAt: 2, reason: 'row changed' });
  });

  test('a removed middle row is found', async () => {
    await three();
    await dbRun(ctx.db, 'DELETE FROM agent_audit WHERE seq = 2');
    expect(await log.verify(ctx.userId)).toMatchObject({ ok: false, brokenAt: 2, reason: 'missing row' });
  });

  test('a cut tail is found once the head was anchored', async () => {
    await three();
    const h = await log.head(ctx.userId);
    await dbRun(ctx.db, 'INSERT INTO agent_anchors (user_id, seq, hash, network, tx_hash) VALUES (?,?,?,?,?)', [ctx.userId, h.seq, h.hash, 'testnet', 'x']);
    await dbRun(ctx.db, 'DELETE FROM agent_audit WHERE seq = 3');
    expect(await log.verify(ctx.userId)).toMatchObject({ ok: false, brokenAt: 3 });
  });

  test('parallel calls keep one unbroken chain', async () => {
    await Promise.all(Array.from({ length: 12 }, (_, i) => log.record(ctx.userId, `t${i}`, {}, 'ok')));
    expect(await log.verify(ctx.userId)).toMatchObject({ ok: true, length: 12 });
  });

  test('a real /mcp tool call is recorded', async () => {
    const pat = require('../services/patService');
    const made = await pat.create(ctx.userId, { name: 'audit' });
    const token = made.token || made;
    const call = (name) => ctx.request.post('/mcp').set('Authorization', `Bearer ${token}`)
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: {} } });
    expect((await call('list_accounts')).status).toBe(200);
    await call('no_such_tool');
    const rows = await dbAll(ctx.db, 'SELECT tool, outcome FROM agent_audit ORDER BY seq');
    expect(rows).toEqual([{ tool: 'list_accounts', outcome: 'ok' }]);
  });

  test('deleting an account removes its records and keeps those of other people', async () => {
    const db = require('../db/database');
    const { deleteUserData } = require('../services/accountDeletion');
    const u = await db.run('INSERT INTO users (username, email, password) VALUES (?, ?, ?)', ['audit-leaver', 'audit-leaver@example.com', 'x']);
    for (const id of [u.id, ctx.userId]) {
      await log.record(id, 'list_accounts', {}, 'ok');
      const h = await log.head(id);
      await dbRun(ctx.db, 'INSERT INTO agent_anchors (user_id, seq, hash, network, tx_hash) VALUES (?,?,?,?,?)', [id, h.seq, h.hash, 'testnet', 'tx']);
    }
    await deleteUserData(u.id);
    for (const t of ['agent_audit', 'agent_anchors']) {
      expect(await dbAll(ctx.db, `SELECT user_id FROM ${t}`)).toEqual([{ user_id: ctx.userId }]);
    }
  });
});
