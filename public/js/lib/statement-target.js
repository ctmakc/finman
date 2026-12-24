// public/js/lib/statement-target.js — which account a statement belongs to when the person did not
// pick one (test/statement-target.test.js). A TD statement used to land in the RBC account, because
// it was the first in the same currency (22.12).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FMStatementTarget = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  // Words that name no bank.
  var GENERIC = /^(the|of|and|bank|banks|banking|account|accounts|card|cards|credit|debit|visa|mastercard|amex|chequing|checking|cheque|savings|saving|personal|business|main|my|joint|new|canada|canadian|financial|group|inc|ltd|corp|cash|current|statement|everyday|daily|primary)$/;
  var ALIAS = [
    [/\b(rbc|royal bank)\b/, 'rbc'], [/\b(td|toronto[- ]dominion)\b/, 'td'],
    [/\b(bmo|bank of montreal)\b/, 'bmo'], [/\b(cibc|canadian imperial)\b/, 'cibc'],
    [/\b(scotia ?bank|bank of nova scotia|scotia)\b/, 'scotia'], [/\b(national bank|banque nationale)\b/, 'nbc'],
    [/\b(american express|amex)\b/, 'amex'], [/\b(monobank|universal bank)\b/, 'monobank'],
    [/\b(privat ?bank)\b/, 'privat'], [/\b(bank of america|bofa)\b/, 'bofa'], [/\b(jpmorgan|chase)\b/, 'chase']
  ];
  function words(text) {
    var s = String(text || '').toLowerCase();
    var out = [];
    ALIAS.forEach(function (a) { if (a[0].test(s)) out.push(a[1]); });
    s.split(/[^\p{L}\p{N}]+/u).forEach(function (w) { if (w.length > 1 && !/^\d+$/.test(w) && !GENERIC.test(w)) out.push(w); });
    return out;
  }
  function last4(a) {
    var m = /(?:••|\*{2,}|·{2,})\s?(\d{4})\b/.exec(String(a.name || '')) || /(\d{4})$/.exec(String(a.account_number || ''));
    return m ? m[1] : null;
  }

  // accounts: the person's own accounts; chosenId: what the form holds; picked: the person chose it.
  // Returns an account id as a string, or '__new'.
  function pick(task, accounts, chosenId, picked) {
    if (chosenId === '__new') return '__new';
    var cur = task.currency;
    var fits = accounts.filter(function (a) { return !cur || !a.currency || a.currency === cur; });
    var chosen = fits.filter(function (a) { return String(a.id) === String(chosenId); })[0] || null;
    if (chosen && picked) return String(chosen.id);
    var bank = words(task.institution);
    var first = chosen || fits[0] || null;
    if (!first) return '__new';
    if (!bank.length) return String(first.id);
    var unnamed = [];
    var same = fits.filter(function (a) {
      var w = words(a.bank_name).concat(words(a.name));
      // Only the bank field says «another bank»; a name like «Groceries» says nothing.
      if (!words(a.bank_name).length && !w.some(function (x) { return bank.indexOf(x) >= 0; })) unnamed.push(a);
      return w.some(function (x) { return bank.indexOf(x) >= 0; });
    });
    if (same.length) {
      if (!task.account_last4) return String((same.indexOf(first) >= 0 ? first : same[0]).id);
      var exact = same.filter(function (a) { return last4(a) === String(task.account_last4); })[0];
      if (exact) return String(exact.id);
      var open = same.filter(function (a) { return !last4(a); });
      if (open.length) return String((open.indexOf(first) >= 0 ? first : open[0]).id);
      return '__new';
    }
    if (unnamed.length) return String((unnamed.indexOf(first) >= 0 ? first : unnamed[0]).id);
    return '__new';
  }

  // A CSV or OFX file (debt D7): the person has not chosen an account. '' means «ask them»:
  // the first account of the list is never taken just for being first.
  // file: { currency, institution, account_last4 }.
  function pickForFile(file, accounts) {
    var fits = accounts.filter(function (a) { return !file.currency || !a.currency || a.currency === file.currency; });
    if (!accounts.length || !fits.length) return '__new';
    var num = file.account_last4;
    var byNumber = num ? fits.filter(function (a) { return last4(a) === String(num); }) : [];
    if (byNumber.length === 1) return String(byNumber[0].id);
    var bank = words(file.institution);
    if (!bank.length) return accounts.length === 1 ? String(accounts[0].id) : '';
    var named = function (a) { return words(a.bank_name).concat(words(a.name)); };
    var same = fits.filter(function (a) { return named(a).some(function (x) { return bank.indexOf(x) >= 0; }); });
    if (same.length) return same.length === 1 ? String(same[0].id) : '';
    var unnamed = fits.filter(function (a) { return !words(a.bank_name).length; });
    if (!unnamed.length) return '__new';
    return accounts.length === 1 ? String(unnamed[0].id) : '';
  }

  return { pick: pick, pickForFile: pickForFile, words: words };
});
