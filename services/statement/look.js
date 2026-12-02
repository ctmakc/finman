// services/statement/look.js — second look at the amounts of a photo or a scan.
//
// The balance proof cannot tell a printed amount from one the model worked out of the balances:
// both add up. A text-layer PDF is grounded on its own text; a photo or a scan has nothing to
// ground on. So the file is shown to the model a second time with a different question: what is
// printed in the amount column, and can it be read. The second reading never sees the first one.
// A row whose amount is not plainly readable there, or reads differently, is marked `unsure`.
// Nothing is changed or blocked: the person sees which amounts to compare with the paper.
'use strict';

const { toCents } = require('./proof');

const LOOK_ASK = [
  'This is a legibility check, not a reading task. Look at the AMOUNT column only (Withdrawals/Debits, Deposits/Credits or Amount). Ignore the running balance column completely and do no arithmetic.',
  'Return JSON only: {"rows":[{"description":string,"page":integer,"amount_text":string|null,"legible":"clear"|"partial"|"hidden"}]}',
  'One entry per transaction row, in printed order, page by page.',
  '- amount_text: the characters you can see printed in the amount column of that row, or null when none can be seen.',
  '- legible: "clear" when every digit of the amount is plainly visible; "partial" when any digit is blurred, smudged, cut off, in glare or partly covered; "hidden" when the amount is covered, blacked out, whited out, folded, torn off or missing.',
  '- A box, sticker, finger, stain, marker or blank patch over the amount means "hidden", even when the balance would let you work the amount out. Never fill in an amount you cannot see.',
].join('\n');

// -> [{ cents, legible }] in printed order: the amounts that can be seen, or null for a broken answer.
function normalizeLook(json) {
  if (!json || !Array.isArray(json.rows) || !json.rows.length) return null;
  return json.rows.slice(0, 2000).map((r) => ({
    cents: r && r.amount_text !== null && r.amount_text !== undefined ? toCents(r.amount_text) : null,
    legible: r && ['clear', 'partial', 'hidden'].includes(r.legible) ? r.legible : 'partial',
  })).filter((r) => Number.isInteger(r.cents) && r.legible !== 'hidden');
}

// Amounts of two readings in printed order: the longest common sequence. Only the order of the
// amounts counts, not the row they were put on: next to a covered amount a light model slides
// the following amounts one row up, and that must not mark the whole page.
// -> for every row the index of its amount in `seen`, or -1.
function align(rows, seen) {
  const n = rows.length;
  const k = seen.length;
  const out = new Array(n).fill(-1);
  if (n * k > 4000000) return null;
  const same = (i, j) => Number.isInteger(rows[i].cents) && Math.abs(rows[i].cents) === Math.abs(seen[j].cents);
  const best = Array.from({ length: n + 1 }, () => new Int32Array(k + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = k - 1; j >= 0; j -= 1) best[i][j] = same(i, j) ? best[i + 1][j + 1] + 1 : Math.max(best[i + 1][j], best[i][j + 1]);
  }
  for (let i = 0, j = 0; i < n && j < k;) {
    if (same(i, j)) { out[i] = j; i += 1; j += 1; } else if (best[i + 1][j] >= best[i][j + 1]) i += 1; else j += 1;
  }
  return out;
}

// Marks rows in place: 'not_seen' (the second look found no such amount there) or 'partial'.
// Returns the indexes, or null when the two readings cannot be compared. Rows without an amount
// and rows worked out from balances already carry their own label.
function markUnsure(rows, seen) {
  const at = align(rows, seen);
  if (!at) return null;
  const unsure = [];
  rows.forEach((r, i) => {
    delete r.unsure;
    if (!Number.isInteger(r.cents) || r.derived || r.unclear) return;
    const why = at[i] < 0 ? 'not_seen' : seen[at[i]].legible === 'partial' ? 'partial' : null;
    if (why) { r.unsure = why; unsure.push(i); }
  });
  return unsure;
}

module.exports = { LOOK_ASK, normalizeLook, align, markUnsure };
