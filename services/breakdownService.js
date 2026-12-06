// services/breakdownService.js — where the money went over a period, summed three ways and sorted
// by amount (owner 05.12: «how much I paid Amazon, Rogers in a year… how much on towels»):
//   by=supplier  — per supplier (stored, else read from the bank description);
//   by=category  — category with its subcategories as a tree, every level with its own total;
//   by=tag       — per tag (a transaction with two tags counts in both), untagged as one row.
// Amounts are converted into the person's base currency (lib/fx), cash flow only (no transfers).
'use strict';

const { query } = require('../db/database');
const { cashflowOnly } = require('../lib/txFilter');
const fx = require('../lib/fx');
const money = require('../lib/money');
const Tag = require('../models/tag');
const { detectSupplier, supplierKey } = require('../lib/supplier');
const { SEP } = require('../lib/categoryPath');

const BY = ['supplier', 'category', 'tag'];
const CFT = cashflowOnly('t');

function sortRows(rows, sort, dir) {
  const k = dir === 'asc' ? 1 : -1;
  if (sort === 'name') return rows.sort((a, b) => k * String(a.name).localeCompare(String(b.name)));
  if (sort === 'count') return rows.sort((a, b) => k * (a.count - b.count) || b.total - a.total);
  return rows.sort((a, b) => k * (a.total - b.total) || String(a.name).localeCompare(String(b.name)));
}

async function breakdown(userId, opts = {}) {
  const by = BY.includes(opts.by) ? opts.by : 'supplier';
  const type = opts.type === 'income' ? 'income' : 'expense';
  const sort = ['total', 'name', 'count'].includes(opts.sort) ? opts.sort : 'total';
  const dir = opts.dir === 'asc' ? 'asc' : 'desc';
  const conv = await fx.converterForUser(userId);
  const rows = await query(
    `SELECT t.id, t.description, t.supplier, t.category, t.subcategory, ABS(t.amount) AS amount, a.currency AS currency
       FROM transactions t LEFT JOIN accounts a ON a.id = t.account_id
      WHERE t.user_id = ? AND t.type = ? AND t.date >= ? AND t.date <= ?${CFT.sql}`,
    [userId, type, opts.start, opts.end, ...CFT.params]
  );
  for (const r of rows) r.value = await conv.convert(r.amount, r.currency);
  const total = money.sum(rows.map((r) => r.value));

  let out = [];
  if (by === 'supplier') {
    const groups = new Map();
    for (const r of rows) {
      const name = r.supplier || detectSupplier(r.description) || 'Unknown';
      const key = supplierKey(name) || 'unknown';
      const g = groups.get(key) || { key, name, total: 0, count: 0 };
      g.total = money.add(g.total, r.value);
      g.count += 1;
      groups.set(key, g);
    }
    out = sortRows([...groups.values()], sort, dir).map((g) => ({ ...g, depth: 0 }));
  } else if (by === 'tag') {
    const tags = await Tag.namesFor(rows.map((r) => r.id));
    const groups = new Map();
    for (const r of rows) {
      const names = tags.get(r.id);
      for (const name of (names && names.length ? names : [null])) {
        const key = name ? name.toLowerCase() : '';
        const g = groups.get(key) || { key, name: name || 'Untagged', untagged: !name, total: 0, count: 0 };
        g.total = money.add(g.total, r.value);
        g.count += 1;
        groups.set(key, g);
      }
    }
    const tagged = sortRows([...groups.values()].filter((g) => !g.untagged), sort, dir);
    out = [...tagged, ...[...groups.values()].filter((g) => g.untagged)].map((g) => ({ ...g, depth: 0 }));
  } else {
    // Tree: Shopping -> Household Supplies -> Towels; each node's total includes its children.
    const root = { children: new Map() };
    for (const r of rows) {
      const parts = [r.category || 'Uncategorized', ...(r.subcategory ? String(r.subcategory).split(SEP) : [])];
      let node = root;
      const path = [];
      for (const part of parts) {
        path.push(part);
        const key = part.toLowerCase();
        if (!node.children.has(key)) node.children.set(key, { name: part, path: path.join(SEP), total: 0, count: 0, children: new Map() });
        node = node.children.get(key);
        node.total = money.add(node.total, r.value);
        node.count += 1;
      }
    }
    const walk = (node, depth) => {
      for (const c of sortRows([...node.children.values()], sort, dir)) {
        out.push({ key: c.path.toLowerCase(), name: c.name, path: c.path, depth, total: c.total, count: c.count, hasChildren: c.children.size > 0 });
        walk(c, depth + 1);
      }
    };
    walk(root, 0);
  }
  for (const r of out) r.percent = total > 0 ? Math.round((r.total / total) * 1000) / 10 : 0;
  return {
    period: { start: opts.start, end: opts.end },
    by, type, sort, dir,
    currency: conv.baseCurrency,
    total,
    count: rows.length,
    rows: out,
    missingRates: conv.missingRates,
  };
}

module.exports = { breakdown, BY };
