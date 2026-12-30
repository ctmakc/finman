// 048 — users.ai_notice_at (ADDITIVE, idempotent).
//
// When the person answered the explanation of what the AI features send (pressed the button that
// turns them on, or turned them off). ai_opt_in alone is not consent: until 12.2026 it was set by
// just opening the AI page, so rows with ai_opt_in = 1 and ai_notice_at IS NULL are shown the
// explanation once and nothing is sent to the provider until they answer.
module.exports = {
  name: '048_ai_consent_notice',
  async up(db, { columnExists }) {
    if (!(await columnExists(db, 'users', 'ai_notice_at'))) {
      await db.run(`ALTER TABLE users ADD COLUMN ai_notice_at TEXT`);
    }
  },
};
