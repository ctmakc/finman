// lib/fullMonths.js — which months are not whole: an account's data starts in the middle of them.
// Three days of November must not count as November in averages (AI plan, tips on Home; 22.12).
const { query } = require('../db/database');
const { cashflowOnly } = require('./txFilter');

const LATEST_FIRST_DAY = 5;

async function partialMonths(userId) {
  const cf = cashflowOnly();
  const rows = await query(
    `SELECT MIN(date) AS d FROM transactions WHERE user_id = ?${cf.sql} GROUP BY account_id`,
    [userId, ...cf.params]
  );
  return new Set(rows.map((r) => String(r.d || '')).filter((d) => Number(d.slice(8, 10)) > LATEST_FIRST_DAY).map((d) => d.slice(0, 7)));
}

module.exports = { partialMonths };
