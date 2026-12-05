// 038 — «implemented» on a feedback message (05.12.2026). ADDITIVE, idempotent.
//
// feedback.done_note       one line on what was done for this message («Transactions have a Note field»)
// feedback.done_url        where to see it (https://…), optional
// feedback.done_at         when it was marked implemented (status becomes 'done' at the same time)
// feedback.thanks_sent_at  the «thank you, we got it» note to the sender went out (once)
// feedback.done_sent_at    the «it is in Finman now» note to the sender went out (once)
// Set by services/feedbackDone.js (scripts/feedback-done.js, PATCH /api/feedback/admin/:id).
module.exports = {
  name: '038_feedback_done',
  async up(db, { columnExists }) {
    const cols = [
      ['done_note', 'TEXT'],
      ['done_url', 'TEXT'],
      ['done_at', 'DATETIME'],
      ['thanks_sent_at', 'DATETIME'],
      ['done_sent_at', 'DATETIME'],
    ];
    for (const [name, type] of cols) {
      if (!(await columnExists(db, 'feedback', name))) await db.run(`ALTER TABLE feedback ADD COLUMN ${name} ${type}`);
    }
  },
};
