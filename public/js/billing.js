// ==================== BILLING / SUBSCRIPTION ====================
// Панель тарифов и апгрейда. Использует общие хелперы из app.js
// (fetchWithAuth, showNotification, formatCurrency) с защитным фолбэком,
// т.к. /api/billing/plans — публичный и может вызываться до логина.

(function () {
  'use strict';

  // --- Защитные обёртки над общими хелперами (feature-detect) -------------
  function _notify(msg, type) {
    if (typeof showNotification === 'function') return showNotification(msg, type);
    // фолбэк, если app.js ещё не загрузил хелпер
    try { console[type === 'error' ? 'error' : 'log']('[billing]', msg); } catch (e) { /* noop */ }
  }

  function _money(amount, currency) {
    if (typeof formatCurrency === 'function') return formatCurrency(amount, currency);
    const cur = (currency || 'USD').toUpperCase();
    return `${Number(amount || 0).toFixed(2)} ${cur}`;
  }

  // Аутентифицированный fetch, если доступен; иначе обычный fetch (для /plans).
  async function _fetch(url, options = {}) {
    if (typeof fetchWithAuth === 'function' && localStorage.getItem('token')) {
      return fetchWithAuth(url, options);
    }
    const headers = Object.assign({ 'Content-Type': 'application/json' }, options.headers || {});
    return fetch(url, Object.assign({}, options, { headers }));
  }

  // Разворачивает унифицированный ответ { success, data, _meta } или сырой объект.
  function _unwrap(json) {
    if (json && typeof json === 'object' && 'success' in json) {
      return { data: json.data || {}, meta: (json.data && json.data._meta) || json._meta || {} };
    }
    return { data: json || {}, meta: (json && json._meta) || {} };
  }

  // --- Загрузка тарифов ---------------------------------------------------
  async function loadPlans() {
    const resp = await _fetch('/api/billing/plans');
    const json = await resp.json();
    const { data, meta } = _unwrap(json);
    const plans = (data && data.plans) || (Array.isArray(data) ? data : []);
    return { plans, meta };
  }

  // --- Рендер страницы тарифов -------------------------------------------
  async function renderBillingPage() {
    const mainContent = document.getElementById('main-content');
    if (!mainContent) return;
    mainContent.innerHTML = '<div class="loading"><div class="spinner"></div></div>';
    try {
      const { plans, meta } = await loadPlans();
      const currentTier = _currentUserTier();
      const disabledBanner = meta && meta.billingConfigured === false
        ? `<div class="alert alert-info"><i class="fas fa-info-circle"></i> ${t('billing.freeNow')}</div>`
        : '';
      mainContent.innerHTML = `
        <div class="billing-page">
          <div class="page-header">
            <h1><i class="fas fa-crown"></i> ${t('billing.title')}</h1>
          </div>
          ${disabledBanner}
          <div class="card-grid billing-plans">
            ${plans.map((p) => _renderPlanCard(p, currentTier, !(meta && meta.billingConfigured === false))).join('')}
          </div>
        </div>`;
    } catch (e) {
      mainContent.innerHTML = `<div class="alert alert-error">${t('billing.loadError')}</div>`;
    }
  }

  function _currentUserTier() {
    try {
      if (typeof appState !== 'undefined' && appState && appState.user && appState.user.subscription_tier) {
        return appState.user.subscription_tier;
      }
    } catch (e) { /* noop */ }
    return 'free';
  }

  function _featureText(text, key) {
    if (!key) return text;
    const k = 'billing.f.' + key;
    const v = t(k);
    return v && v !== k ? v : text;
  }

  function _renderPlanCard(p, currentTier, payable) {
    const isCurrent = p.tier === currentTier || p.id === currentTier;
    const priceLabel = p.price > 0 ? t('billing.perMonth', { price: _money(p.price, p.currency) }) : t('billing.free');
    const esc = (typeof UI !== 'undefined' && UI.esc) ? UI.esc : (v) => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const features = (p.features || []).map((f, i) => `<li><i class="fas fa-check" aria-hidden="true"></i> ${esc(_featureText(f, (p.featureKeys || [])[i]))}</li>`).join('');
    let action;
    if (isCurrent) {
      action = `<button class="btn btn-outline" disabled>${t('billing.currentPlan')}</button>`;
    } else if (p.tier === 'free' || p.id === 'free') {
      action = `<button class="btn btn-outline" disabled>${t('billing.basic')}</button>`;
    } else if (!payable) {
      // Payment is off: no button that can only answer with an error.
      action = `<span class="billing-open">${t('billing.openNow')}</span>`;
    } else {
      action = `<button class="btn btn-primary" onclick="startCheckout('${esc(p.id)}')"><i class="fas fa-arrow-up"></i> ${t('billing.upgradeTo', { name: esc(p.name) })}</button>`;
    }
    return `
      <div class="card billing-plan ${isCurrent ? 'billing-plan-current' : ''}">
        <div class="card-header"><h3 class="card-title">${esc(p.name)}</h3></div>
        <div class="billing-price">${priceLabel}</div>
        <ul class="billing-features">${features}</ul>
        <div class="card-footer">${action}</div>
      </div>`;
  }

  // --- Запуск оплаты ------------------------------------------------------
  async function startCheckout(planId) {
    try {
      const resp = await _fetch('/api/billing/checkout', {
        method: 'POST',
        body: JSON.stringify({ plan: planId }),
      });
      const json = await resp.json().catch(() => ({}));

      if (resp.status === 503 || (json && json.error && json.error.code === 'BILLING_DISABLED')) {
        _notify(t('billing.unavailable'), 'error');
        return;
      }
      if (resp.status === 401) {
        _notify(t('billing.loginRequired'), 'error');
        return;
      }
      if (!resp.ok) {
        const msg = (json && json.error && json.error.message) || t('billing.checkoutFailed');
        _notify(msg, 'error');
        return;
      }

      const data = (json && json.data) || {};
      if (data.url) {
        window.location.href = data.url; // редирект на Stripe Checkout
      } else {
        _notify(t('billing.noUrl'), 'error');
      }
    } catch (e) {
      _notify(t('billing.checkoutError'), 'error');
    }
  }

  // --- Экспорт в глобальную область (как другие feature-файлы) ------------
  window.renderBillingPage = renderBillingPage;
  window.startCheckout = startCheckout;
  window.loadBillingPlans = loadPlans;
})();
