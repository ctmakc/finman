// lib/supplier.js — who the money went to (owner 05.12: «how much I paid Amazon, how much Rogers
// in a year»). transactions.supplier is typed by the person or a receipt; when empty it is read
// from the bank description: a known merchant (lib/merchants.js) by its usual statement spellings,
// otherwise the description cleaned of card noise (POS, #1234, city/province, reference numbers).
// Everything runs where the data is (the browser engine for encrypted vaults): no outside lookup.
'use strict';

const { MERCHANTS } = require('./merchants');

const SUPPLIER_MAX = 80;

function cleanSupplier(v) {
  if (v === undefined) return undefined;
  if (v === null) return null;
  const s = String(v).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, SUPPLIER_MAX);
  return s === '' ? null : s;
}

// Statement text in one shape: upper case, «*» «_» «/» as spaces, single spaces.
function shape(desc) {
  return ` ${String(desc || '').toUpperCase().replace(/[*_]+/g, ' ').replace(/\s+/g, ' ').trim()} `;
}

// Each merchant pattern compiled once: matched on word edges so «SHELL» never hits «SHELLY'S».
const COMPILED = MERCHANTS.map((m) => ({
  m,
  res: (m.match || []).map((p) => {
    const esc = String(p).toUpperCase().replace(/[*_]+/g, ' ').replace(/\s+/g, ' ').trim()
      .replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?:^|[^A-Z0-9])${esc}(?=$|[^A-Z0-9])`);
  }),
}));

function knownMerchant(desc) {
  const s = shape(desc);
  if (s.trim() === '') return null;
  for (const { m, res } of COMPILED) {
    if (res.some((re) => re.test(s))) return m;
  }
  return null;
}

const NOISE = new Set([
  'POS', 'PURCHASE', 'PURCHASES', 'DEBIT', 'CREDIT', 'VISA', 'MC', 'MASTERCARD', 'INTERAC', 'IDP',
  'PAYMENT', 'PMT', 'PREAUTHORIZED', 'PRE-AUTHORIZED', 'PAP', 'BILL', 'ONLINE', 'CONTACTLESS', 'TAP',
  'RECURRING', 'SQ', 'TST', 'SP', 'PP', 'APOS', 'FPOS', 'OPOS', 'WWW', 'CARD', 'TRANSACTION', 'RETAIL',
  'INT', 'INTL', 'ACH', 'EFT', 'DIRECT', 'DR', 'CR',
]);
const PROVINCES = new Set(['ON', 'QC', 'BC', 'AB', 'MB', 'SK', 'NS', 'NB', 'NL', 'PE', 'YT', 'NT', 'NU', 'CA', 'CAN', 'US', 'USA']);

function titleCase(w) {
  if (w.length <= 2 || w.includes('&') || !/[AEIOUY]/.test(w)) return w; // codes stay: «TD», «A&W», «BMO»
  return w.charAt(0) + w.slice(1).toLowerCase();
}

// Unknown merchant: the first meaningful words of the description, card noise dropped.
function guessFromDescription(desc) {
  let s = String(desc || '').toUpperCase()
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/\b(?:WWW\.)?([A-Z0-9-]+)\.(?:COM|CA|NET|ORG|IO|CO|UK|DE)\b(?:\/\S*)?/g, '$1')
    .replace(/[*_#|]+/g, ' ')
    .replace(/\s+/g, ' ').trim();
  const words = s.split(' ').filter(Boolean);
  const out = [];
  for (const w of words) {
    const bare = w.replace(/[^A-Z0-9&'.-]/g, '');
    if (!bare) continue;
    if (NOISE.has(bare)) { if (out.length) break; continue; }
    if (/\d/.test(bare)) { if (out.length) break; continue; }   // store numbers, refs, dates end the name
    if (out.length && PROVINCES.has(bare)) break;
    out.push(bare);
    if (out.length >= 3) break;
  }
  if (!out.length) return null;
  const name = out.map(titleCase).join(' ').replace(/[.-]+$/, '');
  return name.length >= 2 ? name.slice(0, SUPPLIER_MAX) : null;
}

// The supplier to show / store for a bank description: a known merchant's name, else a guess, else null.
function detectSupplier(desc) {
  const m = knownMerchant(desc);
  if (m) return m.name;
  return guessFromDescription(desc);
}

// Key for grouping and logos: «Amazon», «amazon», «AMAZON » -> «amazon».
function supplierKey(name) {
  return String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
}

module.exports = { cleanSupplier, detectSupplier, knownMerchant, guessFromDescription, supplierKey, SUPPLIER_MAX };
