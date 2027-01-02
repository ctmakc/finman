// public/js/app.js — Finman app shell: state, auth gate, header + grouped
// navigation + drawer, routing, API helpers, currency/date formatting, toasts.
//
// Classic browser script (globals are shared with the feature modules). The
// DOM calls are guarded so the pure helpers can be required under node for
// unit tests (see test/fe-shell.test.js and the module.exports at the bottom).

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', () => {
    initApp();
  });
}

// ---------------------------------------------------------------------------
// Global application state
// ---------------------------------------------------------------------------
const appState = {
  isAuthenticated: false,
  user: null,
  token: null,
  currentPage: 'dashboard',
  accounts: [],
  // /api/accounts returns {own, shared, all}; `accounts` above is always the
  // flat array consumers expect, `accountsByScope` keeps the split.
  accountsByScope: { own: [], shared: [], all: [] },
  baseCurrency: 'CAD',
  currencySettings: null,
  transactions: [],
  categories: [],
  budgets: [],
  families: [],
  currentFamily: null,
  bankConnections: [],
  supportedBanks: [],
  filters: {
    startDate: null,
    endDate: null,
    accountId: null,
    category: null,
    type: null,
    search: '',
    page: 1
  }
};
// A top-level const is not a window property: expose it for lib/ui.js
// (UI.baseCurrency / UI.accountsArray read root.appState).
if (typeof window !== 'undefined') window.appState = appState;

// ---------------------------------------------------------------------------
// Navigation information architecture
// ---------------------------------------------------------------------------
const NAV_PRIMARY = [
  { page: 'dashboard', label: 'Home', icon: 'fa-house' },
  { page: 'money-map', label: 'Money map', icon: 'fa-route' },
  { page: 'transactions', label: 'Transactions', icon: 'fa-exchange-alt' },
  { page: 'accounts', label: 'Accounts', icon: 'fa-wallet' },
  { page: 'budgets', label: 'Budgets', icon: 'fa-piggy-bank' },
  { page: 'ai', label: 'AI CFO', icon: 'fa-robot' }
];

const NAV_GROUPS = [
  {
    title: 'Plan',
    items: [
      { page: 'week', label: 'Weekly review', icon: 'fa-calendar-week' },
      { page: 'goals', label: 'Goals', icon: 'fa-bullseye' },
      { page: 'debts', label: 'Debts', icon: 'fa-hand-holding-usd' },
      { page: 'subscriptions', label: 'Subscriptions', icon: 'fa-box' },
      { page: 'recurring', label: 'Recurring', icon: 'fa-sync-alt' },
      { page: 'calendar', label: 'Calendar', icon: 'fa-calendar' },
      { page: 'forecast', label: 'Forecast', icon: 'fa-chart-area' }
    ]
  },
  {
    title: 'Wealth',
    items: [
      { page: 'investments', label: 'Investments', icon: 'fa-chart-pie' },
      { page: 'networth', label: 'Net Worth', icon: 'fa-gem' },
      { page: 'analytics', label: 'Analytics', icon: 'fa-chart-bar' },
      { page: 'reports', label: 'Reports', icon: 'fa-file-alt' }
    ]
  },
  {
    title: 'Tools',
    items: [
      { page: 'invoices', label: 'Invoices', icon: 'fa-file-invoice-dollar' },
      { page: 'receipts', label: 'Receipts', icon: 'fa-receipt' },
      { page: 'rules', label: 'Rules', icon: 'fa-magic' },
      { page: 'reconcile', label: 'Reconcile', icon: 'fa-balance-scale' },
      { page: 'split', label: 'Split', icon: 'fa-user-friends' },
      { page: 'family', label: 'Family', icon: 'fa-users' },
      { page: 'currency', label: 'Currency', icon: 'fa-coins' },
      { page: 'bank-connections', label: 'Banks', icon: 'fa-university' },
      { page: 'data-export', label: 'Data export', icon: 'fa-download' },
      { page: 'my-ai', label: 'Your AI', icon: 'fa-comments' },
      { page: 'connect-ai', label: 'Connect to AI', icon: 'fa-plug' },
      { page: 'api-tokens', label: 'API tokens', icon: 'fa-key' },
      { page: 'billing', label: 'Billing', icon: 'fa-credit-card' },
      { page: 'settings', label: 'Settings', icon: 'fa-cog' },
      { page: 'feedback', label: 'Feedback', icon: 'fa-comment-dots' }
    ]
  }
];

const LOADING_HTML = `
  <div class="loading">
    <div class="spinner"></div>
    <p>Loading…</p>
  </div>
`;

function pageHeaderHtml(title, extra = '') {
  return `
    <div class="page-header">
      <h1 class="page-title">${title}</h1>
      ${extra}
    </div>
  `;
}

function mountHtml(html) {
  const mainContent = document.getElementById('main-content');
  if (mainContent) mainContent.innerHTML = html;
  return mainContent;
}

function callGlobal(name, ...args) {
  const fn = typeof window !== 'undefined' ? window[name] : undefined;
  if (typeof fn !== 'function') {
    throw new Error(`The "${name}" module is not loaded`);
  }
  return fn(...args);
}

// page -> renderer. Every nav item and every wave-2 module has an entry.
const PAGE_RENDERERS = {
  dashboard: () => renderDashboard(),
  accounts: () => renderAccountsPage(),
  transactions: () => renderTransactionsPage(),
  budgets: () => callGlobal('renderBudgetsPage'),
  family: () => callGlobal('renderFamilyPage'),
  recurring: () => callGlobal('renderRecurringPage'),
  currency: () => callGlobal('renderCurrencyPage'),
  goals: () => callGlobal('renderGoalsPage'),
  debts: () => callGlobal('renderDebtsPage'),
  split: () => callGlobal('renderSplitPage'),
  investments: () => callGlobal('renderInvestmentsPage'),
  analytics: () => callGlobal('renderAnalyticsPage'),
  'money-map': () => callGlobal('renderMoneyMapPage'),
  subscriptions: () => renderSubscriptionsPage(),
  networth: () => renderNetWorthPage(),
  receipts: () => renderReceiptsPage(),
  calendar: () => renderCalendarPage(),
  reports: () => renderReportsPage(),
  forecast: () => renderForecastPage(),
  'bank-connections': () => callGlobal('renderBankConnectionsPage'),
  settings: () => renderSettingsPage(),
  ai: () => {
    mountHtml('<div id="ai-cfo-content"></div>');
    if (window.AiCfoModule && typeof window.AiCfoModule.init === 'function') {
      return window.AiCfoModule.init();
    }
    throw new Error('The AI CFO module is not loaded');
  },
  rules: () => {
    mountHtml(pageHeaderHtml('Rules') + '<div id="rules-list"></div>');
    if (!window.RulesModule) throw new Error('The Rules module is not loaded');
    return window.RulesModule.init();
  },
  reconcile: () => callGlobal('renderReconcilePage'),
  billing: () => callGlobal('renderBillingPage'),
  invoices: () => callGlobal('renderInvoicesPage'),
  'my-ai': () => {
    mountHtml('');
    if (!window.MyAiModule) throw new Error('The Your AI module is not loaded');
    return window.MyAiModule.init();
  },
  'connect-ai': () => {
    mountHtml('');
    if (!window.ConnectAiModule) throw new Error('The Connect to AI module is not loaded');
    return window.ConnectAiModule.init();
  },
  'api-tokens': () => {
    mountHtml('');
    if (!window.ApiTokensModule) throw new Error('The API tokens module is not loaded');
    return window.ApiTokensModule.init('main-content');
  },
  'data-export': () => {
    mountHtml(pageHeaderHtml('Data export') + '<div id="data-export-panel"></div>');
    if (!window.DataExportModule) throw new Error('The Data export module is not loaded');
    return window.DataExportModule.render(document.getElementById('data-export-panel'));
  },
  onboarding: () => renderOnboardingPage(),
  // Feedback dialog opens over the current page (see navigateTo); /feedback as a URL shows the dashboard + dialog.
  feedback: () => { renderDashboard(); if (window.FMFeedback) window.FMFeedback.open('rate', 'menu'); },
  // Team-only list of feedback (server answers 404 to everyone outside ADMIN_EMAILS).
  admin: () => {
    if (!window.FMFeedback) throw new Error('The Feedback module is not loaded');
    return window.FMFeedback.renderAdmin();
  },
  week: () => callGlobal('renderWeekPage')
};

// '/transactions?page=2' -> 'transactions'; unknown -> 'dashboard'
function resolvePageFromPath(pathname) {
  const clean = String(pathname || '').split('?')[0].split('#')[0];
  const seg = clean.split('/').filter(Boolean)[0] || 'dashboard';
  return Object.prototype.hasOwnProperty.call(PAGE_RENDERERS, seg) ? seg : 'dashboard';
}

// ---------------------------------------------------------------------------
// Bootstrap
// ---------------------------------------------------------------------------
async function initApp() {
  // Feature modules loaded after this file redeclare `formatCurrency` with a
  // hard-coded UAH default; re-point the global at the canonical version.
  if (typeof window !== 'undefined') {
    window.formatCurrency = fmFormatCurrency;
  }

  const resetLink = takeResetLink();
  consumeOAuthFragment();
  const token = localStorage.getItem('token');
  appState.token = token;

  // The link from the «Forgot password?» letter wins over a session left in this browser.
  if (resetLink.key || (resetLink.page && !token)) {
    renderLoginPage();
    if (resetLink.key) openResetForm(resetLink.key);
    else showAuthForm('forgot-form');
    return;
  }

  if (!token) {
    renderLoginPage();
    return;
  }

  try {
    await fetchCurrentUser();
  } catch (error) {
    if (error && error.status === 401) {
      renderLoginPage();
      return;
    }
    console.error('Could not load the current user:', error);
    renderConnectionError(error && error.message);
    return;
  }

  // Finman Vault: open (or create) the encrypted vault before any data request.
  if (window.FMVault) {
    try {
      const ready = await window.FMVault.ensureReady(appState.user);
      if (!ready) return;
    } catch (error) {
      console.error('Could not open the encrypted vault:', error);
      renderConnectionError(error && error.message);
      return;
    }
  }

  renderAuthenticatedUI();
  replayOfflineQueue();

  await Promise.all([
    fetchAccounts(),
    fetchSupportedBanks(),
    loadBaseCurrencySettings()
  ]);

  // A shared invoice template link (?tpl=<code>, kept by invoices.js across
  // sign-up / sign-in) opens the Invoices page, which offers the import.
  let startPage = resolvePageFromPath(window.location.pathname);
  try {
    if (localStorage.getItem('fm_tpl')) startPage = 'invoices';
  } catch (e) { /* storage blocked */ }
  // A family invite link waited through sign-up the same way (family-invite.js).
  if (window.FMFamilyInvite && window.FMFamilyInvite.get()) startPage = 'family';
  // Bank feed by invitation: nobody else loads the file.
  const bankFeed = appState.user && appState.user.bankFeed && window.FMVault && window.FMVault.status().mode === 'vault' && await loadBankFeed();
  navigateTo(startPage, { replace: true });
  if (startPage !== 'family' && window.FMFamily) setTimeout(window.FMFamily.background, 4000);
  if (bankFeed && !(await bankFeed.resume())) setTimeout(bankFeed.background, 3000);
}

function loadBankFeed() {
  if (window.FMBankFeed) return Promise.resolve(window.FMBankFeed);
  return new Promise((resolve) => {
    const s = document.createElement('script');
    s.src = '/js/bank-feed.js';
    s.onload = () => resolve(window.FMBankFeed || null);
    s.onerror = () => { s.remove(); resolve(null); };
    document.head.appendChild(s);
  });
}

// ---------------------------------------------------------------------------
// App shell (header, inline primary nav + "More", drawer)
// ---------------------------------------------------------------------------
function escapeHtmlShell(text) {
  return String(text == null ? '' : text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function navLinkHtml(item, cls) {
  return `<a href="/${item.page}" class="${cls}" data-page="${item.page}">` +
    `<i class="fas ${item.icon}" aria-hidden="true"></i><span>${item.label}</span></a>`;
}

function navGroupHtml(group, cls, titleCls) {
  return `
    <div class="fm-nav-group">
      <p class="${titleCls}">${group.title}</p>
      <ul>${group.items.map((item) => `<li>${navLinkHtml(item, cls)}</li>`).join('')}</ul>
    </div>
  `;
}

const THEME_LABELS = { system: 'Auto theme', light: 'Light theme', dark: 'Dark theme' }; // 04.12: a bare «Auto» next to «Log out» did not say what it switches

function themeToggleHtml() {
  const mode = (typeof window !== 'undefined' && window.theme) ? window.theme.getMode() : 'system';
  const label = THEME_LABELS[mode] || 'Theme';
  return `
    <button id="theme-toggle-btn" class="theme-toggle" type="button"
            aria-label="Theme: ${label}. Switch theme" title="Switch theme">
      <span class="theme-toggle-icon icon-moon" aria-hidden="true"><i class="fas fa-moon"></i></span>
      <span class="theme-toggle-icon icon-sun" aria-hidden="true"><i class="fas fa-sun"></i></span>
      <span class="theme-toggle-label" id="theme-toggle-label">${label}</span>
    </button>
  `;
}

function renderAuthenticatedUI() {
  const app = document.getElementById('app');
  const userName = escapeHtmlShell(appState.user && (appState.user.username || appState.user.email) || '');

  document.body.classList.add('sd-shell');
  app.innerHTML = `
    <aside class="sd-rail" aria-label="Sections">
      <a href="/" class="sd-rail-brand" id="sd-rail-brand" data-page="dashboard">Finman</a>
      <nav aria-label="All sections">
        ${navGroupHtml({ title: 'Main', items: NAV_PRIMARY }, 'sd-rail-link', 'sd-rail-group-title')}
        ${NAV_GROUPS.map((g) => navGroupHtml(g, 'sd-rail-link', 'sd-rail-group-title')).join('')}
      </nav>
      <div class="sd-rail-foot">
        <button type="button" class="sd-rail-link" id="sd-rail-fb"><i class="fas fa-comment-dots" aria-hidden="true"></i><span>${escapeHtmlShell(trShell('fb.menu', 'Feedback'))}</span></button>
        <div class="sd-rail-user" title="${userName}">${userName}</div>
      </div>
    </aside>
    <header class="header">
      <div class="container header-content">
        <button class="fm-menu-btn" id="mobile-menu-toggle" type="button"
                aria-controls="app-drawer" aria-expanded="false" aria-haspopup="dialog">
          <i class="fas fa-bars" aria-hidden="true"></i><span>Menu</span>
        </button>
        <div class="logo">
          <a href="/" id="logo-link" aria-label="Finman home">Finman</a>
        </div>
        <span class="sd-page-title" id="sd-page-title" aria-live="polite"></span>
        <nav class="fm-nav" aria-label="Primary">
          <ul class="fm-nav-list" id="nav-list">
            ${NAV_PRIMARY.map((item) => `<li>${navLinkHtml(item, 'fm-nav-link')}</li>`).join('')}
            <li class="fm-more" id="nav-more">
              <button class="fm-nav-link" id="nav-more-btn" type="button"
                      aria-expanded="false" aria-controls="nav-more-menu">
                <i class="fas fa-ellipsis-h" aria-hidden="true"></i><span>More</span>
                <i class="fas fa-chevron-down fm-caret" aria-hidden="true"></i>
              </button>
              <div class="fm-more-menu" id="nav-more-menu" aria-label="More sections">
                ${NAV_GROUPS.map((g) => navGroupHtml(g, 'fm-nav-link', 'fm-nav-group-title')).join('')}
              </div>
            </li>
          </ul>
        </nav>
        <div class="user-info">
          <span class="user-name" title="${userName}">${userName}</span>
          <button id="fb-header-btn" class="fm-fb-btn" type="button" aria-label="${escapeHtmlShell(trShell('fb.menu', 'Feedback'))}" title="${escapeHtmlShell(trShell('fb.menu', 'Feedback'))}">
            <i class="fas fa-comment-dots" aria-hidden="true"></i><span>${escapeHtmlShell(trShell('fb.menu', 'Feedback'))}</span>
          </button>
          ${themeToggleHtml()}
          <button id="logout-btn" class="btn btn-sm btn-outline fm-logout" type="button">
            <i class="fas fa-sign-out-alt" aria-hidden="true"></i><span>Log out</span>
          </button>
        </div>
      </div>
    </header>

    <div class="fm-drawer" id="app-drawer" data-open="false">
      <button class="fm-drawer-backdrop" id="drawer-backdrop" type="button" aria-label="Close menu" tabindex="-1"></button>
      <nav class="fm-drawer-panel" id="drawer-panel" role="dialog" aria-modal="true" aria-label="All sections">
        <div class="fm-drawer-head">
          <span class="fm-drawer-title">Finman</span>
          <button class="fm-drawer-close" id="drawer-close" type="button">
            <i class="fas fa-times" aria-hidden="true"></i><span>Close</span>
          </button>
        </div>
        <div class="fm-drawer-body">
          <button id="drawer-fb-btn" class="btn btn-outline fm-fb-btn" type="button">
            <i class="fas fa-comment-dots" aria-hidden="true"></i><span>${escapeHtmlShell(trShell('fb.menu', 'Feedback'))}</span>
          </button>
          <button id="drawer-demo-btn" class="btn btn-outline fm-demo-menu-btn" type="button" hidden>
            <i class="fas fa-flask" aria-hidden="true"></i><span>${escapeHtmlShell(trShell('demo.strip.remove', 'Remove demo data'))}</span>
          </button>
          ${navGroupHtml({ title: 'Main', items: NAV_PRIMARY }, 'fm-drawer-link', 'fm-drawer-group-title')}
          ${NAV_GROUPS.map((g) => navGroupHtml(g, 'fm-drawer-link', 'fm-drawer-group-title')).join('')}
        </div>
        <div class="fm-drawer-foot">
          <div class="fm-drawer-user"><i class="fas fa-user-circle" aria-hidden="true"></i><span>${userName}</span></div>
          <button id="drawer-logout-btn" class="btn btn-outline" type="button">
            <i class="fas fa-sign-out-alt" aria-hidden="true"></i><span>Log out</span>
          </button>
        </div>
      </nav>
    </div>

    <main class="main">
      <div class="container fm-demo-slot" id="fm-demo-strip" hidden></div>
      <div class="container" id="main-content">${LOADING_HTML}</div>
    </main>

    <nav class="sd-tabbar" aria-label="Main sections">
      <a href="/dashboard" class="sd-tab" data-page="dashboard"><i class="fas fa-house" aria-hidden="true"></i><span>Home</span></a>
      <a href="/transactions" class="sd-tab" data-page="transactions"><i class="fas fa-list-ul" aria-hidden="true"></i><span>Transactions</span></a>
      <button type="button" class="sd-tab sd-tab-add" id="sd-tab-add" aria-label="Add a transaction"><i class="fas fa-plus" aria-hidden="true"></i><span>Add</span></button>
      <a href="/money-map" class="sd-tab" data-page="money-map"><i class="fas fa-route" aria-hidden="true"></i><span>Money map</span></a>
      <button type="button" class="sd-tab" id="sd-tab-more" aria-controls="app-drawer" aria-haspopup="dialog"><i class="fas fa-bars" aria-hidden="true"></i><span>More</span></button>
    </nav>
  `;

  // Navigation: one delegated handler for header, popover and drawer links.
  const onNavClick = (e) => {
    const link = e.target.closest('[data-page]');
    if (!link || !link.closest('.fm-nav, .fm-drawer, .sd-rail, .sd-tabbar')) return;
    e.preventDefault();
    openFromNav(link.dataset.page);
  };
  app.querySelector('.header').addEventListener('click', onNavClick);
  document.getElementById('app-drawer').addEventListener('click', onNavClick);
  app.querySelector('.sd-rail').addEventListener('click', onNavClick);
  app.querySelector('.sd-tabbar').addEventListener('click', onNavClick);
  document.getElementById('sd-tab-more').addEventListener('click', () => openDrawer());
  document.getElementById('sd-tab-add').addEventListener('click', () => {
    if (typeof showAddTransactionModal === 'function') showAddTransactionModal();
  });
  document.getElementById('sd-rail-fb').addEventListener('click', () => { if (window.FMFeedback) window.FMFeedback.open('rate', 'menu'); });

  // Feedback: one tap from the header (desktop) or the drawer foot (phone).
  const openFeedback = () => { if (window.FMFeedback) window.FMFeedback.open('rate', 'menu'); };
  document.getElementById('fb-header-btn').addEventListener('click', openFeedback);
  document.getElementById('drawer-fb-btn').addEventListener('click', () => { if (isDrawerOpen()) closeDrawer(); openFeedback(); });

  document.getElementById('logo-link').addEventListener('click', (e) => {
    e.preventDefault();
    openFromNav('dashboard');
  });

  // "More" popover (desktop)
  const more = document.getElementById('nav-more');
  const moreBtn = document.getElementById('nav-more-btn');
  moreBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    setMoreMenu(!more.classList.contains('open'));
  });
  // Document-level listeners survive re-renders of the shell (every login
  // rebuilds it), so they are added once and look the elements up each time.
  if (!appState._shellDocListeners) {
    appState._shellDocListeners = true;
    document.addEventListener('click', (e) => {
      const menu = document.getElementById('nav-more');
      if (menu && menu.classList.contains('open') && !menu.contains(e.target)) setMoreMenu(false);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      const menu = document.getElementById('nav-more');
      if (menu && menu.classList.contains('open')) {
        setMoreMenu(false);
        const btn = document.getElementById('nav-more-btn');
        if (btn) btn.focus();
      }
      if (isDrawerOpen()) closeDrawer();
    });
  }

  // Drawer (mobile / tablet)
  document.getElementById('mobile-menu-toggle').addEventListener('click', () => {
    if (isDrawerOpen()) closeDrawer(); else openDrawer();
  });
  document.getElementById('drawer-close').addEventListener('click', closeDrawer);
  document.getElementById('drawer-backdrop').addEventListener('click', closeDrawer);

  // Log out (header on desktop, drawer footer on mobile)
  document.getElementById('logout-btn').addEventListener('click', logout);
  document.getElementById('drawer-logout-btn').addEventListener('click', logout);

  // Theme toggle: system -> light -> dark -> …, persisted by theme.js
  const themeBtn = document.getElementById('theme-toggle-btn');
  if (themeBtn && typeof window !== 'undefined' && window.theme) {
    themeBtn.addEventListener('click', () => window.theme.toggle());
    if (!appState._themeUnsub) {
      appState._themeUnsub = window.theme.onChange(updateThemeToggleLabel);
    }
    updateThemeToggleLabel(window.theme.getMode());
  }

  detectIconFont();
}

function setMoreMenu(open) {
  const more = document.getElementById('nav-more');
  const btn = document.getElementById('nav-more-btn');
  if (!more || !btn) return;
  more.classList.toggle('open', open);
  btn.setAttribute('aria-expanded', open ? 'true' : 'false');
}

function isDrawerOpen() {
  const drawer = document.getElementById('app-drawer');
  return !!drawer && drawer.getAttribute('data-open') === 'true';
}

function openDrawer() {
  const drawer = document.getElementById('app-drawer');
  const toggle = document.getElementById('mobile-menu-toggle');
  if (!drawer) return;
  drawer.setAttribute('data-open', 'true');
  document.body.classList.add('fm-drawer-open');
  if (toggle) toggle.setAttribute('aria-expanded', 'true');
  const panel = document.getElementById('drawer-panel');
  if (window.a11y && typeof window.a11y.trapFocus === 'function') {
    appState._drawerRelease = window.a11y.trapFocus(panel, { onEscape: closeDrawer });
  } else {
    const first = panel.querySelector('button, a');
    if (first) first.focus();
  }
}

function closeDrawer() {
  const drawer = document.getElementById('app-drawer');
  const toggle = document.getElementById('mobile-menu-toggle');
  if (!drawer) return;
  drawer.setAttribute('data-open', 'false');
  document.body.classList.remove('fm-drawer-open');
  if (toggle) toggle.setAttribute('aria-expanded', 'false');
  if (typeof appState._drawerRelease === 'function') {
    appState._drawerRelease();
    appState._drawerRelease = null;
  }
}

function updateThemeToggleLabel(mode) {
  const label = THEME_LABELS[mode] || 'Theme';
  const el = document.getElementById('theme-toggle-label');
  const btn = document.getElementById('theme-toggle-btn');
  if (el) el.textContent = label;
  if (btn) btn.setAttribute('aria-label', `Theme: ${label}. Switch theme`);
}

// Font Awesome is self-hosted, but if it still fails to load we flip
// html.no-icons so text fallbacks replace icon-only glyphs in the shell.
function detectIconFont() {
  if (typeof document === 'undefined' || !document.fonts || typeof document.fonts.check !== 'function') return;
  const apply = () => {
    let ok = true;
    try {
      ok = document.fonts.check('900 1em "Font Awesome 6 Free"');
    } catch (e) { ok = true; }
    document.documentElement.classList.toggle('no-icons', !ok);
  };
  if (document.fonts.ready && typeof document.fonts.ready.then === 'function') {
    document.fonts.ready.then(apply).catch(() => {});
  } else {
    apply();
  }
}

// ---------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------
const REPORT_PAGES = new Set(['reports', 'analytics', 'money-map', 'week', 'forecast', 'networth']);

// A tap on the menu item, tab or logo of the page that is already open scrolls it to the
// top and closes the menus. It used to rebuild the whole page (6 API calls, panels, one more
// "shown" event per tap): user #41 (17.11) tapped Home 9 times in 6 s and the journal got 9
// checklist_shown. Code that must repaint the open page calls navigateTo itself.
function openFromNav(page) {
  const main = document.getElementById('main-content');
  const settled = main && !main.querySelector('.loading');
  if (page === appState.currentPage && settled && Object.prototype.hasOwnProperty.call(PAGE_RENDERERS, page)) {
    if (typeof closeDrawer === 'function' && isDrawerOpen()) closeDrawer();
    if (typeof setMoreMenu === 'function') setMoreMenu(false);
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
    return false;
  }
  navigateTo(page);
  return true;
}

// Weekly 30.11: Clarity counted 19 dead clicks on Home, 5 on Accounts and 3 on Transactions in a
// week; the rows look like things you open and did nothing. A tap on a row opens it: a transaction
// opens its edit form (the row's pencil), an account opens its transactions. Buttons, links and
// form fields inside a row keep their own job; selecting text does not open anything.
function openRowFrom(target) {
  const el = target && target.closest ? target.closest('[data-open-tx], [data-open-account]') : null;
  if (!el) return false;
  const main = document.getElementById('main-content');
  if (!main || !main.contains(el)) return false;
  if (target.closest('button, a, input, select, textarea, label, summary')) return false;
  if (el.dataset.openTx) {
    if (typeof handleTransactionAction !== 'function') return false;
    handleTransactionAction({ currentTarget: { dataset: { transactionAction: 'edit', transactionId: el.dataset.openTx } } });
    return true;
  }
  appState.filters = Object.assign({}, appState.filters || {}, { accountId: el.dataset.openAccount, page: 1 });
  navigateTo('transactions');
  return true;
}
if (typeof document !== 'undefined' && !window.__fmRowTaps) {
  window.__fmRowTaps = true;
  document.addEventListener('click', (e) => {
    try { if (String(window.getSelection ? window.getSelection() : '').trim()) return; } catch (_) { /* old browsers */ }
    openRowFrom(e.target);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !e.target || !e.target.matches || !e.target.matches('[data-open-tx][tabindex], [data-open-account][tabindex]')) return;
    if (openRowFrom(e.target)) e.preventDefault();
  });
}

function navigateTo(page, options = {}) {
  // A survey card belongs to the screen it was asked on: leaving hides it (not answered → asked on a later open).
  if (window.FMFeedback && window.FMFeedback.hideCard) window.FMFeedback.hideCard();
  if (page === 'feedback' && appState.isAuthenticated && document.getElementById('main-content') && window.FMFeedback) {
    if (typeof closeDrawer === 'function' && isDrawerOpen()) closeDrawer();
    if (typeof setMoreMenu === 'function') setMoreMenu(false);
    window.FMFeedback.open('rate', 'menu');
    return;
  }
  if (!Object.prototype.hasOwnProperty.call(PAGE_RENDERERS, page)) page = 'dashboard';
  appState.currentPage = page;
  // Funnel milestone "first report": once per page and day (server dedups).
  // Only the example household on screen (no own entries yet) is a look at the example, not a report.
  if (REPORT_PAGES.has(page) && appState.isAuthenticated && window.FMTrack && typeof window.FMTrack.act === 'function') {
    const fr = (window.FirstRun && window.FirstRun.state) || null;
    const exampleOnly = Boolean(fr && fr.demo && Number(fr.ownTransactions) === 0);
    window.FMTrack.act(exampleOnly ? 'example_report_viewed' : 'report_viewed', { page });
  }

  // The family page used to wipe #app; rebuild the shell if it is gone.
  if (!document.getElementById('main-content') && appState.isAuthenticated) {
    renderAuthenticatedUI();
  }

  document.querySelectorAll('.fm-nav-link[data-page], .fm-drawer-link[data-page], .sd-rail-link[data-page], .sd-tab[data-page]').forEach((link) => {
    const on = link.dataset.page === page;
    link.classList.toggle('active', on);
    if (on) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
  });

  const url = `/${page}`;
  if (options.replace) {
    window.history.replaceState({}, '', url);
  } else if (window.location.pathname !== url) {
    window.history.pushState({}, '', url);
  }

  // Every opened page gets its own container. A slow answer for the page the person has already left
  // (Plans, 22.12) then draws into the old, detached one and never over the page on screen.
  const previous = document.getElementById('main-content');
  if (previous && typeof previous.replaceWith === 'function') previous.replaceWith(previous.cloneNode(false));
  const mainContent = mountHtml(LOADING_HTML);
  const left = () => mainContent !== document.getElementById('main-content');
  closeDrawer();
  setMoreMenu(false);
  if (!mainContent) return;

  const title = findNavLabel(page);
  document.title = title ? `${title} · Finman` : 'Finman';
  if (window.FMSteps && typeof window.FMSteps.visited === 'function') window.FMSteps.visited(page);
  const pageTitle = document.getElementById('sd-page-title');
  if (pageTitle) pageTitle.textContent = page === 'dashboard' ? 'Home' : (title || '');

  // Demo data: the strip above the page and the menu item (firstrun.js), on every page.
  if (window.FirstRun && typeof window.FirstRun.syncDemoStrip === 'function') {
    try { window.FirstRun.syncDemoStrip(); } catch (e) { /* the page still renders */ }
  }

  try {
    const result = PAGE_RENDERERS[page]();
    if (result && typeof result.catch === 'function') {
      result.catch((error) => { if (!left()) reportPageError(page, error); });
    }
  } catch (error) {
    reportPageError(page, error);
  }
}

function findNavLabel(page) {
  const all = [...NAV_PRIMARY, ...NAV_GROUPS.flatMap((g) => g.items)];
  const hit = all.find((i) => i.page === page);
  if (hit) return hit.label;
  if (page === 'week') return 'Your week in money';
  return page === 'onboarding' ? 'Getting started' : '';
}

function reportPageError(page, error) {
  console.error(`Failed to render "${page}":`, error);
  const message = (error && error.message) || 'Unknown error';
  const mainContent = document.getElementById('main-content');
  if (mainContent && mainContent.querySelector('.loading')) {
    mainContent.innerHTML = `
      ${pageHeaderHtml(findNavLabel(page) || 'Page')}
      <div class="card">
        <p class="fm-error-detail">This page could not be loaded: ${escapeHtmlShell(message)}</p>
        <div class="fm-error-actions">
          <button class="btn btn-primary" id="page-retry-btn" type="button">Try again</button>
          <button class="btn btn-outline" id="page-home-btn" type="button">Back to dashboard</button>
        </div>
      </div>
    `;
    const retry = document.getElementById('page-retry-btn');
    const home = document.getElementById('page-home-btn');
    if (retry) retry.addEventListener('click', () => navigateTo(page, { replace: true }));
    if (home) home.addEventListener('click', () => navigateTo('dashboard'));
  }
  showNotification(`Could not load ${findNavLabel(page) || page}: ${message}`, 'error');
}

// Global entry to the AI CFO — used by the dashboard hero and other CTAs.
if (typeof window !== 'undefined') {
  window.AIAssistant = {
    open() { navigateTo('ai'); },
    toggle() { navigateTo('ai'); }
  };
}

// ---------------------------------------------------------------------------
// API helpers
// ---------------------------------------------------------------------------

// Build an Error from a failed response, preferring the server's message.
async function readApiError(response, fallback) {
  let message = '';
  try {
    const data = await response.clone().json();
    if (data) {
      if (typeof data.message === 'string') message = data.message;
      else if (data.error && typeof data.error.message === 'string') message = data.error.message;
      else if (typeof data.error === 'string') message = data.error;
    }
  } catch (e) {
    // body was not JSON
  }
  if (!message) message = `${fallback || 'Request failed'} (HTTP ${response.status})`;
  const err = new Error(message);
  err.status = response.status;
  return err;
}

async function fetchWithAuth(url, options = {}) {
  const token = localStorage.getItem('token');

  if (!token) {
    const err = new Error('Not signed in');
    err.status = 401;
    throw err;
  }

  // A FormData body needs the browser's multipart boundary: never force JSON on it.
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
  const defaultHeaders = { 'Authorization': `Bearer ${token}` };
  if (!isFormData) defaultHeaders['Content-Type'] = 'application/json';
  const defaultOptions = { headers: defaultHeaders };

  const mergedOptions = { ...defaultOptions, ...options };

  if (options.headers) {
    mergedOptions.headers = { ...defaultOptions.headers, ...options.headers };
    if (isFormData) {
      Object.keys(mergedOptions.headers).forEach((k) => {
        if (k.toLowerCase() === 'content-type') delete mergedOptions.headers[k];
      });
    }
  }

  const response = await fetch(url, mergedOptions);

  if (response.status === 401) {
    // Token rejected: drop the session state (cached base currency, filters…)
    // and go back to the login page. The vault keeps this device's key: after a password
    // reset it may be the only thing that still opens the person's records.
    logout({ sessionEnded: true });
    const err = new Error('Your session has expired. Please sign in again.');
    err.status = 401;
    throw err;
  }

  return response;
}

async function fetchCurrentUser() {
  try {
    const response = await fetchWithAuth('/api/auth/me');

    if (!response.ok) {
      throw await readApiError(response, 'Could not load your profile');
    }

    const data = await response.json();
    appState.isAuthenticated = true;
    appState.user = data;
    if (window.FMTrack) window.FMTrack.identify(data);
    if (window.FMFeedback) window.FMFeedback.maybeDay7(data);

    return data;
  } catch (error) {
    appState.isAuthenticated = false;
    appState.user = null;
    throw error;
  }
}

// {own, shared, all} | array | null -> flat array
function normalizeAccounts(data) {
  if (Array.isArray(data)) return data;
  if (data && typeof data === 'object') {
    if (Array.isArray(data.all)) return data.all;
    const own = Array.isArray(data.own) ? data.own : [];
    const shared = Array.isArray(data.shared) ? data.shared : [];
    return [...own, ...shared];
  }
  return [];
}

async function fetchAccounts() {
  try {
    const response = await fetchWithAuth('/api/accounts');

    if (!response.ok) {
      throw await readApiError(response, 'Could not load accounts');
    }

    const data = await response.json();
    const all = normalizeAccounts(data);
    appState.accounts = all;
    appState.accountsByScope = {
      own: Array.isArray(data && data.own) ? data.own : all,
      shared: Array.isArray(data && data.shared) ? data.shared : [],
      all
    };

    return all;
  } catch (error) {
    if (error && error.status === 401) return [];
    console.error('Could not load accounts:', error);
    showNotification(error.message || 'Could not load accounts', 'error');
    return [];
  }
}

async function fetchSupportedBanks() {
  try {
    const response = await fetchWithAuth('/api/bank-api/supported-banks');

    if (!response.ok) {
      throw await readApiError(response, 'Could not load the list of supported banks');
    }

    const data = await response.json();
    appState.supportedBanks = data;

    return data;
  } catch (error) {
    if (!(error && error.status === 401)) console.error('Could not load supported banks:', error);
    return [];
  }
}

// Base currency for formatCurrency; falls back to CAD silently. (Named to avoid
// the global `fetchCurrencySettings` that currency.js declares later.)
async function loadBaseCurrencySettings() {
  try {
    const response = await fetchWithAuth('/api/currency/settings');
    if (!response.ok) return null;
    const data = await response.json();
    const settings = data && data.settings ? data.settings : data;
    if (settings && typeof settings.base_currency === 'string' && settings.base_currency) {
      appState.baseCurrency = settings.base_currency.toUpperCase();
      if (typeof UI !== 'undefined' && UI && typeof UI.setBaseCurrency === 'function') {
        UI.setBaseCurrency(appState.baseCurrency);
      }
    }
    appState.currencySettings = settings || null;
    return settings;
  } catch (error) {
    return null;
  }
}


// ---------------------------------------------------------------------------
// Google sign-in (wave3/auth): button only when the server has it configured;
// the OAuth callback returns the token in the URL fragment so it never reaches
// the query string or server access logs.
// ---------------------------------------------------------------------------
async function revealGoogleSignIn() {
  // The block keeps its height while we ask, so the form below does not jump under the finger.
  let enabled = false;
  try {
    const r = await fetch('/api/auth/google/status');
    if (r.ok) ({ enabled } = await r.json());
  } catch (_) { /* keep hidden */ }
  const el = document.getElementById('auth-social');
  if (!el) return;
  if (enabled) el.classList.remove('is-pending');
  else if (el.classList.contains('is-pending')) el.hidden = true;
}

// Google sign-in started on the MCP connector consent page (/oauth/authorize) comes back
// to the app root; send the browser back to that page (same origin, that path only).
function returnToOAuthConsent() {
  let back = null;
  try { back = sessionStorage.getItem('fm_oauth_return'); sessionStorage.removeItem('fm_oauth_return'); } catch (_) { back = null; }
  if (!back || !/^\/oauth\/authorize\?[^#]*$/.test(back) || back.startsWith('//')) return false;
  window.location.replace(back);
  return true;
}

function consumeOAuthFragment() {
  if (typeof window === 'undefined') return false;
  const h = window.location.hash || '';
  const m = h.match(/[#&]token=([^&]+)/);
  if (m) {
    localStorage.setItem('token', decodeURIComponent(m[1]));
    history.replaceState(null, '', window.location.pathname + window.location.search);
    returnToOAuthConsent();
    return true;
  }
  const q = new URLSearchParams(window.location.search);
  const err = q.get('auth_error');
  if (err) {
    history.replaceState(null, '', window.location.pathname);
    if (returnToOAuthConsent()) return false;
    console.warn('Google sign-in failed:', err);
    const msg = err === 'email_exists'
      ? t('auth.err.googleEmailExists')
      : t('auth.err.googleFailed');
    // Login page renders after this call; show the message once it exists.
    setTimeout(() => { try { showNotification(msg, 'error'); } catch (_) {} }, 0);
  }
  return false;
}

// ---------------------------------------------------------------------------
// Login / register
// ---------------------------------------------------------------------------
function renderLoginPage({ tab = null } = {}) {
  const app = document.getElementById('app');
  closeDrawer();

  // New visitors land on "Create account"; returning ones on "Sign in".
  let returning = false;
  try { returning = localStorage.getItem('fm_returning') === '1'; } catch (_) { returning = false; }
  const wantsSignup = /[?&#](signup|register)\b/.test(window.location.search + window.location.hash);
  const startTab = tab || ((wantsSignup || !returning) ? 'register' : 'login');

  const at = (key) => escapeHtmlShell(t(key));

  app.innerHTML = `
    <div class="auth-container auth-split">
      <aside class="auth-visual">
        <div class="auth-visual-copy">
          <p class="auth-visual-eyebrow">${at('auth.page.eyebrow')}</p>
          <h2 class="auth-visual-title">${at('auth.page.headline')}</h2>
          <ul class="auth-visual-points">
            <li>${at('auth.page.point1')}</li>
            <li>${at('auth.page.point2')}</li>
            <li>${at('auth.page.point3')}</li>
          </ul>
        </div>
        <figure class="auth-visual-shot">
          <img src="/img/auth-hero.webp" width="1168" height="649" alt="${at('auth.page.shotAlt')}" fetchpriority="high" decoding="async">
        </figure>
      </aside>
      <div class="auth-card">
        <div class="auth-header">
          <h1>Finman</h1>
          <p>${at('auth.page.tagline')}</p>
        </div>

        <div class="auth-social is-pending" id="auth-social">
          <a class="btn-google" href="/api/auth/google">
            <svg viewBox="0 0 18 18" width="18" height="18" aria-hidden="true">
              <path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62z"/>
              <path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.81.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.33A9 9 0 0 0 9 18z"/>
              <path fill="#FBBC05" d="M3.97 10.72a5.41 5.41 0 0 1 0-3.44V4.95H.96a9 9 0 0 0 0 8.1l3.01-2.33z"/>
              <path fill="#EA4335" d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58C13.46.89 11.43 0 9 0A9 9 0 0 0 .96 4.95l3.01 2.33C4.68 5.16 6.66 3.58 9 3.58z"/>
            </svg>
            <span>${at('auth.page.google')}</span>
          </a>
          <div class="auth-divider"><span>${at('auth.page.or')}</span></div>
        </div>

        <div class="auth-tabs" role="tablist">
          <button class="auth-tab" data-tab="register" type="button" role="tab" aria-selected="false">${at('auth.page.tabRegister')}</button>
          <button class="auth-tab" data-tab="login" type="button" role="tab" aria-selected="false">${at('auth.page.signIn')}</button>
        </div>

        <div class="auth-form-container">
          <form id="login-form" class="auth-form hidden">
            <p id="login-notice" class="auth-notice" role="status"></p>
            <div class="form-group">
              <label for="login-username" class="form-label">${at('auth.page.loginId')}</label>
              <input type="text" id="login-username" class="form-control" autocomplete="username" inputmode="email" autocapitalize="none" spellcheck="false" required>
            </div>

            <div class="form-group">
              <label for="login-password" class="form-label">${at('auth.page.password')}</label>
              <input type="password" id="login-password" class="form-control" autocomplete="current-password" required>
            </div>

            <div id="login-error" class="auth-error" role="alert"></div>

            <button type="submit" class="btn btn-primary w-100">${at('auth.page.signIn')}</button>
            <button type="button" class="auth-link" id="forgot-link">${at('auth.reset.forgot')}</button>
          </form>

          <form id="forgot-form" class="auth-form hidden" novalidate>
            <h2 class="auth-form-title" tabindex="-1">${at('auth.reset.title')}</h2>
            <div id="forgot-fields">
              <p class="auth-form-lead">${at('auth.reset.lead')}</p>
              <div class="form-group">
                <label for="forgot-email" class="form-label">${at('auth.page.email')}</label>
                <input type="email" id="forgot-email" class="form-control" autocomplete="email" inputmode="email" autocapitalize="none" spellcheck="false" required>
              </div>
              <div id="forgot-error" class="auth-error" role="alert"></div>
              <button type="submit" class="btn btn-primary w-100">${at('auth.reset.send')}</button>
            </div>
            <p id="forgot-done" class="auth-notice" role="status"></p>
            <button type="button" class="auth-link" data-back>${at('auth.reset.back')}</button>
          </form>

          <form id="reset-form" class="auth-form hidden" novalidate>
            <h2 class="auth-form-title" tabindex="-1">${at('auth.reset.newTitle')}</h2>
            <p id="reset-status" class="auth-form-lead" role="status">${at('auth.reset.checking')}</p>
            <div id="reset-fields" hidden>
              <p id="reset-vault" class="auth-notice" hidden>${at('auth.reset.vault')}</p>
              <div class="form-group">
                <label for="reset-password" class="form-label">${at('auth.reset.newPassword')} <span class="auth-hint">${at('auth.page.passwordHint')}</span></label>
                <div class="auth-pass">
                  <input type="password" id="reset-password" class="form-control" autocomplete="new-password" minlength="8" required>
                  <button type="button" class="auth-pass-toggle" data-for="reset-password" aria-label="${at('auth.page.showPassword')}" aria-pressed="false">${at('auth.page.show')}</button>
                </div>
              </div>
            </div>
            <div id="reset-error" class="auth-error" role="alert"></div>
            <button type="submit" class="btn btn-primary w-100" id="reset-submit" hidden>${at('auth.reset.save')}</button>
            <button type="button" class="btn btn-primary w-100" id="reset-again" hidden>${at('auth.reset.again')}</button>
            <button type="button" class="auth-link" data-back>${at('auth.reset.back')}</button>
          </form>

          <form id="register-form" class="auth-form hidden" novalidate>
            <div class="form-group">
              <label for="register-email" class="form-label">${at('auth.page.email')}</label>
              <input type="email" id="register-email" class="form-control" autocomplete="email" inputmode="email" autocapitalize="none" spellcheck="false" required>
            </div>

            <div class="form-group">
              <label for="register-password" class="form-label">${at('auth.page.password')} <span class="auth-hint">${at('auth.page.passwordHint')}</span></label>
              <div class="auth-pass">
                <input type="password" id="register-password" class="form-control" autocomplete="new-password" minlength="8" required>
                <button type="button" class="auth-pass-toggle" data-for="register-password" aria-label="${at('auth.page.showPassword')}" aria-pressed="false">${at('auth.page.show')}</button>
              </div>
            </div>

            <div class="form-group">
              <label for="register-fullname" class="form-label">${at('auth.page.name')} <span class="auth-hint">${at('auth.page.optional')}</span></label>
              <input type="text" id="register-fullname" class="form-control" autocomplete="name">
            </div>

            <!-- Honeypot: hidden from people, bots fill it in. -->
            <div class="fm-hp" aria-hidden="true" style="position:absolute;left:-10000px;top:auto;width:1px;height:1px;overflow:hidden">
              <label for="register-website">Website</label>
              <input type="text" id="register-website" name="website" tabindex="-1" autocomplete="off">
            </div>

            <div id="register-error" class="auth-error" role="alert"></div>

            <button type="submit" class="btn btn-primary w-100">${at('auth.page.createFree')}</button>
            <p class="auth-fineprint">${at('auth.page.fineprint')}</p>
          </form>
        </div>

        <p class="auth-footer">
          <i class="fas fa-lock" aria-hidden="true"></i>
          <span>${at('auth.page.encrypted')}</span>
          <a href="https://finman.money/privacy/" target="_blank" rel="noopener">${at('privacy.policy')}</a>
        </p>
      </div>
    </div>
  `;

  const authTabs = document.querySelectorAll('.auth-tab');
  const loginForm = document.getElementById('login-form');
  const registerForm = document.getElementById('register-form');

  authTabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      const tabName = tab.dataset.tab;

      authTabs.forEach((other) => {
        other.classList.remove('active');
        other.setAttribute('aria-selected', 'false');
      });
      tab.classList.add('active');
      tab.setAttribute('aria-selected', 'true');

      if (tabName === 'login') {
        loginForm.classList.remove('hidden');
        registerForm.classList.add('hidden');
      } else {
        loginForm.classList.add('hidden');
        registerForm.classList.remove('hidden');
        if (window.FMTrack) window.FMTrack.beacon('register_view');
      }
    });
  });

  const startBtn = document.querySelector(`.auth-tab[data-tab="${startTab}"]`);
  if (startBtn) startBtn.click();
  if (window.FMFamily) window.FMFamily.authNotice();
  if (window.FMVault) {
    if (window.FMFamilyInvite && window.FMFamilyInvite.get()) window.FMVault.preload();
    else document.querySelectorAll('.auth-form').forEach((f) => f.addEventListener('focusin', () => window.FMVault.preload(), { once: true }));
  }

  document.querySelectorAll('.auth-pass-toggle').forEach((btn) => {
    btn.addEventListener('click', () => {
      const input = document.getElementById(btn.dataset.for);
      if (!input) return;
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      btn.textContent = t(show ? 'auth.page.hide' : 'auth.page.show');
      btn.setAttribute('aria-pressed', String(show));
      btn.setAttribute('aria-label', t(show ? 'auth.page.hidePassword' : 'auth.page.showPassword'));
    });
  });

  loginForm.addEventListener('submit', withBusyForm(handleLogin));
  registerForm.addEventListener('submit', withBusyForm(handleRegister));

  document.getElementById('forgot-form').addEventListener('submit', withBusyForm(handleForgotPassword));
  document.getElementById('forgot-link').addEventListener('click', () => {
    const typed = document.getElementById('login-username').value.trim();
    if (typed.includes('@')) document.getElementById('forgot-email').value = typed;
    showAuthForm('forgot-form');
  });
  document.getElementById('reset-again').addEventListener('click', () => showAuthForm('forgot-form'));
  document.querySelectorAll('.auth-link[data-back]').forEach((b) => b.addEventListener('click', () => showAuthForm('login-form')));

  // Source travels with the Google sign-up through the OAuth round trip.
  const googleBtn = document.querySelector('.btn-google');
  if (googleBtn && window.FMTrack) {
    googleBtn.addEventListener('click', () => {
      googleBtn.href = '/api/auth/google?att=' + window.FMTrack.attributionParam();
      window.FMTrack.beacon('google_click');
    });
  }
  if (window.FMTrack) {
    registerForm.addEventListener('input', () => window.FMTrack.formStart(), { once: true });
    window.FMTrack.beacon('login_view');
  }

  revealGoogleSignIn();
}

// Forgot password: two extra forms in the same card. They hide the tabs and the Google button.
function showAuthForm(id) {
  const sideForm = id === 'forgot-form' || id === 'reset-form';
  document.querySelectorAll('.auth-form').forEach((f) => f.classList.toggle('hidden', f.id !== id));
  document.querySelector('.auth-card').classList.toggle('is-reset', sideForm);
  if (id === 'login-form') {
    if (window.location.pathname === '/reset-password') history.replaceState(null, '', '/');
    document.querySelector('.auth-tab[data-tab="login"]').click();
    document.getElementById('login-username').focus();
    return;
  }
  if (id === 'forgot-form') {
    document.getElementById('forgot-fields').hidden = false;
    document.getElementById('forgot-done').textContent = '';
    document.getElementById('forgot-error').textContent = '';
    document.getElementById('forgot-email').focus();
  } else document.querySelector(`#${id} .auth-form-title`).focus();
}

// The key from the letter: /reset-password#reset=<key>&lang=uk. Taken out of the address bar at once,
// so it does not stay in the history or in anything that records page addresses.
function takeResetLink() {
  if (window.location.pathname !== '/reset-password') return { page: false, key: null };
  const h = new URLSearchParams(window.location.hash.slice(1));
  const key = /^[0-9a-f]{64}$/.test(h.get('reset') || '') ? h.get('reset') : null;
  history.replaceState(null, '', '/reset-password');
  let stored = null;
  try { stored = localStorage.getItem('finman_lang'); } catch (_) { /* storage blocked */ }
  if (!stored && window.i18n && ['uk', 'ru'].includes(h.get('lang'))) window.i18n.setLanguage(h.get('lang'));
  return { page: true, key };
}

// A server that never answers left the button on «Creating your account…» for good (25.12.2026):
// after 30 s the request ends, the form shows its connection line, and what was typed stays.
// AbortController: Safari 15 has no AbortSignal.timeout(). The clock starts here, after the key is derived.
async function authFetch(path, body, ms = 30000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    const response = await fetch(path, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: controller.signal
    });
    let data = null;
    try { data = await response.json(); } catch (err) { if (err && err.name === 'AbortError') throw err; }
    return { response, data };
  } finally {
    clearTimeout(timer);
  }
}

async function postAuth(path, body) {
  const { response, data } = await authFetch(path, body);
  return { ok: response.ok && !!data, status: response.status, data };
}

async function handleForgotPassword() {
  const email = document.getElementById('forgot-email').value.trim();
  const errorElement = document.getElementById('forgot-error');
  errorElement.textContent = '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    errorElement.textContent = t('auth.err.email');
    document.getElementById('forgot-email').focus();
    return;
  }
  try {
    const r = await postAuth('/api/auth/forgot-password', { email, lang: window.i18n ? window.i18n.getLanguage() : 'en' });
    if (!r.ok) { errorElement.textContent = authErrorText(r.data, r.status, 'reset'); return; }
    document.getElementById('forgot-fields').hidden = true;
    document.getElementById('forgot-done').textContent = t('auth.reset.sent', { email });
  } catch (error) {
    errorElement.textContent = t('auth.reset.network');
  }
}

async function openResetForm(key) {
  showAuthForm('reset-form');
  const $ = (id) => document.getElementById(id);
  const fail = (text, retry) => {
    $('reset-status').textContent = '';
    $('reset-error').textContent = text;
    $('reset-again').hidden = !retry;
  };
  let info;
  try {
    const r = await postAuth('/api/auth/reset-password/check', { token: key });
    if (!r.ok) return fail(authErrorText(r.data, r.status, 'reset'), r.data && r.data.code === 'RESET_LINK_INVALID');
    info = r.data;
  } catch (error) {
    return fail(t('auth.reset.network'), false);
  }
  $('reset-status').textContent = '';
  $('reset-vault').hidden = !info.hasVault;
  $('reset-fields').hidden = false;
  $('reset-submit').hidden = false;
  $('reset-password').focus();

  $('reset-form').addEventListener('submit', withBusyForm(async () => {
    const password = $('reset-password').value;
    const err = $('reset-error');
    err.textContent = '';
    if (password.length < 8 || (window.FMCrypto && window.FMCrypto.commonPassword(password))) {
      err.textContent = t(password.length < 8 ? 'auth.err.password' : 'auth.err.common');
      $('reset-password').focus();
      return;
    }
    try {
      const r = await postAuth('/api/auth/reset-password', {
        token: key, ...(window.FMVault ? await window.FMVault.prepareReset(info, password) : { password })
      });
      if (!r.ok) {
        err.textContent = authErrorText(r.data, r.status, 'reset');
        if (r.data && r.data.code === 'RESET_LINK_INVALID') {
          $('reset-fields').hidden = true; $('reset-submit').hidden = true; $('reset-again').hidden = false;
        }
        return;
      }
      localStorage.removeItem('token'); // every earlier sign-in has just ended, this browser's too
      showAuthForm('login-form');
      document.getElementById('login-notice').textContent = t('auth.reset.done');
    } catch (error) {
      console.error('Password reset error:', error);
      err.textContent = t('auth.reset.network');
    }
  }));
}

// Shown when the token exists but the server could not be reached (network
// error, 429, 5xx). Keeps the session instead of bouncing to the login page.
function renderConnectionError(message) {
  const app = document.getElementById('app');
  app.innerHTML = `
    <div class="auth-container">
      <div class="auth-card">
        <div class="auth-header">
          <h1>Finman</h1>
          <p>We could not reach the server.</p>
        </div>
        <p class="fm-error-detail">${escapeHtmlShell(message || 'Please check your connection and try again.')}</p>
        <div class="fm-error-actions">
          <button class="btn btn-primary" id="retry-btn" type="button">Try again</button>
          <button class="btn btn-outline" id="error-logout-btn" type="button">Sign out</button>
        </div>
      </div>
    </div>
  `;
  document.getElementById('retry-btn').addEventListener('click', () => initApp());
  document.getElementById('error-logout-btn').addEventListener('click', logout);
}

// Submit handler wrapper: the form's submit button stays disabled while the
// request is in flight, so a double click cannot send it twice.
function withBusyForm(handler) {
  return (e) => {
    e.preventDefault();
    const form = e.currentTarget || e.target;
    if (typeof UI !== 'undefined' && UI && typeof UI.busy === 'function') {
      return UI.busy(form, () => handler(e)).catch((err) => console.error(err));
    }
    return handler(e);
  };
}

// Sign-in and sign-up errors are worded here, in the language of the screen; the server's own
// message is English (for API clients) and is never shown.
const AUTH_ERROR_KEYS = {
  AUTH_INVALID: 'auth.err.invalid',
  AUTH_RATE_LIMIT: 'auth.err.tooMany',
  SIGNUP_RATE_LIMIT: 'auth.err.tooManySignups',
  RESET_RATE_LIMIT: 'auth.reset.tooMany',
  RESET_LINK_INVALID: 'auth.reset.invalid',
  RATE_LIMIT: 'auth.err.busy',
  SIGNUP_FIELDS: 'auth.err.fields',
  SIGNUP_EMAIL: 'auth.err.email',
  SIGNUP_USERNAME: 'auth.err.email',
  SIGNUP_PASSWORD: 'auth.err.password',
  SIGNUP_USERNAME_TAKEN: 'auth.err.emailTaken',
  SIGNUP_EMAIL_TAKEN: 'auth.err.emailTaken',
};
function authErrorText(data, status, form) {
  const key = AUTH_ERROR_KEYS[data && data.code];
  if (key) return t(key);
  if (form === 'reset') return t(status === 429 ? 'auth.reset.tooMany' : 'auth.reset.failed', { status });
  if (status === 401) return t('auth.err.invalid');
  if (status === 429) return t(form === 'register' ? 'auth.err.tooManySignups' : 'auth.err.tooMany');
  return t(form === 'register' ? 'auth.err.registerFailed' : 'auth.err.loginFailed', { status });
}

async function handleLogin(e) {
  e.preventDefault();

  const username = document.getElementById('login-username').value;
  const password = document.getElementById('login-password').value;
  const errorElement = document.getElementById('login-error');

  if (!username || !password) {
    errorElement.textContent = t('auth.err.fields');
    return;
  }

  try {
    const { response, data } = await authFetch('/api/auth/login', {
      username,
      password: window.FMVault ? (await window.FMVault.prepareLogin(username, password)).password : password,
    });

    if (!response.ok) {
      errorElement.textContent = authErrorText(data, response.status, 'login');
      return;
    }

    localStorage.setItem('token', data.token);
    try { localStorage.setItem('fm_returning', '1'); } catch (_) { /* private mode */ }

    appState.isAuthenticated = true;
    appState.user = data.user;

    await initApp(); // the form stays busy until the app is open: a second press started a second sign-in
  } catch (error) {
    console.error('Sign-in error:', error);
    errorElement.textContent = error && error.status ? authErrorText(null, error.status, 'login') : t('auth.err.loginNetwork');
  }
}

async function handleRegister(e) {
  e.preventDefault();

  const email = document.getElementById('register-email').value.trim();
  const fullName = document.getElementById('register-fullname').value.trim();
  const password = document.getElementById('register-password').value;
  const errorElement = document.getElementById('register-error');

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    errorElement.textContent = t('auth.err.email');
    document.getElementById('register-email').focus();
    return;
  }

  if (password.length < 8) {
    errorElement.textContent = t('auth.err.password');
    document.getElementById('register-password').focus();
    return;
  }
  if (window.FMCrypto && window.FMCrypto.commonPassword(password)) {
    errorElement.textContent = t('auth.err.common');
    document.getElementById('register-password').focus();
    return;
  }
  errorElement.textContent = '';
  const submit = document.querySelector('#register-form button[type=submit]');
  const label = submit.textContent;
  submit.textContent = t('auth.page.creating');
  let done = false;

  try {
    const { response, data } = await authFetch('/api/auth/register', {
      email,
      ...(window.FMVault ? await window.FMVault.prepareRegister(email, password) : { password }),
      ...(fullName ? { fullName } : {}),
      website: (document.getElementById('register-website') || {}).value || '',
      attribution: window.FMTrack ? window.FMTrack.attribution() : null,
    });

    if (!response.ok) {
      errorElement.textContent = authErrorText(data, response.status, 'register');
      if (window.FMTrack) window.FMTrack.beacon('register_error', { status: response.status });
      return;
    }
    if (!data || !data.token) {
      errorElement.textContent = t('auth.err.registerFailed', { status: response.status });
      return;
    }

    localStorage.setItem('token', data.token);
    try { localStorage.setItem('fm_returning', '1'); } catch (_) { /* private mode */ }
    if (window.FirstRun) window.FirstRun.track('signup_done', { method: 'email' });

    if (window.FMVault) window.FMVault.prefetch();

    appState.isAuthenticated = true;
    appState.user = data.user;
    done = true;

    // Awaited: the button came back to life a second later, and a second press replaced the key salt
    // in the middle of making the vault (22.12).
    await initApp();
  } catch (error) {
    console.error('Registration error:', error);
    errorElement.textContent = t('auth.err.registerNetwork');
  } finally {
    if (!done) submit.textContent = label;
  }
}

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------
async function renderDashboard() {
  const mainContent = document.getElementById('main-content');

  // First run: an empty account gets the start screen (import / demo / manual).
  if (window.FirstRun && typeof window.FirstRun.beforeDashboard === 'function') {
    try {
      if (await window.FirstRun.beforeDashboard(mainContent)) return;
    } catch (error) { console.error('First-run screen failed:', error); }
  }

  const recentTransactions = await fetchTransactions({ limit: 5 });
  const statsData = (await fetchTransactionStats()) || {};
  if (appState.currentPage !== 'dashboard') return; // another page was opened meanwhile: do not draw over it

  const accountsHtml = appState.accounts.map((account) => `
    <div class="account-summary">
      <div class="account-info">
        <div class="account-icon">
          <i class="fas ${getAccountIcon(account.account_type)}"></i>
        </div>
        <div class="account-details">
          <h3 class="account-name">${escapeHtmlShell(account.name)}</h3>
          <p class="account-number">${escapeHtmlShell(account.account_number || '')}</p>
        </div>
      </div>
      <div class="account-balance">${escapeHtmlShell(fmFormatCurrency(account.balance, account.currency))}</div>
    </div>
  `).join('') || (window.FMEmpty ? FMEmpty.html({
    icon: 'fa-wallet', compact: true,
    title: t('empty.accounts.title'), body: t('empty.accounts.body'),
    primary: { label: t('empty.action.addAccount'), do: 'add-account', icon: 'fa-plus' }
  }) : '<p>You have no accounts yet. <a href="#" class="add-account-link">Add an account</a></p>');

  const transactionsHtml = recentTransactions.length > 0
    ? recentTransactions.map((transaction) => `
      <div class="transaction-item">
        <div class="transaction-info">
          <div class="transaction-date">${escapeHtmlShell(formatDate(transaction.date))}</div>
          <div class="transaction-description">${escapeHtmlShell(transaction.description || '')}</div>
          <div class="transaction-category">${escapeHtmlShell(transaction.category || '')}</div>
        </div>
        <div class="transaction-amount ${transaction.type === 'income' ? 'income' : 'expense'}">
          ${escapeHtmlShell(fmFormatCurrency(transaction.amount, typeof transactionCurrency === 'function' ? transactionCurrency(transaction) : transaction.currency))}
        </div>
      </div>
    `).join('')
    : (window.FMEmpty ? FMEmpty.html({
      icon: 'fa-receipt', compact: true,
      title: t('empty.transactions.title'), body: t('empty.transactions.body'),
      primary: { label: t('empty.action.import'), do: 'import', icon: 'fa-file-import' },
      secondary: { label: t('empty.action.addTransaction'), do: 'add-transaction' }
    }) : '<p>You have no transactions yet. <a href="#" class="add-transaction-link">Add a transaction</a></p>');

  // ---- Signature hero ----
  // Balance: the server's figure converted into the base currency; without it,
  // one line per account currency (never a cross-currency sum).
  const hasTotal = statsData.totalBalance != null && Number.isFinite(Number(statsData.totalBalance));
  const balanceCurrency = statsData.balanceCurrency || appState.baseCurrency;
  const totalBalance = hasTotal ? Number(statsData.totalBalance) : 0;
  const balanceText = hasTotal
    ? fmFormatCurrency(totalBalance, balanceCurrency)
    : formatTotals(statsData.balanceByCurrency, balanceCurrency);
  // Cash flow per currency (opening balances and transfers excluded).
  const flowCurrency = statsData.currency || appState.baseCurrency;
  const monthIn = Number(statsData.monthlyIncome) || 0;
  const monthOut = Number(statsData.monthlyExpense) || 0;
  const netFlow = monthIn - monthOut;
  const flowUp = netFlow >= 0;
  const incomeText = statsData.incomeByCurrency
    ? formatTotals(statsData.incomeByCurrency, flowCurrency) : fmFormatCurrency(monthIn, flowCurrency);
  const expenseText = statsData.expenseByCurrency
    ? formatTotals(statsData.expenseByCurrency, flowCurrency) : fmFormatCurrency(monthOut, flowCurrency);
  const netText = statsData.mixedCurrencies
    ? formatTotals(netByCurrency(statsData.incomeByCurrency, statsData.expenseByCurrency), flowCurrency)
    : fmFormatCurrency(Math.abs(netFlow), flowCurrency);
  const noActivity = monthIn === 0 && monthOut === 0;
  // The current month is empty: the strip shows the latest month with records and says so.
  const shown = /^\d{4}-\d{2}$/.test(statsData.shownMonth || '') ? new Date(Number(statsData.shownMonth.slice(0, 4)), Number(statsData.shownMonth.slice(5)) - 1, 1) : null;
  const shownName = shown ? shown.toLocaleDateString('en-CA', { month: 'long', year: 'numeric' }) : '';
  const aiInsight = (noActivity && window.FirstRun && typeof window.FirstRun.emptyInsight === 'function')
    ? window.FirstRun.emptyInsight()
    : (typeof getDashboardInsight === 'function')
    ? getDashboardInsight(statsData)
    : shown
      ? (flowUp ? `You spent less than you earned in ${shownName}.` : `Spending exceeded income in ${shownName}. The categories below show where it went.`)
    : (flowUp
        ? 'You are spending less than you earn this month, so your balance is growing.'
        : 'Spending exceeded income this month. Check the categories to get back on track.');
  const symbol = currencySymbol(balanceCurrency);

  // ---- STATEMENT DESK Home (24.11): Month strip, ruled rows, First steps rail ----
  const frState = (window.FirstRun && window.FirstRun.state) || {};
  const isExample = Boolean(frState.demo);
  const now = new Date();
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const monthName = now.toLocaleDateString('en-CA', { month: 'long', year: 'numeric' });
  const outShare = monthIn > 0 ? Math.min(100, Math.round(monthOut / monthIn * 100)) : (monthOut > 0 ? 100 : 0);
  const todayShare = Math.round(now.getDate() / daysInMonth * 100);
  // The charts add up one currency: say which, when the person has accounts in two.
  const chartNote = statsData.mixedCurrencies || Object.keys(statsData.balanceByCurrency || {}).length > 1 ? ` (${escapeHtmlShell(flowCurrency)} accounts only)` : '';
  const leftText = statsData.mixedCurrencies ? netText : fmFormatCurrency(netFlow, flowCurrency);
  const flowSymbol = currencySymbol(flowCurrency);
  const legend = shown
    ? `Your latest month with records. Nothing is recorded for ${now.toLocaleDateString('en-CA', { month: 'long' })} yet.`
    : noActivity
    ? 'Nothing recorded this month yet. Add one entry and this line starts filling.'
    : (monthIn > 0 && monthOut > monthIn
      ? `${statsData.mixedCurrencies ? flowCurrency + ' only: ' : ''}More went out than came in · day ${now.getDate()} of ${daysInMonth}`
      : monthIn > 0
      ? `${statsData.mixedCurrencies ? flowCurrency + ' only: ' : ''}${outShare}% of what came in has gone out · day ${now.getDate()} of ${daysInMonth}`
      : `Money went out with nothing recorded coming in · day ${now.getDate()} of ${daysInMonth}`);

  const rowsTx = recentTransactions.length > 0
    ? `<ul class="sd-rows">${recentTransactions.map((tx) => `
        <li class="sd-row${window.FMAvatar ? ' sd-row-av' : ''}"${tx.type === 'transfer' || tx.type === 'opening' ? '' : ` data-open-tx="${escapeHtmlShell(tx.id)}" tabindex="0"`}>
          ${window.FMAvatar ? FMAvatar.html(tx) : ''}
          <span class="sd-row-main">${escapeHtmlShell(tx.description || tx.category || 'Transaction')}</span>
          <span class="sd-row-amt ${tx.type === 'income' ? 'in' : 'out'}">${escapeHtmlShell(fmFormatCurrency(tx.amount, typeof transactionCurrency === 'function' ? transactionCurrency(tx) : tx.currency))}</span>
          <span class="sd-row-sub">${escapeHtmlShell(formatDate(tx.date))}${tx.category ? ' · ' + escapeHtmlShell(tx.subcategory ? tx.category + ' › ' + String(tx.subcategory).split(' › ').pop() : tx.category) : ''}</span>
        </li>`).join('')}</ul>`
    : transactionsHtml;
  const rowsAcc = appState.accounts.length
    ? `<ul class="sd-rows">${appState.accounts.map((account) => `
        <li class="sd-row" data-open-account="${escapeHtmlShell(account.id)}" tabindex="0">
          <span class="sd-row-main"><i class="fas ${getAccountIcon(account.account_type)}" aria-hidden="true" style="color:var(--sd-ink-3);margin-right:8px"></i>${escapeHtmlShell(account.name)}</span>
          <span class="sd-row-amt">${escapeHtmlShell(fmFormatCurrency(account.balance, account.currency))}</span>
          <span class="sd-row-sub">${escapeHtmlShell(account.bank_name || account.account_number || (account.is_demo ? 'Example account' : ''))}</span>
        </li>`).join('')}</ul>`
    : accountsHtml;

  mainContent.innerHTML = `
    <header class="sd-head">
      <div>
        <p class="sd-head-kicker">${escapeHtmlShell(monthName)}</p>
        <h1>Home</h1>
      </div>
      ${isExample ? '<span class="sd-chip sd-chip-example" title="A sample household, not your money"><i class="fas fa-flask" aria-hidden="true"></i> Example</span>' : ''}
      <div class="sd-head-actions">
        <button type="button" class="btn btn-outline" id="sd-head-import"><i class="fas fa-file-arrow-up" aria-hidden="true"></i> Import statement</button>
        <button type="button" class="btn btn-primary" id="add-transaction-btn"><i class="fas fa-plus" aria-hidden="true"></i> Add</button>
      </div>
    </header>

    <section class="sd-card sd-strip fm-hero" aria-label="${shown ? escapeHtmlShell(shownName) : 'This month'}">
      <div>
        <p class="sd-strip-label">${shown ? `Left in ${escapeHtmlShell(shownName)}` : 'Left this month'}</p>
        ${statsData.mixedCurrencies
          ? `<div class="sd-big">${escapeHtmlShell(leftText)}</div>`
          : `<div class="sd-big fm-hero-figure${netFlow < 0 ? ' is-neg' : ''}" id="hero-networth" data-countup="${netFlow}"><span class="fm-hero-currency">${escapeHtmlShell(flowSymbol)}</span><span class="fm-hero-amount">${formatPlainNumber(netFlow)}</span></div>`}
      </div>
      <dl class="sd-figs">
        <div><dt>Came in</dt><dd class="in">${escapeHtmlShell(incomeText)}</dd></div>
        <div><dt>Went out</dt><dd class="out">${escapeHtmlShell(expenseText)}</dd></div>
        <div><dt>All accounts</dt><dd>${escapeHtmlShell(balanceText)}</dd></div>
      </dl>
      <div class="sd-ruler" role="img" aria-label="${escapeHtmlShell(legend)}">
        <span class="sd-ruler-out" style="--w:${outShare}%"></span>
        ${shown ? '' : `<span class="sd-ruler-today" style="--d:${todayShare}%" data-label="today"></span>`}
      </div>
      <p class="sd-ruler-legend">${escapeHtmlShell(legend)}</p>
    </section>

    <div class="sd-home">
      <div class="sd-main">
        <section class="sd-card" aria-labelledby="sd-tx-h">
          <div class="sd-card-head"><h2 id="sd-tx-h">Recent transactions</h2><a href="/transactions" class="sd-more" id="view-all-transactions">See all</a></div>
          ${rowsTx}
        </section>
        <section class="sd-card" aria-labelledby="sd-acc-h">
          <div class="sd-card-head"><h2 id="sd-acc-h">Accounts</h2><button type="button" class="sd-more" id="add-account-btn">Add account</button></div>
          ${rowsAcc}
        </section>
        <div class="dashboard-charts">
          <div class="chart-container">
            <h2>Income and expenses${chartNote}</h2>
            <div class="fm-chart-canvas"><canvas id="income-expense-chart"></canvas></div>
          </div>
          <div class="chart-container">
            <h2>Where it went${chartNote}</h2>
            <div class="fm-chart-canvas"><canvas id="expense-categories-chart"></canvas></div>
          </div>
        </div>
      </div>
      <aside class="sd-aside" id="sd-aside" aria-label="Next steps and tips">
        <div id="sd-steps-holder"></div>
        <section class="fm-insight-card" aria-label="AI CFO">
          <span class="fm-insight-label"><span class="fm-insight-dot"></span> AI CFO</span>
          <p class="fm-insight-text">${aiInsight}</p>
          <div class="fm-insight-foot">
            <button class="btn btn-sm" id="hero-ai-more" type="button">Ask the AI CFO</button>
            <a class="btn btn-sm fm-hero-mm" href="/money-map" data-page="money-map">Money map</a>
          </div>
        </section>
      </aside>
    </div>
  `;

  // Phone, nothing of their own yet: First steps go above the example's figures (they were below the
  // fold, 29.12) and the «Ask Finman» button folds to its icon so it does not sit on the step.
  const fresh = !(Number(frState.ownTransactions) > 0);
  document.body.classList.toggle('fm-fresh', fresh);
  if (fresh && window.matchMedia && window.matchMedia('(max-width: 1023px)').matches) {
    const strip = mainContent.querySelector('.sd-strip');
    const steps = document.getElementById('sd-steps-holder');
    if (strip && steps) strip.before(steps);
  }
  if (window.FMSteps && typeof window.FMSteps.render === 'function') {
    try { await window.FMSteps.render(document.getElementById('sd-steps-holder'), frState); } catch (error) { console.error('First steps failed:', error); }
    if (appState.currentPage !== 'dashboard') return;
  }
  const headImport = document.getElementById('sd-head-import');
  if (headImport) headImport.addEventListener('click', () => {
    if (typeof showImportWizard === 'function') showImportWizard({});
    else navigateTo('transactions');
  });

  if (typeof initCharts === 'function') {
    try { initCharts(statsData); } catch (error) { console.error('Charts failed to render:', error); }
  }

  animateHeroNetWorth();

  if (window.FirstRun && typeof window.FirstRun.afterDashboard === 'function') {
    try { window.FirstRun.afterDashboard(mainContent); } catch (error) { console.error('First-run banners failed:', error); }
  }

  // Habit loop: progress checklist, streak, invite, push and AI CFO tips.
  if (window.Engage && typeof window.Engage.afterDashboard === 'function') {
    try { window.Engage.afterDashboard(mainContent); } catch (error) { console.error('Engagement panel failed:', error); }
  }

  const heroMm = mainContent.querySelector('.fm-hero-mm');
  if (heroMm) heroMm.addEventListener('click', (e) => { e.preventDefault(); navigateTo('money-map'); });
  const heroAiBtn = document.getElementById('hero-ai-more');
  if (heroAiBtn) {
    heroAiBtn.addEventListener('click', () => {
      if (typeof window !== 'undefined' && window.AIAssistant && typeof window.AIAssistant.open === 'function') {
        window.AIAssistant.open();
      } else if (typeof window !== 'undefined' && typeof window.toggleAIPanel === 'function') {
        window.toggleAIPanel();
      }
    });
  }

  document.getElementById('add-account-btn').addEventListener('click', () => {
    showAddAccountModal();
  });

  document.getElementById('add-transaction-btn').addEventListener('click', () => {
    showAddTransactionModal();
  });

  document.getElementById('view-all-transactions').addEventListener('click', (e) => {
    e.preventDefault();
    navigateTo('transactions');
  });

  document.querySelectorAll('.add-account-link').forEach((link) => {
    link.addEventListener('click', (e) => {
      e.preventDefault();
      showAddAccountModal();
    });
  });

  document.querySelectorAll('.add-transaction-link').forEach((link) => {
    link.addEventListener('click', (e) => {
      e.preventDefault();
      showAddTransactionModal();
    });
  });
}

// ---------------------------------------------------------------------------
// Accounts
// ---------------------------------------------------------------------------
async function renderAccountsPage() {
  const mainContent = document.getElementById('main-content');

  await fetchAccounts();

  mainContent.innerHTML = `
    <div class="page-header">
      <h1 class="page-title">Accounts</h1>
      <button id="add-account-btn" class="btn btn-primary">
        <i class="fas fa-plus"></i> Add account
      </button>
    </div>

    <div class="accounts-container">
      <div id="accounts-list" class="card-grid">
        ${appState.accounts.length > 0 ? renderAccountsList(appState.accounts) : window.FMEmpty ? FMEmpty.html({
          icon: 'fa-wallet',
          title: t('empty.accounts.title'), body: t('empty.accounts.body'),
          primary: { label: t('empty.action.addAccount'), id: 'empty-add-account-btn', icon: 'fa-plus' }
        }) : `
          <div class="empty-state">
            <div class="empty-state-icon">
              <i class="fas fa-wallet"></i>
            </div>
            <h2>No accounts yet</h2>
            <p>Add your first account to start tracking your money</p>
            <button id="empty-add-account-btn" class="btn btn-primary">
              <i class="fas fa-plus"></i> Add account
            </button>
          </div>
        `}
      </div>
    </div>
  `;

  document.getElementById('add-account-btn').addEventListener('click', () => {
    showAddAccountModal();
  });

  const emptyAddAccountBtn = document.getElementById('empty-add-account-btn');
  if (emptyAddAccountBtn) {
    emptyAddAccountBtn.addEventListener('click', () => {
      showAddAccountModal();
    });
  }

  document.querySelectorAll('[data-account-action]').forEach((button) => {
    button.addEventListener('click', handleAccountAction);
  });
}

function renderAccountsList(accounts) {
  return accounts.map((account) => `
    <div class="account-card card" data-account-id="${escapeHtmlShell(account.id)}" data-open-account="${escapeHtmlShell(account.id)}">
      <div class="account-header">
        <div class="account-icon">
          <i class="fas ${getAccountIcon(account.account_type)}"></i>
        </div>
        <div class="account-details">
          <h3 class="account-name">${escapeHtmlShell(account.name)}</h3>
          <p class="account-number">${escapeHtmlShell(account.account_number || 'No account number')}</p>
        </div>
      </div>

      <div class="account-balance">
        ${escapeHtmlShell(fmFormatCurrency(account.balance, account.currency))}
      </div>

      <div class="account-info">
        <p class="account-bank">${escapeHtmlShell(account.bank_name || 'Personal account')}</p>
        <p class="account-type">${getAccountTypeName(account.account_type)}</p>
      </div>

      <div class="account-actions">
        <button class="btn btn-sm btn-outline" data-account-action="view" data-account-id="${escapeHtmlShell(account.id)}">
          <i class="fas fa-eye"></i> Details
        </button>
        <button class="btn btn-sm btn-outline" data-account-action="edit" data-account-id="${escapeHtmlShell(account.id)}">
          <i class="fas fa-edit"></i> Edit
        </button>
        <button class="btn btn-sm btn-danger" data-account-action="delete" data-account-id="${escapeHtmlShell(account.id)}">
          <i class="fas fa-trash"></i> Delete
        </button>
      </div>
    </div>
  `).join('');
}

// ---------------------------------------------------------------------------
// Transactions
// ---------------------------------------------------------------------------
async function renderTransactionsPage() {
  const mainContent = document.getElementById('main-content');

  const transactions = await fetchTransactions(appState.filters);
  const categories = await fetchCategories();
  const f = appState.filters || {};
  const filtered = Boolean(f.startDate || f.endDate || f.accountId || f.category || f.type || f.search || f.supplier || f.tag);
  const sugg = typeof fetchTxSuggestions === 'function' ? await fetchTxSuggestions() : { suppliers: [], tags: [] };
  // Supplier / tag filter: the total of what is shown (one line per currency).
  let filterTotal = '';
  if (f.supplier || f.tag) {
    const byCur = new Map();
    for (const tx of transactions) {
      if (tx.type !== 'expense' && tx.type !== 'income') continue;
      const cur = typeof transactionCurrency === 'function' ? transactionCurrency(tx) : tx.currency;
      byCur.set(cur, (byCur.get(cur) || 0) + Number(tx.amount || 0));
    }
    filterTotal = [...byCur.entries()].map(([cur, v]) => fmFormatCurrency(Math.round(v * 100) / 100, cur)).join(' · ');
  }
  // 50 rows is a page, not the number of transactions the person has.
  const pageNo = Number(f.page) || 1;
  const more = transactions.length >= 50;
  const shown = (more || pageNo > 1) && transactions.length ? `${(pageNo - 1) * 50 + 1}–${(pageNo - 1) * 50 + transactions.length}` : String(transactions.length);
  // Opened from an account (a tap on its row or «Details»): say which one, one tap back to all.
  const onlyAccount = f.accountId ? (appState.accounts || []).find((a) => String(a.id) === String(f.accountId)) : null;

  mainContent.innerHTML = `
    <div class="page-header">
      <h1 class="page-title">Transactions</h1>
      ${onlyAccount ? `<span class="sd-chip sd-chip-account">${escapeHtmlShell(onlyAccount.name)} <button type="button" class="sd-linkbtn" id="tx-all-accounts">Show all accounts</button></span>` : ''}
      <button id="add-transaction-btn" class="btn btn-primary">
        <i class="fas fa-plus"></i> Add transaction
      </button>
    </div>

    <div class="filters-container card">
      <div class="filters-header">
        <h2>Filters</h2>
        <button id="toggle-filters-btn" class="btn btn-sm btn-outline">
          <i class="fas fa-filter"></i> Show filters
        </button>
      </div>

      <div id="filters-form" class="filters-form hidden">
        <div class="filters-row">
          <div class="form-group">
            <label for="filter-date-start" class="form-label">From</label>
            <input type="date" id="filter-date-start" class="form-control" value="${escapeHtmlShell(appState.filters.startDate || '')}">
          </div>

          <div class="form-group">
            <label for="filter-date-end" class="form-label">To</label>
            <input type="date" id="filter-date-end" class="form-control" value="${escapeHtmlShell(appState.filters.endDate || '')}">
          </div>

          <div class="form-group">
            <label for="filter-account" class="form-label">Account</label>
            <select id="filter-account" class="form-control">
              <option value="">All accounts</option>
              ${appState.accounts.map((account) => `
                <option value="${escapeHtmlShell(account.id)}" ${appState.filters.accountId == account.id ? 'selected' : ''}>
                  ${escapeHtmlShell(account.name)}
                </option>
              `).join('')}
            </select>
          </div>
        </div>

        <div class="filters-row">
          <div class="form-group">
            <label for="filter-category" class="form-label">Category</label>
            <select id="filter-category" class="form-control">
              <option value="">All categories</option>
              ${categories.map((category) => `
                <option value="${escapeHtmlShell(category)}" ${appState.filters.category === category ? 'selected' : ''}>
                  ${escapeHtmlShell(category)}
                </option>
              `).join('')}
            </select>
          </div>

          <div class="form-group">
            <label for="filter-type" class="form-label">Type</label>
            <select id="filter-type" class="form-control">
              <option value="">All types</option>
              <option value="income" ${appState.filters.type === 'income' ? 'selected' : ''}>Income</option>
              <option value="expense" ${appState.filters.type === 'expense' ? 'selected' : ''}>Expenses</option>
            </select>
          </div>

          <div class="form-group">
            <label for="filter-search" class="form-label">Search</label>
            <input type="text" id="filter-search" class="form-control" placeholder="Description, supplier, note, tag or category" value="${escapeHtmlShell(appState.filters.search || '')}">
          </div>
        </div>

        <div class="filters-row">
          <div class="form-group">
            <label for="filter-supplier" class="form-label">Supplier</label>
            <input type="text" id="filter-supplier" class="form-control" list="filter-supplier-list" autocomplete="off" placeholder="All suppliers" value="${escapeHtmlShell(appState.filters.supplier || '')}">
            <datalist id="filter-supplier-list">${sugg.suppliers.map((v) => `<option value="${escapeHtmlShell(v)}">`).join('')}</datalist>
          </div>

          <div class="form-group">
            <label for="filter-tag" class="form-label">Tag</label>
            <input type="text" id="filter-tag" class="form-control" list="filter-tag-list" autocomplete="off" placeholder="All tags" value="${escapeHtmlShell(appState.filters.tag || '')}">
            <datalist id="filter-tag-list">${sugg.tags.map((v) => `<option value="${escapeHtmlShell(v)}">`).join('')}</datalist>
          </div>
        </div>

        <div class="filters-actions">
          <button id="apply-filters-btn" class="btn btn-primary">Apply</button>
          <button id="reset-filters-btn" class="btn btn-outline">Reset</button>
        </div>
      </div>
    </div>

    <div class="transactions-container card">
      <div class="transactions-header">
        <div class="transactions-summary">
          <span>${more || pageNo > 1 ? 'Transactions shown' : 'Transactions found'}: <strong id="transactions-count">${shown}</strong></span>
          ${filterTotal ? `<span class="tx-filter-total">${escapeHtmlShell(f.tag ? '#' + f.tag : f.supplier)} · total <strong id="transactions-filter-total">${escapeHtmlShell(filterTotal)}</strong></span>` : ''}
        </div>
        <div class="transactions-actions">
          <button id="import-transactions-btn" class="btn btn-sm btn-outline">
            <i class="fas fa-file-arrow-up" aria-hidden="true"></i> Import statement
          </button>
        </div>
      </div>

      <div class="table-container">
        <table class="table transactions-table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Description</th>
              <th>Category</th>
              <th>Account</th>
              <th class="text-right">Amount</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody id="transactions-list">
            ${transactions.length > 0 ? renderTransactionsList(transactions) : window.FMEmpty ? `
              <tr><td colspan="6">${filtered ? FMEmpty.html({
                icon: 'fa-filter', compact: true,
                title: t('empty.transactions.filteredTitle'), body: t('empty.transactions.filteredBody'),
                primary: { label: t('empty.transactions.clearFilters'), id: 'empty-clear-filters-btn' }
              }) : FMEmpty.html({
                icon: 'fa-receipt',
                title: t('empty.transactions.title'), body: t('empty.transactions.body'),
                primary: { label: t('empty.action.import'), do: 'import', icon: 'fa-file-import' },
                secondary: { label: t('empty.action.addTransaction'), do: 'add-transaction' }
              })}</td></tr>
            ` : `
              <tr>
                <td colspan="6" class="text-center">
                  <div class="empty-state-mini">
                    <p>No transactions found</p>
                  </div>
                </td>
              </tr>
            `}
          </tbody>
        </table>
      </div>

      <div class="pagination-container" id="pagination-container">
        ${renderPagination(appState.filters.page, transactions.length >= 50)}
      </div>
    </div>
  `;

  document.getElementById('add-transaction-btn').addEventListener('click', () => {
    showAddTransactionModal();
  });

  const allAccountsBtn = document.getElementById('tx-all-accounts');
  if (allAccountsBtn) allAccountsBtn.addEventListener('click', () => {
    appState.filters = Object.assign({}, appState.filters, { accountId: null, page: 1 });
    renderTransactionsPage();
  });
  document.getElementById('toggle-filters-btn').addEventListener('click', toggleFilters);
  document.getElementById('apply-filters-btn').addEventListener('click', applyTransactionFilters);
  document.getElementById('reset-filters-btn').addEventListener('click', resetTransactionFilters);
  if (window.FMEmpty) FMEmpty.bind(mainContent, { 'empty-clear-filters-btn': resetTransactionFilters });
  // 04.12: the same «Import statement» as on Home (PDF, photo, CSV, OFX through the wizard); it used to open a CSV-only form here.
  document.getElementById('import-transactions-btn').addEventListener('click', () => {
    if (typeof showImportWizard === 'function') showImportWizard({});
    else showImportTransactionsModal();
  });

  document.querySelectorAll('.pagination-link').forEach((button) => {
    button.addEventListener('click', (e) => {
      e.preventDefault();
      if (button.classList.contains('disabled')) return;

      const page = parseInt(button.dataset.page);
      appState.filters.page = page;
      renderTransactionsPage();
    });
  });

  document.querySelectorAll('[data-transaction-action]').forEach((button) => {
    button.addEventListener('click', handleTransactionAction);
  });
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------
function renderSettingsPage() {
  const mainContent = document.getElementById('main-content');
  const user = appState.user || {};

  mainContent.innerHTML = `
    <div class="page-header">
      <h1 class="page-title">Settings</h1>
    </div>

    <div class="settings-container">
      <div class="card">
        <h2 class="card-title">Profile</h2>

        <form id="profile-form" class="settings-form">
          <div class="form-group">
            <label for="settings-username" class="form-label">Username</label>
            <input type="text" id="settings-username" class="form-control" value="${escapeHtmlShell(user.username || '')}" disabled>
          </div>

          <div class="form-group">
            <label for="settings-email" class="form-label">Email</label>
            <input type="email" id="settings-email" class="form-control" value="${escapeHtmlShell(user.email || '')}">
            <p class="form-hint" id="settings-email-hint" hidden>${escapeHtmlShell(trShell('account.email.social', 'This is the address you sign in with through Google or Apple. It cannot be changed here.'))}</p>
          </div>

          <div class="form-group" id="settings-email-password-group" hidden>
            <label for="settings-email-password" class="form-label">${escapeHtmlShell(trShell('account.email.password', 'Current password (needed to change the email)'))}</label>
            <input type="password" id="settings-email-password" class="form-control" autocomplete="current-password">
          </div>

          <div class="form-group">
            <label for="settings-fullname" class="form-label">Full name</label>
            <input type="text" id="settings-fullname" class="form-control" value="${escapeHtmlShell(user.fullName || user.full_name || '')}">
          </div>

          <button type="submit" class="btn btn-primary">Save</button>
        </form>
      </div>

      <div class="card" id="password-card">
        <h2 class="card-title">Change password</h2>

        <form id="password-form" class="settings-form">
          <div class="form-group">
            <label for="settings-current-password" class="form-label">Current password</label>
            <input type="password" id="settings-current-password" class="form-control" autocomplete="current-password" required>
          </div>

          <div class="form-group">
            <label for="settings-new-password" class="form-label">New password</label>
            <input type="password" id="settings-new-password" class="form-control" autocomplete="new-password" required>
          </div>

          <div class="form-group">
            <label for="settings-confirm-password" class="form-label">Confirm new password</label>
            <input type="password" id="settings-confirm-password" class="form-control" autocomplete="new-password" required>
          </div>

          <button type="submit" class="btn btn-primary">Change password</button>
        </form>
      </div>

      ${window.FMVault && window.FMVault.status().mode === 'vault' ? `
      <div class="card" id="vault-card">
        <h2 class="card-title">${escapeHtmlShell(trShell('vault.title', 'Encryption'))}</h2>
        <div class="fmv-status">
          <div class="fmv-lock" aria-hidden="true"><i class="fas fa-lock"></i></div>
          <p>${escapeHtmlShell(trShell('vault.on', 'Your data is end-to-end encrypted. It is encrypted on this device before it reaches our server, and only you hold the key. Finman staff cannot read it.'))}
          <a href="https://finman.money/security" target="_blank" rel="noopener">${escapeHtmlShell(trShell('vault.how', 'How it works'))}</a></p>
        </div>
        <div class="fmv-other" id="vault-protect-slot" hidden></div>
        <div class="fm-link-grid">
          <button class="btn btn-outline" type="button" id="vault-new-rk"><i class="fas fa-key" aria-hidden="true"></i> ${escapeHtmlShell(trShell('vault.newRk', 'New recovery key'))}</button>
          <button class="btn btn-outline" type="button" id="vault-lock"><i class="fas fa-lock" aria-hidden="true"></i> ${escapeHtmlShell(trShell('vault.lock', 'Lock on this device'))}</button>
        </div>
      </div>` : ''}

      <div class="card" id="emails">
        <h2 class="card-title">Emails</h2>
        <div class="settings-section fm-email-prefs">
          <label class="fm-switch-row"><input type="checkbox" id="pref-weekly" disabled>
            <span><strong>Weekly email</strong><small>On Mondays, when your week in money is ready. Encrypted accounts get a reminder without amounts; the numbers stay in the app.</small></span></label>
          <label class="fm-switch-row"><input type="checkbox" id="pref-tips" disabled>
            <span><strong>Tips and reminders</strong><small>A few emails in your first two weeks, at most one in two days: your first invoice, importing a statement, what to try next. After you add a bank file: once a month, when the new statement is ready.</small></span></label>
          <p class="form-hint" id="pref-status" role="status"></p>
        </div>
      </div>

      <div class="card">
        <h2 class="card-title">Export transactions</h2>

        <div class="settings-section">
          <p>Download your transactions as a CSV file for use in other applications.</p>

          <div class="form-group">
            <label for="export-period" class="form-label">Period</label>
            <select id="export-period" class="form-control">
              <option value="all">All time</option>
              <option value="year">This year</option>
              <option value="month">This month</option>
              <option value="custom">Custom range</option>
            </select>
          </div>

          <div id="custom-period" class="custom-period hidden">
            <div class="form-group">
              <label for="export-start-date" class="form-label">From</label>
              <input type="date" id="export-start-date" class="form-control">
            </div>

            <div class="form-group">
              <label for="export-end-date" class="form-label">To</label>
              <input type="date" id="export-end-date" class="form-control">
            </div>
          </div>

          <button id="export-btn" class="btn btn-primary">Export CSV</button>
        </div>
      </div>

      ${window.FirstRun && typeof window.FirstRun.settingsCardHtml === 'function' ? window.FirstRun.settingsCardHtml() : ''}

      <div class="card">
        <h2 class="card-title">More</h2>
        <div class="fm-link-grid">
          <button class="btn btn-outline" type="button" data-settings-page="data-export"><i class="fas fa-download" aria-hidden="true"></i> Backups and data export</button>
          <button class="btn btn-outline" type="button" data-settings-page="connect-ai"><i class="fas fa-plug" aria-hidden="true"></i> Connect to AI</button>
          <button class="btn btn-outline" type="button" data-settings-page="my-ai"><i class="fas fa-comments" aria-hidden="true"></i> Your AI</button>
          <button class="btn btn-outline" type="button" data-settings-page="api-tokens"><i class="fas fa-key" aria-hidden="true"></i> API tokens</button>
          <button class="btn btn-outline" type="button" data-settings-page="billing"><i class="fas fa-credit-card" aria-hidden="true"></i> Plan and billing</button>
          <button class="btn btn-outline" type="button" data-settings-page="currency"><i class="fas fa-coins" aria-hidden="true"></i> Base currency</button>
          <button class="btn btn-outline" type="button" data-settings-page="onboarding"><i class="fas fa-flag-checkered" aria-hidden="true"></i> Getting started guide</button>
        </div>
      </div>

      <div class="card fm-feedback-card">
        <h2 class="card-title">${escapeHtmlShell(trShell('fb.settings.title', 'Feedback'))}</h2>
        <p class="fm-feedback-text">${escapeHtmlShell(trShell('fb.settings.text', 'Found a bug or miss something? Tell us. The people who build Finman read every message.'))}</p>
        <div class="fm-link-grid">
          <button class="btn btn-outline" type="button" data-fb-open="rate"><i class="fas fa-star" aria-hidden="true"></i> ${escapeHtmlShell(trShell('fb.tab.rate', 'Rate Finman'))}</button>
          <button class="btn btn-outline" type="button" data-fb-open="idea"><i class="fas fa-lightbulb" aria-hidden="true"></i> ${escapeHtmlShell(trShell('fb.settings.idea', 'Suggest an idea'))}</button>
          ${appState.user && appState.user.isAdmin ? '<button class="btn btn-outline" type="button" data-settings-page="admin"><i class="fas fa-inbox" aria-hidden="true"></i> Feedback inbox (team)</button>' : ''}
        </div>
      </div>

      <div class="card" id="privacy-card">
        <h2 class="card-title">${escapeHtmlShell(trShell('privacy.title', 'Privacy'))}</h2>
        <p class="fm-feedback-text">${escapeHtmlShell(trShell('privacy.text', 'What Finman stores, who can see it and how long it is kept.'))}</p>
        <div class="fm-link-grid">
          <a class="btn btn-outline" href="https://finman.money/privacy/" target="_blank" rel="noopener"><i class="fas fa-shield-alt" aria-hidden="true"></i> ${escapeHtmlShell(trShell('privacy.policy', 'Privacy Policy'))}</a>
          <a class="btn btn-outline" href="https://finman.money/delete-account/" target="_blank" rel="noopener"><i class="fas fa-trash-alt" aria-hidden="true"></i> ${escapeHtmlShell(trShell('privacy.deletion', 'What deletion removes'))}</a>
        </div>
      </div>

      <div class="card fm-danger-zone">
        <h2 class="card-title">${escapeHtmlShell(trShell('account.danger.title', 'Danger zone'))}</h2>
        <p class="fm-danger-text">${escapeHtmlShell(trShell('account.danger.text', 'Delete your Finman account and all of its data. This cannot be undone.'))}</p>
        <button class="btn btn-danger" type="button" id="delete-account-btn"><i class="fas fa-trash-alt" aria-hidden="true"></i> ${escapeHtmlShell(trShell('account.danger.button', 'Delete account'))}</button>
      </div>
    </div>
  `;

  document.getElementById('profile-form').addEventListener('submit', withBusyForm(handleProfileUpdate));
  document.getElementById('password-form').addEventListener('submit', withBusyForm(handlePasswordUpdate));
  bindSignInMethod();
  const vaultRk = document.getElementById('vault-new-rk');
  if (vaultRk) vaultRk.addEventListener('click', () => window.FMVault.newRecoveryKey().catch((e) => showNotification(e.message, 'error')));
  const vaultLock = document.getElementById('vault-lock');
  if (vaultLock) vaultLock.addEventListener('click', () => window.FMVault.lock());
  // Records that open only in this browser: «Open on other devices» first; locking them here
  // would leave no way back in, so «Lock on this device» waits until then (weekly 14.12).
  const vaultSlot = document.getElementById('vault-protect-slot');
  if (vaultSlot && window.FMVault && window.FMVault.protectSlot) {
    // «New recovery key» waits too: «Open on other devices» hands one out anyway.
    window.FMVault.protectSlot(vaultSlot).then((pending) => { if (pending) [vaultLock, vaultRk].forEach((b) => { if (b) b.hidden = true; }); }).catch(() => {});
  }
  document.getElementById('export-btn').addEventListener('click', handleDataExport);
  bindEmailPrefs();

  const exportPeriod = document.getElementById('export-period');
  const customPeriod = document.getElementById('custom-period');

  exportPeriod.addEventListener('change', () => {
    if (exportPeriod.value === 'custom') {
      customPeriod.classList.remove('hidden');
    } else {
      customPeriod.classList.add('hidden');
    }
  });

  document.querySelectorAll('[data-settings-page]').forEach((btn) => {
    btn.addEventListener('click', () => navigateTo(btn.dataset.settingsPage));
  });
  if (window.FirstRun && typeof window.FirstRun.fillSettingsCard === 'function') window.FirstRun.fillSettingsCard();
  document.querySelectorAll('[data-fb-open]').forEach((btn) => {
    btn.addEventListener('click', () => { if (window.FMFeedback) window.FMFeedback.open(btn.dataset.fbOpen, 'settings'); });
  });
  document.getElementById('delete-account-btn').addEventListener('click', openDeleteAccountModal);
}

// ---------------------------------------------------------------------------
// Account deletion (Settings -> Danger zone). Required by the App Store
// (5.1.1(v)) and Google Play; the same flow runs on the website.
// ---------------------------------------------------------------------------
// Older cached profiles may not carry hasPassword, so ask the server once.
async function loadHasPassword() {
  if (!appState.user || typeof appState.user.hasPassword !== 'undefined') return;
  try {
    const r = await fetchWithAuth('/api/auth/me');
    if (!r.ok) return;
    const body = await r.json();
    const u = body && (body.user || body.data || body);
    if (u && typeof u.hasPassword !== 'undefined') appState.user.hasPassword = !!u.hasPassword;
  } catch (e) { /* the server answers wrong_password if it is needed */ }
}

// Settings (23.12): somebody who signs in with Google or Apple only has no password, so the
// password form had no right answer for them. With a password, a new email asks for it.
async function bindSignInMethod() {
  const email = document.getElementById('settings-email');
  const group = document.getElementById('settings-email-password-group');
  if (!email || !group) return;
  const sync = () => {
    const current = String((appState.user && appState.user.email) || '').toLowerCase();
    group.hidden = email.readOnly || email.value.trim().toLowerCase() === current;
  };
  email.addEventListener('input', sync);
  await loadHasPassword();
  if (!email.isConnected || !appState.user || appState.user.hasPassword !== false) return;
  email.readOnly = true;
  document.getElementById('settings-email-hint').hidden = false;
  sync();
  document.getElementById('password-card').innerHTML = `
        <h2 class="card-title">${escapeHtmlShell(trShell('account.social.title', 'Sign-in'))}</h2>
        <p>${escapeHtmlShell(trShell('account.social.text', 'You sign in with Google or Apple. Finman has no password for this account, so there is nothing to change here.'))}</p>`;
}

// Settings -> Emails: server-side switches (GET/PUT /api/auth/email-prefs).
async function bindEmailPrefs() {
  const weekly = document.getElementById('pref-weekly');
  const tips = document.getElementById('pref-tips');
  const status = document.getElementById('pref-status');
  if (!weekly || !tips) return;
  try {
    const res = await fetchWithAuth('/api/auth/email-prefs');
    const p = await res.json();
    weekly.checked = p.weekly !== false; tips.checked = p.tips !== false;
    weekly.disabled = false; tips.disabled = false;
  } catch (_) { if (status) status.textContent = 'Could not load email settings.'; return; }
  const save = async () => {
    weekly.disabled = true; tips.disabled = true;
    try {
      const res = await fetchWithAuth('/api/auth/email-prefs', { method: 'PUT', body: JSON.stringify({ weekly: weekly.checked, tips: tips.checked }) });
      if (!res.ok) throw new Error();
      if (status) status.textContent = 'Saved.';
    } catch (_) {
      if (status) status.textContent = 'Could not save. Try again.';
    } finally { weekly.disabled = false; tips.disabled = false; }
  };
  weekly.addEventListener('change', save);
  tips.addEventListener('change', save);
  if (location.hash === '#emails') document.getElementById('emails').scrollIntoView({ block: 'start' });
}

function trShell(key, fallback) {
  try {
    if (window.i18n && typeof window.i18n.t === 'function') {
      const v = window.i18n.t(key);
      if (v && v !== key) return v;
    }
  } catch (e) { /* fall back */ }
  return fallback;
}

async function openDeleteAccountModal() {
  if (typeof UI === 'undefined' || !UI || typeof UI.modal !== 'function') return;
  // hasPassword decides whether the server wants the password.
  await loadHasPassword();
  const needsPassword = !appState.user || appState.user.hasPassword !== false;
  const passwordField = needsPassword ? `
        <div class="form-group">
          <label class="form-label" for="delete-account-password">${escapeHtmlShell(trShell('account.delete.passwordLabel', 'Your password'))}</label>
          <input type="password" id="delete-account-password" class="form-control" autocomplete="current-password" required>
        </div>` : '';

  UI.modal({
    id: 'delete-account-modal',
    title: trShell('account.delete.title', 'Delete your account?'),
    body: `
      <form id="delete-account-form" class="fm-delete-form" novalidate>
        <p>${escapeHtmlShell(trShell('account.delete.body', 'Everything in your Finman account is erased for good.'))}</p>
        <p class="fm-delete-export">${escapeHtmlShell(trShell('account.delete.export', 'Want a copy first? Download a backup in Backups and data export.'))}
        <a href="https://finman.money/delete-account/" target="_blank" rel="noopener">${escapeHtmlShell(trShell('account.delete.what', 'What is deleted and what is kept'))}</a></p>
        ${window.FMFeedback ? window.FMFeedback.exitHtml() : ''}
        <div class="form-group">
          <label class="form-label" for="delete-account-confirm">${escapeHtmlShell(trShell('account.delete.typeLabel', 'Type DELETE to confirm'))}</label>
          <input type="text" id="delete-account-confirm" class="form-control" autocomplete="off" autocapitalize="characters" spellcheck="false" required>
        </div>${passwordField}
        <p class="auth-error fm-delete-error" id="delete-account-error" role="alert" hidden></p>
        <div class="form-actions">
          <button type="button" class="btn btn-outline" data-action="ui:close">${escapeHtmlShell(trShell('account.delete.cancel', 'Cancel'))}</button>
          <button type="submit" class="btn btn-danger fm-danger-solid">${escapeHtmlShell(trShell('account.delete.confirm', 'Delete account for good'))}</button>
        </div>
      </form>`
  });

  const form = document.getElementById('delete-account-form');
  if (!form) return;
  // No jump to the DELETE field: on a phone it scrolled the text and the question out of sight.
  form.addEventListener('submit', withBusyForm(handleDeleteAccount));
}

async function handleDeleteAccount(event) {
  if (event && event.preventDefault) event.preventDefault();
  const errorEl = document.getElementById('delete-account-error');
  const showError = (msg) => {
    if (!errorEl) { showNotification(msg, 'error'); return; }
    errorEl.textContent = msg;
    errorEl.hidden = false;
  };
  if (errorEl) errorEl.hidden = true;

  const confirm = (document.getElementById('delete-account-confirm') || {}).value || '';
  const pwInput = document.getElementById('delete-account-password');
  const password = pwInput ? pwInput.value : '';
  if (confirm.trim() !== 'DELETE') {
    showError(trShell('account.delete.typeError', 'Type DELETE in capital letters to confirm.'));
    return;
  }
  if (pwInput && !password) {
    showError(trShell('account.delete.passwordError', 'Enter your password.'));
    return;
  }

  // Exit survey (optional): sent while the account still exists, gives up after 3 s.
  if (window.FMFeedback) { try { await window.FMFeedback.sendExit(); } catch (e) { /* never blocks */ } }

  let response;
  try {
    const payload = { confirm: 'DELETE' };
    if (pwInput) {
      payload.password = window.FMVault
        ? (await window.FMVault.passwordFields(password, null)).currentPassword
        : password;
    }
    if (window.FMBankFeed) payload.bankKeys = await window.FMBankFeed.keys().catch(() => []);
    response = await fetchWithAuth('/api/auth/me', { method: 'DELETE', body: JSON.stringify(payload) });
  } catch (e) {
    showError(trShell('account.delete.failed', 'Could not delete the account. Try again.'));
    return;
  }
  if (!response.ok) {
    let msg = trShell('account.delete.failed', 'Could not delete the account. Try again.');
    try {
      const body = await response.json();
      if (body && body.code === 'confirm_required') msg = trShell('account.delete.typeError', msg);
      else if (body && body.code === 'wrong_password') msg = trShell('account.delete.wrongPassword', 'That password is incorrect.');
      else if (response.status === 400 && body && body.message) msg = body.message;
    } catch (e) { /* keep the generic message */ }
    showError(msg);
    return;
  }

  try { UI.closeTopModal(); } catch (e) { /* ignore */ }
  try { localStorage.removeItem('fm_returning'); } catch (e) { /* ignore */ }
  logout({ accountDeleted: true });
  renderAccountDeleted();
}

function renderAccountDeleted() {
  const app = document.getElementById('app');
  if (!app) return;
  app.innerHTML = `
    <div class="auth-container">
      <div class="auth-card fm-deleted-card">
        <div class="auth-header">
          <h1 id="deleted-title" tabindex="-1">${escapeHtmlShell(trShell('account.deleted.title', 'Your account is deleted'))}</h1>
          <p>${escapeHtmlShell(trShell('account.deleted.text', 'Your Finman account and its data are gone.'))}</p>
        </div>
        <div class="fm-error-actions">
          <button class="btn btn-primary" id="deleted-back-btn" type="button">${escapeHtmlShell(trShell('account.deleted.back', 'Back to sign in'))}</button>
        </div>
      </div>
    </div>
  `;
  document.getElementById('deleted-back-btn').addEventListener('click', () => renderLoginPage({ tab: 'login' }));
  document.getElementById('deleted-title').focus(); // screen readers announce the result
}

// ---------------------------------------------------------------------------
// Getting started (onboarding wizard entry point)
// ---------------------------------------------------------------------------
function humanizeStepKey(key) {
  return String(key || '')
    .replace(/[_-]+/g, ' ')
    .replace(/^\w/, (c) => c.toUpperCase());
}

async function renderOnboardingPage() {
  const mainContent = document.getElementById('main-content');
  let status = null;
  try {
    const response = await fetchWithAuth('/api/onboarding/status');
    if (response.ok) {
      const body = await response.json();
      status = body && body.data ? body.data : body;
    }
  } catch (error) {
    status = null;
  }

  const steps = status && Array.isArray(status.steps) ? status.steps : [];
  const stepsHtml = steps.length
    ? `<ul class="fm-steps">${steps.map((s) => `
        <li class="${s.done ? 'done' : ''}">
          <i class="fas ${s.done ? 'fa-check-circle' : 'fa-circle'}" aria-hidden="true"></i>
          <span>${escapeHtmlShell(s.title || s.label || humanizeStepKey(s.key))}</span>
        </li>`).join('')}</ul>`
    : '';

  mainContent.innerHTML = `
    ${pageHeaderHtml('Getting started')}
    <div class="card">
      <p>The setup guide walks you through the first account, your base currency and the first transactions.</p>
      ${stepsHtml}
      <button class="btn btn-primary" id="open-onboarding-btn" type="button">
        <i class="fas fa-flag-checkered" aria-hidden="true"></i> Open the setup guide
      </button>
    </div>
  `;

  document.getElementById('open-onboarding-btn').addEventListener('click', openOnboardingWizard);
}

function openOnboardingWizard() {
  const wizard = typeof window !== 'undefined' ? window.OnboardingWizard : null;
  if (!wizard || typeof wizard.render !== 'function') {
    showNotification('The setup guide is not available', 'error');
    return;
  }
  const show = (status) => {
    wizard.status = status && status.steps ? status : { showWizard: true, steps: [] };
    wizard.activeIndex = typeof wizard.firstIncompleteIndex === 'function' ? wizard.firstIncompleteIndex() : 0;
    wizard.render();
  };
  if (typeof wizard.fetchStatus === 'function') {
    wizard.fetchStatus().then(show).catch(() => show(null));
  } else {
    show(null);
  }
}

// ---------------------------------------------------------------------------
// Session
// ---------------------------------------------------------------------------
// Offline queue (offline.js): items queued before a sign-in (or that hit a
// 401 during replay) are sent as soon as there is a valid session again.
function replayOfflineQueue() {
  try {
    const ctl = typeof window !== 'undefined' && window.offlineSync && window.offlineSync.controller;
    if (ctl && typeof ctl.sync === 'function') {
      Promise.resolve(ctl.sync()).catch(() => {});
    }
  } catch (e) { /* offline support is optional */ }
}

// Drops any per-user API responses an older service worker cached.
function clearApiCaches() {
  try {
    if (typeof caches !== 'undefined' && caches && typeof caches.keys === 'function') {
      caches.keys()
        .then((keys) => Promise.all(keys.filter((k) => /-api$/.test(k)).map((k) => caches.delete(k))))
        .catch(() => {});
    }
    if (typeof navigator !== 'undefined' && navigator.serviceWorker && navigator.serviceWorker.controller) {
      navigator.serviceWorker.controller.postMessage({ type: 'clear-api-cache' });
    }
  } catch (e) { /* ignore */ }
}

// accountDeleted: nothing of the account stays in this browser, and the caller draws the screen
// (the sign-in page under it counted every leaver as a new visitor of the sign-up form).
function logout({ sessionEnded = false, accountDeleted = false } = {}) {
  if (window.FMVault) { try { window.FMVault.onLogout({ keepKey: sessionEnded, erase: accountDeleted }); } catch (e) { /* ignore */ } }
  if (accountDeleted) forgetAccountHere(appState.user && appState.user.id);
  localStorage.removeItem('token');
  if (window.FMTrack) window.FMTrack.reset();

  appState.isAuthenticated = false;
  appState.user = null;
  appState.token = null;
  appState.accounts = [];
  appState.accountsByScope = { own: [], shared: [], all: [] };
  appState.transactions = [];
  appState.categories = [];
  appState.bankConnections = [];
  appState.supportedBanks = [];
  appState.currencySettings = null;
  appState.baseCurrency = 'CAD';
  appState.filters = {
    startDate: null, endDate: null, accountId: null, category: null, type: null, search: '', page: 1
  };
  if (typeof UI !== 'undefined' && UI && typeof UI.resetBaseCurrency === 'function') UI.resetBaseCurrency();
  clearApiCaches();

  closeDrawer();
  document.title = 'Finman';
  if (accountDeleted) history.replaceState(null, '', '/'); // a new sign-up starts on Home, not in Settings
  else renderLoginPage();
}

// Entries waiting for the network and the per-account marks (fm_firstrun_skip:12_auto, sd_x_12).
function forgetAccountHere(uid) {
  const queue = window.offlineSync && window.offlineSync.controller;
  if (queue && queue.store) Promise.resolve(queue.store.clear()).catch(() => {});
  if (!uid) return;
  const mine = new RegExp('[:_]' + Number(uid) + '(_|$)');
  try { Object.keys(localStorage).filter((k) => /^(fm|sd)_/.test(k) && mine.test(k)).forEach((k) => localStorage.removeItem(k)); } catch (e) { /* private mode */ }
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

// Number locale follows the UI language (en -> browser's English locale or
// en-CA, uk -> uk-UA, ru -> ru-RU).
function numberLocale() {
  let lang = 'en';
  try {
    if (typeof window !== 'undefined' && window.i18n && typeof window.i18n.getLanguage === 'function') {
      lang = window.i18n.getLanguage();
    }
  } catch (e) { /* ignore */ }
  if (lang === 'uk') return 'uk-UA';
  if (lang === 'ru') return 'ru-RU';
  try {
    const nav = (typeof navigator !== 'undefined' && navigator.language) || '';
    if (/^en-[A-Za-z]{2}$/.test(nav)) return nav;
  } catch (e) { /* ignore */ }
  return 'en-CA';
}

// ISO 4217 shape check: only these codes are handed to Intl.
function isCurrencyCode(code) {
  return typeof code === 'string' && /^[A-Z]{3}$/.test(code);
}

// A non-ISO code is still shown (e.g. "US$"), but HTML-escaped and short:
// it comes from the server and ends up in innerHTML.
function fallbackCurrencyLabel(code) {
  return escapeHtmlShell(String(code == null ? '' : code).toUpperCase().slice(0, 10));
}

// Canonical currency formatter. Default currency = the user's base currency
// (from /api/currency/settings), falling back to CAD. Never throws, and the
// result is safe to interpolate into innerHTML (Intl text or escaped fallback).
function fmFormatCurrency(amount, currency) {
  const code = String(currency || appState.baseCurrency || 'CAD').toUpperCase();
  const value = Number(amount);
  const safe = Number.isFinite(value) ? value : 0;
  if (isCurrencyCode(code)) {
    try {
      return new Intl.NumberFormat(numberLocale(), {
        style: 'currency',
        currency: code,
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
      }).format(safe);
    } catch (e) { /* fall through */ }
  }
  const label = fallbackCurrencyLabel(code);
  return `${formatPlainNumber(safe)}${label ? ' ' + label : ''}`;
}

// Global alias used by the feature modules.
function formatCurrency(amount, currency) {
  return fmFormatCurrency(amount, currency);
}

// { CAD: 10, EUR: 5 } -> "$10.00 · €5.00" (zero lines dropped; one line minimum).
function formatTotals(totals, fallbackCurrency) {
  const map = totals || {};
  const codes = Object.keys(map).filter((c) => Number(map[c]) !== 0);
  if (!codes.length) return fmFormatCurrency(0, fallbackCurrency);
  return codes.map((c) => fmFormatCurrency(map[c], c)).join(' · ');
}

function netByCurrency(income, expense) {
  const out = {};
  Object.keys(income || {}).forEach((c) => { out[c] = (out[c] || 0) + Number(income[c] || 0); });
  Object.keys(expense || {}).forEach((c) => { out[c] = (out[c] || 0) - Number(expense[c] || 0); });
  return out;
}

function currencySymbol(code) {
  const c = String(code || appState.baseCurrency || 'CAD').toUpperCase();
  if (!isCurrencyCode(c)) return fallbackCurrencyLabel(c);
  try {
    const parts = new Intl.NumberFormat(numberLocale(), { style: 'currency', currency: c }).formatToParts(0);
    const part = parts.find((p) => p.type === 'currency');
    return part ? part.value : c;
  } catch (e) {
    return c;
  }
}

function formatPlainNumber(value, fractionDigits = 2) {
  const n = Number(value);
  const safe = Number.isFinite(n) ? n : 0;
  try {
    return new Intl.NumberFormat(numberLocale(), {
      minimumFractionDigits: fractionDigits,
      maximumFractionDigits: fractionDigits
    }).format(safe);
  } catch (e) {
    return safe.toFixed(fractionDigits);
  }
}

// Count-up animation for the hero figure; disabled with prefers-reduced-motion.
function animateHeroNetWorth() {
  const el = document.getElementById('hero-networth');
  if (!el) return;
  const amountEl = el.querySelector('.fm-hero-amount');
  const target = parseFloat(el.getAttribute('data-countup')) || 0;
  const fmt = (v) => formatPlainNumber(Math.round(v), 0);
  const reduce = typeof window !== 'undefined' && window.matchMedia
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!amountEl) return;
  if (reduce || target === 0) {
    amountEl.textContent = fmt(target);
    return;
  }
  const duration = 900;
  const start = (typeof performance !== 'undefined' ? performance.now() : Date.now());
  const ease = (t) => 1 - Math.pow(1 - t, 3);
  function step(now) {
    const t = Math.min(1, (now - start) / duration);
    amountEl.textContent = fmt(target * ease(t));
    if (t < 1) requestAnimationFrame(step);
    else amountEl.textContent = fmt(target);
  }
  requestAnimationFrame(step);
}

// 'YYYY-MM-DD' (optionally with a time) -> local Date; null when invalid.
// Same rules as UI.parseYMD (lib/ui.js), which app.js cannot require.
function parseLocalDate(value) {
  if (typeof UI !== 'undefined' && UI && typeof UI.parseYMD === 'function') return UI.parseYMD(value);
  const str = String(value == null ? '' : value);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const d = new Date(str);
  return str && !Number.isNaN(d.getTime()) ? d : null;
}

// Localized date; '' for anything that is not a date (never echoes raw input).
function formatDate(dateString) {
  const date = parseLocalDate(dateString);
  if (!date || Number.isNaN(date.getTime())) return '';
  try {
    return date.toLocaleDateString(numberLocale());
  } catch (e) {
    return date.toLocaleDateString();
  }
}

function getAccountIcon(accountType) {
  switch (accountType) {
    case 'checking':
      return 'fa-wallet';
    case 'savings':
      return 'fa-piggy-bank';
    case 'credit':
      return 'fa-credit-card';
    case 'loan':
      return 'fa-hand-holding-usd';
    default:
      return 'fa-wallet';
  }
}

function getAccountTypeName(accountType) {
  switch (accountType) {
    case 'checking':
      return 'Checking account';
    case 'savings':
      return 'Savings account';
    case 'credit':
      return 'Credit card';
    case 'loan':
      return 'Loan';
    default:
      return 'Account';
  }
}

// ---------------------------------------------------------------------------
// Toasts
// ---------------------------------------------------------------------------
function ensureToastStack() {
  let stack = document.getElementById('fm-toasts');
  if (!stack) {
    stack = document.createElement('div');
    stack.id = 'fm-toasts';
    stack.className = 'fm-toasts';
    stack.setAttribute('role', 'status');
    stack.setAttribute('aria-live', 'polite');
    document.body.appendChild(stack);
  }
  return stack;
}

const TOAST_FALLBACKS = {
  error: 'Something went wrong. Please try again.',
  success: 'Done',
  warning: 'Please check this',
  info: ''
};

function showNotification(message, type = 'info') {
  if (typeof document === 'undefined') return null;
  const kind = ['success', 'error', 'warning', 'info'].includes(type) ? type : 'info';
  let text = message instanceof Error ? message.message : message;
  if (text == null || text === '' || text === 'undefined' || text === 'null' || text === '[object Object]') {
    text = TOAST_FALLBACKS[kind];
  }
  text = String(text);
  if (!text) return null;

  const notification = document.createElement('div');
  notification.className = `notification notification-${kind}`;
  notification.setAttribute('role', kind === 'error' ? 'alert' : 'status');

  const content = document.createElement('div');
  content.className = 'notification-content';
  const span = document.createElement('span');
  span.textContent = text;
  content.appendChild(span);

  const closeButton = document.createElement('button');
  closeButton.className = 'notification-close';
  closeButton.type = 'button';
  closeButton.setAttribute('aria-label', 'Dismiss');
  closeButton.innerHTML = '&times;';

  notification.appendChild(content);
  notification.appendChild(closeButton);
  ensureToastStack().appendChild(notification);

  requestAnimationFrame(() => notification.classList.add('show'));

  const timeout = setTimeout(() => {
    hideNotification(notification);
  }, kind === 'error' ? 8000 : 5000);

  closeButton.addEventListener('click', () => {
    clearTimeout(timeout);
    hideNotification(notification);
  });

  return notification;
}

function hideNotification(notification) {
  if (!notification) return;
  notification.classList.remove('show');

  setTimeout(() => {
    if (notification.parentNode) {
      notification.parentNode.removeChild(notification);
    }
  }, 300);
}

// ---------------------------------------------------------------------------
// Browser history
// ---------------------------------------------------------------------------
if (typeof window !== 'undefined') {
  window.addEventListener('popstate', () => {
    if (appState.isAuthenticated) {
      navigateTo(resolvePageFromPath(window.location.pathname), { replace: true });
    }
  });
}

// ---------------------------------------------------------------------------
// Render wrappers for page-object modules
// ---------------------------------------------------------------------------
function renderSubscriptionsPage() {
  const mainContent = document.getElementById('main-content');
  mainContent.innerHTML = SubscriptionsModule.getPage();
  return SubscriptionsModule.init();
}

function renderNetWorthPage() {
  const mainContent = document.getElementById('main-content');
  mainContent.innerHTML = NetWorthModule.getPage();
  return NetWorthModule.init();
}

function renderReceiptsPage() {
  const mainContent = document.getElementById('main-content');
  mainContent.innerHTML = ReceiptsModule.getPage();
  return ReceiptsModule.init();
}

function renderCalendarPage() {
  const mainContent = document.getElementById('main-content');
  mainContent.innerHTML = CalendarModule.getPage();
  return CalendarModule.init();
}

function renderReportsPage() {
  const mainContent = document.getElementById('main-content');
  mainContent.innerHTML = ReportsModule.getPage();
  return ReportsModule.init();
}

function renderForecastPage() {
  const mainContent = document.getElementById('main-content');
  mainContent.innerHTML = ForecastModule.getPage();
  return ForecastModule.init();
}

// Pure helpers for node-based unit tests.
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    appState,
    formatCurrency: fmFormatCurrency,
    formatDate,
    formatTotals,
    netByCurrency,
    isCurrencyCode,
    currencySymbol,
    numberLocale,
    formatPlainNumber,
    normalizeAccounts,
    resolvePageFromPath,
    readApiError,
    NAV_PRIMARY,
    NAV_GROUPS,
    PAGE_RENDERERS
  };
}
