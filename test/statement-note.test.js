// test/statement-note.test.js — the monthly "Your December statement is ready to add" reminder
// (services/statementNote.js) and the Monday reminder stepping aside that week (services/weeklyNote.js).
process.env.ENGAGEMENT_EMAILS = '1';
process.env.STATEMENT_EMAILS = '1';
process.env.LIFECYCLE_FROM = 'Finman <hello@finman.money>';
const { makeApp } = require('./helpers/app');

let ctx, db, note, week, sent, deliver;
const to = () => sent.map((m) => m.to[0]);
// The runs use the real clock for "sent in the last 6 days", so the marks are dated from now.
const DUE = new Date('2027-01-04T13:00:00Z');

async function mkUser(email, { vault = true, imported = '2026-12-10 12:00:00', visit = '2026-12-10 12:00:00' } = {}) {
  const { id } = await db.run('INSERT INTO users (username, email, password, full_name, vault_state) VALUES (?, ?, ?, ?, ?)',
    [email.split('@')[0], email, 'x', 'Ann Lee', vault ? 'active' : 'none']);
  if (imported) await db.run("INSERT INTO analytics_events (user_id, event, created_at) VALUES (?, 'import_done', ?)", [id, imported]);
  if (visit) await db.run("INSERT INTO analytics_events (user_id, event, created_at) VALUES (?, 'app_open', ?)", [id, visit]);
  return id;
}

beforeAll(async () => {
  ctx = await makeApp();
  db = require('../db/database');
  note = require('../services/statementNote');
  week = require('../services/weeklyNote');
  sent = [];
  jest.spyOn(require('../services/emailService'), 'sendEmail').mockImplementation(async (m) => { if (deliver) sent.push(m); return { sent: deliver }; });
});
afterAll(async () => { jest.restoreAllMocks(); await ctx.close(); });
beforeEach(async () => {
  sent.length = 0; deliver = true; process.env.STATEMENT_EMAILS = '1';
  for (const t of ['lifecycle_emails', 'analytics_events']) await db.run(`DELETE FROM ${t}`);
  await db.run("UPDATE users SET username = 'old' || id, email = 'old' || id || '@old.test' WHERE email NOT LIKE '%@old.test'");
});

test('due on the first Monday from the 3rd, with Tuesday and Wednesday as catch-up', () => {
  const due = [];
  for (let d = new Date('2027-01-01T00:00:00Z'); d < new Date('2027-05-01T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 1)) {
    const day = d.toISOString().slice(0, 10);
    if (note.isDue(day)) due.push(day);
  }
  expect(due).toEqual(['2027-01-04', '2027-01-05', '2027-01-06', '2027-02-08', '2027-02-09', '2027-02-10',
    '2027-03-08', '2027-03-09', '2027-03-10', '2027-04-05', '2027-04-06', '2027-04-07']);
  expect(note.lastMonth('2027-01-04')).toEqual({ key: '2026-12', label: 'December', since: '2027-01-01' });
});

test('only encrypted users who loaded a file before, none this month, not opted out; once a month', async () => {
  await mkUser('yes@example.com');
  await mkUser('never@example.com', { imported: null });
  await mkUser('already@example.com', { imported: '2027-01-02 12:00:00' });
  await mkUser('open@example.com', { vault: false });
  await mkUser('qa@finman.test');
  const unsub = await mkUser('unsub@example.com');
  await db.run('UPDATE users SET lifecycle_opt_out = 1 WHERE id = ?', [unsub]);
  const off = await mkUser('off@example.com');
  await db.run('UPDATE users SET weekly_note_opt_out = 1 WHERE id = ?', [off]);

  expect(await note.run({ now: DUE, dryRun: true })).toMatchObject({ users: 1, emailed: 0 });
  expect(to()).toEqual([]);
  expect(await note.run({ now: DUE })).toMatchObject({ kind: 'stmtnote:2026-12', emailed: 1 });
  expect(to()).toEqual(['yes@example.com']);
  expect(sent[0].headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
  await note.run({ now: DUE });
  await note.run({ now: new Date('2027-01-05T13:00:00Z') });
  expect(sent).toHaveLength(1);
});

test('off by default and silent on other days', async () => {
  await mkUser('yes@example.com');
  expect(await note.run({ now: new Date('2027-01-11T13:00:00Z') })).toEqual({ skipped: 'not due' });
  delete process.env.STATEMENT_EMAILS;
  expect(await note.run({ now: DUE })).toEqual({ skipped: 'off' });
  expect(sent).toHaveLength(0);
});

test('that week the Monday reminder skips whoever got it, and only them', async () => {
  await mkUser('file@example.com');
  const id = await mkUser('manual@example.com', { imported: null });
  await db.run("INSERT INTO analytics_events (user_id, event, created_at) VALUES (?, 'transaction_added', '2026-12-10 12:00:00')", [id]);
  await note.run({ now: DUE });
  await week.run({ now: DUE });
  expect(sent.map((m) => [m.to[0], m.subject.slice(0, 13)])).toEqual([['file@example.com', 'Your December'], ['manual@example.com', 'Your week in ']]);
  // A week later the Monday reminder is back.
  await db.run("UPDATE lifecycle_emails SET sent_at = datetime('now', '-7 days')");
  sent.length = 0;
  await week.run({ now: new Date('2027-01-11T13:00:00Z') });
  expect(to()).toContain('file@example.com');
});

test('a failed send leaves no mark; if Monday\'s reminder went instead, the catch-up day stays silent', async () => {
  await mkUser('yes@example.com');
  deliver = false;
  expect((await note.run({ now: DUE })).emailed).toBe(0);
  deliver = true;
  await week.run({ now: DUE });
  expect((await note.run({ now: new Date('2027-01-05T13:00:00Z') })).emailed).toBe(0);
  expect(sent).toHaveLength(1);
});

test('after 2 with no visit it stops; a visit starts it again', async () => {
  const id = await mkUser('quiet@example.com');
  for (const k of ['2026-10', '2026-11']) await db.run("INSERT INTO lifecycle_emails (user_id, kind, sent_at) VALUES (?, ?, '2026-12-20 13:00:00')", [id, 'stmtnote:' + k]);
  expect(await note.run({ now: DUE })).toMatchObject({ emailed: 0, quiet: 1 });
  await db.run("INSERT INTO analytics_events (user_id, event, created_at) VALUES (?, 'app_open', '2026-12-28 12:00:00')", [id]);
  expect((await note.run({ now: DUE })).emailed).toBe(1);
});

test('no amounts; opens the import window; the unsubscribe link works in one click', async () => {
  const id = await mkUser('yes@example.com');
  await note.run({ now: DUE });
  const m = sent[0];
  expect(m.subject).toBe('Your December statement is ready to add');
  for (const s of [m.text, m.html]) {
    expect(s).not.toMatch(/\$\s?\d/);
    expect(s).toContain('never asks for your bank password');
    expect(s).toContain('fm_import=1');
  }
  const url = new URL(m.text.match(/https:\S+unsubscribe\S+/)[0]);
  expect((await ctx.request.post(url.pathname + url.search)).status).toBe(200);
  expect((await db.get('SELECT lifecycle_opt_out AS l FROM users WHERE id = ?', [id])).l).toBe(1);
});
