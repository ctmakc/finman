// public/sw.js — Wave-2 "offline-sync" service worker.
//
// Стратегия кэширования:
//   - APP SHELL: precache статики при install (как было), + offline.js.
//   - НАВИГАЦИЯ: network-first -> при офлайне отдаём кэш index.html (app shell).
//   - СТАТИКА (GET, тот же origin): stale-while-revalidate — мгновенно из кэша,
//     обновление в фоне.
//   - /api/* : NETWORK-ONLY. Ответы API персональные (Bearer-токен), а Cache
//     API ключует только по URL: кэш отдавал бы данные прошлого пользователя
//     следующему на том же устройстве. Поэтому /api НЕ кэшируется; при офлайне
//     любой запрос получает 503 JSON { offline:true } — POST /api/transactions
//     страница сама кладёт в IndexedDB-очередь (transactions.js → offline.js).
//   - BACKGROUND SYNC: тег 'sync-transactions' будит клиентов сообщением
//     { type:'replay-queue' } — реальная отправка очереди живёт в странице
//     (там есть localStorage-токен и доступ к IndexedDB-очереди).
//
// Версия кэша v4 (review/fix-fe: /api больше не кэшируется, + lib/ui.js в
// precache); activate удаляет все НЕ-текущие кэши, включая старый finman-v45-api
// с ответами API.

const CACHE_VERSION = 'finman-v71'; // v71 (01.01): deleting the account clears this browser too (vault copy, device key, offline queue) and says nothing about unsent changes, «Back to sign in» opens Sign in; v70 (29.12): Settings -> Emails names the monthly statement reminder; v69 (29.12): First steps put the bank file first, a statement without a printed balance imports plainly, Home shows the latest month with records; v68 (28.12): bank feed through Plaid for invited accounts only (nothing changes for the others); v67 (28.12): «Import N rows» stays on screen after a statement is read, a second device waits for the vault password and the first one offers to set it, the Receipts page reads photos; v66 (25.12): the 16px sign-in fields really apply on phones; v65 (25.12): sign-in and sign-up give up on a silent server after 30 s and say so, their fields are 16px on phones; v64 (25.12): the vault engine is rebuilt (the same CSV uploaded twice on the Transactions page adds nothing the second time, the page says how many rows were already there, and its upload form opens again); v63 (25.12): the vault engine is rebuilt (net worth snapshot on the person's own day, an edit with an empty amount and a recurring payment of a wrong type are refused); v62 (24.12): on a phone, the first step offers to mail yourself the link for a computer; v61 (24.12): a refused change on an out-of-date list is explained on every screen and the page does reload; v58 (24.12): an offline change never lands on a row of another device; v57 (24.12): a request that waited for the vault goes out with the current session token; v56 (24.12): an offline change whose upload the page never heard back from is not written twice; v55 (23.12): «start with an empty vault» after a password reset, offline edits survive a reload, a reset disconnects AI apps, the CFO chat finds old purchases, a file of another bank asks for its account; v48 (23.12): Privacy Policy linked from sign-in and Settings, the exit answer carries no email, a new email asks for the password, no password form for Google/Apple sign-in; v47 (23.12): «Forgot password?» on the sign-in screen, a session ended by the server keeps the device key; v46 (23.12): CSV exports carry no live formulas, budgets and imported amounts are checked, a partial edit keeps the other fields; v39 (22.12): exchange rates come from one daily table, Home cards count whole months; v38 (22.12): amounts stay on screen next to long descriptions; v37 (22.12): a statement of another bank asks for a new account, AI plan counts by the month; v36 (22.12): the password never leaves the browser when the sign-in check fails, AI CFO converts currencies; v35 (22.12): shared costs stay in the family when somebody leaves; v34 (22.12): the invoice «Save» bar is above the phone tab bar, Monobank's main button is «Sync transactions»; v33 (22.12): family sharing between separate accounts (invite link, shared accounts, budgets, who owes whom), encrypted with a family key; v32 (22.12): Monobank connects from the browser, own import removes the example, plans page says what is free; v31 (22.12): the Google button keeps its place while loading, the sign-up form no longer jumps; v30 (21.12): Excel .xlsx import (read in the browser), a statement that does not prove can be imported «without the check»; v29 (14.12): Google vault opens on other devices (Settings → Encryption), sign-out keeps the only key, Spanish/French CSV columns, CSV mapping opens on the same file, statement cap 40 with the time it frees up; v28 (10.12): First steps «Ask about your money in ChatGPT or Claude» after own data; v27 (07.12): file uploads bypass the service worker (iPhone Safari cut the statement body), statements never go into demo accounts; v26 (05.12): deleting a receipt or its last transaction deletes the encrypted photo on the server; v25 (05.12): merchant logos left of each transaction, supplier, subcategories, tags, «where the money went» report (migrations/039); v24 (05.12): receipt photo in the transaction form (camera / gallery, read, attached encrypted); v23 (05.12): thank-you emails after a report and after «implemented»; v22 (05.12): thank-you screen after a feedback message, sender + «implemented» on /admin; v21 (05.12): the person's own note on a transaction (migrations/037); v20 (05.12): engine rebuilt with the night bughunt fixes (import rounding, empty amounts, regex rules, receipts, SSRF); v19 (05.12): server-queued vault jobs (remove_demo), own rows kept from demo accounts; v18 (05.12): hidden demo accounts count as demo; v17 (04.12): «Ask Finman» helper
const STATIC_CACHE = CACHE_VERSION + '-static';

const STATIC_ASSETS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/icons/icon.svg',
  '/css/style.css',
  '/css/parts/dashboard.css',
  '/css/parts/invoices.css',
  '/css/parts/my-ai.css',
  '/css/parts/transactions.css',
  '/css/parts/finance.css',
  '/css/parts/ai.css',
  '/css/parts/firstrun.css',
  '/css/parts/engage.css',
  '/css/parts/family.css',
  '/css/parts/money-map.css',
  '/css/fresh.css',
  '/css/native.css',
  '/vendor/fonts/rubik-latin-wght-normal.woff2',
  '/vendor/fonts/rubik-cyrillic-wght-normal.woff2',
  '/vendor/chart.min.js',
  '/vendor/fa.min.css',
  '/vendor/webfonts/fa-solid-900.woff2',
  '/vendor/webfonts/fa-regular-400.woff2',
  '/vendor/webfonts/fa-brands-400.woff2',
  '/js/locales/en.js',
  '/js/locales/uk.js',
  '/js/locales/ru.js',
  '/js/i18n.js',
  '/js/theme.js',
  '/js/lib/a11y.js',
  '/js/lib/merchant-logos.js',
  '/js/lib/tx-avatar.js',
  '/js/app.js',
  '/js/lib/ui.js',
  '/js/auth.js',
  '/js/accounts.js',
  '/js/tx-receipt.js',
  '/js/transactions.js',
  '/js/budgets.js',
  '/js/family-invite.js',
  '/js/lib/family-core.js',
  '/js/lib/statement-target.js',
  '/js/family.js',
  '/js/recurring.js',
  '/js/currency.js',
  '/js/goals.js',
  '/js/debts.js',
  '/js/split.js',
  '/js/investments.js',
  '/js/analytics.js',
  '/js/money-map.js',
  '/js/subscriptions.js',
  '/js/networth.js',
  '/js/receipts.js',
  '/js/calendar.js',
  '/js/breakdown.js',
  '/js/reports.js',
  '/js/forecast.js',
  '/js/dashboard.js',
  '/js/xlsx-csv.js',
  '/js/bank-api.js',
  '/js/charts.js',
  '/js/ai.js',
  '/js/widgets.js',
  '/js/onboarding.js',
  '/js/firstrun.js',
  '/js/engage.js',
  '/js/empty-states.js',
  '/js/offline.js',
  '/js/data-export.js',
  '/js/rules.js',
  '/js/reconcile.js',
  '/js/api-tokens.js',
  '/js/my-ai.js',
  '/js/connect-ai.js',
  '/js/helper-kb.js',
  '/js/helper.js',
  '/css/parts/helper.css',
  '/css/parts/clarity.css',
  '/js/billing.js',
  '/js/invoices.js',
  '/js/native.js',
  '/js/vault/crypto.js',
  '/js/vault/vault.js',
  '/vendor/hash-wasm/argon2.umd.min.js',
];

// Install — precache app shell. Используем addAll по одному с защитой, чтобы
// один отсутствующий ресурс не валил весь install (новые wave-2 файлы могут
// появляться/исчезать у разных стримов).
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(STATIC_CACHE)
      .then(async cache => {
        // The page has just loaded the same files with ?v=<hash>: take those from the browser cache
        // instead of downloading all of them a second time.
        let v = '';
        try { v = ((await (await fetch('/')).text()).match(/\.js(\?v=[0-9a-f]{10})"/) || [])[1] || ''; } catch (_) { /* plain links */ }
        return Promise.all(
          STATIC_ASSETS.map(url =>
            fetch(/^\/(css|js|vendor)\/.+\.(css|js)$/.test(url) ? url + v : url).then(res => {
              if (res.ok) return cache.put(url, res);
            }).catch(() => {
              // тихо пропускаем недоступный ресурс
            })
          )
        );
      })
      .then(() => self.skipWaiting())
  );
});

// Activate — удаляем все кэши, не относящиеся к текущей версии.
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys
          .filter(key => key !== STATIC_CACHE)
          .map(key => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

// -------------------------------------------------------------------------
// Fetch-стратегии
// -------------------------------------------------------------------------

function isApiRequest(url) {
  return url.pathname.startsWith('/api/');
}

// NETWORK-ONLY для /api (персональные данные не кэшируем). Офлайн -> 503
// { offline:true }. queueable подсказывает странице, что этот запрос она
// может положить в офлайн-очередь; сам SW ничего не сохраняет, поэтому и не
// обещает пользователю, что изменение сохранено.
async function apiNetworkOnly(request) {
  const url = new URL(request.url);
  try {
    return await fetch(request);
  } catch (err) {
    const queueable =
      request.method === 'POST' && url.pathname.replace(/\/+$/, '') === '/api/transactions';
    return new Response(
      JSON.stringify({
        error: true,
        offline: true,
        queued: false,
        queueable,
        message: 'You are offline. This change was not sent; please try again when you reconnect.'
      }),
      {
        status: 503,
        headers: { 'Content-Type': 'application/json' }
      }
    );
  }
}

// NETWORK-FIRST для навигации: при офлайне — app shell из кэша.
async function navigationNetworkFirst(request) {
  try {
    return await fetch(request);
  } catch (err) {
    const cached = await caches.match(request);
    if (cached) return cached;
    const shell = await caches.match('/index.html');
    if (shell) return shell;
    return new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  }
}

// NETWORK-FIRST для кода и стилей (.css/.js): после релиза страница сразу
// получает свежие файлы; кэш — только офлайн-фолбэк. index.html ставит на эти
// ссылки ?v=<хеш>, поэтому ищем и без query (precache хранит чистые URL).
// 12.11.2026: со stale-while-revalidate экран входа красился старым style.css.
function isCodeAsset(url) {
  return /\.(css|js)$/.test(url.pathname) && url.pathname !== '/sw.js';
}

async function codeNetworkFirst(request) {
  try {
    const response = await fetch(request);
    if (response && response.ok) {
      const clone = response.clone();
      caches.open(STATIC_CACHE).then(cache => cache.put(request, clone)).catch(() => {});
    }
    return response;
  } catch (err) {
    const cached = (await caches.match(request)) || (await caches.match(request, { ignoreSearch: true }));
    if (cached) return cached;
    return new Response('', { status: 504 });
  }
}

// STALE-WHILE-REVALIDATE для остальной статики (картинки, шрифты): отдаём кэш, обновляем в фоне.
async function staticStaleWhileRevalidate(request) {
  const cached = await caches.match(request);
  const network = fetch(request)
    .then(response => {
      if (response && response.ok && request.method === 'GET') {
        const clone = response.clone();
        caches.open(STATIC_CACHE).then(cache => cache.put(request, clone)).catch(() => {});
      }
      return response;
    })
    .catch(() => null);

  if (cached) {
    // не ждём сеть — обновление пойдёт в фоне
    return cached;
  }
  const fromNet = await network;
  if (fromNet) return fromNet;
  // последний фолбэк для навигаций
  if (request.mode === 'navigate') {
    const shell = await caches.match('/index.html');
    if (shell) return shell;
  }
  return new Response('', { status: 504 });
}

self.addEventListener('fetch', event => {
  const { request } = event;

  // Не вмешиваемся в не-GET к не-API (например, OPTIONS) и в кросс-схемы.
  const url = new URL(request.url);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return;
  }

  // File uploads (statement PDF / photo, CSV preview, receipts) go straight to the network.
  // Safari on iPhone loses a FormData file body when a service worker re-sends the request:
  // the server got a cut-off form («Unexpected end of form») and the only iPhone statement
  // of the week (06.12) failed twice. A multipart upload has no offline queue anyway.
  if (isApiRequest(url) && request.method !== 'GET' &&
      /multipart\/form-data/i.test(request.headers.get('content-type') || '')) {
    return;
  }

  if (isApiRequest(url)) {
    event.respondWith(apiNetworkOnly(request));
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(navigationNetworkFirst(request));
    return;
  }

  if (request.method === 'GET' && url.origin === self.location.origin && isCodeAsset(url)) {
    event.respondWith(codeNetworkFirst(request));
    return;
  }

  // Прочие GET того же origin — stale-while-revalidate.
  if (request.method === 'GET' && url.origin === self.location.origin) {
    event.respondWith(staticStaleWhileRevalidate(request));
    return;
  }
  // Остальное (кросс-origin GET, напр. CDN) — сеть с фолбэком в кэш.
  if (request.method === 'GET') {
    event.respondWith(
      fetch(request).catch(() => caches.match(request).then(c => c || new Response('', { status: 504 })))
    );
  }
});

// -------------------------------------------------------------------------
// Background Sync — будит клиентов, чтобы они проиграли очередь.
// -------------------------------------------------------------------------

self.addEventListener('sync', event => {
  if (event.tag === 'sync-transactions') {
    event.waitUntil(notifyClientsToReplay());
  }
});

async function notifyClientsToReplay() {
  const all = await self.clients.matchAll({ includeUncontrolled: true, type: 'window' });
  for (const client of all) {
    client.postMessage({ type: 'replay-queue', tag: 'sync-transactions' });
  }
  // Если открытых окон нет, ничего не делаем: при следующем открытии страница
  // сама догонит очередь на событии 'online'/'load' (см. offline.js controller).
}

// Сообщения от страницы (например, ручной триггер sync или skipWaiting).
self.addEventListener('message', event => {
  const data = event.data || {};
  if (data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  } else if (data.type === 'clear-api-cache') {
    // Logout: drop any API responses an older SW version may have cached.
    event.waitUntil(
      caches.keys()
        .then(keys => Promise.all(keys.filter(k => /-api$/.test(k)).map(k => caches.delete(k))))
        .catch(() => {})
    );
  } else if (data.type === 'trigger-sync') {
    // Зарегистрировать background sync по запросу страницы.
    if (self.registration && self.registration.sync) {
      self.registration.sync.register('sync-transactions').catch(() => {});
    }
  }
});

// -------------------------------------------------------------------------
// Web Push (services/push.js): weekly / monthly recap, streak reminder.
// Payload { title, body, url, tag, kind }. A click focuses an open Finman tab
// (and routes it) or opens a new one.
// -------------------------------------------------------------------------

self.addEventListener('push', event => {
  let data = {};
  try { data = (event.data && event.data.json()) || {}; } catch (_) {
    data = { body: event.data ? event.data.text() : '' };
  }
  event.waitUntil(
    self.registration.showNotification(data.title || 'Finman', {
      body: data.body || '',
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-72.png',
      tag: data.tag || 'finman',
      renotify: false,
      data: { url: data.url || '/', kind: data.kind || 'generic' }
    })
  );
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const d = event.notification.data || {};
  const raw = typeof d === 'string' ? d : (d.url || '/');
  const url = new URL(raw, self.location.origin);
  if (url.origin !== self.location.origin) return;
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) {
      if (new URL(w.url).origin === url.origin) {
        await w.focus();
        w.postMessage({ type: 'push-open', url: url.pathname + url.search });
        return;
      }
    }
    await self.clients.openWindow(url.href);
  })());
});
