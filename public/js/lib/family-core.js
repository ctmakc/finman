// public/js/lib/family-core.js — the sums of a family, no DOM and no network (test/family-core.test.js).
// A family is one document per member: { v, name, accounts[], tx[], budgets[], expenses[], settlements[] }.
// Everybody writes only their own document, so two people never overwrite each other; what the
// family sees is computed here from all of them. Money is counted in cents.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FMFamilyCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var cents = function (v) { return Math.round((Number(v) || 0) * 100); };
  var add = function (o, k, v) { o[k] = (o[k] || 0) + v; };

  // 100.00 for three people: 33.34 + 33.33 + 33.33, never a lost cent.
  function shares(totalCents, ids) {
    var n = ids.length; var out = {};
    if (!n) return out;
    var base = Math.floor(totalCents / n); var rest = totalCents - base * n;
    ids.slice().sort(function (a, b) { return a - b; }).forEach(function (id, i) { out[id] = base + (i < rest ? 1 : 0); });
    return out;
  }

  // docs: [{ user_id, doc }]. Positive = the family owes this person. known: the ids whose entries
  // we have; the part of anybody else (a deleted account) is left out on both sides, otherwise what
  // they had paid back would show as a debt again.
  function balances(docs, known) {
    var has = function (u) { return !known || known.indexOf(Number(u)) >= 0; };
    var net = {}; // currency -> user -> cents
    docs.forEach(function (d) {
      ((d.doc && d.doc.expenses) || []).forEach(function (e) {
        var cur = net[e.currency] || (net[e.currency] = {});
        var s = shares(e.cents, e.split || []);
        if (!Object.keys(s).length) return;
        Object.keys(s).forEach(function (u) { if (has(u)) { add(cur, d.user_id, s[u]); add(cur, u, -s[u]); } });
      });
      ((d.doc && d.doc.settlements) || []).forEach(function (p) {
        if (!has(p.to)) return;
        var cur = net[p.currency] || (net[p.currency] = {});
        add(cur, d.user_id, p.cents); add(cur, p.to, -p.cents);
      });
    });
    return net;
  }

  // The fewest obvious transfers: the biggest debtor pays the biggest creditor.
  function transfers(docs, known) {
    var net = balances(docs, known); var out = [];
    Object.keys(net).sort().forEach(function (c) {
      var list = Object.keys(net[c]).map(function (u) { return { u: Number(u), v: net[c][u] }; });
      var debt = list.filter(function (x) { return x.v < 0; }).sort(function (a, b) { return a.v - b.v || a.u - b.u; });
      var cred = list.filter(function (x) { return x.v > 0; }).sort(function (a, b) { return b.v - a.v || a.u - b.u; });
      var i = 0; var j = 0;
      while (i < debt.length && j < cred.length) {
        var m = Math.min(-debt[i].v, cred[j].v);
        out.push({ from: debt[i].u, to: cred[j].u, cents: m, currency: c });
        debt[i].v += m; cred[j].v -= m;
        if (!debt[i].v) i += 1;
        if (!cred[j].v) j += 1;
      }
    });
    return out;
  }

  // Shared budgets of the month (YYYY-MM): what everyone's shared accounts spent in the category.
  function budgets(docs, month) {
    var spent = {};
    docs.forEach(function (d) {
      ((d.doc && d.doc.tx) || []).forEach(function (t) {
        if (String(t.date).slice(0, 7) !== month || t.cents >= 0) return;
        add(spent, t.currency + '|' + String(t.category || 'Other').toLowerCase(), -t.cents);
      });
    });
    var out = [];
    docs.forEach(function (d) {
      ((d.doc && d.doc.budgets) || []).forEach(function (b) {
        out.push({ id: b.id, by: d.user_id, category: b.category, currency: b.currency, cents: b.cents,
          spent: spent[b.currency + '|' + String(b.category).toLowerCase()] || 0 });
      });
    });
    return out.sort(function (a, b) { return a.category.localeCompare(b.category); });
  }

  // What stays in the family when `id` leaves: the name, shared costs and paybacks, nothing else.
  function ledger(docs, id) {
    var out = { v: 1, name: '', expenses: [], settlements: [] };
    docs.forEach(function (d) {
      if (d.user_id !== id || !d.doc) return;
      out.name = d.doc.name || out.name;
      out.expenses = out.expenses.concat(d.doc.expenses || []);
      out.settlements = out.settlements.concat(d.doc.settlements || []);
    });
    return out;
  }

  function totals(docs) {
    var t = {};
    docs.forEach(function (d) { ((d.doc && d.doc.accounts) || []).forEach(function (a) { add(t, a.currency, a.cents); }); });
    return t;
  }

  function recent(docs, limit) {
    var all = [];
    docs.forEach(function (d) { ((d.doc && d.doc.tx) || []).forEach(function (t) { all.push(Object.assign({ by: d.user_id }, t)); }); });
    return all.sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; }).slice(0, limit || 15);
  }

  // The app's rows -> the shared copy. Only the chosen accounts; transfers between own accounts are
  // not spending; the person's private note and tags stay private.
  function shareOf(accounts, rows, chosen) {
    var pick = {}; (chosen || []).forEach(function (id) { pick[id] = true; });
    var accs = accounts.filter(function (a) { return pick[a.id]; });
    var cur = {}; accs.forEach(function (a) { cur[a.id] = a.currency; });
    return {
      accounts: accs.map(function (a) { return { id: a.id, name: a.name, currency: a.currency, cents: cents(a.balance) }; }),
      tx: rows.filter(function (r) { return cur[r.account_id] && !r.transfer_id; }).map(function (r) {
        return { id: r.id, account: r.account_id, date: String(r.date).slice(0, 10), description: String(r.description || '').slice(0, 120), category: r.category || 'Other', cents: cents(r.amount), currency: cur[r.account_id] };
      }),
    };
  }

  return { cents: cents, shares: shares, balances: balances, transfers: transfers, ledger: ledger, budgets: budgets, totals: totals, recent: recent, shareOf: shareOf };
});
