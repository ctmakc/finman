// tx-receipt.js — «Receipt» in the add / edit transaction form (owner 05.12).
//
// «When adding a transaction — pick a picture from the gallery or take a photo; the receipt is
//  read, spread into the fields, you correct it, and the receipt stays attached to the transaction.»
//
// Flow: Take photo (camera, input capture) / From gallery -> the photo is shrunk in the browser
// (≤1600 px JPEG + a small thumbnail) -> POST /api/receipts/read (Finman AI on our server, with a
// one-time consent; nothing is kept there) -> amount, date, store, category, supplier filled in,
// receipt lines listed with a category each -> Save: the photo goes to /api/vault/files/:id
// encrypted with the vault key (FMVault.sealFile), the receipt row to /api/receipts/attach, the
// transaction(s) carry receiptId. Lines in different categories can be saved as one transaction
// per category («split»), all linked to the same receipt.
//
// transactions.js calls: FMReceipt.html(modalId, tx), FMReceipt.mount(modalId, opts) -> controller.
(function () {
  'use strict';

  const CONSENT_KEY = 'fm_receipt_read_consent_2'; // _2 (28.12): the text now names Google Gemini, so it is asked once more
  const MAX_SIDE = 1600;
  const THUMB_SIDE = 320;
  const USUAL = ['Groceries', 'Food & Dining', 'Shopping', 'Household Supplies', 'Transportation', 'Health', 'Entertainment', 'Bills & Utilities', 'Other'];

  const tr = (key, fallback, vars) => {
    let s = typeof t === 'function' ? t(key, vars) : null;
    if (!s || s === key) s = fallback;
    if (vars) Object.keys(vars).forEach((k) => { s = s.replace(new RegExp('\\{' + k + '\\}', 'g'), vars[k]); });
    return s;
  };
  const esc = (v) => String(v === null || v === undefined ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const round2 = (n) => Math.round(Number(n) * 100) / 100;
  const coarse = () => { try { return window.matchMedia('(pointer: coarse)').matches; } catch (_) { return false; } };
  const authHeader = () => ({ Authorization: 'Bearer ' + (localStorage.getItem('token') || '') });

  function newFileId() {
    const b = new Uint8Array(18);
    crypto.getRandomValues(b);
    return btoa(String.fromCharCode.apply(null, b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  // ---------------------------------------------------------------- image helpers
  function loadImage(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => { resolve({ img, url }); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('not an image')); };
      img.src = url;
    });
  }
  function drawScaled(img, side, quality) {
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    const k = Math.min(1, side / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * k));
    c.height = Math.max(1, Math.round(h * k));
    const g = c.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    return { canvas: c, quality };
  }
  const toBlob = ({ canvas, quality }) => new Promise((ok) => canvas.toBlob(ok, 'image/jpeg', quality));
  async function prepareImage(file) {
    const { img, url } = await loadImage(file);
    try {
      const photo = await toBlob(drawScaled(img, MAX_SIDE, 0.85));
      const thumb = drawScaled(img, THUMB_SIDE, 0.6).canvas.toDataURL('image/jpeg', 0.6);
      return { photo, thumb };
    } finally { URL.revokeObjectURL(url); }
  }

  // ---------------------------------------------------------------- server calls
  async function readReceipt(photo, categories) {
    const fd = new FormData();
    fd.append('file', photo, 'receipt.jpg');
    fd.append('consent', '1');
    fd.append('categories', JSON.stringify(categories || []));
    fd.append('today', (window.UI && UI.todayYMD) ? UI.todayYMD() : new Date().toISOString().slice(0, 10));
    const res = await fetch('/api/receipts/read', { method: 'POST', headers: authHeader(), body: fd });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const e = new Error(data.message || tr('receipt.readFailed', 'Could not read the receipt. Fill in the fields yourself; the photo will still be attached.'));
      e.code = data.code;
      throw e;
    }
    return data.reading;
  }

  async function uploadPhoto(photo) {
    const id = newFileId();
    let bytes = new Uint8Array(await photo.arrayBuffer());
    if (window.FMVault && FMVault.sealFile) {
      const sealed = await FMVault.sealFile(bytes, id);
      if (sealed) bytes = sealed;
    }
    const res = await fetch('/api/vault/files/' + encodeURIComponent(id), {
      method: 'PUT', headers: { ...authHeader(), 'Content-Type': 'application/octet-stream' }, body: bytes,
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.message || 'Could not save the receipt photo');
    }
    return id;
  }

  async function photoUrl(fileId) {
    const res = await fetch('/api/vault/files/' + encodeURIComponent(fileId), { headers: authHeader() });
    if (!res.ok) throw new Error('Photo not found');
    let bytes = new Uint8Array(await res.arrayBuffer());
    if (res.headers.get('X-File-Encrypted') === '1') bytes = await FMVault.openFile(bytes, fileId);
    return URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
  }

  // ---------------------------------------------------------------- viewer
  async function openViewer(receipt) {
    const old = document.getElementById('fm-receipt-viewer');
    if (old) old.remove();
    const box = document.createElement('div');
    box.id = 'fm-receipt-viewer';
    box.className = 'fm-receipt-viewer';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', tr('receipt.viewerTitle', 'Receipt'));
    box.innerHTML = `
      <div class="fm-receipt-viewer-bar">
        <span>${esc(receipt.merchant || tr('receipt.viewerTitle', 'Receipt'))}${receipt.receipt_date ? ' · ' + esc(receipt.receipt_date) : ''}</span>
        <button type="button" class="fm-receipt-viewer-close" aria-label="${esc(tr('btn.close', 'Close'))}">&times;</button>
      </div>
      <div class="fm-receipt-viewer-body">
        ${receipt.thumb ? `<img class="fm-receipt-viewer-img is-thumb" src="${esc(receipt.thumb)}" alt="">` : ''}
        <p class="fm-receipt-viewer-wait"><i class="fas fa-spinner fa-spin" aria-hidden="true"></i> ${esc(tr('receipt.opening', 'Opening the photo…'))}</p>
      </div>`;
    document.body.appendChild(box);
    let url = null;
    const close = () => { document.removeEventListener('keydown', onKey, true); box.remove(); if (url) URL.revokeObjectURL(url); };
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    document.addEventListener('keydown', onKey, true);
    box.querySelector('.fm-receipt-viewer-close').addEventListener('click', close);
    box.addEventListener('click', (e) => { if (e.target === box) close(); });
    const body = box.querySelector('.fm-receipt-viewer-body');
    if (!receipt.file_id) { const w = body.querySelector('.fm-receipt-viewer-wait'); if (w) w.remove(); return; }
    try {
      url = await photoUrl(receipt.file_id);
      body.innerHTML = `<img class="fm-receipt-viewer-img" src="${url}" alt="${esc(tr('receipt.viewerTitle', 'Receipt'))}">`;
    } catch (e) {
      const w = body.querySelector('.fm-receipt-viewer-wait');
      if (w) w.textContent = tr('receipt.openFailed', 'Could not open the photo');
    }
  }

  async function fetchReceipt(id) {
    const res = await fetch('/api/receipts/' + encodeURIComponent(id), { headers: authHeader() });
    if (!res.ok) return null;
    return res.json();
  }

  // ---------------------------------------------------------------- form block
  function html(modalId, tx) {
    const p = modalId + '-receipt';
    const capture = coarse();
    return `
      <div class="form-group fm-receipt" id="${p}">
        <div class="fm-receipt-head">
          <span class="form-label fm-receipt-label"><i class="fas fa-receipt" aria-hidden="true"></i> ${esc(tr('receipt.label', 'Receipt'))}</span>
          <div class="fm-receipt-btns">
            ${capture ? `<label class="btn btn-outline btn-sm fm-receipt-btn" for="${p}-camera"><i class="fas fa-camera" aria-hidden="true"></i> ${esc(tr('receipt.takePhoto', 'Take photo'))}</label>
            <input type="file" id="${p}-camera" class="fm-receipt-input" accept="image/*" capture="environment">` : ''}
            <label class="btn btn-outline btn-sm fm-receipt-btn" for="${p}-file"><i class="fas fa-image" aria-hidden="true"></i> ${esc(capture ? tr('receipt.fromGallery', 'From gallery') : tr('receipt.attach', 'Add receipt photo'))}</label>
            <input type="file" id="${p}-file" class="fm-receipt-input" accept="image/*">
          </div>
        </div>
        <div class="fm-receipt-status" id="${p}-status" role="status" aria-live="polite"></div>
        <div class="fm-receipt-attached" id="${p}-attached" ${tx && tx.receipt_id ? '' : 'hidden'}></div>
        <div class="fm-receipt-lines" id="${p}-lines" hidden></div>
      </div>`;
  }

  function mount(modalId, opts = {}) {
    const p = modalId + '-receipt';
    const root = document.getElementById(p);
    if (!root) return null;
    const $ = (s) => document.getElementById(modalId + '-' + s);
    const statusEl = document.getElementById(p + '-status');
    const attachedEl = document.getElementById(p + '-attached');
    const linesEl = document.getElementById(p + '-lines');
    const tx = opts.transaction || null;

    const state = { photo: null, thumb: null, reading: null, lines: [], split: false, existing: null, reading_busy: false };
    // The person's own categories first, then the usual ones, so a new account gets tidy names too.
    let categories = USUAL.slice();
    Promise.resolve(opts.fetchCategories ? opts.fetchCategories() : []).then((c) => {
      const own = Array.isArray(c) ? c.filter(Boolean) : [];
      const seen = new Set(own.map((x) => String(x).toLowerCase()));
      categories = own.concat(USUAL.filter((x) => !seen.has(x.toLowerCase())));
    }).catch(() => {});

    const setStatus = (msg, kind) => {
      statusEl.className = 'fm-receipt-status' + (kind ? ' is-' + kind : '');
      statusEl.innerHTML = msg || '';
    };

    function renderAttached() {
      const r = state.photo ? { thumb: state.thumb, merchant: state.reading && state.reading.merchant, isNew: true } : state.existing;
      if (!r) { attachedEl.hidden = true; attachedEl.innerHTML = ''; return; }
      attachedEl.hidden = false;
      attachedEl.innerHTML = `
        <button type="button" class="fm-receipt-thumb" id="${p}-open" aria-label="${esc(tr('receipt.open', 'Open the receipt'))}">
          ${r.thumb ? `<img src="${esc(r.thumb)}" alt="">` : '<i class="fas fa-receipt" aria-hidden="true"></i>'}
        </button>
        <div class="fm-receipt-meta">
          <strong>${esc(r.merchant || tr('receipt.label', 'Receipt'))}</strong>
          <span>${esc(r.isNew ? tr('receipt.willAttach', 'Will be attached when you save') : tr('receipt.attached', 'Attached · tap to open'))}</span>
        </div>
        ${r.isNew ? `<button type="button" class="btn btn-link btn-sm fm-receipt-remove" id="${p}-remove">${esc(tr('receipt.remove', 'Remove'))}</button>` : ''}`;
      document.getElementById(p + '-open').addEventListener('click', () => {
        if (r.isNew) {
          const url = URL.createObjectURL(state.photo);
          openViewer({ thumb: url, merchant: r.merchant }).then(() => {
            const img = document.querySelector('#fm-receipt-viewer .fm-receipt-viewer-img');
            if (img) img.classList.remove('is-thumb');
            const w = document.querySelector('#fm-receipt-viewer .fm-receipt-viewer-wait');
            if (w) w.remove();
          });
        } else openViewer(r);
      });
      const rm = document.getElementById(p + '-remove');
      if (rm) rm.addEventListener('click', () => {
        state.photo = null; state.thumb = null; state.reading = null; state.lines = []; state.split = false;
        setStatus('');
        renderLines();
        renderAttached();
      });
    }

    // Lines of the receipt, each with a category: the person can move a line to another category.
    function renderLines() {
      if (!state.lines.length) { linesEl.hidden = true; linesEl.innerHTML = ''; return; }
      linesEl.hidden = false;
      const listId = p + '-cats';
      const distinct = new Set(state.lines.map((l) => (l.category || '').trim().toLowerCase()).filter(Boolean));
      linesEl.innerHTML = `
        <details class="fm-receipt-details" ${state.lines.length <= 6 ? 'open' : ''}>
          <summary>${esc(tr('receipt.lines', 'Receipt lines ({n})', { n: state.lines.length }))}</summary>
          <datalist id="${listId}">${categories.map((c) => `<option value="${esc(c)}">`).join('')}</datalist>
          <ul class="fm-receipt-line-list">
            ${state.lines.map((l, i) => `
              <li class="fm-receipt-line">
                <span class="fm-receipt-line-name">${esc(l.name)}${l.qty && l.qty !== 1 ? ` <small>×${esc(l.qty)}</small>` : ''}</span>
                <span class="fm-receipt-line-price">${l.price === null ? '—' : esc(Number(l.price).toFixed(2))}</span>
                <input type="text" class="form-control form-control-sm fm-receipt-line-cat" data-i="${i}" list="${listId}" value="${esc(l.category || '')}" placeholder="${esc(tr('common.category', 'Category'))}" aria-label="${esc(tr('receipt.lineCategory', 'Category for {name}', { name: l.name }))}">
              </li>`).join('')}
          </ul>
          ${state.reading && (state.reading.tax !== null && state.reading.tax !== undefined) ? `<p class="fm-receipt-tax">${esc(tr('receipt.tax', 'Tax'))}: ${esc(Number(state.reading.tax).toFixed(2))}${state.reading.subtotal !== null && state.reading.subtotal !== undefined ? ` · ${esc(tr('receipt.subtotal', 'Subtotal'))}: ${esc(Number(state.reading.subtotal).toFixed(2))}` : ''}</p>` : ''}
          <label class="fm-receipt-split">
            <input type="checkbox" id="${p}-split" ${state.split ? 'checked' : ''} ${distinct.size < 2 ? 'disabled' : ''}>
            <span>${esc(distinct.size < 2 ? tr('receipt.splitHintOne', 'Give lines different categories to split the receipt') : tr('receipt.split', 'Split by category: {n} transactions, one receipt', { n: distinct.size }))}</span>
          </label>
        </details>`;
      linesEl.querySelectorAll('.fm-receipt-line-cat').forEach((inp) => {
        inp.addEventListener('change', () => {
          state.lines[Number(inp.dataset.i)].category = inp.value.trim();
          const was = state.split;
          const n = new Set(state.lines.map((l) => (l.category || '').trim().toLowerCase()).filter(Boolean)).size;
          if (n >= 2 && !was) state.split = true;
          if (n < 2) state.split = false;
          const open = linesEl.querySelector('details').open;
          renderLines();
          linesEl.querySelector('details').open = open;
        });
      });
      const sp = document.getElementById(p + '-split');
      if (sp) sp.addEventListener('change', () => { state.split = sp.checked; });
    }

    function fill(reading) {
      const setIf = (el, v) => { if (el && v !== null && v !== undefined && v !== '') { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); } };
      const type = $('type');
      if (type && !type.disabled && type.querySelector('option[value="expense"]')) type.value = 'expense';
      if (reading.total !== null && reading.total !== undefined) setIf($('amount'), Number(reading.total).toFixed(2));
      setIf($('date'), reading.date);
      const desc = $('description');
      if (desc && reading.merchant && (!desc.value || state.autoDesc === desc.value)) { desc.value = reading.merchant; state.autoDesc = reading.merchant; }
      const cat = $('category');
      if (cat && reading.category && (!cat.value || state.autoCat === cat.value)) { cat.value = reading.category; state.autoCat = reading.category; }
      // The supplier field (if the form has one): who we bought from.
      const sup = $('supplier');
      if (sup && reading.merchant && !sup.value) setIf(sup, reading.merchant);
      // Currency hint: the receipt's currency differs from the chosen account's.
      const acc = $('account');
      const accObj = acc && (window.appState && appState.accounts || []).find((a) => String(a.id) === String(acc.value));
      if (reading.currency && accObj && accObj.currency && reading.currency !== String(accObj.currency).toUpperCase()) {
        return tr('receipt.currencyDiffers', 'The receipt is in {cur}, the account is in {acc}. Check the account or the amount.', { cur: reading.currency, acc: accObj.currency });
      }
      return null;
    }

    async function onFile(input) {
      const file = input.files && input.files[0];
      input.value = '';
      if (!file) return;
      setStatus(`<i class="fas fa-spinner fa-spin" aria-hidden="true"></i> ${esc(tr('receipt.preparing', 'Preparing the photo…'))}`);
      let prepared;
      try { prepared = await prepareImage(file); } catch (_) {
        setStatus(esc(tr('receipt.notImage', 'This file is not a photo. Choose a JPEG, PNG or HEIC picture.')), 'error');
        return;
      }
      state.photo = prepared.photo; state.thumb = prepared.thumb; state.reading = null; state.lines = []; state.split = false;
      renderAttached();
      renderLines();
      if (localStorage.getItem(CONSENT_KEY) !== '1') {
        setStatus(`
          <p class="fm-receipt-consent">${esc(tr('receipt.consent', 'Finman AI reads the photo once: it goes to our server and to Google Gemini to find the fields, and our server does not store it. The photo attached to the transaction is saved with your records.'))}</p>
          <div class="fm-receipt-consent-btns">
            <button type="button" class="btn btn-primary btn-sm" id="${p}-consent-yes">${esc(tr('receipt.consentYes', 'Read the receipt'))}</button>
            <button type="button" class="btn btn-outline btn-sm" id="${p}-consent-no">${esc(tr('receipt.consentNo', 'I will fill it in myself'))}</button>
          </div>`);
        document.getElementById(p + '-consent-yes').addEventListener('click', () => { localStorage.setItem(CONSENT_KEY, '1'); runRead(); });
        document.getElementById(p + '-consent-no').addEventListener('click', () => setStatus(esc(tr('receipt.manual', 'The photo will be attached; fill in the fields yourself.'))));
        return;
      }
      runRead();
    }

    async function runRead() {
      if (!state.photo) return;
      const photo = state.photo;
      state.reading_busy = true;
      setStatus(`<i class="fas fa-spinner fa-spin" aria-hidden="true"></i> ${esc(tr('receipt.reading', 'Reading the receipt…'))}`);
      try {
        const reading = await readReceipt(photo, categories);
        if (state.photo !== photo) return; // replaced or removed meanwhile
        state.reading = reading;
        state.lines = (reading.items || []).map((it) => ({ name: it.name, qty: it.qty, price: it.price, category: it.category || reading.category || '' }));
        const warn = fill(reading);
        const got = [reading.merchant && tr('receipt.gotStore', 'store'), reading.date && tr('receipt.gotDate', 'date'), reading.total !== null && reading.total !== undefined && tr('receipt.gotAmount', 'amount')].filter(Boolean);
        setStatus(esc(got.length ? tr('receipt.readOk', 'Filled in from the receipt: {what}. Check and correct before saving.', { what: got.join(', ') }) : tr('receipt.readEmpty', 'Nothing readable on the photo. Fill in the fields yourself; the photo will still be attached.'))
          + (warn ? `<br><span class="fm-receipt-warn">${esc(warn)}</span>` : ''), got.length ? 'ok' : 'warn');
        renderAttached();
        renderLines();
      } catch (e) {
        if (state.photo === photo) setStatus(esc(e.message), 'warn');
      } finally { state.reading_busy = false; }
    }

    root.querySelectorAll('.fm-receipt-input').forEach((inp) => inp.addEventListener('change', () => onFile(inp)));
    setTimeout(() => { sweep(); }, 1500);

    // Editing: show the attached receipt.
    if (tx && tx.receipt_id) {
      fetchReceipt(tx.receipt_id).then((r) => { if (r) { state.existing = r; renderAttached(); } else { attachedEl.hidden = true; } }).catch(() => {});
    }

    return {
      hasNew: () => !!state.photo,
      // Upload the photo and save the receipt row: -> receipt id, or throws.
      async attach(form) {
        if (!state.photo) return null;
        setStatus(`<i class="fas fa-spinner fa-spin" aria-hidden="true"></i> ${esc(tr('receipt.saving', 'Saving the receipt…'))}`);
        const fileId = await uploadPhoto(state.photo);
        const r = state.reading || {};
        const res = await fetch('/api/receipts/attach', {
          method: 'POST', headers: { ...authHeader(), 'Content-Type': 'application/json' },
          body: JSON.stringify({
            file_id: fileId, thumb: state.thumb,
            merchant: (form.description || r.merchant || '').slice(0, 80) || null,
            supplier: form.supplier || r.merchant || null,
            total_amount: Math.abs(Number(form.amount)) || r.total || null,
            tax_amount: r.tax, subtotal: r.subtotal, currency: r.currency,
            receipt_date: form.date || r.date || null,
            category: form.category || r.category || null,
            items: state.lines, ocr_engine: r.engine || 'manual',
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.id) throw new Error(data.message || 'Could not save the receipt');
        setStatus('');
        return data.id;
      },
      // One transaction per category when the person chose to split: [{ category, amount, note }]
      // (amount signed like form.amount). Lines' prices set the shares; tax and rounding spread
      // in proportion, so the parts always add up to the amount in the form.
      splitParts(form) {
        if (!state.split || !state.lines.length) return null;
        const groups = new Map();
        for (const l of state.lines) {
          const key = (l.category || form.category || '').trim() || form.category || '';
          const g = groups.get(key.toLowerCase()) || { category: key, sum: 0, names: [] };
          g.sum += Number(l.price) || 0;
          g.names.push(l.name);
          groups.set(key.toLowerCase(), g);
        }
        const list = [...groups.values()].filter((g) => g.sum > 0);
        if (list.length < 2) return null;
        const total = Math.abs(Number(form.amount));
        const base = list.reduce((s, g) => s + g.sum, 0);
        const sign = Number(form.amount) < 0 ? -1 : 1;
        let left = round2(total);
        return list.map((g, i) => {
          const part = i === list.length - 1 ? round2(left) : round2(total * g.sum / base);
          left = round2(left - part);
          const names = g.names.join(', ');
          return { category: g.category, amount: sign * part, note: names.length > 480 ? names.slice(0, 477) + '…' : names };
        });
      },
      busy: () => state.reading_busy,
    };
  }

  // The Receipts page (weekly 28.12): the same reader as the transaction form. Its old upload went
  // to the encrypted engine in the browser, which cannot read pictures: every photo came back empty.
  // -> { id, reading | null, error | null }; the photo is kept even when it could not be read.
  async function scan(file) {
    let prepared;
    try { prepared = await prepareImage(file); } catch (_) { throw new Error(tr('receipt.notImage', 'This file is not a photo. Choose a JPEG, PNG or HEIC picture.')); }
    localStorage.setItem(CONSENT_KEY, '1'); // the button sits under the consent text
    let reading = null; let error = null;
    try { reading = await readReceipt(prepared.photo, USUAL); } catch (e) { error = e.message; }
    const r = reading || {};
    const fileId = await uploadPhoto(prepared.photo);
    const res = await fetch('/api/receipts/attach', {
      method: 'POST', headers: { ...authHeader(), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        file_id: fileId, thumb: prepared.thumb, merchant: r.merchant || null, supplier: r.merchant || null,
        total_amount: r.total, tax_amount: r.tax, subtotal: r.subtotal, currency: r.currency,
        receipt_date: r.date || null, category: r.category || null, items: r.items || [], ocr_engine: r.engine || 'manual',
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.id) { await dropFiles([fileId]); throw new Error(data.message || 'Could not save the receipt'); }
    return { id: data.id, reading, error };
  }

  // A receipt icon on transaction rows that have one: opens the photo straight away.
  async function openForTransaction(receiptId) {
    const r = await fetchReceipt(receiptId);
    if (r) openViewer(r);
  }

  // Delete receipt photos on the server (the vault already dropped the receipt). Never throws.
  async function dropFiles(ids) {
    const list = Array.isArray(ids) ? ids.filter((x) => typeof x === 'string' && x) : [];
    let n = 0;
    for (const id of list) {
      try {
        const res = await fetch('/api/vault/files/' + encodeURIComponent(id), { method: 'DELETE', headers: authHeader() });
        if (res.ok) n += 1;
      } catch (_) { /* the sweep picks it up later */ }
    }
    return n;
  }

  // Sweep: photos on the server that no receipt in the vault points at any more (a transaction
  // deleted from the assistant, an account removed with its rows…). Once a session; photos younger
  // than 6 h are left alone (a form may be saving one right now, another device may not have synced).
  const SWEEP_GRACE_S = 6 * 3600;
  let swept = null;
  function sweep() {
    if (swept) return swept;
    swept = (async () => {
      try {
        if (!localStorage.getItem('token')) return 0;
        const srv = await fetch('/api/vault/files', { headers: authHeader() });
        if (!srv.ok) return 0;
        const files = ((await srv.json()) || {}).files || [];
        const old = files.filter((f) => f && f.id && Number(f.age_s) > SWEEP_GRACE_S);
        if (!old.length) return 0;
        const loc = await fetch('/api/receipts/file-ids', { headers: authHeader() });
        if (!loc.ok) return 0;
        const keep = new Set(((await loc.json()) || {}).file_ids || []);
        return dropFiles(old.filter((f) => !keep.has(f.id)).map((f) => f.id));
      } catch (_) { return 0; }
    })();
    return swept;
  }

  if (!window.__fmReceiptTaps) {
    window.__fmReceiptTaps = true;
    document.addEventListener('click', (e) => {
      const b = e.target && e.target.closest ? e.target.closest('[data-receipt-open]') : null;
      if (!b) return;
      e.preventDefault();
      e.stopPropagation();
      openForTransaction(b.dataset.receiptOpen).catch(() => {});
    });
  }

  window.FMReceipt = { html, mount, scan, openViewer, openForTransaction, dropFiles, sweep };
})();
