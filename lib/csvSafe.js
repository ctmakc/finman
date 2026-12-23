// lib/csvSafe.js — text cells of the CSV files we hand out.
//
// Excel, LibreOffice and Google Sheets run a cell that starts with = + - @ (or TAB/CR) as a
// formula, and a description can come from anybody: a bank statement, an invoice, a payer.
// Such a cell gets a leading apostrophe; our own import takes it off again.
'use strict';

const FORMULA_START = /^[=+\-@\t\r]/;
const GUARDED = /^'(?=[=+\-@\t\r])/;
const PLAIN_NUMBER = /^[+-]?\d+(?:[.,]\d+)?$/;

function guardFormula(value) {
  const s = value == null ? '' : String(value);
  return FORMULA_START.test(s) && !PLAIN_NUMBER.test(s) ? `'${s}` : s;
}

function unguardFormula(value) {
  return String(value == null ? '' : value).replace(GUARDED, '');
}

// Always quoted: a comma, a quote or a line break in the text cannot shift the columns.
function csvText(value) {
  return `"${guardFormula(value).replace(/"/g, '""')}"`;
}

module.exports = { guardFormula, unguardFormula, csvText };
