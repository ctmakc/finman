// services/feedbackThanks.js — Finman thanks the person who wrote to the team (owner 05.12).
//
//   received(id)  right after a report: «Thank you for making Finman better …». Once per message
//                 (feedback.thanks_sent_at). Only for a signed-in person with an email, and only
//                 for a real message: a bug, an idea, or a rating with words in it.
//   done(id)      after the team marked it implemented (services/feedbackDone.js): «What you
//                 suggested is in Finman now: <what was done> <link>». Once (feedback.done_sent_at).
//
// Both go through the mail sender Finman already has (services/emailService.js, MAIL_FROM);
// replies go to LIFECYCLE_REPLY_TO like the other emails to users. Never throws.
'use strict';

const { get, run } = require('../db/database');
const emailService = require('./emailService');
const logger = require('../lib/logger');

const APP = process.env.APP_URL || 'https://app.finman.money';
const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

async function load(id) {
  return get(
    `SELECT f.id, f.user_id, u.email AS user_email, f.kind, f.rating, f.comment, f.done_note, f.done_url,
            f.done_at, f.thanks_sent_at, f.done_sent_at
       FROM feedback f LEFT JOIN users u ON u.id = f.user_id WHERE f.id = ?`, [Number(id)]);
}

// A report worth a personal thank-you: a bug, an idea, or a rating that came with words.
function isReport(row) {
  if (!row) return false;
  if (row.kind === 'bug' || row.kind === 'idea') return true;
  return row.kind === 'rating' && String(row.comment || '').trim().length >= 3;
}

function quote(comment) {
  const c = String(comment || '').replace(/\s+/g, ' ').trim();
  return c.length > 300 ? c.slice(0, 297) + '…' : c;
}

function layout(paragraphs) {
  return '<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.55;color:#1d2b24;max-width:560px">'
    + paragraphs.map((p) => `<p style="margin:0 0 14px">${p}</p>`).join('')
    + '</div>';
}

function receivedEmail(row) {
  const q = quote(row.comment);
  const subject = 'Thank you for your message to Finman';
  const text = [
    'Hi,',
    'Thank you for making Finman better. We really appreciate it.',
    q ? `You wrote: "${q}"` : '',
    'The team will look at your message, and if we take it on, we will let you know.',
    'The Finman team',
    APP,
  ].filter(Boolean).join('\n\n');
  const html = layout([
    'Hi,',
    'Thank you for making Finman better. We really appreciate it.',
    q ? `You wrote: <i>“${esc(q)}”</i>` : '',
    'The team will look at your message, and if we take it on, we will let you know.',
    `The Finman team<br><a href="${esc(APP)}" style="color:#0f6b4f">${esc(APP.replace(/^https?:\/\//, ''))}</a>`,
  ].filter(Boolean));
  return { subject, text, html };
}

function doneEmail(row) {
  const q = quote(row.comment);
  const url = row.done_url || APP;
  const subject = row.kind === 'bug' ? 'The problem you reported is fixed in Finman' : 'What you asked for is in Finman now';
  const text = [
    'Hi,',
    'A big thank you for your contribution to Finman. What you suggested is in Finman now:',
    `${row.done_note}\n${url}`,
    q ? `You wrote: "${q}"` : '',
    'You helped us make it better, and we did what you asked for. Thank you.',
    'The Finman team',
  ].filter(Boolean).join('\n\n');
  const html = layout([
    'Hi,',
    'A big thank you for your contribution to Finman. What you suggested is in Finman now:',
    `<b>${esc(row.done_note)}</b><br><a href="${esc(url)}" style="color:#0f6b4f">${esc(url)}</a>`,
    q ? `You wrote: <i>“${esc(q)}”</i>` : '',
    'You helped us make it better, and we did what you asked for. Thank you.',
    'The Finman team',
  ].filter(Boolean));
  return { subject, text, html };
}

async function deliver(row, mail, column) {
  const r = await emailService.sendEmail({
    to: row.user_email,
    subject: mail.subject,
    text: mail.text,
    html: mail.html,
    replyTo: process.env.LIFECYCLE_REPLY_TO || undefined,
  });
  if (r && r.sent) await run(`UPDATE feedback SET ${column} = CURRENT_TIMESTAMP WHERE id = ? AND ${column} IS NULL`, [row.id]);
  return { sent: Boolean(r && r.sent), id: (r && r.id) || null, reason: (r && r.reason) || null };
}

async function received(id) {
  try {
    const row = await load(id);
    if (!isReport(row)) return { sent: false, reason: 'NOT_A_REPORT' };
    if (!row.user_id || !row.user_email) return { sent: false, reason: 'GUEST' };
    if (row.thanks_sent_at) return { sent: false, reason: 'ALREADY_SENT' };
    return await deliver(row, receivedEmail(row), 'thanks_sent_at');
  } catch (e) {
    logger.error({ id, msg: e.message }, 'feedbackThanks.received failed');
    return { sent: false, reason: 'ERROR' };
  }
}

async function done(id) {
  try {
    const row = await load(id);
    if (!row || !row.done_at || !row.done_note) return { sent: false, reason: 'NOT_DONE' };
    if (!row.user_id || !row.user_email) return { sent: false, reason: 'GUEST' };
    if (row.done_sent_at) return { sent: false, reason: 'ALREADY_SENT' };
    return await deliver(row, doneEmail(row), 'done_sent_at');
  } catch (e) {
    logger.error({ id, msg: e.message }, 'feedbackThanks.done failed');
    return { sent: false, reason: 'ERROR' };
  }
}

module.exports = { received, done, receivedEmail, doneEmail, isReport };
