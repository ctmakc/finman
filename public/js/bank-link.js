// public/js/bank-link.js — the page that opens Plaid Link (/bank-link).
// It stands apart from the app so that Plaid's addresses are allowed here only (services/plaid.js
// linkPageHeaders). js/bank-feed.js leaves the task in sessionStorage; the public token is exchanged
// right here, before going back: a connection at Plaid is spent for good, so it must not get lost.
(function () {
  'use strict';
  const START = 'fm_bank_link';
  const DONE = 'fm_bank_done';
  const $ = (id) => document.getElementById(id);
  const again = $('bank-link-again');
  const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
  let task = null;
  try { task = JSON.parse(sessionStorage.getItem(START) || 'null'); } catch (_) { /* storage blocked */ }

  function show(title, text, retry) {
    $('bank-link-title').textContent = title;
    $('bank-link-text').textContent = text;
    again.hidden = !retry;
    again.onclick = retry || null;
  }
  function back(result) {
    try { sessionStorage.removeItem(START); if (result) sessionStorage.setItem(DONE, JSON.stringify(result)); } catch (_) { /* storage blocked */ }
    location.replace('/bank-connections');
  }
  async function api(path, body) {
    let r;
    try {
      r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + localStorage.getItem('token') }, body: JSON.stringify(body) });
    } catch (_) { return { ok: false, retry: true, message: 'No connection.' }; }
    const data = await r.json().catch(() => ({}));
    return { ok: r.ok, retry: r.status >= 500 || r.status === 429, message: data.message || '', data };
  }

  if (!task || !task.linkToken || Date.now() - task.at > 3.5 * 3600 * 1000) {
    show('Nothing to connect', 'Start from the Banks page in Finman.');
    return;
  }
  let finished = false;

  async function save(publicToken, name) {
    show('Saving the connection', 'One moment, do not close this page.');
    window.onbeforeunload = () => true;
    let r;
    for (let i = 0; i < 4; i += 1) {
      if (i) await wait(1500 * i);
      r = await api('/api/plaid/exchange', { link: task.link, secret: task.secret, publicToken });
      if (r.ok || !r.retry) break;
    }
    window.onbeforeunload = null;
    if (r.ok) return back({ mode: 'new', link: task.link, name });
    show('The connection is not saved yet', (r.message || 'The server did not answer.') + ' Your bank sign-in worked, keep this page open and try again.', () => save(publicToken, name));
    return undefined;
  }

  function open() {
    show('Opening Plaid', 'Sign in to your bank in the window that opens.');
    window.Plaid.create({
      token: task.linkToken,
      onSuccess: (publicToken, meta) => {
        finished = true;
        if (task.mode === 'update') return back({ mode: 'update', link: task.link });
        return save(publicToken, String((meta && meta.institution && meta.institution.name) || 'Bank').slice(0, 80));
      },
      onExit: async (err) => {
        if (finished) return;
        if (task.mode === 'new') await api('/api/plaid/cancel', { link: task.link });
        back(err ? { error: 'The bank was not connected: ' + String(err.display_message || 'Plaid stopped the sign-in.').slice(0, 200) } : null);
      },
    }).open();
  }

  function start() {
    const s = document.createElement('script');
    s.src = 'https://cdn.plaid.com/link/v2/stable/link-initialize.js';
    s.onload = open;
    s.onerror = () => { s.remove(); show('Plaid did not open', 'Check the connection or an ad blocker and try again.', start); };
    document.head.appendChild(s);
  }
  $('bank-link-back').addEventListener('click', async (e) => {
    e.preventDefault();
    if (finished && !window.confirm('The connection is not saved yet and will be lost. Leave anyway?')) return;
    if (task.mode === 'new' && !finished) await api('/api/plaid/cancel', { link: task.link });
    back(null);
  });
  start();
})();
