// test/feedback-sender-done.test.js — owner 05.12: every report says who sent it;
// «implemented» is stored with what was done (services/feedbackDone.js, PATCH, scripts/feedback-done.js).
process.env.ADMIN_EMAILS = 'boss@finman-team.example';
const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');
const { makeApp } = require('./helpers/app');

let ctx, db, config, fb;
async function mkUser(name, email) {
  const r = await db.run('INSERT INTO users (username, email, password) VALUES (?, ?, ?)',
    [name, email || `${name}@example.com`, await bcrypt.hash('password123', 4)]);
  return { id: r.id, email: email || `${name}@example.com`, token: jwt.sign({ id: r.id, tv: 0 }, config.jwtSecret, { expiresIn: '1h' }) };
}
const auth = (req, token) => req.set('Authorization', 'Bearer ' + token);

let alice, boss;
beforeAll(async () => {
  ctx = await makeApp();
  db = require('../db/database');
  config = require('../config/config');
  fb = require('../routes/feedback');
  alice = await mkUser('alice');
  boss = await mkUser('boss', 'boss@finman-team.example');
});
afterAll(async () => { await ctx.close(); });

describe('who sent it', () => {
  test('forwarded text names the account (#id email) or «guest»', () => {
    const row = { kind: 'idea', trigger: 'menu', comment: 'a note field please', page: '/transactions' };
    const signed = fb.forwardBody(row, {}, { id: 94, email: 'p@example.com' });
    expect(signed.description).toContain('from #94 p@example.com');
    expect(signed.email).toBe('p@example.com');
    const guest = fb.forwardBody(row, {}, undefined);
    expect(guest.description).toContain('from guest');
    expect(guest.email).toBe('');
  });
  test('the exit answer is forwarded without the account number and email (23.12)', () => {
    const fb = require('../routes/feedback');
    const out = fb.forwardBody({ kind: 'exit', trigger: 'account_delete', answer: 'privacy', comment: null, page: '/settings' },
      { viewport: '390x844' }, { id: 94, email: 'p@example.com' });
    expect(out.email).toBe('');
    expect(JSON.stringify(out)).not.toMatch(/p@example\.com|#94/);
    expect(out.description).toContain('exit/account_delete · privacy · from someone deleting their account');
  });
  test('POST answers whether it was a person or a guest; /admin shows the email', async () => {
    const a = await auth(ctx.request.post('/api/feedback').send({ kind: 'idea', comment: 'A field for item description' }), alice.token);
    expect(a.status).toBe(201);
    expect(a.body.from).toBe('user');
    const g = await ctx.request.post('/api/feedback').send({ kind: 'idea', comment: 'Dark theme on the sign-in page' });
    expect(g.body.from).toBe('guest');
    const list = await auth(ctx.request.get('/api/feedback/admin?kind=idea'), boss.token);
    const mine = list.body.items.find((i) => i.id === a.body.id);
    expect(mine.user_email).toBe(alice.email);
    expect(list.body.items.find((i) => i.id === g.body.id).user_email).toBeNull();
  });
});

describe('implemented', () => {
  test('PATCH done + doneNote stores what was done and the link', async () => {
    const a = await auth(ctx.request.post('/api/feedback').send({ kind: 'idea', comment: 'Notes on transactions' }), alice.token);
    const bad = await auth(ctx.request.patch(`/api/feedback/admin/${a.body.id}`).send({ status: 'done', doneNote: 'Note field', doneUrl: 'javascript:alert(1)' }), boss.token);
    expect(bad.status).toBe(400);
    const r = await auth(ctx.request.patch(`/api/feedback/admin/${a.body.id}`)
      .send({ status: 'done', doneNote: '  Transactions   have a Note field ', doneUrl: 'https://app.finman.money/transactions' }), boss.token);
    expect(r.status).toBe(200);
    expect(r.body.from).toBe(`#${alice.id} ${alice.email}`);
    const row = await db.get('SELECT status, done_note, done_url, done_at FROM feedback WHERE id = ?', [a.body.id]);
    expect(row.status).toBe('done');
    expect(row.done_note).toBe('Transactions have a Note field');
    expect(row.done_url).toBe('https://app.finman.money/transactions');
    expect(row.done_at).toBeTruthy();
    const list = await auth(ctx.request.get('/api/feedback/admin?status=done'), boss.token);
    expect(list.body.items.find((i) => i.id === a.body.id).done_note).toBe('Transactions have a Note field');
  });
  test('markDone: unknown id is 404, empty «what» is 400, pending lists unthanked', async () => {
    const fd = require('../services/feedbackDone');
    await expect(fd.markDone(999999, { what: 'x y z' })).rejects.toMatchObject({ status: 404 });
    await expect(fd.markDone(1, { what: ' ' })).rejects.toMatchObject({ status: 400 });
    const p = await fd.pending();
    expect(p.length).toBeGreaterThan(0);
    expect(p.every((x) => x.done_note)).toBe(true);
  });
  test('plain «done» without a note still works', async () => {
    const a = await auth(ctx.request.post('/api/feedback').send({ kind: 'rating', rating: 5 }), alice.token);
    const r = await auth(ctx.request.patch(`/api/feedback/admin/${a.body.id}`).send({ status: 'done' }), boss.token);
    expect(r.status).toBe(200);
    expect((await db.get('SELECT done_at FROM feedback WHERE id = ?', [a.body.id])).done_at).toBeNull();
  });
});
