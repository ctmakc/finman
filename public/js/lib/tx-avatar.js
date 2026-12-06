// public/js/lib/tx-avatar.js — the round mark left of each transaction (owner 05.12: «would be nice
// to have logos here»). A known merchant shows its logo from the app's own set (public/img/merchants,
// public/js/lib/merchant-logos.js) — the browser never asks an outside service, so a merchant name
// never leaves the device. Anyone else: a circle with the first letter in the category's colour.
(function () {
  'use strict';

  // Category colours: muted, white letters readable on all of them in both themes (no purple, no cobalt).
  const PALETTE = ['#1F7A6E', '#3B6A8C', '#6B7A2A', '#A4502F', '#8A6418', '#A34766', '#52616B', '#4E7D3A', '#9B3D3D', '#2A6670', '#7A6A2E', '#5B6E8F'];

  function hash(s) {
    let h = 0;
    const str = String(s || '').toLowerCase();
    for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) | 0;
    return Math.abs(h);
  }
  function categoryColor(category) {
    return PALETTE[hash(category || 'other') % PALETTE.length];
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function firstLetter(s) {
    const m = String(s || '').match(/[\p{L}\p{N}]/u);
    return m ? m[0].toUpperCase() : '•';
  }
  function merchantOf(name) {
    const M = window.FMMerchants;
    if (!M || !name) return null;
    const key = M.keyOf(name);
    return key ? M.get(key) : null;
  }
  function letter(ch, color, extra) {
    return `<span class="tx-avatar tx-avatar-letter${extra || ''}" style="--tx-av:${esc(color)}" aria-hidden="true">${esc(ch)}</span>`;
  }

  // tx: { type, supplier, description, category }
  function html(tx) {
    tx = tx || {};
    if (tx.type === 'transfer') return '<span class="tx-avatar tx-avatar-icon" aria-hidden="true"><i class="fas fa-exchange-alt"></i></span>';
    if (tx.type === 'opening') return '<span class="tx-avatar tx-avatar-icon" aria-hidden="true"><i class="fas fa-flag"></i></span>';
    const name = tx.supplier || tx.description || tx.category || '';
    const m = merchantOf(tx.supplier) || merchantOf(tx.description);
    const ch = firstLetter(m ? m.name : name);
    if (m && m.logo) {
      return `<span class="tx-avatar tx-avatar-logo" data-letter="${esc(ch)}" style="--tx-av:${esc(m.color || categoryColor(tx.category))}" aria-hidden="true">`
        + `<img src="/img/merchants/${esc(m.key)}.png" alt="" width="64" height="64" loading="lazy" decoding="async"></span>`;
    }
    return letter(ch, m && m.color ? m.color : categoryColor(tx.category));
  }

  // A logo file that fails to load turns back into the letter circle.
  document.addEventListener('error', (e) => {
    const img = e.target;
    if (!img || img.tagName !== 'IMG' || !img.parentElement || !img.parentElement.classList.contains('tx-avatar-logo')) return;
    const box = img.parentElement;
    box.classList.remove('tx-avatar-logo');
    box.classList.add('tx-avatar-letter');
    box.textContent = box.getAttribute('data-letter') || '•';
  }, true);

  window.FMAvatar = { html, categoryColor, merchantOf };
})();
