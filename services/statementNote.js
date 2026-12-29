// services/statementNote.js — once a month: "Your December statement is ready to add".
// For Finman Vault users who have already loaded a bank file. No numbers in it: the server
// cannot read an encrypted account.
//
// Off unless STATEMENT_EMAILS=1 (plus LIFECYCLE_FROM). Rollback: STATEMENT_EMAILS=0 and a restart.
//
// When: the first Monday on or after the 3rd, in place of that Monday's weekly reminder
// (services/weeklyNote.js skips whoever got this one). If the server was down on that Monday,
// Tuesday or Wednesday catches up.
// Who gets it:
//   - Finman Vault users with an email, not test accounts. Open-data users get the month
//     recap with its own "import the new statement" button (services/engagementMail.js);
//   - who loaded a bank file at least once, and none since the 1st of this month;
//   - not unsubscribed (users.lifecycle_opt_out, one click) and weekly email not switched
//     off (users.weekly_note_opt_out, Settings -> Emails);
//   - never chased: after 2 in a row with no visit after them, no more until the person comes back;
//   - once a month: lifecycle_emails kind `stmtnote:<YYYY-MM of the statement>`.
'use strict';

const { query, get, run } = require('../db/database');
const dates = require('../lib/dates');
const emailService = require('./emailService');
const tracker = require('./tracker');
const logger = require('../lib/logger');
const lifecycle = require('./lifecycle');
const { VAULT_USER_SQL } = require('./vault');

const TZ = 'America/Toronto';
const IMPORTED = ['import_done', 'vault_import_done', 'onboarding_import_done'];
const VISIT = ['app_open', 'login'];
const MAX_UNANSWERED = 2;
const APP_URL = () => (process.env.APP_PUBLIC_URL || 'https://app.finman.money').replace(/\/+$/, '');
const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const inList = (a) => a.map((x) => `'${x}'`).join(',');

// First Monday on or after the 3rd (so the 3rd–9th), Tuesday and Wednesday after it as catch-up.
function isDue(today) {
  const d = new Date(`${today}T00:00:00Z`);
  const back = (d.getUTCDay() + 6) % 7; // days since Monday
  if (back > 2) return false;
  d.setUTCDate(d.getUTCDate() - back);
  return d.getUTCDate() >= 3 && d.getUTCDate() <= 9;
}

// The month that just ended: { key: '2026-12', label: 'December', since: '2027-01-01' }.
function lastMonth(today) {
  const first = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
  const prev = new Date(first); prev.setUTCMonth(first.getUTCMonth() - 1);
  return {
    key: prev.toISOString().slice(0, 7),
    label: prev.toLocaleDateString('en-CA', { month: 'long', timeZone: 'UTC' }),
    since: first.toISOString().slice(0, 10),
  };
}

async function candidates(since) {
  return query(
    `SELECT u.id, u.email, u.full_name
       FROM users u
      WHERE ${VAULT_USER_SQL('u')}
        AND COALESCE(u.lifecycle_opt_out, 0) = 0
        AND COALESCE(u.weekly_note_opt_out, 0) = 0
        AND u.email IS NOT NULL AND u.email <> ''
        AND EXISTS (SELECT 1 FROM analytics_events e WHERE e.user_id = u.id AND e.event IN (${inList(IMPORTED)}))
        AND NOT EXISTS (SELECT 1 FROM analytics_events e WHERE e.user_id = u.id AND e.event IN (${inList(IMPORTED)})
                         AND e.created_at >= ?)
      ORDER BY u.id`, [since],
  );
}

// Statement reminders sent since the person last opened Finman.
async function unanswered(userId) {
  const last = await get(
    `SELECT MAX(created_at) AS at FROM analytics_events WHERE user_id = ? AND event IN (${inList(VISIT)})`, [userId],
  );
  const r = await get(
    `SELECT COUNT(*) AS n FROM lifecycle_emails WHERE user_id = ? AND kind LIKE 'stmtnote:%' AND sent_at > COALESCE(?, '1970-01-01')`,
    [userId, last && last.at],
  );
  return Number(r && r.n) || 0;
}

// Got a statement reminder in the last 6 days: this week has no Monday reminder for them.
async function sentThisWeek(userId) {
  return Boolean(await get(
    `SELECT 1 AS x FROM lifecycle_emails WHERE user_id = ? AND kind LIKE 'stmtnote:%' AND sent_at >= datetime('now', '-6 days')`, [userId],
  ));
}

function render(u, month, unsubUrl) {
  const first = String(u.full_name || '').trim().split(/\s+/)[0];
  const url = `${APP_URL()}/dashboard?fm_src=email&fm_import=1&utm_source=finman&utm_medium=email&utm_campaign=statement_note`;
  const m = month.label;
  const subject = `Your ${m} statement is ready to add`;
  const lead = `${m} is over, so your bank has the full statement for it.`;
  const steps = [`Open your bank and download the ${m} file (CSV or PDF)`, 'Add it to Finman'];
  const result = `Finman will show what came in and what went out in ${m}.`;
  const safe = 'Finman never asks for your bank password. Your data is encrypted, so this email has no amounts.';
  const why = 'You get this once a month because you have added a bank file to Finman.';
  const text = [
    first ? `Hi ${first},` : 'Hi,', '',
    lead, '',
    `1. ${steps[0]}`, `2. ${steps[1]}: ${url}`, '',
    result, safe, '',
    why,
    `Unsubscribe from all Finman tips and reminders: ${unsubUrl}`,
  ].join('\n');
  const html = `<!doctype html><html><body style="margin:0;background:#f3f5fb;font-family:Arial,Helvetica,sans-serif;color:#121a2e">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:18px">
<tr><td style="padding:28px 28px 8px;font-size:13px;color:#2b4bf2;font-weight:bold">Finman · ${esc(m)}</td></tr>
<tr><td style="padding:0 28px;font-size:24px;line-height:1.25;font-weight:bold">${esc(subject)}</td></tr>
<tr><td style="padding:14px 28px 0;font-size:15px;line-height:1.55">${first ? `Hi ${esc(first)}, ` : ''}${esc(lead)}</td></tr>
<tr><td style="padding:12px 28px 0;font-size:15px;line-height:1.55">1. ${esc(steps[0])}<br>2. ${esc(steps[1])}</td></tr>
<tr><td style="padding:12px 28px 0;font-size:15px;line-height:1.55">${esc(result)}</td></tr>
<tr><td style="padding:22px 28px 20px"><a href="${esc(url)}" style="display:inline-block;background:#2b4bf2;color:#ffffff;text-decoration:none;font-weight:bold;padding:13px 22px;border-radius:999px">Add the ${esc(m)} file</a></td></tr>
<tr><td style="padding:0 28px 18px;font-size:14px;line-height:1.55;color:#4a5370">${esc(safe)}</td></tr>
<tr><td style="padding:0 28px 26px;font-size:12px;line-height:1.5;color:#6b7390">${esc(why)}
<a href="${esc(unsubUrl)}" style="color:#6b7390">Unsubscribe from all tips and reminders</a></td></tr>
</table></td></tr></table></body></html>`;
  return { subject, text, html };
}

async function run_({ now = new Date(), dryRun = false } = {}) {
  if (process.env.STATEMENT_EMAILS !== '1') return { skipped: 'off' };
  const today = dates.todayISO(TZ, now);
  if (!isDue(today)) return { skipped: 'not due' };
  const from = process.env.LIFECYCLE_FROM;
  if (!from) return { skipped: 'no sender' };
  const month = lastMonth(today);
  const kind = `stmtnote:${month.key}`;
  const out = { kind, users: 0, emailed: 0, skipped: 0, quiet: 0 };
  for (const u of await candidates(month.since)) {
    if (tracker.isTestEmail(u.email)) { out.skipped += 1; continue; }
    try {
      if (await get('SELECT 1 AS x FROM lifecycle_emails WHERE user_id = ? AND kind = ?', [u.id, kind])) { out.skipped += 1; continue; }
      // Catch-up day, and Monday's weekly reminder already went out: one reminder a week is enough.
      if (await get("SELECT 1 AS x FROM lifecycle_emails WHERE user_id = ? AND kind LIKE 'weeknote:%' AND sent_at >= datetime('now', '-6 days')", [u.id])) { out.skipped += 1; continue; }
      if (await unanswered(u.id) >= MAX_UNANSWERED) { out.quiet += 1; continue; }
      out.users += 1;
      if (dryRun) continue;
      const unsub = lifecycle.unsubscribeUrl(u.id);
      const m = render(u, month, unsub);
      const r = await emailService.sendEmail({
        to: [u.email], from, subject: m.subject, text: m.text, html: m.html,
        replyTo: process.env.LIFECYCLE_REPLY_TO || undefined,
        headers: { 'List-Unsubscribe': `<${unsub}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
      });
      if (!(r && r.sent)) continue;
      await run('INSERT OR IGNORE INTO lifecycle_emails (user_id, kind) VALUES (?, ?)', [u.id, kind]);
      out.emailed += 1;
      tracker.track('email_sent', { userId: u.id, props: { kind: 'statement_note', month: month.key } });
    } catch (e) {
      logger.error({ err: e.message, userId: u.id }, '[statementNote] failed');
    }
  }
  logger.info(out, '[statementNote] monthly run');
  return out;
}

module.exports = { run: run_, candidates, unanswered, sentThisWeek, render, isDue, lastMonth, MAX_UNANSWERED };
