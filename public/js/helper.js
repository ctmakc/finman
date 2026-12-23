// public/js/helper.js — «Ask Finman»: the quick helper on every page of the app (owner 04.12.2026:
// «юзеры начинают уже юзать… чтобы они могли там спросить вопрос, получить ответ, и сразу
// понимать, что это быстрый помощник для всех вопросов»).
//
// One button (bottom right; on a phone above the tab bar) opens a chat. Every answer comes from
// one of three places, in this order:
//   1. Money questions it can count itself («how much did I spend this month», «where does my
//      money go», «what's my balance», «biggest expense», «income») — the same /api/analytics/*
//      calls the pages use. With Finman Vault they run in the browser engine on the person's own
//      encrypted data; nothing new leaves the device and no AI is called.
//   2. The help base (helper-kb.js): how to use the app, checked against the real screens,
//      with a button that opens the right page.
//   3. Anything else goes to the person's own AI (Your AI: ChatGPT / Claude / Gemini key,
//      /api/ai/my/chat) with the page they are on. No key — it says so and offers to connect one.
//      No new paid service: Finman's own AI never reads vault data.
// The helper never writes anything by itself; changes the person's AI proposes wait for Confirm
// on the Your AI page, as before.
'use strict';

(function () {
  if (typeof window === 'undefined' || window.FMHelper) return;

  const STR = {
    en: {
      fab: 'Ask Finman', title: 'Ask Finman', sub: 'Quick answers about the app and your money',
      on: 'You are on', placeholder: 'Ask about Finman or your money', send: 'Send', close: 'Close',
      hello: 'Hi! Ask me how something works in Finman or about your money — for example, how much you spent this month.',
      thinking: 'Looking…', open: 'Open', tryThese: 'Try one of these:',
      notFound: 'I did not find this in the Finman help.', related: 'Maybe one of these:',
      needAi: 'For questions in your own words, connect your own ChatGPT, Claude or Gemini — Gemini has a free tier. Your data stays encrypted; your AI reads it only from this device.',
      connectAi: 'Connect your AI', aiPending: 'Your AI suggests a change. Review it and press Confirm on the Your AI page.',
      review: 'Review the change', aiErr: 'Your AI did not answer: {msg}', netErr: 'Could not get the numbers right now. Try again in a moment.',
      exampleNote: 'This includes the example data. Remove it to see only your own money.',
      noData: 'There are no transactions for {period} yet.',
      thisMonth: 'this month', lastMonth: 'last month',
      spent: 'You spent {amount} {period}.',
      spentTop: 'Most of it went to {list}.',
      income: 'You received {amount} {period}.',
      net: 'Came in {inc}, went out {exp} — {left} left.',
      netNeg: 'Came in {inc}, went out {exp} — {over} more went out than came in.',
      balance: 'All your accounts together: {amount}.',
      balanceList: 'By account: {list}.',
      noAccounts: 'You have no accounts yet. Add one, or import a bank statement and Finman creates it.',
      top: 'Where your money went {period}: {list}.',
      biggest: 'Biggest expenses {period}: {list}.',
      goMoneyMap: 'Open Money map', goAccounts: 'Open Accounts', goTransactions: 'Open Transactions',
      q_spent: 'How much did I spend this month?', q_top: 'Where does my money go?', q_balance: 'How much money do I have?',
      q_last: 'How much did I spend last month?', q_income: 'How much came in this month?', q_biggest: 'What were my biggest expenses?'
    },
    uk: {
      fab: 'Запитати', title: 'Помічник Finman', sub: 'Швидкі відповіді про застосунок і ваші гроші',
      on: 'Ви на сторінці', placeholder: 'Запитайте про Finman або свої гроші', send: 'Надіслати', close: 'Закрити',
      hello: 'Вітаю! Запитайте, як щось працює у Finman, або про свої гроші — наприклад, скільки ви витратили цього місяця.',
      thinking: 'Шукаю…', open: 'Відкрити', tryThese: 'Спробуйте:',
      notFound: 'У довідці Finman я цього не знайшов.', related: 'Можливо, одне з цього:',
      needAi: 'Щоб питати своїми словами, підключіть свій ChatGPT, Claude або Gemini — у Gemini є безкоштовний тариф. Дані лишаються зашифрованими; ваш ШІ читає їх лише з цього пристрою.',
      connectAi: 'Підключити свій ШІ', aiPending: 'Ваш ШІ пропонує зміну. Перегляньте її й натисніть «Confirm» на сторінці Your AI.',
      review: 'Переглянути зміну', aiErr: 'Ваш ШІ не відповів: {msg}', netErr: 'Зараз не вдалося порахувати. Спробуйте ще раз за хвилину.',
      exampleNote: 'Тут враховано приклад. Видаліть його, щоб бачити лише свої гроші.',
      noData: 'За {period} операцій ще немає.',
      thisMonth: 'цього місяця', lastMonth: 'минулого місяця',
      spent: 'Ви витратили {amount} {period}.',
      spentTop: 'Найбільше пішло на {list}.',
      income: 'Надійшло {amount} {period}.',
      net: 'Надійшло {inc}, витрачено {exp} — лишилося {left}.',
      netNeg: 'Надійшло {inc}, витрачено {exp} — витрати більші на {over}.',
      balance: 'На всіх рахунках разом: {amount}.',
      balanceList: 'По рахунках: {list}.',
      noAccounts: 'Рахунків ще немає. Додайте рахунок або імпортуйте виписку — Finman створить його сам.',
      top: 'Куди пішли гроші {period}: {list}.',
      biggest: 'Найбільші витрати {period}: {list}.',
      goMoneyMap: 'Відкрити Money map', goAccounts: 'Відкрити рахунки', goTransactions: 'Відкрити операції',
      q_spent: 'Скільки я витратив цього місяця?', q_top: 'На що йдуть мої гроші?', q_balance: 'Скільки в мене грошей?',
      q_last: 'Скільки я витратив минулого місяця?', q_income: 'Скільки надійшло цього місяця?', q_biggest: 'Які мої найбільші витрати?'
    },
    ru: {
      fab: 'Спросить', title: 'Помощник Finman', sub: 'Быстрые ответы о приложении и ваших деньгах',
      on: 'Вы на странице', placeholder: 'Спросите о Finman или своих деньгах', send: 'Отправить', close: 'Закрыть',
      hello: 'Здравствуйте! Спросите, как что-то работает в Finman, или о своих деньгах — например, сколько вы потратили в этом месяце.',
      thinking: 'Ищу…', open: 'Открыть', tryThese: 'Попробуйте:',
      notFound: 'В справке Finman я этого не нашёл.', related: 'Возможно, одно из этого:',
      needAi: 'Чтобы спрашивать своими словами, подключите свой ChatGPT, Claude или Gemini — у Gemini есть бесплатный тариф. Данные остаются зашифрованными; ваш ИИ читает их только с этого устройства.',
      connectAi: 'Подключить свой ИИ', aiPending: 'Ваш ИИ предлагает изменение. Проверьте его и нажмите «Confirm» на странице Your AI.',
      review: 'Проверить изменение', aiErr: 'Ваш ИИ не ответил: {msg}', netErr: 'Сейчас не получилось посчитать. Попробуйте ещё раз через минуту.',
      exampleNote: 'Здесь учтён пример. Удалите его, чтобы видеть только свои деньги.',
      noData: 'За {period} операций ещё нет.',
      thisMonth: 'в этом месяце', lastMonth: 'в прошлом месяце',
      spent: 'Вы потратили {amount} {period}.',
      spentTop: 'Больше всего ушло на {list}.',
      income: 'Пришло {amount} {period}.',
      net: 'Пришло {inc}, ушло {exp} — осталось {left}.',
      netNeg: 'Пришло {inc}, ушло {exp} — расходы больше на {over}.',
      balance: 'На всех счетах вместе: {amount}.',
      balanceList: 'По счетам: {list}.',
      noAccounts: 'Счетов пока нет. Добавьте счёт или импортируйте выписку — Finman создаст его сам.',
      top: 'Куда ушли деньги {period}: {list}.',
      biggest: 'Самые большие расходы {period}: {list}.',
      goMoneyMap: 'Открыть Money map', goAccounts: 'Открыть счета', goTransactions: 'Открыть операции',
      q_spent: 'Сколько я потратил в этом месяце?', q_top: 'На что уходят мои деньги?', q_balance: 'Сколько у меня денег?',
      q_last: 'Сколько я потратил в прошлом месяце?', q_income: 'Сколько пришло в этом месяце?', q_biggest: 'Какие мои самые большие расходы?'
    }
  };

  // Suggestions per page: «m:<intent>» = a money question, anything else = a help article id.
  const SUGGEST = {
    dashboard: ['m:spent', 'remove-demo', 'import-statement', 'what-can-you-do'],
    transactions: ['m:biggest', 'edit-transaction', 'import-statement', 'remove-demo'],
    accounts: ['m:balance', 'add-account', 'transfer', 'connect-bank'],
    budgets: ['budget', 'm:top', 'categories-rules'],
    goals: ['goal', 'm:balance'],
    debts: ['debts', 'm:balance'],
    subscriptions: ['subscriptions', 'recurring'],
    invoices: ['invoices'],
    family: ['family'],
    'money-map': ['m:top', 'm:last', 'reports-analytics'],
    week: ['weekly-review', 'm:spent'],
    'my-ai': ['your-ai', 'connect-ai', 'encryption'],
    'connect-ai': ['connect-ai', 'your-ai', 'api-tokens'],
    'api-tokens': ['api-tokens', 'connect-ai'],
    'bank-connections': ['import-statement', 'connect-bank'],
    'data-export': ['data-export', 'encryption'],
    billing: ['billing'],
    settings: ['remove-demo', 'base-currency', 'dark-theme', 'recovery-key'],
    _: ['m:spent', 'import-statement', 'remove-demo', 'what-can-you-do']
  };

  const state = { open: false, busy: false, thread: null, aiKeys: null, mounted: false, lastFocus: null };

  function lang() {
    try { const l = window.i18n && window.i18n.getLanguage && window.i18n.getLanguage(); if (STR[l]) return l; } catch (_) { /* default */ }
    return 'en';
  }
  // The language of the question decides the answer's language (a Ukrainian question on an English screen gets Ukrainian).
  function langOf(text) {
    const s = String(text || '');
    if (!/[а-яёіїєґ]/i.test(s)) return /[a-z]/i.test(s) ? 'en' : lang();
    if (/[іїєґ]/i.test(s)) return 'uk';
    if (/[ыэъё]/i.test(s)) return 'ru';
    // No telltale letter: common words decide («Як додати рахунок?» vs «Как добавить счет?»).
    const w = ` ${s.toLowerCase().replace(/[^а-яa-z]+/g, ' ')} `;
    const uk = (w.match(/ (як|що|де|чи|мене|мій|моя|мої|скільки|додати|видалити|рахунок|рахунки|гроші|витрати|тут|зараз) /g) || []).length;
    const ru = (w.match(/ (как|что|где|ли|меня|мой|моя|мои|сколько|добавить|удалить|счет|счета|деньги|расходы|здесь|сейчас) /g) || []).length;
    if (uk !== ru) return uk > ru ? 'uk' : 'ru';
    return lang() === 'uk' ? 'uk' : 'ru';
  }
  function tr(l, key, vars) {
    let s = (STR[l] && STR[l][key]) || STR.en[key] || key;
    if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] == null ? m : String(vars[k])));
    return s;
  }
  function esc(text) {
    return String(text == null ? '' : text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  // Answers are plain text with «1. …» lines and **bold**; nothing else is rendered as HTML.
  function richText(text) {
    return esc(text)
      .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\n/g, '<br>');
  }
  function money(amount, currency) {
    const n = Number(amount) || 0;
    try { if (typeof window.formatCurrency === 'function') return window.formatCurrency(n, currency); } catch (_) { /* fallback */ }
    return `${currency || ''} ${n.toFixed(2)}`.trim();
  }
  function page() { return (window.appState && window.appState.currentPage) || 'dashboard'; }
  function pageName(p) {
    let label = '';
    try { if (typeof window.findNavLabel === 'function') label = window.findNavLabel(p); } catch (_) { /* none */ }
    if (p === 'dashboard') return 'Home';
    return label || p;
  }
  // In the iOS / Android app an article's `app` block replaces the website version of the same fields.
  function inApp() {
    try { return document.documentElement.classList.contains('is-native'); } catch (_) { return false; }
  }
  function kb() {
    const list = Array.isArray(window.FMHelpKB) ? window.FMHelpKB : [];
    return inApp() ? list.map((a) => (a.app ? Object.assign({}, a, a.app) : a)) : list;
  }
  function article(id) { return kb().find((a) => a.id === id) || null; }

  // ------------------------------------------------------------------ API (fetch goes through Finman Vault)
  async function api(path, init) {
    const res = await fetch(path, Object.assign({}, init || {}, {
      headers: Object.assign({ 'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('token')}` }, (init && init.headers) || {})
    }));
    let body = null;
    try { body = await res.json(); } catch (_) { body = null; }
    if (!res.ok) {
      const e = new Error((body && (body.message || (body.error && body.error.message))) || `HTTP ${res.status}`);
      e.status = res.status; e.code = body && (body.code || (body.error && body.error.code));
      throw e;
    }
    return body && body.success === true && body.data !== undefined ? body.data : body;
  }

  // ------------------------------------------------------------------ money questions
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  function range(which) {
    const now = new Date();
    if (which === 'last') {
      const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const end = new Date(now.getFullYear(), now.getMonth(), 0);
      return { start: iso(start), end: iso(end), key: 'lastMonth' };
    }
    return { start: iso(new Date(now.getFullYear(), now.getMonth(), 1)), end: iso(now), key: 'thisMonth' };
  }

  // Order matters: the narrow questions first.
  const INTENTS = [
    { id: 'biggest', re: /(biggest|largest|most expensive|самы[ехй] (больш|крупн|дорог)|крупнейш|найбільш|найдорожч).{0,30}(expens|purchas|spend|payment|трат|расход|покупк|платеж|платіж|витрат)|(трат|расход|покупк|витрат).{0,20}(самы[ехй] больш|найбільш)/i },
    { id: 'top', re: /(where.{0,20}(money|spend|go)|what.{0,20}(spend|spent).{0,10}(most|on)|top.{0,10}categor|spend.{0,10}(the )?most|на что.{0,20}(трач|уход|ушл|потрат)|куда.{0,20}(уход|ушл|трач|дел|иде)|на що.{0,20}(йд|піш|витрач)|куди.{0,20}(йд|піш|діва)|больше всего.{0,20}(трач|уход|потрат)|найбільше.{0,20}(витрач|йде|пішло)|по категори|за категорі)/i },
    { id: 'income', re: /(income|earn|came in|come in|got paid|salary|received|доход|заработ|пришл|поступ|получил|зарплат|надійш|прийшл|отримав|заробив|дохід)/i },
    { id: 'balance', re: /(balance|how much (money )?(do )?i (have|got)|total (money|in (my )?accounts)|net worth|сколько (у меня )?денег|сколько.{0,10}на счет|баланс|остаток на сч|скільки (в мене |у мене )?грошей|скільки.{0,10}на рахунк|залишок на рах)/i },
    { id: 'spent', re: /(spen[dt]|expens|outgo|went out|потрат|трат|расход|ушло|витрат|пішло|витрачено)/i }
  ];
  const ASK_APP_RE = /(how|where|can i|what is|what does|why (do|does|can)|button|page|screen|settings|как|где|можно|что такое|зачем|кнопк|страниц|настройк|як |де |чи можна|що таке|навіщо|сторінк|налаштуван)/i;
  const LAST_RE = /(last month|previous month|прошл\S* месяц|прошлом месяце|прошлый месяц|минул\S* місяц|попередн\S* місяц|в прошлом|минулого)/i;
  const HOWTO_RE = /^(how (do|can|to|should)|where (do i|can i|is the|are the)|как |где (найти|можно|посмотреть|нажать)|можно ли|як |де (знайти|можна|подивитися|натиснути)|чи можна)/i;

  function moneyIntent(q) {
    const s = String(q || '').toLowerCase();
    // «How do I import my expenses?» is a how-to, not a money question.
    if (HOWTO_RE.test(s.trim()) && !/(how much|сколько|скільки)/i.test(s)) return null;
    const hit = INTENTS.find((i) => i.re.test(s));
    if (!hit) return null;
    return { id: hit.id, period: LAST_RE.test(s) ? 'last' : 'this' };
  }

  function exampleOn() {
    const fr = window.FirstRun && window.FirstRun.state;
    return !!(fr && fr.demo);
  }

  async function answerMoney(intent, l) {
    const r = range(intent.period);
    const period = tr(l, r.key);
    const qs = `startDate=${r.start}&endDate=${r.end}`;
    const out = { text: '', action: null };
    if (intent.id === 'balance') {
      const [ov, accs] = await Promise.all([api('/api/analytics/overview'), api('/api/analytics/account-balances')]);
      const list = Array.isArray(accs) ? accs : [];
      if (!list.length) return { text: tr(l, 'noAccounts'), action: { page: 'accounts', label: tr(l, 'goAccounts') } };
      out.text = tr(l, 'balance', { amount: money(ov.totalBalance, ov.currency) });
      if (list.length > 1) {
        out.text += '\n' + tr(l, 'balanceList', { list: list.slice(0, 6).map((a) => `${a.name} ${money(a.balance, a.currency)}`).join('; ') });
      }
      out.action = { page: 'accounts', label: tr(l, 'goAccounts') };
    } else if (intent.id === 'top') {
      const cats = await api(`/api/analytics/expenses-by-category?${qs}`);
      const rows = (Array.isArray(cats) ? cats : []).filter((c) => Number(c.total) > 0);
      if (!rows.length) return { text: tr(l, 'noData', { period }), action: { page: 'transactions', label: tr(l, 'goTransactions') } };
      const sum = rows.reduce((s, c) => s + Number(c.total), 0);
      out.text = tr(l, 'top', { period, list: rows.slice(0, 4).map((c) => `${c.category || '—'} ${money(c.total, c.currency)} (${Math.round((Number(c.total) / sum) * 100)}%)`).join(', ') });
      out.action = { page: 'money-map', label: tr(l, 'goMoneyMap') };
    } else if (intent.id === 'biggest') {
      const top = await api(`/api/analytics/top-expenses?${qs}&limit=3`);
      const rows = Array.isArray(top) ? top : [];
      if (!rows.length) return { text: tr(l, 'noData', { period }), action: { page: 'transactions', label: tr(l, 'goTransactions') } };
      out.text = tr(l, 'biggest', { period, list: rows.map((t) => `${t.description || t.category || '—'} ${money(Math.abs(t.amount), t.currency)} (${String(t.date || '').slice(0, 10)})`).join('; ') });
      out.action = { page: 'transactions', label: tr(l, 'goTransactions') };
    } else {
      const ov = await api(`/api/analytics/overview?${qs}`);
      if (!Number(ov.transactionCount)) return { text: tr(l, 'noData', { period }), action: { page: 'transactions', label: tr(l, 'goTransactions') } };
      const cur = ov.currency;
      if (intent.id === 'income') {
        out.text = tr(l, 'income', { amount: money(ov.income, cur), period });
      } else {
        out.text = tr(l, 'spent', { amount: money(ov.expense, cur), period });
        try {
          const cats = await api(`/api/analytics/expenses-by-category?${qs}`);
          const rows = (Array.isArray(cats) ? cats : []).filter((c) => Number(c.total) > 0).slice(0, 3);
          if (rows.length) out.text += ' ' + tr(l, 'spentTop', { list: rows.map((c) => `${c.category || '—'} ${money(c.total, c.currency)}`).join(', ') });
        } catch (_) { /* the total is enough */ }
      }
      const net = Number(ov.income) - Number(ov.expense);
      out.text += '\n' + (net >= 0
        ? tr(l, 'net', { inc: money(ov.income, cur), exp: money(ov.expense, cur), left: money(net, cur) })
        : tr(l, 'netNeg', { inc: money(ov.income, cur), exp: money(ov.expense, cur), over: money(-net, cur) }));
      out.action = { page: 'money-map', label: tr(l, 'goMoneyMap') };
    }
    if (exampleOn()) out.note = tr(l, 'exampleNote');
    return out;
  }

  // ------------------------------------------------------------------ help base search
  function norm(s) {
    return String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/[’'`]/g, '').replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
  }
  function stems(s) { return norm(s).split(' ').filter((w) => w.length >= 3).map((w) => w.slice(0, 5)); }

  function search(q, l) {
    const nq = ` ${norm(q)} `;
    const qs = new Set(stems(q));
    const scored = kb().map((a) => {
      let score = 0;
      const keys = [].concat((a.keys && a.keys[l]) || [], l === 'en' ? [] : ((a.keys && a.keys.en) || []));
      keys.forEach((k) => {
        const nk = norm(k);
        if (!nk) return;
        if (nq.includes(` ${nk}`) || nq.includes(nk)) score += 2 + Math.min(nk.length, 24) / 12;
        else {
          // every word of the key phrase present (any order, by stem) counts a little less
          const ks = stems(nk);
          if (ks.length > 1 && ks.every((w) => qs.has(w))) score += 1.5 + ks.length * 0.2;
        }
      });
      const titleStems = stems((a.q && (a.q[l] || a.q.en)) || '');
      let overlap = 0;
      titleStems.forEach((w) => { if (qs.has(w)) overlap += 1; });
      score += overlap * 0.6;
      return { a, score };
    }).filter((x) => x.score > 0).sort((x, y) => y.score - x.score);
    return scored;
  }

  // ------------------------------------------------------------------ the person's own AI
  async function hasOwnAi() {
    if (state.aiKeys === null) {
      try { const r = await api('/api/ai/my/keys'); state.aiKeys = Array.isArray(r && r.keys) ? r.keys.length : 0; } catch (_) { state.aiKeys = 0; }
    }
    return state.aiKeys > 0;
  }
  async function askOwnAi(q, l) {
    const p = page();
    const intro = { en: `(I'm in the Finman app, on the «${pageName(p)}» page.)`, uk: `(Я у застосунку Finman, на сторінці «${pageName(p)}».)`, ru: `(Я в приложении Finman, на странице «${pageName(p)}».)` }[l];
    const out = await api('/api/ai/my/chat', { method: 'POST', body: JSON.stringify({ thread_id: state.thread || undefined, message: `${intro} ${q}`, locale: l }) });
    if (out && out.thread && out.thread.id) state.thread = out.thread.id;
    const msgs = (out && out.messages) || [];
    const last = msgs.filter((m) => m.role === 'assistant' && m.text).pop();
    const res = { text: last ? last.text : '', action: null };
    if (out && out.pending > 0) {
      res.note = tr(l, 'aiPending');
      res.action = { page: 'my-ai', label: tr(l, 'review') };
    }
    return res;
  }

  // ------------------------------------------------------------------ answer pipeline
  async function answer(q) {
    const l = langOf(q);
    const intent = moneyIntent(q);
    if (intent) {
      try { return await answerMoney(intent, l); } catch (e) { return { text: tr(l, 'netErr') }; }
    }
    const hits = search(q, l);
    const fromKb = () => {
      const a = hits[0].a;
      return { text: (a.a && (a.a[l] || a.a.en)) || '', action: actionOf(a, l), related: hits.slice(1, 3).filter((h) => h.score >= 2).map((h) => h.a.id), l };
    };
    const kbHit = hits.length && hits[0].score >= 2;
    // «How do I…» about the app → the help. A money question in the person's own words that only
    // brushes a help keyword («pay off the credit card or save?») → their AI, when they have one.
    if (kbHit && (ASK_APP_RE.test(q) || hits[0].score >= 3.5)) return fromKb();
    const ownAi = await hasOwnAi();
    if (kbHit && !ownAi) return fromKb();
    if (ownAi) {
      try {
        const r = await askOwnAi(q, l);
        if (r.text || r.note) return r;
      } catch (e) {
        return { text: tr(l, 'aiErr', { msg: e.message || '' }), action: { page: 'my-ai', label: tr(l, 'connectAi') } };
      }
    }
    return {
      text: `${tr(l, 'notFound')} ${tr(l, 'needAi')}`,
      action: { page: 'my-ai', label: tr(l, 'connectAi') },
      related: (hits.length ? hits.slice(0, 3).map((h) => h.a.id) : ['what-can-you-do', 'import-statement', 'remove-demo']),
      relatedTitle: tr(l, 'related'),
      l
    };
  }

  function actionOf(a, l) {
    if (!a || !a.action || !a.action.page) return null;
    const lab = a.action.label || {};
    return { page: a.action.page, anchor: a.action.anchor || null, label: lab[l] || lab.en || tr(l, 'open') };
  }

  // ------------------------------------------------------------------ UI
  function mount() {
    if (state.mounted) return;
    state.mounted = true;
    const l = lang();
    const fab = document.createElement('button');
    fab.type = 'button';
    fab.className = 'fh-fab';
    fab.id = 'fh-fab';
    fab.setAttribute('aria-haspopup', 'dialog');
    fab.setAttribute('aria-controls', 'fh-panel');
    fab.setAttribute('aria-expanded', 'false');
    fab.innerHTML = `<i class="fas fa-circle-question" aria-hidden="true"></i><span class="fh-fab-text">${esc(tr(l, 'fab'))}</span>`;
    fab.addEventListener('click', () => toggle(true));

    const panel = document.createElement('section');
    panel.className = 'fh-panel';
    panel.id = 'fh-panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-labelledby', 'fh-title');
    panel.hidden = true;
    panel.innerHTML = `
      <header class="fh-head">
        <span class="fh-mark" aria-hidden="true"><i class="fas fa-circle-question"></i></span>
        <div class="fh-head-text">
          <h2 class="fh-title" id="fh-title"></h2>
          <p class="fh-sub" id="fh-sub"></p>
        </div>
        <button type="button" class="fh-close" id="fh-close"><i class="fas fa-xmark" aria-hidden="true"></i><span class="fh-sr"></span></button>
      </header>
      <div class="fh-log" id="fh-log" aria-live="polite"></div>
      <div class="fh-sugs" id="fh-sugs"></div>
      <form class="fh-form" id="fh-form" autocomplete="off">
        <label class="fh-sr" for="fh-input" id="fh-input-label"></label>
        <textarea id="fh-input" class="fh-input" rows="1" maxlength="1000" enterkeyhint="send"></textarea>
        <button type="submit" class="fh-send" id="fh-send"><i class="fas fa-arrow-up" aria-hidden="true"></i><span class="fh-sr"></span></button>
      </form>`;
    document.body.appendChild(fab);
    document.body.appendChild(panel);

    panel.querySelector('#fh-close').addEventListener('click', () => toggle(false));
    panel.querySelector('#fh-form').addEventListener('submit', (e) => { e.preventDefault(); submit(); });
    const input = panel.querySelector('#fh-input');
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); }
    });
    input.addEventListener('input', () => { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 120) + 'px'; });
    panel.addEventListener('click', (e) => {
      const go = e.target.closest('[data-fh-go]');
      if (go) { e.preventDefault(); goTo(go.dataset.fhGo, go.dataset.fhAnchor); return; }
      const ask = e.target.closest('[data-fh-ask]');
      if (ask) { e.preventDefault(); askSuggestion(ask.dataset.fhAsk); }
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && state.open) toggle(false); });

    // Only inside the signed-in app: the sign-in screen and the vault prompts replace #app.
    const sync = () => { fab.hidden = !document.getElementById('main-content'); if (fab.hidden && state.open) toggle(false); };
    const app = document.getElementById('app');
    if (app && window.MutationObserver) new MutationObserver(sync).observe(app, { childList: true });
    sync();
    if (window.i18n && typeof window.i18n.onChange === 'function') window.i18n.onChange(() => { relabel(); });
    relabel();
  }

  function relabel() {
    const l = lang();
    const fab = document.getElementById('fh-fab');
    if (!fab) return;
    fab.querySelector('.fh-fab-text').textContent = tr(l, 'fab');
    fab.setAttribute('aria-label', tr(l, 'title'));
    const p = document.getElementById('fh-panel');
    p.querySelector('#fh-title').textContent = tr(l, 'title');
    p.querySelector('.fh-close .fh-sr').textContent = tr(l, 'close');
    p.querySelector('.fh-send .fh-sr').textContent = tr(l, 'send');
    p.querySelector('#fh-input-label').textContent = tr(l, 'placeholder');
    p.querySelector('#fh-input').placeholder = tr(l, 'placeholder');
    paintContext();
  }

  function paintContext() {
    const l = lang();
    const sub = document.getElementById('fh-sub');
    if (sub) sub.innerHTML = `${esc(tr(l, 'sub'))}<span class="fh-where"> · ${esc(tr(l, 'on'))} <b>${esc(pageName(page()))}</b></span>`;
    const box = document.getElementById('fh-sugs');
    if (!box) return;
    const ids = SUGGEST[page()] || SUGGEST._;
    box.innerHTML = ids.map((id) => {
      const label = suggestionLabel(id, l);
      return label ? `<button type="button" class="fh-sug" data-fh-ask="${esc(id)}">${esc(label)}</button>` : '';
    }).join('');
  }

  function suggestionLabel(id, l) {
    if (id.indexOf('m:') === 0) return tr(l, 'q_' + id.slice(2));
    const a = article(id);
    return a && a.q ? (a.q[l] || a.q.en) : '';
  }

  function toggle(open) {
    const fab = document.getElementById('fh-fab');
    const panel = document.getElementById('fh-panel');
    if (!fab || !panel) return;
    state.open = !!open;
    panel.hidden = !state.open;
    fab.setAttribute('aria-expanded', String(state.open));
    document.body.classList.toggle('fh-is-open', state.open);
    if (state.open) {
      state.lastFocus = document.activeElement;
      paintContext();
      const log = document.getElementById('fh-log');
      if (!log.children.length) bubble('bot', { text: tr(lang(), 'hello') });
      const input = document.getElementById('fh-input');
      // A phone keyboard would cover half of the answers: focus only with a real keyboard.
      if (!window.matchMedia || !window.matchMedia('(max-width: 1023px)').matches) setTimeout(() => input.focus(), 30);
      track('helper_opened', { page: page() });
    } else if (state.lastFocus && state.lastFocus.focus) {
      try { state.lastFocus.focus(); } catch (_) { /* gone */ }
    }
  }

  function bubble(who, r) {
    const log = document.getElementById('fh-log');
    const el = document.createElement('div');
    el.className = `fh-msg fh-${who}`;
    if (who === 'me') {
      el.textContent = r.text;
    } else {
      const l = r.l || lang();
      let html = `<div class="fh-text">${richText(r.text || '')}</div>`;
      if (r.note) html += `<p class="fh-note">${esc(r.note)}</p>`;
      if (r.action) html += `<a class="fh-go" href="/${esc(r.action.page)}" data-fh-go="${esc(r.action.page)}"${r.action.anchor ? ` data-fh-anchor="${esc(r.action.anchor)}"` : ''}>${esc(r.action.label)}<i class="fas fa-arrow-right" aria-hidden="true"></i></a>`;
      if (r.related && r.related.length) {
        const chips = r.related.map((id) => { const lab = suggestionLabel(id, l); return lab ? `<button type="button" class="fh-sug" data-fh-ask="${esc(id)}">${esc(lab)}</button>` : ''; }).join('');
        if (chips) html += `${r.relatedTitle ? `<p class="fh-rel-title">${esc(r.relatedTitle)}</p>` : ''}<div class="fh-rel">${chips}</div>`;
      }
      el.innerHTML = html;
    }
    log.appendChild(el);
    log.scrollTop = log.scrollHeight;
    // A fresh chat shows every suggestion; once talking, they shrink to one scrollable line.
    const sugs = document.getElementById('fh-sugs');
    if (sugs) sugs.classList.toggle('fh-sugs-row', log.children.length > 1);
    return el;
  }

  async function run(q, viaArticle) {
    if (state.busy) return;
    state.busy = true;
    const send = document.getElementById('fh-send');
    if (send) send.disabled = true;
    bubble('me', { text: q });
    const wait = bubble('bot', { text: tr(langOf(q), 'thinking') });
    wait.classList.add('fh-wait');
    let r;
    try {
      r = viaArticle ? viaArticle : await answer(q);
    } catch (e) {
      r = { text: tr(langOf(q), 'netErr') };
    }
    wait.remove();
    bubble('bot', r);
    state.busy = false;
    if (send) send.disabled = false;
    track('helper_asked', { page: page(), kind: r && r.kind ? r.kind : (viaArticle ? 'suggestion' : 'question') });
  }

  function submit() {
    const input = document.getElementById('fh-input');
    const q = String(input.value || '').trim();
    if (!q || state.busy) return;
    input.value = '';
    input.style.height = 'auto';
    run(q);
  }

  function askSuggestion(id) {
    const l = lang();
    if (id.indexOf('m:') === 0) { run(tr(l, 'q_' + id.slice(2))); return; }
    const a = article(id);
    if (!a) return;
    run((a.q && (a.q[l] || a.q.en)) || id, { text: (a.a && (a.a[l] || a.a.en)) || '', action: actionOf(a, l), l });
  }

  function goTo(p, anchor) {
    // Phone: the page needs the whole screen; desktop keeps the chat open beside it.
    if (window.matchMedia && window.matchMedia('(max-width: 1023px)').matches) toggle(false);
    if (typeof window.navigateTo === 'function') window.navigateTo(p); else window.location.href = '/' + p;
    if (anchor) highlight(anchor, 0);
  }
  function highlight(sel, tries) {
    let el = null;
    try { el = document.querySelector(sel); } catch (_) { return; }
    if (!el) { if (tries < 20) setTimeout(() => highlight(sel, tries + 1), 250); return; }
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.add('fh-spot');
    setTimeout(() => el.classList.remove('fh-spot'), 2400);
  }

  function track(name, props) {
    try { if (window.FMTrack && typeof window.FMTrack.act === 'function') window.FMTrack.act(name, props); } catch (_) { /* never break the chat */ }
  }

  // Called by navigateTo on every page (app.js).
  function onPage() {
    mount();
    paintContext();
  }

  // Every page change repaints the suggestions for that page. navigateTo is a global function
  // declaration in app.js, so wrapping the global covers every caller without touching app.js.
  if (typeof window.navigateTo === 'function' && !window.navigateTo.__fh) {
    const orig = window.navigateTo;
    const wrapped = function () {
      const out = orig.apply(this, arguments);
      try { onPage(); } catch (_) { /* the page matters more than the helper */ }
      return out;
    };
    wrapped.__fh = true;
    window.navigateTo = wrapped;
  }

  window.FMHelper = { onPage, open: () => { mount(); toggle(true); }, close: () => toggle(false), answer, moneyIntent, search, langOf };
})();
