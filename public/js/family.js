// ==================== FAMILY ====================
// Up to five people, each with their own Finman (22.12). Everyone chooses which accounts to share;
// the family sees them together, keeps shared budgets and settles shared costs.
//
// The server (/api/family-space) keeps membership and ciphertext. The family key is made here,
// travels in the invite link's #fragment (public/js/family-invite.js) and is stored wrapped with
// each person's vault key, so all their devices open it. Sums: public/js/lib/family-core.js.
// The older /api/family lived inside one person's vault, where nobody else could join it.
// Requires: lib/ui.js, app.js, vault/crypto.js, vault/vault.js, lib/family-core.js.

(function () {
  'use strict';

  const F = () => window.FMFamilyCore;
  const C = () => window.FMCrypto;
  const esc = (v) => UI.esc(v == null ? '' : String(v));
  const money = (c, cur) => esc(UI.money(c / 100, cur));
  const API = '/api/family-space';
  const S = { key: null, space: null, me: null, members: [], invites: [], docs: [], former: [] };

  class ApiError extends Error {}
  async function api(path, method, body) {
    const r = await fetchWithAuth(API + path, method ? { method, body: body === undefined ? undefined : JSON.stringify(body) } : undefined);
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new ApiError(j.message || t('family.failed')); e.code = j.code; throw e; }
    return j;
  }
  const say = (msg, kind) => showNotification(msg, kind || 'success');
  const fail = (e) => { console.error('family:', e && e.message); say((e && e.message) || t('family.failed'), 'error'); };
  const urlB64 = (bytes) => C().b64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const unUrlB64 = (s) => C().unb64(String(s).replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
  const track = (event) => { try { window.FMTrack.act(event); } catch (_) { /* journal only */ } };
  const newId = () => C().hex(C().randomBytes(8));
  const encrypted = () => { try { return window.FMVault.status().mode === 'vault'; } catch (_) { return false; } };

  // ---------------------------------------------------------------- data
  async function load() {
    const s = await api('');
    if (!s.space) { Object.assign(S, { key: null, space: null, members: [], invites: [], docs: [], former: [] }); return false; }
    // The owner changed the key after somebody left: mine came sealed to my own key pair.
    let key;
    if (s.key_box) {
      key = await C().openFamilyKey(await window.FMVault.unwrapFamilyKey(s.dh_key, 'family-dh'), s.key_box, C().boxAad(s.space.id, s.me, s.space.key_epoch));
      await api('/key', 'PUT', { epoch: s.space.key_epoch, wrapped_key: await window.FMVault.wrapFamilyKey(key) });
    } else key = await window.FMVault.unwrapFamilyKey(s.wrapped_key);
    Object.assign(S, { key, space: s.space, me: s.me, members: s.members, invites: s.invites, dh: s.dh_key });
    await loadDocs();
    try { await publishPair(); await newKeyIfDue(); } catch (e) { console.warn('family: key', e.message); }
    return true;
  }
  // My public key lies inside my encrypted document: the family sees it, the server does not.
  async function publishPair() {
    if (mine().sealed && !mine().doc) return;
    if (!S.dh) {
      const w = await window.FMVault.wrapFamilyKey(await C().newFamilyPair(), 'family-dh');
      try { await api('/key', 'PUT', { dh_key: w }); S.dh = w; } catch (e) { if (e.code !== 'KEY_EXISTS') throw e; S.dh = (await api('')).dh_key; }
    }
    const pub = await C().familyPub(await window.FMVault.unwrapFamilyKey(S.dh, 'family-dh'));
    await change((doc) => { if (doc.pub === pub) return false; doc.pub = pub; });
  }
  // Somebody left: the owner's browser makes a new family key, seals every document with it and
  // hands it to each member. Waits while a member has not opened Finman since key pairs appeared,
  // and while an invite is open (it carries the present key).
  const keyWaits = () => S.space.key_stale && S.space.is_owner;
  async function newKeyIfDue() {
    if (!keyWaits() || S.invites.length) return;
    await loadDocs();
    const others = S.docs.filter((d) => d.user_id !== S.me);
    if (!keyWaits() || S.docs.some((d) => d.sealed && !d.doc) || S.formerLost || others.some((d) => !d.doc || !d.doc.pub)) return;
    const key = C().randomBytes(32); const epoch = S.space.key_epoch; const id = S.space.id;
    const seal = async (d) => (d.doc ? C().b64(await C().sealFamilyDoc(key, d.doc, id, d.user_id)) : null);
    const body = { epoch, wrapped_key: await window.FMVault.wrapFamilyKey(key), members: [], former: [] };
    for (const d of S.docs) body.members.push({ user_id: d.user_id, version: d.version, doc: await seal(d), key_box: d.user_id === S.me ? undefined : await C().sealFamilyKey(d.doc.pub, key, C().boxAad(id, d.user_id, epoch + 1)) });
    for (const d of S.former) body.former.push({ user_id: d.user_id, doc: await seal(d) });
    const s = await api('/rotate', 'POST', body);
    Object.assign(S, { key, space: s.space, members: s.members, invites: s.invites });
    await loadDocs();
  }
  async function loadDocs() {
    const r = await api('/docs');
    if (r.epoch !== S.space.key_epoch) { await load(); return; } // the key changed while this page was open
    S.docs = await Promise.all(r.docs.map(async (d) => {
      let doc = null;
      if (d.doc) { try { doc = await C().openFamilyDoc(S.key, C().unb64(d.doc), S.space.id, d.user_id); } catch (e) { console.error('family: a document did not open', e.message); } }
      return { user_id: d.user_id, version: d.version, updated_at: d.updated_at, sealed: !!d.doc, doc };
    }));
    S.former = (await Promise.all((r.former || []).map(async (d) => {
      try { return { user_id: d.user_id, doc: await C().openFamilyDoc(S.key, C().unb64(d.doc), S.space.id, d.user_id) }; } catch (e) { console.error('family: a former document did not open', e.message); return null; }
    }))).filter(Boolean);
    S.formerLost = S.former.length !== (r.former || []).length;
  }
  // Shared costs of everybody, those who left included. Somebody who came back has both.
  const books = () => S.docs.concat(S.former);
  const isMember = (id) => S.members.some((m) => m.user_id === Number(id));
  // The shared costs of a person who leaves, sealed for those who stay.
  async function ledgerOf(id) {
    await loadDocs();
    const d = S.docs.find((x) => x.user_id === id);
    if (d && d.sealed && !d.doc) throw new Error(t('family.failed'));
    return { epoch: S.space.key_epoch, ledger: C().b64(await C().sealFamilyDoc(S.key, F().ledger(S.former.concat(S.docs), id), S.space.id, id)) };
  }
  const mine = () => S.docs.find((d) => d.user_id === S.me) || { version: 0, doc: null };
  const blank = () => ({ v: 1, name: '', accounts: [], tx: [], budgets: [], expenses: [], settlements: [] });

  // Change my own document; another device of mine may have saved first: take its version, repeat.
  async function change(edit) {
    for (let i = 0; ; i += 1) {
      const cur = mine();
      if (cur.sealed && !cur.doc) throw new Error(t('family.failed'));
      const doc = Object.assign(blank(), JSON.parse(JSON.stringify(cur.doc || {})));
      if (edit(doc) === false) return false;
      try {
        await api('/doc', 'PUT', { epoch: S.space.key_epoch, version: cur.version, doc: C().b64(await C().sealFamilyDoc(S.key, doc, S.space.id, S.me)) });
        await loadDocs();
        return true;
      } catch (e) {
        if (!['VERSION_CONFLICT', 'KEY_CHANGED'].includes(e.code) || i >= 3) throw e;
        await loadDocs();
      }
    }
  }

  async function ownAccounts() {
    const j = await fetchWithAuth('/api/accounts').then((r) => r.json());
    const all = Array.isArray(j) ? j : j.all || [];
    return all.filter((a) => !a.is_demo && a.is_active !== 0 && a.is_active !== false);
  }
  // Two calendar months are enough for the month's budgets and the recent list.
  async function ownRows(ids) {
    const d = new Date(); const from = UI.ymd(new Date(d.getFullYear(), d.getMonth() - 1, 1));
    const out = [];
    for (const id of ids) {
      for (let page = 1; page <= 4; page += 1) {
        const j = await fetchWithAuth(`/api/transactions?accountId=${encodeURIComponent(id)}&startDate=${from}&limit=500&page=${page}`).then((r) => r.json());
        const rows = Array.isArray(j) ? j : j.transactions || j.data || [];
        out.push(...rows);
        if (rows.length < 500) break;
      }
    }
    return out;
  }
  // Brings the shared copy up to date with my accounts. Writes only when something changed.
  async function refreshMine(chosen) {
    const ids = chosen || ((mine().doc || {}).accounts || []).map((a) => a.id);
    if (!chosen && !ids.length) return false;
    const next = F().shareOf(await ownAccounts(), await ownRows(ids), ids);
    return change((doc) => {
      if (JSON.stringify([doc.accounts, doc.tx]) === JSON.stringify([next.accounts, next.tx])) return false;
      doc.accounts = next.accounts; doc.tx = next.tx;
      return true;
    });
  }

  // ---------------------------------------------------------------- page
  const nameOf = (id) => {
    const d = S.docs.find((x) => x.user_id === Number(id));
    if (!d) {
      const gone = S.former.find((x) => x.user_id === Number(id));
      return gone && gone.doc.name ? t('family.leftName', { name: gone.doc.name }) : t('family.former');
    }
    return (d.doc && d.doc.name) || t('family.newMember');
  };
  const who = (id) => (Number(id) === S.me ? t('family.you') : esc(nameOf(id)));
  const btn = (action, label, o = {}) => `<button type="button" class="btn ${o.cls || 'btn-outline'}" data-action="${action}"${o.id != null ? ` data-id="${esc(o.id)}"` : ''}${o.aria ? ` aria-label="${esc(o.aria)}"` : ''}>${o.icon ? `<i class="fas ${o.icon}" aria-hidden="true"></i> ` : ''}${label}</button>`;
  const card = (title, body, action) => `<section class="card fam-card"><div class="fam-card-head"><h2>${title}</h2>${action || ''}</div>${body}</section>`;

  async function renderFamilyPage() {
    const main = document.getElementById('main-content');
    if (!main) return;
    main.innerHTML = '<div class="loading"><div class="spinner"></div></div>';
    if (!encrypted()) { main.innerHTML = page(`<div class="alert alert-info">${t('family.needVault')}</div>`); return; }
    try {
      const invite = window.FMFamilyInvite && window.FMFamilyInvite.get();
      const look = invite && api('/invites/' + invite.id).then((info) => ({ info }), (error) => ({ error }));
      const inFamily = await load();
      if (invite && !inFamily) return renderJoin(main, invite, await look);
      if (invite) {
        window.FMFamilyInvite.clear();
        say(t('family.alreadyIn'), 'info');
      }
      if (!inFamily) { main.innerHTML = page(startHtml()); return; }
      paint();
      refreshMine().then((changed) => { if (changed) paint(); }).catch((e) => console.warn('family: refresh', e.message));
    } catch (e) {
      console.error('family:', e);
      main.innerHTML = page(`<div class="alert alert-error">${t('family.loadError')}</div>${btn('family:reload', t('family.retry'))}`);
    }
  }
  const page = (body, action) => `<div class="fam-page"><div class="page-header"><h1>${t('family.title')}</h1>${action || ''}</div>${body}</div>`;

  function startHtml() {
    return `<div class="card fam-start">
      <h2>${t('family.start.title')}</h2>
      <p>${t('family.start.body')}</p>
      <ol class="fam-steps"><li>${t('family.start.s1')}</li><li>${t('family.start.s2')}</li><li>${t('family.start.s3')}</li></ol>
      ${btn('family:create', t('family.create'), { cls: 'btn-primary', icon: 'fa-plus' })}
      <p class="form-hint">${t('family.start.invited')}</p>
      <p class="form-hint"><i class="fas fa-lock" aria-hidden="true"></i> ${t('family.private')}</p>
    </div>`;
  }

  function paint() {
    const main = document.getElementById('main-content');
    if (!main || (typeof appState !== 'undefined' && appState.currentPage && appState.currentPage !== 'family')) return;
    const month = UI.todayYMD().slice(0, 7);
    const canInvite = S.space.is_owner && S.members.length < S.space.max_members;
    const people = S.members.map((m) => {
      const d = S.docs.find((x) => x.user_id === m.user_id) || {};
      const n = ((d.doc && d.doc.accounts) || []).length;
      return `<li class="fam-row"><span class="fam-ava" aria-hidden="true">${esc((nameOf(m.user_id)[0] || '?').toUpperCase())}</span>
        <span class="fam-main"><b>${esc(nameOf(m.user_id))}${m.user_id === S.me ? ` <span class="fam-you">${t('family.you')}</span>` : ''}</b>
        <span class="fam-sub">${n ? t('family.shares', { n }) : t('family.sharesNothing')}</span></span>
        ${S.space.is_owner && m.user_id !== S.me ? btn('family:remove', t('family.remove'), { cls: 'btn-sm btn-outline', id: m.user_id, aria: `${t('family.remove')} ${nameOf(m.user_id)}` }) : ''}</li>`;
    }).join('');
    const invites = S.invites.map((i) => `<li class="fam-row"><span class="fam-main"><b>${t('family.openInvite')}</b><span class="fam-sub">${t('family.until', { date: esc(String(i.expires_at).slice(0, 10)) })}</span></span>${btn('family:cancel-invite', t('family.cancelInvite'), { cls: 'btn-sm btn-outline', id: i.id })}</li>`).join('');

    const mineShared = ((mine().doc || {}).accounts || []).length > 0;
    const accounts = S.docs.flatMap((d) => ((d.doc && d.doc.accounts) || []).map((a) => `<li class="fam-row"><span class="fam-main"><b>${esc(a.name)}</b><span class="fam-sub">${who(d.user_id)}</span></span><span class="fam-num">${money(a.cents, a.currency)}</span></li>`)).join('');
    const totals = Object.entries(F().totals(S.docs)).map(([c, v]) => money(v, c)).join(' · ');

    const budgets = F().budgets(S.docs, month).map((b) => {
      const pct = b.cents > 0 ? Math.min(100, Math.round((b.spent / b.cents) * 100)) : 100;
      const over = b.spent > b.cents;
      return `<li class="fam-budget"><div class="fam-row"><span class="fam-main"><b>${esc(b.category)}</b><span class="fam-sub">${over ? t('family.over', { sum: money(b.spent - b.cents, b.currency) }) : t('family.leftOf', { left: money(b.cents - b.spent, b.currency), total: money(b.cents, b.currency) })}</span></span>
        ${b.by === S.me ? btn('family:budget-del', t('family.delete'), { cls: 'btn-sm btn-outline', id: b.id, aria: `${t('family.delete')} ${b.category}` }) : ''}</div>
        <div class="fam-bar${over ? ' is-over' : ''}" role="img" aria-label="${pct}%"><span style="width:${pct}%"></span></div></li>`;
    }).join('');

    const known = [...new Set(books().map((d) => d.user_id))];
    // The one who owes confirms. If they have left, the one who got the money does.
    const settle = (x) => {
      const got = x.to === S.me && !isMember(x.from);
      if (x.from !== S.me && !got) return '';
      return `<button type="button" class="btn btn-sm btn-primary" data-action="family:settle" data-to="${got ? x.from : x.to}" data-cents="${got ? -x.cents : x.cents}" data-currency="${esc(x.currency)}">${t(got ? 'family.gotBack' : 'family.settle')}</button>`;
    };
    const owes = F().transfers(books(), known).filter((x) => isMember(x.from) || isMember(x.to)).map((x) => `<li class="fam-row"><span class="fam-main"><b>${t(x.from === S.me ? 'family.youOwe' : x.to === S.me ? 'family.owesYou' : 'family.owes', { from: esc(nameOf(x.from)), to: esc(nameOf(x.to)) })}</b></span>
      <span class="fam-num">${money(x.cents, x.currency)}</span>${settle(x)}</li>`).join('');
    const costs = books().flatMap((d) => [
      ...((d.doc && d.doc.expenses) || []).map((e) => ({ at: e.date, id: e.id, by: d.user_id, own: d.user_id === S.me && 'version' in d, kind: 'expense', html: `<b>${esc(e.description)}</b><span class="fam-sub">${esc(e.date)} · ${t('family.paidBy', { name: who(d.user_id) })} · ${t('family.splitN', { n: (e.split || []).length })}</span>`, cents: e.cents, currency: e.currency })),
      ...((d.doc && d.doc.settlements) || []).map((p) => ({ at: p.date, id: p.id, by: d.user_id, own: d.user_id === S.me && 'version' in d, kind: 'settlement', html: `<b>${t('family.paidBack')}</b><span class="fam-sub">${esc(p.date)} · ${p.cents < 0 ? `${who(p.to)} → ${who(d.user_id)}` : `${who(d.user_id)} → ${who(p.to)}`}</span>`, cents: Math.abs(p.cents), currency: p.currency })),
    ]).sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 20)
      .map((x) => `<li class="fam-row"><span class="fam-main">${x.html}</span><span class="fam-num">${money(x.cents, x.currency)}</span>${x.own ? btn(`family:${x.kind}-del`, t('family.delete'), { cls: 'btn-sm btn-outline', id: x.id }) : ''}</li>`).join('');

    const recent = F().recent(S.docs, 15).map((x) => `<li class="fam-row"><span class="fam-main"><b>${esc(x.description || x.category)}</b><span class="fam-sub">${esc(x.date)} · ${esc(x.category)} · ${who(x.by)}</span></span><span class="fam-num">${money(x.cents, x.currency)}</span></li>`).join('');
    const none = (k) => `<p class="fam-none">${t(k)}</p>`;

    main.innerHTML = page(`
      ${!mineShared ? `<div class="alert alert-info fam-next"><span>${t('family.nextShare')}</span>${btn('family:share', t('family.share'), { cls: 'btn-primary' })}</div>` : S.members.length < 2 && canInvite ? `<div class="alert alert-info fam-next"><span>${t('family.nextInvite')}</span>${btn('family:invite', t('family.invite'), { cls: 'btn-primary' })}</div>` : ''}
      <div class="fam-grid">
        ${card(t('family.members'), `<ul class="fam-list">${people}${invites}</ul>${keyWaits() ? `<p class="form-hint">${t('family.keyWaits')}</p>` : ''}`, canInvite ? btn('family:invite', t('family.invite'), { cls: 'btn-sm btn-primary', icon: 'fa-user-plus' }) : '')}
        ${card(t('family.accounts'), accounts ? `<p class="fam-total">${totals}</p><ul class="fam-list">${accounts}</ul>` : none('family.noAccounts'), btn('family:share', t('family.choose'), { cls: 'btn-sm btn-outline' }))}
        ${card(t('family.budgets'), budgets ? `<ul class="fam-list">${budgets}</ul>` : none('family.noBudgets'), btn('family:budget', t('family.add'), { cls: 'btn-sm btn-outline', icon: 'fa-plus' }))}
        ${card(t('family.costs'), `${owes ? `<ul class="fam-list fam-owes">${owes}</ul>` : costs ? `<p class="fam-even"><i class="fas fa-check" aria-hidden="true"></i> ${t('family.even')}</p>` : none('family.noCosts')}${costs ? `<ul class="fam-list">${costs}</ul>` : ''}`, S.members.length > 1 ? btn('family:expense', t('family.addCost'), { cls: 'btn-sm btn-outline', icon: 'fa-plus' }) : '')}
        ${card(t('family.recent'), recent ? `<ul class="fam-list">${recent}</ul>` : none('family.noRecent'))}
      </div>
      <p class="form-hint"><i class="fas fa-lock" aria-hidden="true"></i> ${t('family.private')}</p>
      ${btn('family:leave', t('family.leave'), { cls: 'btn-outline fam-leave' })}`);
  }

  // ---------------------------------------------------------------- forms
  const field = (id, label, input) => `<div class="form-group"><label class="form-label" for="${id}">${label}</label>${input}</div>`;
  const foot = (label) => `<div class="form-actions"><button type="button" class="btn btn-outline" data-action="ui:close">${t('btn.cancel')}</button><button type="submit" class="btn btn-primary">${label}</button></div>`;
  const modal = (id, title, body) => { const old = document.getElementById(id); if (old) UI.closeModal(id); return UI.modal({ id, title, body }); };
  const myName = () => (appState.user && appState.user.full_name) || '';
  const nameField = () => field('fam-name', t('family.yourName'), `<input class="form-control" id="fam-name" name="name" maxlength="40" autocomplete="given-name" value="${esc(myName())}" required>`);
  // Runs the action of a form; the error stays on screen and the form stays open.
  const KEEP = {}; // the form stays open, it already says why
  const saver = (id, fn) => async (form) => {
    try { if (await fn(Object.fromEntries(new FormData(form)), form) !== KEEP && id) UI.closeModal(id); } catch (e) { fail(e); }
  };
  const currencies = () => {
    const set = new Set(S.docs.flatMap((d) => ((d.doc && d.doc.accounts) || []).map((a) => a.currency)));
    set.add(UI.baseCurrency() || 'CAD');
    return [...set].map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
  };
  const sumOf = (v) => {
    const c = F().cents(String(v || '').replace(/\s/g, '').replace(',', '.'));
    if (!(c > 0) || c > 1e11) throw new Error(t('family.badSum'));
    return c;
  };

  function showCreate() {
    if (!encrypted()) return;
    modal('fam-create', t('family.create'), `<form data-submit="family:create-save"><p>${t('family.nameWhy')}</p>${nameField()}${foot(t('family.create'))}</form>`);
  }
  const saveCreate = saver('fam-create', async (v) => {
    const name = String(v.name || '').trim();
    if (!name) throw new Error(t('family.enterName'));
    const key = C().randomBytes(32);
    await api('', 'POST', { wrapped_key: await window.FMVault.wrapFamilyKey(key) });
    await load();
    await change((doc) => { doc.name = name; });
    paint();
  });

  function renderJoin(main, invite, { info, error }) {
    if (error) {
      window.FMFamilyInvite.clear();
      main.innerHTML = page(`<div class="alert alert-warning">${esc(error.message)}</div>${startHtml()}`);
      return;
    }
    S.join = { invite, info };
    main.innerHTML = page(`<div class="card fam-start"><h2>${t('family.join.title')}</h2><p>${t('family.join.body')}</p>
      <form data-submit="family:join-save">${nameField()}<div class="form-actions"><button type="button" class="btn btn-outline" data-action="family:join-no">${t('family.join.no')}</button><button type="submit" class="btn btn-primary">${t('family.join.yes')}</button></div></form>
      <p class="form-hint"><i class="fas fa-lock" aria-hidden="true"></i> ${t('family.private')}</p></div>`);
  }
  const saveJoin = saver(null, async (v) => {
    const name = String(v.name || '').trim();
    if (!name) throw new Error(t('family.enterName'));
    const { invite, info } = S.join;
    let key;
    try { key = await C().unwrap(await C().kekFromInvite(unUrlB64(invite.k)), info.wrapped_key, C().inviteAad(invite.id)); } catch (_) { throw new Error(t('family.badLink')); }
    await api('/join', 'POST', { invite: invite.id, wrapped_key: await window.FMVault.wrapFamilyKey(key) });
    window.FMFamilyInvite.clear();
    await load();
    await change((doc) => { doc.name = name; });
    paint();
    say(t('family.joined'));
  });

  async function showShare() {
    const accounts = await ownAccounts();
    const on = new Set(((mine().doc || {}).accounts || []).map((a) => a.id));
    modal('fam-share', t('family.share'), accounts.length
      ? `<form data-submit="family:share-save"><p>${t('family.shareWhy')}</p><div class="fam-checks">${accounts.map((a) => `<label class="fam-check"><input type="checkbox" name="acc" value="${esc(a.id)}"${on.has(a.id) ? ' checked' : ''}><span>${esc(a.name)}</span><span class="fam-num">${esc(UI.money(a.balance, a.currency))}</span></label>`).join('')}</div>${foot(t('family.save'))}</form>`
      : `<p>${t('family.noOwnAccounts')}</p><div class="form-actions">${btn('family:import', t('family.importFirst'), { cls: 'btn-primary' })}</div>`);
  }
  const saveShare = saver('fam-share', async (_, form) => {
    const ids = [...form.querySelectorAll('input[name=acc]:checked')].map((i) => Number(i.value));
    await refreshMine(ids);
    if (ids.length) track('family_shared');
    paint();
    say(t('family.saved'));
  });

  async function makeInvite() {
    try {
      await loadDocs(); // the present key, if it was changed on another device
      const id = C().hex(C().randomBytes(16)); const secret = C().randomBytes(32);
      const r = await api('/invites', 'POST', { id, epoch: S.space.key_epoch, wrapped_key: await C().wrap(await C().kekFromInvite(secret), S.key, C().inviteAad(id)) });
      S.invites.unshift(r);
      const link = `${window.location.origin}/?family=${id}#k=${urlB64(secret)}`;
      paint();
      modal('fam-invite', t('family.invite'), `<p>${t('family.inviteWhy')}</p>
        ${field('fam-link', t('family.link'), `<input class="form-control" id="fam-link" readonly value="${esc(link)}">`)}
        <p class="form-hint">${t('family.linkOnce')}</p>
        <div class="form-actions">${navigator.share ? btn('family:send-link', t('family.send'), { cls: 'btn-outline' }) : ''}${btn('family:copy-link', t('family.copy'), { cls: 'btn-primary', icon: 'fa-copy' })}</div>`);
    } catch (e) { fail(e); }
  }
  async function copyLink() {
    const i = document.getElementById('fam-link');
    try { await navigator.clipboard.writeText(i.value); } catch (_) { i.select(); document.execCommand('copy'); }
    say(t('family.copied'));
  }
  const sendLink = () => navigator.share({ text: t('family.shareText'), url: document.getElementById('fam-link').value }).catch(() => {});

  function showBudget() {
    const cats = [...new Set(S.docs.flatMap((d) => ((d.doc && d.doc.tx) || []).filter((x) => x.cents < 0).map((x) => x.category)).concat(['Groceries', 'Food & Dining', 'Housing', 'Transport', 'Entertainment']))].sort();
    modal('fam-budget', t('family.budgetNew'), `<form data-submit="family:budget-save"><p>${t('family.budgetWhy')}</p>
      ${field('fam-b-cat', t('family.category'), `<select class="form-control" id="fam-b-cat" name="category">${cats.map((c) => `<option>${esc(c)}</option>`).join('')}</select>`)}
      <div class="form-row">${field('fam-b-sum', t('family.perMonth'), '<input class="form-control" id="fam-b-sum" name="sum" inputmode="decimal" autocomplete="off" required>')}${field('fam-b-cur', t('family.currency'), `<select class="form-control" id="fam-b-cur" name="currency">${currencies()}</select>`)}</div>${foot(t('family.save'))}</form>`);
  }
  const saveBudget = saver('fam-budget', async (v) => {
    const b = { id: newId(), category: v.category, currency: v.currency, cents: sumOf(v.sum) };
    await change((doc) => { doc.budgets.push(b); });
    paint();
  });

  const peopleHtml = (on) => S.members.map((m) => `<label class="fam-check"><input type="checkbox" name="who" value="${m.user_id}"${on.includes(m.user_id) ? ' checked' : ''}><span>${esc(nameOf(m.user_id))}</span></label>`).join('');
  function showExpense() {
    modal('fam-expense', t('family.addCost'), `<form data-submit="family:expense-save"><p>${t('family.costWhy')}</p>
      ${field('fam-e-what', t('family.what'), '<input class="form-control" id="fam-e-what" name="description" maxlength="80" required>')}
      <div class="form-row">${field('fam-e-sum', t('family.sum'), '<input class="form-control" id="fam-e-sum" name="sum" inputmode="decimal" autocomplete="off" required>')}${field('fam-e-cur', t('family.currency'), `<select class="form-control" id="fam-e-cur" name="currency">${currencies()}</select>`)}</div>
      ${field('fam-e-date', t('family.date'), `<input type="date" class="form-control" id="fam-e-date" name="date" value="${UI.todayYMD()}" required>`)}
      <fieldset class="fam-checks"><legend class="form-label">${t('family.between')}</legend>${peopleHtml(S.members.map((m) => m.user_id))}</fieldset>${foot(t('family.save'))}</form>`);
  }
  const saveExpense = saver('fam-expense', async (v, form) => {
    const split = [...form.querySelectorAll('input[name=who]:checked')].map((i) => Number(i.value));
    if (!split.length) throw new Error(t('family.pickPeople'));
    // Somebody may have left while the form was open: show who is here now instead of a silent split.
    if (!await load()) { navigateTo('family'); say(t('family.youAreOut'), 'warning'); return; } // it was me who was removed
    if (split.some((id) => !isMember(id))) {
      const box = form.querySelector('.fam-checks');
      box.querySelectorAll('.fam-check, .fam-changed').forEach((el) => el.remove());
      // In the form itself: a toast covered Save on a phone.
      box.insertAdjacentHTML('beforeend', `<p class="fam-changed" role="alert">${t('family.peopleChanged')}</p>${peopleHtml(split)}`);
      box.scrollIntoView({ block: 'center' });
      return KEEP;
    }
    const e = { id: newId(), date: v.date, description: String(v.description).trim(), currency: v.currency, cents: sumOf(v.sum), split };
    await change((doc) => { doc.expenses.push(e); });
    track('family_cost_added');
    paint();
  });

  const act = (question, fn) => async (el) => {
    if (question && !window.confirm(typeof question === 'function' ? question(el) : t(question))) return;
    el.disabled = true;
    try { await fn(el); } catch (e) { el.disabled = false; fail(e); }
  };
  const dropFrom = (list) => act('family.confirmDelete', async (el) => { await change((doc) => { doc[list] = doc[list].filter((x) => x.id !== el.dataset.id); }); paint(); });

  // After the app opens and after an import: keeps what I share fresh without opening this page.
  // One small request on any device, also one where the Family page was never opened.
  async function background() {
    try {
      if (!encrypted()) return;
      if (await load()) await refreshMine();
    } catch (e) { console.warn('family: background', e && e.message); }
  }

  // A line above the sign-up form for somebody who came by an invite.
  function authNotice() {
    const box = document.querySelector('.auth-card .auth-header');
    if (!box || !window.FMFamilyInvite || !window.FMFamilyInvite.get()) return;
    const p = document.createElement('p');
    p.className = 'fam-auth';
    p.textContent = t('family.authNotice');
    box.after(p);
  }

  (function register() {
    if (!window.UI) { document.addEventListener('DOMContentLoaded', register, { once: true }); return; }
    UI.actions({
      'family:reload': () => renderFamilyPage(),
      'family:create': () => showCreate(),
      'family:create-save': (f) => saveCreate(f),
      'family:join-save': (f) => saveJoin(f),
      'family:join-no': () => { window.FMFamilyInvite.clear(); navigateTo('dashboard'); },
      'family:invite': () => makeInvite(),
      'family:copy-link': () => copyLink(),
      'family:send-link': () => sendLink(),
      'family:cancel-invite': act(null, async (el) => { await api('/invites/' + el.dataset.id, 'DELETE'); S.invites = S.invites.filter((i) => i.id !== el.dataset.id); paint(); }),
      'family:remove': act((el) => t('family.confirmRemove', { name: nameOf(el.dataset.id) }), async (el) => { await api('/members/' + el.dataset.id, 'DELETE', await ledgerOf(Number(el.dataset.id))); await load(); paint(); }),
      'family:leave': act('family.confirmLeave', async () => { await api('/leave', 'POST', S.members.length > 1 ? await ledgerOf(S.me) : {}); say(t('family.left')); await renderFamilyPage(); }),
      'family:share': () => showShare().catch(fail),
      'family:share-save': (f) => saveShare(f),
      'family:import': () => { UI.closeModal('fam-share'); if (typeof showImportWizard === 'function') showImportWizard({}); },
      'family:budget': () => showBudget(),
      'family:budget-save': (f) => saveBudget(f),
      'family:budget-del': dropFrom('budgets'),
      // The members first: a page opened long ago would offer to split with somebody who has left.
      'family:expense': act(null, async (el) => { if (!(await load())) return renderFamilyPage(); paint(); showExpense(); el.disabled = false; return undefined; }),
      'family:expense-save': (f) => saveExpense(f),
      'family:expense-del': dropFrom('expenses'),
      'family:settlement-del': dropFrom('settlements'),
      'family:settle': act((el) => t(Number(el.dataset.cents) < 0 ? 'family.confirmGot' : 'family.confirmSettle', { sum: UI.money(Math.abs(Number(el.dataset.cents)) / 100, el.dataset.currency), name: nameOf(el.dataset.to) }), async (el) => {
        const p = { id: newId(), to: Number(el.dataset.to), cents: Number(el.dataset.cents), currency: el.dataset.currency, date: UI.todayYMD() };
        await change((doc) => { doc.settlements.push(p); });
        paint();
      }),
    });
  })();

  window.renderFamilyPage = renderFamilyPage;
  window.FMFamily = { background, authNotice };
})();
