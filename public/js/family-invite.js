// public/js/family-invite.js — takes a family invite (?family=<id>#k=<secret>) off the address bar.
// Loads before every other script: the secret opens the family key, so analytics must never see it.
// It waits in this browser through sign-up, e-mail or Google sign-in, for 7 days at most.
(function () {
  'use strict';
  var KEY = 'fm_family_invite';
  var DAYS = 7;
  function read() {
    try {
      var v = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (v && v.id && v.k && Date.now() - v.at < DAYS * 864e5) return v;
      if (v) localStorage.removeItem(KEY);
    } catch (e) { /* storage blocked */ }
    return null;
  }
  try {
    var u = new URL(window.location.href);
    var id = u.searchParams.get('family');
    var k = (u.hash.match(/[#&]k=([A-Za-z0-9_-]{43})(?:&|$)/) || [])[1];
    if (id !== null) {
      if (/^[a-f0-9]{32}$/.test(id) && k) localStorage.setItem(KEY, JSON.stringify({ id: id, k: k, at: Date.now() }));
      u.searchParams.delete('family');
      u.hash = '';
      window.history.replaceState(null, '', u.pathname + u.search);
    }
  } catch (e) { /* a broken link opens the app as usual */ }
  window.FMFamilyInvite = {
    get: read,
    clear: function () { try { localStorage.removeItem(KEY); } catch (e) { /* ignore */ } },
  };
})();
