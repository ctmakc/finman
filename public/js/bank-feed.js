// public/js/bank-feed.js — bank feed through Plaid, by invitation (28.12.2026).
//
// app.js loads this file only for accounts the server lets in (/api/auth/me → bankFeed), so nobody else
// sees or downloads anything. The parts:
//   /api/plaid/*      the server: talks to Plaid, keeps the access token wrapped (services/plaid.js)
//   /api/bank-feed/*  the vault engine in this browser: accounts, rows, cursor (services/bankFeed.js)
//   /bank-link        the page with Plaid's own window (js/bank-link.js), the only one allowed to load it
// The wrapping key comes from the vault key (FMVault.bankFeedKey) and is never stored.
(function () {
  'use strict';

  const AUTO_EVERY_MS = 6 * 3600 * 1000;
  const START = 'fm_bank_link'; // sessionStorage: what /bank-link needs
  const DONE = 'fm_bank_done'; // sessionStorage: what it answers
  const native = !!(window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform());
  const state = { status: null, feeds: [], busy: new Set(), auto: false };
  const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const say = (text, kind) => { if (typeof showNotification === 'function') showNotification(text, kind || 'info'); };

  async function call(path, body) {
    let r;
    try {
      r = await fetchWithAuth(path, body === undefined ? undefined : { method: 'POST', body: JSON.stringify(body) });
    } catch (e) {
      if (e && e.status === 401) throw e;
      throw Object.assign(new Error('No connection. Try again.'), { code: 'NETWORK' });
    }
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(data.message || (data.error && data.error.message) || 'Something went wrong. Try again.'), { code: data.code || '' });
    return data;
  }
  const keyOf = (link) => window.FMVault.bankFeedKey(link);

  async function load() {
    const [status, vault] = await Promise.all([call('/api/plaid/status'), call('/api/bank-feed')]);
    state.status = status;
    state.feeds = vault.feeds;
    return state;
  }

  // ---------------------------------------------------------------- sync
  // Every page of the answer first, then one write with the new cursor: a cut connection in the middle
  // leaves the vault as it was and the next update reads the same again.
  async function readAll(link, secret, from) {
    for (let round = 0; ; round += 1) {
      const all = { added: [], modified: [], removed: [], accounts: [], cursor: from, ready: true, complete: true };
      try {
        for (let page = 0; page < 60; page += 1) {
          const p = await call('/api/plaid/sync', { link, secret, cursor: all.cursor });
          for (const k of ['added', 'modified', 'removed']) all[k].push(...p[k]);
          if (p.accounts.length) all.accounts = p.accounts;
          all.cursor = p.cursor || all.cursor;
          all.ready = p.ready;
          all.complete = p.complete;
          if (!p.hasMore) return all;
        }
        return all; // the rest comes with the next update: the cursor stands where we stopped
      } catch (e) {
        if (e.code !== 'PLAID_RESTART' || round >= 2) throw e;
      }
    }
  }

  async function syncFeed(link) {
    if (state.busy.has(link)) return null;
    state.busy.add(link);
    try {
      const secret = await keyOf(link);
      for (let i = 0; i < 2; i += 1) {
        const feed = (await call('/api/bank-feed')).feeds.find((f) => f.link === link);
        if (!feed) return null;
        const all = await readAll(link, secret, feed.cursor);
        if (!all.ready) return { ready: false, complete: false, inserted: 0, matched: 0, updated: 0, removed: 0 };
        const { ready, complete, ...body } = all;
        const res = await call('/api/bank-feed/apply', { link, from: feed.cursor, ...body });
        if (!res.stale) return { ...res, ready, complete };
      }
      return null; // another tab is doing the same
    } finally { state.busy.delete(link); }
  }

  async function afterWrite(res) {
    if (typeof fetchAccounts === 'function') await fetchAccounts().catch(() => {});
    if (res && (res.inserted || res.matched) && typeof bankExampleOut === 'function') await bankExampleOut('own_bank');
  }
  const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
  function summary(name, r) {
    if (!r.ready) return `${name}: the bank is still preparing the operations. Press “Update” in a few minutes.`;
    const bits = [];
    if (r.inserted) bits.push(`${plural(r.inserted, 'new transaction')}`);
    if (r.matched) bits.push(`${r.matched} you already had`);
    if (r.updated) bits.push(`${r.updated} changed by the bank`);
    if (r.removed) bits.push(`${r.removed} removed by the bank`);
    return `${name}: ${bits.length ? bits.join(', ') : 'nothing new'}.${r.complete ? '' : ' Older history is still on its way.'}`;
  }

  // On opening the app: banks not updated for 6 hours, quietly.
  async function background() {
    if (state.auto) return;
    state.auto = true;
    try {
      await load();
      let any = null;
      for (const f of state.feeds) {
        const item = state.status.items.find((i) => i.link === f.link);
        if (!item || item.state !== 'active' || (f.lastSyncAt && Date.now() - Date.parse(f.lastSyncAt) < AUTO_EVERY_MS)) continue;
        try {
          const r = await syncFeed(f.link);
          if (r && (r.inserted || r.updated || r.removed)) { any = r; say(summary(f.name, r), 'success'); }
        } catch (e) { if (e.code === 'PLAID_LOGIN_REQUIRED') say(`${f.name} asks you to sign in again: open Banks.`, 'warning'); }
      }
      if (any) { await afterWrite(any); refresh(); }
    } catch (_) { /* the Banks page shows the state */ }
  }

  // ---------------------------------------------------------------- connect
  function consent() {
    const left = state.status.left;
    const m = bankModal('bank-feed-consent', 'Connect a bank through Plaid', `
      <div class="bank-feed-consent">
        <p>You sign in to your bank in the window of Plaid, the service that reads accounts from banks. Finman does not see your bank password.</p>
        <ul>
          <li><strong>Plaid</strong> gets your accounts, balances and up to 24 months of transactions from the bank and keeps them under <a href="https://plaid.com/legal/#end-user-privacy-policy" target="_blank" rel="noopener noreferrer">its own privacy policy</a>.</li>
          <li><strong>The Finman server</strong> passes these rows from Plaid to this browser each time you update. It can read them at that moment. It does not store or log them.</li>
          <li><strong>Your encrypted vault</strong> is the only place in Finman where they are kept. The key to the bank connection lies on the server locked with your vault: it works only while you have Finman open.</li>
          <li>Finman asks for accounts and transactions only. It cannot pay or move money.</li>
          <li>Disconnect any time: Finman closes the access at Plaid and erases the key. Imported transactions stay with you.</li>
        </ul>
        <p class="form-hint">Connections left: ${Number(left)} of ${Number(state.status.limit)}. A connection is spent for good, disconnecting does not give it back.${state.status.env === 'sandbox' ? ' <strong>Plaid test mode: test banks only.</strong>' : ''}</p>
        <div class="form-actions">
          <button type="button" class="btn btn-outline" id="bank-feed-cancel">Cancel</button>
          <button type="button" class="btn btn-primary" id="bank-feed-go">Agree and open Plaid</button>
        </div>
      </div>`);
    document.getElementById('bank-feed-cancel').addEventListener('click', m.close);
    const go = document.getElementById('bank-feed-go');
    go.addEventListener('click', async () => {
      go.disabled = true;
      go.textContent = 'Opening Plaid…';
      if (!(await openPlaid('new'))) { go.disabled = false; go.textContent = 'Agree and open Plaid'; }
    });
  }

  async function openPlaid(mode, link) {
    try {
      const r = await call('/api/plaid/link-token', mode === 'update' ? { link, secret: await keyOf(link) } : {});
      const name = mode === 'update' ? (state.feeds.find((f) => f.link === link) || {}).name || '' : '';
      sessionStorage.setItem(START, JSON.stringify({ mode, link: r.link, linkToken: r.linkToken, name, secret: mode === 'new' ? await keyOf(r.link) : undefined, at: Date.now() }));
      await window.FMVault.syncNow().catch(() => {}); // leaving the page: nothing unsaved stays behind
      location.assign('/bank-link');
      return true;
    } catch (e) { say(e.message, 'error'); return false; }
  }

  // Back from /bank-link.
  async function resume() {
    let done = null;
    try { done = JSON.parse(sessionStorage.getItem(DONE) || 'null'); sessionStorage.removeItem(DONE); } catch (_) { /* storage blocked */ }
    if (!done) return false;
    if (done.error) { say(done.error, 'warning'); return true; }
    if (!done.link) return true;
    if (done.mode === 'update') { await update(done.link); return true; }
    await choose(done.link, done.name);
    return true;
  }

  // ---------------------------------------------------------------- accounts
  async function choose(link, name) {
    let bank;
    try { bank = (await call('/api/plaid/accounts', { link, secret: await keyOf(link) })).accounts; } catch (e) { return failed(link, e); }
    if (!state.status) await load().catch(() => {});
    const feed = state.feeds.find((f) => f.link === link);
    const bankName = name || (feed && feed.name) || 'Bank';
    const own = bankImportTargets();
    const taken = new Set(state.feeds.filter((f) => f.link !== link).flatMap((f) => f.accounts.map((a) => a.accountId)).filter((x) => x != null).map(String));
    const guessed = new Set();
    const rows = bank.map((a, i) => {
      const before = feed && feed.accounts.find((x) => x.ext === a.ext);
      const fits = own.filter((o) => (!a.currency || o.currency === a.currency) && !taken.has(String(o.id)));
      let pick = 'new';
      if (before) pick = before.accountId != null ? String(before.accountId) : 'skip';
      else {
        const same = a.mask && fits.find((o) => String(o.account_number || '').replace(/\D/g, '').endsWith(a.mask) && !guessed.has(o.id));
        if (same) { guessed.add(same.id); pick = String(same.id); }
      }
      const opt = (v, text) => `<option value="${bankEsc(v)}"${v === pick ? ' selected' : ''}>${bankEsc(text)}</option>`;
      return `<div class="bank-feed-account">
          <label for="bank-feed-acc-${i}"><strong>${bankEsc(a.name || 'Account')}${a.mask ? ` <span class="bank-feed-mask">····${bankEsc(a.mask)}</span>` : ''}</strong>
            <span>${bankEsc(a.subtype || a.type || '')}${a.balance == null ? '' : ` · ${bankMoney(a.type === 'credit' || a.type === 'loan' ? -a.balance : a.balance, a.currency).replace(/^\+/, '')}`}</span></label>
          <select id="bank-feed-acc-${i}" class="form-control" data-i="${i}">${opt('new', 'New account in Finman')}${fits.map((o) => opt(String(o.id), `Into: ${o.name}`)).join('')}${opt('skip', 'Do not import')}</select>
        </div>`;
    });
    const m = bankModal('bank-feed-accounts', `${bankEsc(bankName)}: where to keep the accounts`, `
      <form id="bank-feed-accounts-form">
        <p>Choose “Into” if you already keep this account in Finman. Transactions you imported from a statement are recognised and not added twice. The balance will be the one the bank shows.</p>
        ${rows.join('')}
        <p class="form-hint bank-feed-progress" id="bank-feed-progress" role="status"></p>
        <div class="form-actions">
          <button type="button" class="btn btn-outline" id="bank-feed-later">Later</button>
          <button type="submit" class="btn btn-primary" id="bank-feed-save">Import transactions</button>
        </div>
      </form>`, { sticky: true });
    document.getElementById('bank-feed-later').addEventListener('click', () => { m.close(); refresh(); });
    document.getElementById('bank-feed-accounts-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const save = document.getElementById('bank-feed-save');
      const progress = document.getElementById('bank-feed-progress');
      const accounts = bank.map((a, i) => {
        const v = document.getElementById(`bank-feed-acc-${i}`).value;
        return { ...a, ...(v === 'new' ? { create: true } : v === 'skip' ? {} : { accountId: Number(v) }) };
      });
      save.disabled = true;
      try {
        await call('/api/bank-feed/setup', { link, name: bankName, accounts });
        // New accounts exist now: another press must not create them again.
        m.body.querySelectorAll('select').forEach((s) => { s.disabled = true; });
        progress.textContent = 'Reading transactions from the bank…';
        let r = null;
        // Right after a connection Plaid needs from seconds to a minute.
        for (let i = 0; i < 10; i += 1) {
          const step = await syncFeed(link);
          if (step) {
            r = r && r.ready ? { ...step, inserted: r.inserted + step.inserted, matched: r.matched + step.matched } : step;
            if (step.ready) progress.textContent = `${plural(r.inserted, 'transaction')} imported…`;
            if (step.ready && step.complete) break;
          }
          await wait(5000);
        }
        await afterWrite(r);
        m.close();
        if (r) say(summary(bankName, r), r.ready ? 'success' : 'info');
        refresh();
      } catch (err) {
        m.close();
        failed(link, err);
      }
    });
    return undefined;
  }

  // ---------------------------------------------------------------- actions
  function failed(link, e) {
    if (e.code === 'PLAID_LOGIN_REQUIRED') say('The bank asks you to sign in again. Press “Sign in to the bank”.', 'warning');
    else say(e.message, 'error');
    refresh();
  }
  async function update(link) {
    const feed = state.feeds.find((f) => f.link === link) || (await load()).feeds.find((f) => f.link === link);
    if (!feed) return choose(link);
    try {
      const r = await syncFeed(link);
      if (r) { await afterWrite(r); say(summary(feed.name, r), r.ready ? 'success' : 'info'); }
      refresh();
    } catch (e) { failed(link, e); }
    return undefined;
  }
  async function disconnect(link) {
    const feed = state.feeds.find((f) => f.link === link);
    const name = feed ? feed.name : 'this bank';
    const item = state.status.items.find((i) => i.link === link);
    if (!window.confirm(`Disconnect ${name}? Imported transactions stay. The connection cannot be used again${item ? ' and its place is not given back' : ''}.`)) return;
    try {
      let closed = true;
      if (item) {
        const body = { link, secret: await keyOf(link) };
        try { await call('/api/plaid/disconnect', body); } catch (e) {
          if (e.code !== 'PLAID_KEY') throw e;
          if (!window.confirm('This connection was made with an earlier vault, so Finman cannot close it at Plaid. Erase it here? After that turn the access off yourself at my.plaid.com.')) return;
          closed = (await call('/api/plaid/disconnect', { ...body, forget: true })).closedAtPlaid;
        }
      }
      if (feed) await call('/api/bank-feed/remove', { link });
      say(closed ? `${feed ? feed.name : 'Bank'} disconnected` : 'Erased in Finman. Turn the access off at my.plaid.com.', closed ? 'success' : 'warning');
    } catch (e) { say(e.message, 'error'); }
    refresh();
  }

  // For account deletion (app.js): the server closes every connection after it has checked the password.
  async function keys() {
    const s = await call('/api/plaid/status');
    return Promise.all(s.items.map(async (i) => ({ link: i.link, secret: await keyOf(i.link) })));
  }

  // ---------------------------------------------------------------- Banks page
  const when = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }); };
  function card(link) {
    const feed = state.feeds.find((f) => f.link === link);
    const item = state.status.items.find((i) => i.link === link);
    const kept = feed ? feed.accounts.filter((a) => a.accountId != null) : [];
    let dot = 'active'; let line = 'Active'; let main = ['update', 'fa-sync', 'Update'];
    if (!item || item.state === 'gone') { dot = 'inactive'; line = 'Access is closed at the bank'; main = null; }
    else if (item.state === 'login') { dot = 'inactive'; line = 'The bank asks you to sign in again'; main = ['login', 'fa-right-to-bracket', 'Sign in to the bank']; }
    else if (!feed) { line = 'Connected, choose the accounts'; main = ['accounts', 'fa-list-check', 'Choose accounts']; }
    const btn = (a, icon, text, cls) => `<button type="button" class="btn btn-sm ${cls}" data-feed-action="${a}" data-link="${bankEsc(link)}"><i class="fas ${icon}"></i> ${text}</button>`;
    return `<div class="bank-connection-card card">
        <div class="bank-connection-header">
          <div class="bank-connection-icon" aria-hidden="true"><i class="fas fa-university"></i></div>
          <div class="bank-connection-details">
            <h3 class="bank-connection-name">${bankEsc(feed ? feed.name : 'New bank')}</h3>
            <p class="bank-connection-status"><span class="status-indicator ${dot}"></span> ${line}</p>
          </div>
        </div>
        <div class="bank-connection-info">
          <p class="bank-connection-date">${feed && feed.lastSyncAt ? `Updated ${bankEsc(when(feed.lastSyncAt))}` : 'Not updated yet'}</p>
          <p class="bank-connection-accounts">${kept.length ? bankEsc(kept.map((a) => a.accountName).join(', ')) : 'No accounts chosen yet'}</p>
        </div>
        <div class="bank-connection-actions">
          ${main ? btn(main[0], main[1], main[2], 'btn-primary') : ''}
          ${feed && item && item.state === 'active' ? btn('accounts', 'fa-list-check', 'Accounts', 'btn-outline') : ''}
          ${btn('disconnect', 'fa-unlink', item && item.state !== 'gone' ? 'Disconnect' : 'Remove from the list', 'btn-danger')}
        </div>
      </div>`;
  }

  async function renderInto(root) {
    const first = root.querySelector('.bank-section');
    if (!first || root.querySelector('#bank-feed-section')) return;
    first.insertAdjacentHTML('beforebegin', '<section class="bank-section" id="bank-feed-section"><h2 class="bank-section-title">Bank feed</h2><div id="bank-feed-body"><p class="bank-footnote">Loading…</p></div></section>');
    const body = root.querySelector('#bank-feed-body');
    try { await load(); } catch (e) {
      body.innerHTML = `<p class="bank-footnote">${bankEsc(e.message)}</p><button type="button" class="btn btn-sm btn-outline" id="bank-feed-retry">Try again</button>`;
      body.querySelector('#bank-feed-retry').addEventListener('click', refresh);
      return;
    }
    const links = [...new Set([...state.feeds.map((f) => f.link), ...state.status.items.map((i) => i.link)])];
    const left = state.status.left;
    body.innerHTML = `
      ${links.length ? `<div class="card-grid">${links.map(card).join('')}</div>` : ''}
      <div class="bank-feed-new">
        <p>Accounts and transactions straight from banks in Canada and the USA, through Plaid. By invitation: ${left ? `${left} of ${state.status.limit} connections left` : `all ${state.status.limit} connections are used`}.</p>
        ${native ? '<p class="bank-footnote">To connect a bank, open app.finman.money in a browser. Updates work here too.</p>'
    : left ? `<button type="button" class="btn ${links.length ? 'btn-outline' : 'btn-primary'}" id="bank-feed-connect"><i class="fas fa-plug"></i> Connect a bank</button>` : ''}
      </div>`;
    const connect = body.querySelector('#bank-feed-connect');
    if (connect) connect.addEventListener('click', consent);
    body.querySelectorAll('[data-feed-action]').forEach((b) => b.addEventListener('click', async () => {
      const { feedAction: action, link } = b.dataset;
      b.disabled = true;
      if (action === 'update') await update(link);
      else if (action === 'login') await openPlaid('update', link);
      else if (action === 'accounts') await choose(link);
      else await disconnect(link);
      b.disabled = false;
    }));
  }
  function refresh() { if (typeof bankRefreshCurrentPage === 'function') bankRefreshCurrentPage(); }

  window.FMBankFeed = { renderInto, resume, background, keys, pendingReturn: () => { try { return !!sessionStorage.getItem(DONE); } catch (_) { return false; } } };
})();
