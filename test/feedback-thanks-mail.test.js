// test/feedback-thanks-mail.test.js — owner 05.12: a thank-you email right after a report, and a
// second one when the team marks it implemented. Once each; never to a guest; ratings without words
// and surveys get none. The mail sender is mocked (services/emailService.js).
process.env.ADMIN_EMAILS = 'boss@finman-team.example';
jest.mock('../services/emailService', () => {
  const sent = [];
  return {
    __sent: sent,
    isConfigured: () => true,
    getFrom: () => 'Finman <noreply@finman.money>',
    sendEmail: jest.fn(async (m) => { sent.push(m); return { sent: true, id: 'mock-' + sent.length }; }),
  };
});
const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');
const { makeApp } = require('./helpers/app');

let ctx, db, config, mail;
async function mkUser(name, email) {
  const r = await db.run('INSERT INTO users (username, email, password) VALUES (?, ?, ?)',
    [name, email || `${name}@example.com`, await bcrypt.hash('password123', 4)]);
  return { id: r.id, email: email || `${name}@example.com`, token: jwt.sign({ id: r.id, tv: 0 }, config.jwtSecret, { expiresIn: '1h' }) };
}
const auth = (req, token) => req.set('Authorization', 'Bearer ' + token);
const settle = () => new Promise((ok) => setTimeout(ok, 120));

let alice, boss;
beforeAll(async () => {
  ctx = await makeApp();
  db = require('../db/database');
  config = require('../config/config');
  mail = require('../services/emailService');
  alice = await mkUser('alice');
  boss = await mkUser('boss', 'boss@finman-team.example');
});
afterAll(async () => { await ctx.close(); });
beforeEach(() => { mail.__sent.length = 0; });

describe('right after a report', () => {
  test('a signed-in idea gets one thank-you email with the words on the screen', async () => {
    const r = await auth(ctx.request.post('/api/feedback').send({ kind: 'idea', comment: 'A field for item description' }), alice.token);
    expect(r.status).toBe(201);
    expect(r.body.mailed).toBe(true);
    await settle();
    expect(mail.__sent).toHaveLength(1);
    const m = mail.__sent[0];
    expect(m.to).toBe(alice.email);
    expect(m.text).toContain('Thank you for making Finman better. We really appreciate it.');
    expect(m.text).toContain('if we take it on, we will let you know');
    expect(m.text).toContain('A field for item description');
    expect(m.html).toContain('A field for item description');
    const row = await db.get('SELECT thanks_sent_at FROM feedback WHERE id = ?', [r.body.id]);
    expect(row.thanks_sent_at).toBeTruthy();
    // a second call does not send again
    const again = await require('../services/feedbackThanks').received(r.body.id);
    expect(again.reason).toBe('ALREADY_SENT');
    expect(mail.__sent).toHaveLength(1);
  });
  test('a guest, a bare rating and a survey get no email', async () => {
    const g = await ctx.request.post('/api/feedback').send({ kind: 'bug', comment: 'Import button does nothing' });
    expect(g.body.mailed).toBe(false);
    const bare = await auth(ctx.request.post('/api/feedback').send({ kind: 'rating', rating: 5 }), alice.token);
    expect(bare.body.mailed).toBe(false);
    const sv = await auth(ctx.request.post('/api/feedback').send({ kind: 'survey', trigger: 'day7', answer: 'bank_sync' }), alice.token);
    expect(sv.body.mailed).toBe(false);
    await settle();
    expect(mail.__sent).toHaveLength(0);
  });
  test('a rating with words is a report too', async () => {
    const r = await auth(ctx.request.post('/api/feedback').send({ kind: 'rating', rating: 2, comment: 'Demo data does not go away' }), alice.token);
    expect(r.body.mailed).toBe(true);
    await settle();
    expect(mail.__sent).toHaveLength(1);
  });
  test('user text is escaped in the html', async () => {
    await auth(ctx.request.post('/api/feedback').send({ kind: 'bug', comment: '<script>x</script> breaks' }), alice.token);
    await settle();
    expect(mail.__sent[0].html).not.toContain('<script>');
    expect(mail.__sent[0].html).toContain('&lt;script&gt;');
  });
});

describe('when it is implemented', () => {
  test('markDone sends «it is in Finman now» with what was done and the link, once', async () => {
    const r = await auth(ctx.request.post('/api/feedback').send({ kind: 'idea', comment: 'Notes on transactions' }), alice.token);
    await settle();
    mail.__sent.length = 0;
    const p = await auth(ctx.request.patch(`/api/feedback/admin/${r.body.id}`)
      .send({ status: 'done', doneNote: 'Transactions have a Note field', doneUrl: 'https://app.finman.money/transactions' }), boss.token);
    expect(p.status).toBe(200);
    expect(p.body.mail.sent).toBe(true);
    expect(p.body.thankedForDone).toBe(true);
    expect(mail.__sent).toHaveLength(1);
    const m = mail.__sent[0];
    expect(m.to).toBe(alice.email);
    expect(m.subject).toBe('What you asked for is in Finman now');
    expect(m.text).toContain('A big thank you for your contribution');
    expect(m.text).toContain('Transactions have a Note field');
    expect(m.text).toContain('https://app.finman.money/transactions');
    // marking again (e.g. a corrected line) does not mail twice
    const again = await require('../services/feedbackDone').markDone(r.body.id, { what: 'Transactions have a Note field (any language)' });
    expect(again.mail.reason).toBe('ALREADY_SENT');
    expect(mail.__sent).toHaveLength(1);
  });
  test('a bug gets «fixed» in the subject; a guest message is marked but not mailed', async () => {
    const b = await auth(ctx.request.post('/api/feedback').send({ kind: 'bug', comment: 'Totals wrong on Home' }), alice.token);
    const g = await ctx.request.post('/api/feedback').send({ kind: 'idea', comment: 'Guest idea here' });
    await settle();
    mail.__sent.length = 0;
    const fd = require('../services/feedbackDone');
    const rb = await fd.markDone(b.body.id, { what: 'Totals on Home count transfers once', url: 'https://app.finman.money/' });
    expect(rb.mail.sent).toBe(true);
    expect(mail.__sent[0].subject).toBe('The problem you reported is fixed in Finman');
    const rg = await fd.markDone(g.body.id, { what: 'Done' + ' for guests' });
    expect(rg.mail.reason).toBe('GUEST');
    expect(mail.__sent).toHaveLength(1);
  });
});
