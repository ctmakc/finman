// services/feedbackDone.js — mark a feedback message «implemented» (owner 05.12).
//
//   markDone(id, { what, url })  status → done, done_note / done_url / done_at stored.
//                                 Returns the row with the sender (#id + email, or guest)
//                                 so the caller can thank the person.
//   pending()                     done messages whose sender has not been thanked yet.
//
// Agents that close a report call scripts/feedback-done.js <id> --what "…" --url https://…
// (inside the container: docker exec -w /app finman node scripts/feedback-done.js …).
const { get, run, query } = require('../db/database');

function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}

function clean(what, url) {
  const w = String(what || '').replace(/\s+/g, ' ').trim();
  if (w.length < 3) throw httpError(400, 'Say in a few words what was done');
  if (w.length > 300) throw httpError(400, 'Keep «what was done» to one line (300 characters)');
  let u = url == null || url === '' ? null : String(url).trim();
  if (u && !/^https:\/\/[^\s]+$/i.test(u)) throw httpError(400, 'The link must start with https://');
  if (u && u.length > 500) throw httpError(400, 'The link is too long');
  return { what: w, url: u };
}

async function load(id) {
  return get(
    `SELECT f.id, f.user_id, u.email AS user_email, f.kind, f.comment, f.status, f.is_test,
            f.done_note, f.done_url, f.done_at, f.thanks_sent_at, f.done_sent_at
       FROM feedback f LEFT JOIN users u ON u.id = f.user_id WHERE f.id = ?`, [Number(id)]);
}

async function markDone(id, { what, url } = {}) {
  const c = clean(what, url);
  const row = await load(id);
  if (!row) throw httpError(404, 'Not found');
  await run(
    `UPDATE feedback SET status = 'done', done_note = ?, done_url = ?, done_at = COALESCE(done_at, CURRENT_TIMESTAMP)
      WHERE id = ?`, [c.what, c.url, row.id]);
  // The sender hears about it once: «what you suggested is in Finman now» (services/feedbackThanks.js).
  const mail = await require('./feedbackThanks').done(row.id);
  const after = await load(row.id);
  return {
    mail,
    id: after.id,
    done: true,
    from: after.user_id ? `#${after.user_id}${after.user_email ? ' ' + after.user_email : ''}` : 'guest',
    doneNote: after.done_note,
    doneUrl: after.done_url,
    doneAt: after.done_at,
    thankedForDone: Boolean(after.done_sent_at),
  };
}

async function pending() {
  return query(
    `SELECT f.id, f.user_id, u.email AS user_email, f.done_note, f.done_url, f.done_at
       FROM feedback f LEFT JOIN users u ON u.id = f.user_id
      WHERE f.done_at IS NOT NULL AND f.done_sent_at IS NULL ORDER BY f.id`);
}

module.exports = { markDone, pending, load, clean };
