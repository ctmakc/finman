// lib/categoryPath.js — nested categories (owner 05.12: «Household Supplies goes under Shopping,
// and one more level below it»). transactions.category keeps the top level (budgets, analytics and
// old rules read it as before); transactions.subcategory holds the levels below, joined by « › ».
// A path is typed or stored as «Shopping › Household Supplies › Towels» (« > » works too).
'use strict';

const SEP = ' › ';
const PART_MAX = 60;
const SPLIT_RE = /\s*(?:›|>)\s*/;

function cleanPart(s) {
  return String(s).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, PART_MAX);
}

// «Shopping › Household Supplies › Towels» -> { category: 'Shopping', subcategory: 'Household Supplies › Towels' }.
// A plain name -> { category: name, subcategory: null }. Blank -> { category: null, subcategory: null }.
function splitPath(input) {
  if (input === undefined || input === null) return { category: null, subcategory: null };
  const parts = String(input).split(SPLIT_RE).map(cleanPart).filter(Boolean).slice(0, 6);
  if (!parts.length) return { category: null, subcategory: null };
  return { category: parts[0], subcategory: parts.length > 1 ? parts.slice(1).join(SEP) : null };
}

// Subcategory as sent by a client: undefined -> undefined (leave as is), blank -> null, else normalized.
function cleanSubcategory(v) {
  if (v === undefined) return undefined;
  if (v === null) return null;
  const parts = String(v).split(SPLIT_RE).map(cleanPart).filter(Boolean).slice(0, 5);
  return parts.length ? parts.join(SEP) : null;
}

function joinPath(category, subcategory) {
  if (!category) return subcategory || '';
  return subcategory ? `${category}${SEP}${subcategory}` : String(category);
}

function hasPath(input) {
  return typeof input === 'string' && SPLIT_RE.test(input);
}

module.exports = { SEP, splitPath, cleanSubcategory, joinPath, hasPath };
