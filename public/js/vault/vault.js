// public/js/vault/vault.js — Finman Vault в браузере (docs/E2E-ENCRYPTION.md).
//
// 1. Перехватывает window.fetch('/api/…'): запросы к данным пользователя уходят в
//    локальный движок (FinmanEngine над расшифрованной SQLite в памяти вкладки),
//    на сервер идут только вход, оплата, аналитика без данных и сам сейф-шифротекст.
// 2. Вход: пароль → Argon2id → authToken (на сервер вместо пароля) + KEK (здесь).
// 3. Миграция: открытые данные с сервера → локальная база → шифротекст на сервер →
//    ключ восстановления пользователю → сервер стирает открытые строки.
// 4. Синхронизация: после записи — шифрованная копия в IndexedDB и PUT на сервер
//    с If-Match; конфликт → скачать новую версию, повторить свои запросы, отправить.
(function () {
  'use strict';
  const C = window.FMCrypto;
  const origFetch = window.fetch.bind(window);

  // ---------------------------------------------------------------- strings
  const S = {
    en: {
      eraseLink: "I can't open it: start with an empty vault", eraseTitle: "Start with an empty vault?", eraseLead: "Your old records will be deleted for good: accounts, transactions, budgets, invoices and their public links, receipt photos. Nobody can bring them back. Your sign-in and plan stay. Connected AI apps are disconnected and you leave your shared family.", eraseBut: "If there is any chance you still have the recovery key, the old password, or a phone or computer where Finman opens, go back and use it.", eraseCheck: "I understand that my old records will be deleted for good", eraseGo: "Delete and start over", eraseBack: "Go back", eraseWrong: "That is not the current password of this account.", eraseFail: "That did not work. Nothing was deleted. Please try again.",
      migTitle: 'Encrypting your data',
      migLead: 'From now on your Finman data is encrypted on this device. Our servers keep only ciphertext — nobody at Finman can read your accounts, transactions or notes.',
      stExport: 'Getting your data', stBuild: 'Building your encrypted vault', stUpload: 'Saving the encrypted copy', stPurge: 'Erasing the readable copy from our server',
      rkTitle: 'Your recovery key',
      rkLead: 'This key is the only way back to your data if you forget your password. We cannot reset it for you: we never see your password or your key. Save it somewhere safe — a password manager or on paper.',
      rkCopy: 'Copy', rkDownload: 'Download as file', rkSaved: 'I saved my recovery key', rkContinue: 'Continue', rkCopied: 'Copied',
      unlockLeadReset: 'You have a new password, but your data is still locked with the old one. Enter the old password or use your recovery key. Is Finman set up on another phone or computer? Sign in there with the new password first: after that it opens your data here too.', unlockTitle: 'Unlock your data', unlockLead: 'Your data is encrypted. Enter your password to open it on this device.',
      unlockLeadSafe: 'Your data is encrypted. Enter your vault password to open it on this device.',
      waitTitle: 'Your records are on your first device',
      waitLead: 'You started Finman in another browser, phone or computer. No vault password is set yet, so the records open only there. To open them here too:',
      wait1: 'Where you started, open app.finman.money and sign in the same way.',
      wait2: 'Press «Open on other devices» at the top of the page and set a vault password.',
      wait3: 'Keep this page open. It will ask for that password by itself.',
      waitBusy: 'Waiting for the vault password…', waitHave: 'I have a vault password or recovery key',
      waitReady: 'Done on your first device. Type the vault password you set there, or use your passkey.',
      waitStrip: 'You signed in on another device. Your records open only here until you set a vault password.',
      neverSet: 'Never set a vault password?',
      neverLead: 'Then your records open only on the phone or computer where you first used Finman. To open them here:',
      never1: 'On that device, open app.finman.money and sign in the same way.',
      never2: 'Go to Settings → Encryption → «Open on other devices» and set a vault password.',
      never3: 'Come back here and type that password.',
      openOther: 'Open on other devices', openOtherLead: 'Right now your records open only in this browser. Set a vault password or a passkey to open them on your phone or another computer.',
      openOtherDone: 'Done. On your other device, sign in the same way and type this vault password.',
      pkUse: "Use your passkey", pkTitle: "Protect your data", pkLead: "Right now your records open only in this browser. Add a way back in: then they open on your other devices and survive a cleared browser. Finman still never sees them.", pkCreate: "Use a passkey (Face ID, fingerprint or your Google account)", pkOrPw: "Set a vault password instead", pkFail: "The passkey did not open your vault. Try again, or use your vault password or recovery key.", pkNo: "This device cannot keep a passkey for Finman. Set a vault password instead.", later: "Later",
      pw: 'Password', vaultPw: 'Vault password', vaultPw2: 'Repeat the vault password', unlock: 'Unlock', useRk: 'Use recovery key instead', usePw: 'Use password instead',
      rk: 'Recovery key', remember: 'Keep unlocked on this device', wrongPw: 'That password does not open your vault.', wrongRk: 'That recovery key does not open your vault.',
      setTitle: 'Create a vault password', setLead: 'You sign in with Google or Apple, so Finman needs a separate password to encrypt your data. We never see it. Use at least 8 characters.',
      setShort: 'Use at least 8 characters.', setMismatch: 'The passwords do not match.', create: 'Encrypt my data',
      migPwLead: 'To encrypt your data we need your Finman password once more.',
      failed: 'Encryption did not finish. Your data is safe and unchanged — we will try again next time you open Finman.',
      failedNew: 'Finman could not finish setting up your encrypted storage: our server did not answer as expected. Your account exists and nothing has been lost. Try again now, or sign out and come back a little later.', tryAgain: 'Try again',
      signOut: 'Sign out', newPwTitle: 'Set a new vault password',
      syncFail: 'Your latest changes have not reached our server yet. They are saved, encrypted, on this device, and Finman keeps trying. Your other devices will not show them until then.',
      oldScreen: 'Another device saved changes meanwhile, and this list is out of date. The page is being refreshed: please try again.',
      syncNow: 'Try now', syncDone: 'All changes are saved.', leftUnsaved: 'You are signed out. Your latest changes did not reach our server: they stay encrypted on this device and will be sent when you sign in here again.',
      working: 'Working…',
    },
    ru: {
      eraseLink: "Не могу открыть: начать с пустого сейфа", eraseTitle: "Начать с пустого сейфа?", eraseLead: "Старые записи будут удалены навсегда: счета, операции, бюджеты, инвойсы и их публичные ссылки, фото чеков. Вернуть их не сможет никто. Вход и тариф останутся. Подключённые AI-приложения отключатся, из общей семьи вы выйдете.", eraseBut: "Если есть шанс, что у вас остался ключ восстановления, старый пароль или телефон или компьютер, где Finman открывается, вернитесь и используйте их.", eraseCheck: "Я понимаю, что старые записи будут удалены навсегда", eraseGo: "Удалить и начать заново", eraseBack: "Назад", eraseWrong: "Это не текущий пароль этого аккаунта.", eraseFail: "Не получилось. Ничего не удалено. Попробуйте ещё раз.",
      migTitle: 'Шифруем ваши данные',
      migLead: 'Теперь данные Finman шифруются на этом устройстве. На нашем сервере остаётся только шифротекст: в Finman никто не может прочитать ваши счета, транзакции и заметки.',
      stExport: 'Получаем ваши данные', stBuild: 'Собираем зашифрованный сейф', stUpload: 'Сохраняем зашифрованную копию', stPurge: 'Стираем читаемую копию с сервера',
      rkTitle: 'Ваш ключ восстановления',
      rkLead: 'Этот ключ — единственный путь к данным, если вы забудете пароль. Восстановить его мы не сможем: ваш пароль и ключ к нам не попадают. Сохраните его в менеджер паролей или на бумаге.',
      rkCopy: 'Скопировать', rkDownload: 'Скачать файлом', rkSaved: 'Я сохранил ключ восстановления', rkContinue: 'Продолжить', rkCopied: 'Скопировано',
      unlockLeadReset: 'У вас новый пароль, а данные пока закрыты старым. Введите старый пароль или ключ восстановления. Finman уже работал на другом телефоне или компьютере? Сначала войдите там с новым паролем: после этого он откроет данные и здесь.', unlockTitle: 'Откройте свои данные', unlockLead: 'Ваши данные зашифрованы. Введите пароль, чтобы открыть их на этом устройстве.',
      unlockLeadSafe: 'Ваши данные зашифрованы. Введите пароль сейфа, чтобы открыть их на этом устройстве.',
      waitTitle: 'Ваши записи на первом устройстве',
      waitLead: 'Вы начали работать с Finman в другом браузере, на телефоне или компьютере. Пароль сейфа ещё не задан, поэтому записи открываются только там. Чтобы открыть их и здесь:',
      wait1: 'Там, где вы начали, откройте app.finman.money и войдите тем же способом.',
      wait2: 'Нажмите «Открыть на других устройствах» вверху страницы и задайте пароль сейфа.',
      wait3: 'Эту страницу не закрывайте: она сама попросит этот пароль.',
      waitBusy: 'Ждём пароль сейфа…', waitHave: 'У меня есть пароль сейфа или ключ восстановления',
      waitReady: 'На первом устройстве всё готово. Введите пароль сейфа, который вы там задали, или используйте passkey.',
      waitStrip: 'Вы вошли на другом устройстве. Пока пароль сейфа не задан, записи открываются только здесь.',
      neverSet: 'Не задавали пароль сейфа?',
      neverLead: 'Тогда записи открываются только на телефоне или компьютере, где вы начинали. Чтобы открыть их здесь:',
      never1: 'На том устройстве откройте app.finman.money и войдите так же.',
      never2: 'Настройки → Шифрование → «Открыть на других устройствах», задайте пароль сейфа.',
      never3: 'Вернитесь сюда и введите этот пароль.',
      openOther: 'Открыть на других устройствах', openOtherLead: 'Сейчас записи открываются только в этом браузере. Задайте пароль сейфа или ключ доступа, чтобы открыть их на телефоне или другом компьютере.',
      openOtherDone: 'Готово. На другом устройстве войдите так же и введите этот пароль сейфа.',
      pkUse: "Войти по ключу доступа", pkTitle: "Защитите данные", pkLead: "Сейчас ваши записи открываются только в этом браузере. Добавьте способ входа: тогда они откроются на других устройствах и сохранятся, если браузер очистят. Finman их по-прежнему не видит.", pkCreate: "Ключ доступа (Face ID, отпечаток или аккаунт Google)", pkOrPw: "Лучше задать пароль сейфа", pkFail: "Ключ доступа не открыл сейф. Попробуйте ещё раз или введите пароль сейфа либо ключ восстановления.", pkNo: "Это устройство не может хранить ключ доступа для Finman. Задайте пароль сейфа.", later: "Позже",
      pw: 'Пароль', vaultPw: 'Пароль сейфа', vaultPw2: 'Пароль сейфа ещё раз', unlock: 'Открыть', useRk: 'Открыть ключом восстановления', usePw: 'Открыть паролем',
      rk: 'Ключ восстановления', remember: 'Держать открытым на этом устройстве', wrongPw: 'Этот пароль не открывает сейф.', wrongRk: 'Этот ключ не открывает сейф.',
      setTitle: 'Придумайте пароль сейфа', setLead: 'Вы входите через Google или Apple, поэтому для шифрования нужен отдельный пароль. Мы его не видим. Минимум 8 символов.',
      setShort: 'Минимум 8 символов.', setMismatch: 'Пароли не совпадают.', create: 'Зашифровать данные',
      migPwLead: 'Чтобы зашифровать данные, введите пароль Finman ещё раз.',
      failed: 'Шифрование не завершилось. Данные целы и не изменились — попробуем снова при следующем входе.',
      failedNew: 'Не удалось создать ваше зашифрованное хранилище: сервер не ответил как нужно. Аккаунт создан, ничего не потеряно. Попробуйте ещё раз или выйдите и вернитесь чуть позже.', tryAgain: 'Попробовать ещё раз',
      signOut: 'Выйти', newPwTitle: 'Новый пароль сейфа',
      syncFail: 'Последние изменения ещё не дошли до нашего сервера. Они сохранены в зашифрованном виде на этом устройстве, Finman повторяет отправку. На других устройствах их пока не видно.',
      oldScreen: 'Пока вы работали, изменения сохранило другое устройство, и этот список устарел. Страница сейчас обновится, повторите действие.',
      syncNow: 'Отправить сейчас', syncDone: 'Все изменения сохранены.', leftUnsaved: 'Вы вышли. Последние изменения не дошли до нашего сервера: они остались зашифрованными на этом устройстве и отправятся, когда вы снова войдёте здесь.',
      working: 'Секунду…',
    },
    uk: {
      eraseLink: "Не можу відкрити: почати з порожнього сейфа", eraseTitle: "Почати з порожнього сейфа?", eraseLead: "Старі записи буде видалено назавжди: рахунки, операції, бюджети, інвойси та їхні публічні посилання, фото чеків. Повернути їх не зможе ніхто. Вхід і тариф залишаться. Підключені AI-застосунки від’єднаються, зі спільної сім’ї ви вийдете.", eraseBut: "Якщо є шанс, що у вас лишився ключ відновлення, старий пароль або телефон чи комп’ютер, де Finman відкривається, поверніться і скористайтеся ними.", eraseCheck: "Я розумію, що старі записи буде видалено назавжди", eraseGo: "Видалити й почати спочатку", eraseBack: "Назад", eraseWrong: "Це не поточний пароль цього акаунта.", eraseFail: "Не вийшло. Нічого не видалено. Спробуйте ще раз.",
      migTitle: 'Шифруємо ваші дані',
      migLead: 'Відтепер дані Finman шифруються на цьому пристрої. На нашому сервері лишається тільки шифротекст: у Finman ніхто не може прочитати ваші рахунки, транзакції й нотатки.',
      stExport: 'Отримуємо ваші дані', stBuild: 'Збираємо зашифрований сейф', stUpload: 'Зберігаємо зашифровану копію', stPurge: 'Стираємо читабельну копію з сервера',
      rkTitle: 'Ваш ключ відновлення',
      rkLead: 'Цей ключ — єдиний шлях до даних, якщо ви забудете пароль. Відновити його ми не зможемо: ваш пароль і ключ до нас не потрапляють. Збережіть його в менеджері паролів або на папері.',
      rkCopy: 'Скопіювати', rkDownload: 'Завантажити файлом', rkSaved: 'Я зберіг ключ відновлення', rkContinue: 'Продовжити', rkCopied: 'Скопійовано',
      unlockLeadReset: 'У вас новий пароль, а дані поки що закриті старим. Введіть старий пароль або ключ відновлення. Finman уже працював на іншому телефоні чи комп’ютері? Спочатку увійдіть там із новим паролем: після цього він відкриє дані й тут.', unlockTitle: 'Відкрийте свої дані', unlockLead: 'Ваші дані зашифровані. Введіть пароль, щоб відкрити їх на цьому пристрої.',
      unlockLeadSafe: 'Ваші дані зашифровані. Введіть пароль сейфа, щоб відкрити їх на цьому пристрої.',
      waitTitle: 'Ваші записи на першому пристрої',
      waitLead: 'Ви почали працювати з Finman в іншому браузері, на телефоні чи комп’ютері. Пароль сейфа ще не задано, тому записи відкриваються лише там. Щоб відкрити їх і тут:',
      wait1: 'Там, де ви почали, відкрийте app.finman.money і увійдіть тим самим способом.',
      wait2: 'Натисніть «Відкрити на інших пристроях» угорі сторінки й задайте пароль сейфа.',
      wait3: 'Цю сторінку не закривайте: вона сама попросить цей пароль.',
      waitBusy: 'Чекаємо на пароль сейфа…', waitHave: 'У мене є пароль сейфа або ключ відновлення',
      waitReady: 'На першому пристрої все готово. Введіть пароль сейфа, який ви там задали, або скористайтеся passkey.',
      waitStrip: 'Ви увійшли на іншому пристрої. Доки пароль сейфа не задано, записи відкриваються лише тут.',
      neverSet: 'Не задавали пароль сейфа?',
      neverLead: 'Тоді записи відкриваються лише на телефоні чи комп’ютері, де ви починали. Щоб відкрити їх тут:',
      never1: 'На тому пристрої відкрийте app.finman.money і увійдіть так само.',
      never2: 'Налаштування → Шифрування → «Відкрити на інших пристроях», задайте пароль сейфа.',
      never3: 'Поверніться сюди й введіть цей пароль.',
      openOther: 'Відкрити на інших пристроях', openOtherLead: 'Зараз записи відкриваються лише в цьому браузері. Задайте пароль сейфа або ключ доступу, щоб відкрити їх на телефоні чи іншому комп’ютері.',
      openOtherDone: 'Готово. На іншому пристрої увійдіть так само і введіть цей пароль сейфа.',
      pkUse: "Увійти ключем доступу", pkTitle: "Захистіть дані", pkLead: "Зараз ваші записи відкриваються лише в цьому браузері. Додайте спосіб входу: тоді вони відкриються на інших пристроях і збережуться, якщо браузер очистять. Finman їх і далі не бачить.", pkCreate: "Ключ доступу (Face ID, відбиток або акаунт Google)", pkOrPw: "Краще задати пароль сейфа", pkFail: "Ключ доступу не відкрив сейф. Спробуйте ще раз або введіть пароль сейфа чи ключ відновлення.", pkNo: "Цей пристрій не може зберігати ключ доступу для Finman. Задайте пароль сейфа.", later: "Пізніше",
      pw: 'Пароль', vaultPw: 'Пароль сейфа', vaultPw2: 'Пароль сейфа ще раз', unlock: 'Відкрити', useRk: 'Відкрити ключем відновлення', usePw: 'Відкрити паролем',
      rk: 'Ключ відновлення', remember: 'Тримати відкритим на цьому пристрої', wrongPw: 'Цей пароль не відкриває сейф.', wrongRk: 'Цей ключ не відкриває сейф.',
      setTitle: 'Придумайте пароль сейфа', setLead: 'Ви входите через Google або Apple, тож для шифрування потрібен окремий пароль. Ми його не бачимо. Щонайменше 8 символів.',
      setShort: 'Щонайменше 8 символів.', setMismatch: 'Паролі не збігаються.', create: 'Зашифрувати дані',
      migPwLead: 'Щоб зашифрувати дані, введіть пароль Finman ще раз.',
      failed: 'Шифрування не завершилося. Дані цілі й не змінилися — спробуємо знову під час наступного входу.',
      failedNew: 'Не вдалося створити ваше зашифроване сховище: сервер не відповів як слід. Акаунт створено, нічого не втрачено. Спробуйте ще раз або вийдіть і поверніться трохи пізніше.', tryAgain: 'Спробувати ще раз',
      signOut: 'Вийти', newPwTitle: 'Новий пароль сейфа',
      syncFail: 'Останні зміни ще не дійшли до нашого сервера. Вони збережені в зашифрованому вигляді на цьому пристрої, Finman повторює надсилання. На інших пристроях їх поки не видно.',
      oldScreen: 'Поки ви працювали, зміни зберіг інший пристрій, і цей список застарів. Сторінка зараз оновиться, повторіть дію.',
      syncNow: 'Надіслати зараз', syncDone: 'Усі зміни збережено.', leftUnsaved: 'Ви вийшли. Останні зміни не дійшли до нашого сервера: вони залишилися зашифрованими на цьому пристрої й надішлються, коли ви знову ввійдете тут.',
      working: 'Секунду…',
    },
  };
  function t(k) {
    let lang = 'en';
    try { lang = (window.i18n && window.i18n.getLanguage && window.i18n.getLanguage()) || 'en'; } catch (_) { /* default */ }
    return (S[lang] && S[lang][k]) || S.en[k] || k;
  }
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---------------------------------------------------------------- state
  const st = {
    mode: 'unknown',      // unknown | legacy | vault
    user: null,
    meta: null,
    vaultKey: null,       // Uint8Array, только в памяти
    engine: null,
    version: 0,
    pending: [],          // несохранённые на сервере запросы (для повтора при конфликте)
    loginCtx: null,       // {kdf, master?, rawPassword?, email} — живёт до ensureReady
    readyPromise: null,
    readyResolve: null,
    syncTimer: null,
    syncing: null,
    shown: null,          // ids the page may still show under old numbers, see pointsAtOldScreen
  };

  function newReady() {
    st.readyPromise = new Promise((r) => { st.readyResolve = r; });
  }
  newReady();

  function token() {
    if (st.logoutToken) return st.logoutToken;
    try { return localStorage.getItem('token'); } catch (_) { return null; }
  }
  // Journal beacon (POST /api/t/me): the event name and a few short flags,
  // never request bodies. The server never sees vault writes, so this is the
  // only way activation and returns of encrypted users reach the metrics.
  function journal(event, props) {
    const tk = token();
    if (!tk || !event) return;
    try {
      origFetch('/api/t/me', {
        method: 'POST', keepalive: true,
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tk },
        body: JSON.stringify({ event, props: props || {}, path: location.pathname }),
      }).catch(() => {});
    } catch (_) { /* analytics never breaks the app */ }
  }

  // Right after a sign-up three requests are known in advance: ask together, not one by one.
  const early = new Map();
  function prefetch() {
    for (const path of ['/api/vault/meta', '/api/vault/legacy-export', '/api/currency/rates?base=USD']) {
      const p = api(path); p.catch(() => {});
      early.set(path, { p, tk: token() });
    }
    setTimeout(() => early.clear(), 15000);
  }
  async function api(path, init = {}) {
    if ((init.method || 'GET') === 'GET' && early.has(path)) {
      const e = early.get(path); early.delete(path);
      if (e.tk === token()) return e.p; // another person may have signed in on this page
    }
    const headers = Object.assign({ Authorization: 'Bearer ' + token() }, init.headers || {});
    if (init.json !== undefined) { headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(init.json); }
    const r = await origFetch(path, Object.assign({}, init, { headers }));
    return r;
  }
  async function apiJson(path, init) {
    const r = await api(path, init);
    let body = null;
    try { body = await r.json(); } catch (_) { body = null; }
    if (!r.ok) {
      const e = new Error((body && body.message) || ('HTTP ' + r.status));
      e.status = r.status; e.body = body; e.code = body && body.code;
      throw e;
    }
    return body;
  }

  // ---------------------------------------------------------------- IndexedDB
  const IDB_NAME = 'finman-vault';
  function idb() {
    return new Promise((res, rej) => {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore('kv');
      req.onsuccess = () => res(req.result);
      req.onerror = () => rej(req.error);
    });
  }
  async function idbOp(mode, fn) {
    const db = await idb();
    return new Promise((res, rej) => {
      const tx = db.transaction('kv', mode);
      const out = fn(tx.objectStore('kv'));
      tx.oncomplete = () => { db.close(); res(out && out.result); };
      tx.onerror = () => { db.close(); rej(tx.error); };
    });
  }
  const idbGet = (k) => idbOp('readonly', (s) => s.get(k)).catch(() => undefined);
  const idbSet = (k, v) => idbOp('readwrite', (s) => s.put(v, k)).catch(() => undefined);
  const idbDel = (k) => idbOp('readwrite', (s) => s.delete(k)).catch(() => undefined);

  // Ключ устройства: неизвлекаемый AES-ключ в IndexedDB, им завёрнут ключ сейфа —
  // перезагрузка страницы не требует пароля. Сервер его не видит; «Выйти» стирает.
  // How many times this vault was erased and started over (users.vault_generation).
  const generation = () => Number((st.meta && st.meta.generation) || 0);
  // The key or the copy on this device belongs to a vault erased from another one: useless now.
  async function dropStale(userId) {
    for (const k of ['dk:', 'blob:', 'protect:']) {
      const rec = await idbGet(k + userId);
      if (rec && Number(rec.gen || 0) !== generation()) await idbDel(k + userId);
    }
  }

  async function rememberDevice(userId, vaultKey) {
    const dk = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    const iv = C.randomBytes(12);
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, dk, vaultKey));
    await idbSet('dk:' + userId, { dk, iv, ct, gen: generation() });
  }
  async function deviceKey(userId) {
    const rec = await idbGet('dk:' + userId);
    if (!rec || !rec.dk) return null;
    try {
      return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: rec.iv }, rec.dk, rec.ct));
    } catch (_) { return null; }
  }

  // ---------------------------------------------------------------- engine
  let enginePromise = null;
  function loadScript(src) {
    return new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = src; s.async = true;
      s.onload = res; s.onerror = () => rej(new Error('Could not load ' + src));
      document.head.appendChild(s);
    });
  }
  function engineLib() {
    if (!enginePromise) {
      const own = document.querySelector('script[src*="/js/vault/vault.js?v="]');
      const v = own ? '?v=' + own.src.split('?v=')[1] : '';
      enginePromise = Promise.all([
        window.initSqlJs ? null : loadScript('/vendor/sqljs/sql-wasm.js' + v),
        window.FinmanEngine ? null : loadScript('/js/vault/engine.js' + v),
      ]).then(async () => {
        const SQL = await window.initSqlJs({ locateFile: () => '/vendor/sqljs/sql-wasm.wasm' + v });
        return { SQL, FE: window.FinmanEngine };
      });
      enginePromise.catch(() => { enginePromise = null; }); // the next call tries again
    }
    return enginePromise;
  }
  // The vault's own users row has no sign-in facts: the first-run screen read
  // email_verified_at / google_id from it and told every verified Google user to
  // "confirm your email". Carry the two facts from /api/auth/me (no Google id itself).
  function engineUser(u) {
    if (!u) return u;
    const out = { ...u };
    if (u.emailVerified !== undefined) out.email_verified_at = u.emailVerified ? (u.email_verified_at || new Date().toISOString().slice(0, 19).replace('T', ' ')) : null;
    if (u.google !== undefined) out.google_id = u.google ? 'google' : null;
    return out;
  }

  async function openEngine(bytes, beforeSwap) {
    const { SQL, FE } = await engineLib();
    if (beforeSwap) beforeSwap(); // no await from here to the swap: the last look at the old data
    if (st.engine) { try { st.engine.close(); } catch (_) { /* ignore */ } }
    st.engine = await FE.open({ SQL, bytes, user: engineUser(st.user), serverFetch: (u, i) => api(u, i) });
    return st.engine;
  }

  // ---------------------------------------------------------------- prelogin / auth helpers
  // Вход: что отправить в поле password.
  async function prepareLogin(identifier, password) {
    const pre = await C.loginScheme(identifier, origFetch); // throws when the server did not answer
    if (pre.kdf === 'fm1') {
      const master = await C.deriveMaster(password, pre.salt, pre.params);
      st.loginCtx = { kdf: 'fm1', master };
      return { password: await C.authToken(master) };
    }
    st.loginCtx = { kdf: 'legacy', rawPassword: password };
    return { password };
  }

  // Регистрация: сразу схема fm1, пароль на сервер не уходит.
  async function prepareRegister(email, password) {
    const salt = C.newSalt();
    const params = C.DEFAULT_PARAMS;
    const master = await C.deriveMaster(password, salt, params);
    st.loginCtx = { kdf: 'fm1', master, salt, params };
    return { password: await C.authToken(master), kdf_salt: salt, kdf_params: JSON.stringify(params) };
  }

  // New password from the «Forgot password?» letter: same derivation as at sign-up. An account that
  // already has a salt keeps it (services/passwordReset.js says why).
  async function prepareReset(info, password) {
    const salt = info.salt || C.newSalt();
    const params = info.params || C.DEFAULT_PARAMS;
    const master = await C.deriveMaster(password, salt, params);
    return { password: await C.authToken(master), kdf_salt: salt, kdf_params: JSON.stringify(params) };
  }

  // Смена пароля / удаление аккаунта: превращает введённые пароли в authToken
  // для пользователей fm1 и готовит новую обёртку ключа сейфа.
  async function passwordFields(current, next) {
    // Fresh meta first (04.12): st.meta read right after sign-up can still say kdf «legacy», and then
    // the raw password went to DELETE /api/auth/me → «Current password is incorrect» for a new account.
    let failed = null;
    const fresh = await apiJson('/api/vault/meta').catch((e) => { if (e.status !== 404) failed = e; return null; });
    if (fresh && fresh.kdf) st.meta = fresh;
    const m = st.meta;
    // No answer and nothing says fm1: sending the raw password on a guess is not an option.
    if (failed && !(m && m.kdf === 'fm1')) throw failed;
    if (!m || m.kdf !== 'fm1') return { currentPassword: current, password: next };
    const curMaster = await C.deriveMaster(current, m.salt, m.params);
    const out = { currentPassword: await C.authToken(curMaster) };
    if (next != null) {
      const newMaster = await C.deriveMaster(next, m.salt, m.params);
      out.password = await C.authToken(newMaster);
      if (st.vaultKey) out.wrapped_pw = await C.wrap(await C.kekFromMaster(newMaster), st.vaultKey, C.wrapAad(st.user.id, 'pw'));
    }
    return out;
  }

  // ---------------------------------------------------------------- UI
  function overlay(html) {
    let host = document.getElementById('fmv-overlay');
    if (!host) {
      host = document.createElement('div');
      host.id = 'fmv-overlay';
      host.className = 'fmv-overlay';
      host.setAttribute('role', 'dialog');
      host.setAttribute('aria-modal', 'true');
      document.body.appendChild(host);
    }
    host.innerHTML = '<div class="fmv-card"><div class="fmv-lock" aria-hidden="true"><i class="fas fa-lock"></i></div>' + html + '</div>';
    const f = host.querySelector('[data-focus]') || host.querySelector('input,button');
    if (f) setTimeout(() => f.focus(), 30);
    return host;
  }
  function closeOverlay() {
    const host = document.getElementById('fmv-overlay');
    if (host) host.remove();
  }
  function steps(active, done) {
    const keys = ['stExport', 'stBuild', 'stUpload', 'stPurge'];
    return '<ol class="fmv-steps">' + keys.map((k, i) =>
      `<li class="${i < done ? 'is-done' : i === active ? 'is-active' : ''}">${esc(t(k))}</li>`).join('') + '</ol>';
  }
  function showMigration(active, done) {
    overlay(`<h2>${esc(t('migTitle'))}</h2><p>${esc(t('migLead'))}</p>${steps(active, done)}`);
  }

  function askSecret({ title, lead, mode, error, canErase, passwordSet }) {
    // mode: 'unlock-pw' | 'unlock-safe' | 'set-safe' | 'mig-pw'
    return new Promise((resolve) => {
      const isSet = mode === 'set-safe';
      const label = mode === 'unlock-safe' || isSet ? t('vaultPw') : t('pw');
      const canRk = mode === 'unlock-pw' || mode === 'unlock-safe';
      journal('vault_prompt_shown', { mode });
      // Weekly 14.12: a Google user who started on an iPhone signed in on a computer, got
      // «Enter your vault password» for a password never set, tried Google three more times
      // and opened a second account. The way out is spelled out step by step.
      const never = mode === 'unlock-safe' && !passwordSet ? `
        <details class="fmv-never"><summary>${esc(t('neverSet'))}</summary>
          <p>${esc(t('neverLead'))}</p>
          <ol><li>${esc(t('never1'))}</li><li>${esc(t('never2'))}</li><li>${esc(t('never3'))}</li></ol>
        </details>` : '';
      const host = overlay(`
        <h2>${esc(title)}</h2><p>${esc(lead)}</p>${never}
        <form class="fmv-form" novalidate>
          <div class="fmv-pw">
            <label class="form-label" for="fmv-secret">${esc(label)}</label>
            <input id="fmv-secret" type="password" class="form-control" autocomplete="${isSet ? 'new-password' : 'current-password'}" required>
            ${isSet ? `<label class="form-label" for="fmv-secret2">${esc(t('vaultPw2'))}</label><input id="fmv-secret2" type="password" class="form-control" autocomplete="new-password" required>` : ''}
          </div>
          <div class="fmv-rk" hidden>
            <label class="form-label" for="fmv-rk">${esc(t('rk'))}</label>
            <input id="fmv-rk" type="text" class="form-control fmv-mono" autocomplete="off" spellcheck="false" placeholder="FM1-XXXX-XXXX-…">
          </div>
          <label class="fmv-check"><input type="checkbox" id="fmv-remember" checked> ${esc(t('remember'))}</label>
          <p class="auth-error fmv-err" role="alert" ${error ? '' : 'hidden'}>${esc(error || '')}</p>
          <button type="submit" class="btn btn-primary fmv-wide">${esc(isSet ? t('create') : t('unlock'))}</button>
          ${mode === 'unlock-safe' && hasPasskey() ? `<button type="button" class="btn btn-outline fmv-wide fmv-pk"><i class="fas fa-fingerprint" aria-hidden="true"></i> ${esc(t('pkUse'))}</button>` : ''}
          ${canRk ? `<button type="button" class="btn btn-link fmv-toggle">${esc(t('useRk'))}</button>` : ''}
          ${canErase ? `<button type="button" class="btn btn-link fmv-erase">${esc(t('eraseLink'))}</button>` : ''}
          <button type="button" class="btn btn-link fmv-signout">${esc(t('signOut'))}</button>
        </form>`);
      const erase = host.querySelector('.fmv-erase');
      if (erase) erase.onclick = () => resolve({ erase: true });
      const nv = host.querySelector('.fmv-never');
      if (nv) nv.addEventListener('toggle', () => { if (nv.open) journal('vault_never_set_opened', {}); }, { once: true });
      const form = host.querySelector('form');
      const err = host.querySelector('.fmv-err');
      let useRk = false;
      const toggle = host.querySelector('.fmv-toggle');
      if (toggle) toggle.onclick = () => {
        useRk = !useRk;
        host.querySelector('.fmv-pw').hidden = useRk;
        host.querySelector('.fmv-rk').hidden = !useRk;
        toggle.textContent = useRk ? t('usePw') : t('useRk');
        (useRk ? host.querySelector('#fmv-rk') : host.querySelector('#fmv-secret')).focus();
      };
      host.querySelector('.fmv-signout').onclick = () => { resolve({ signOut: true }); };
      const pk = host.querySelector('.fmv-pk');
      if (pk) pk.onclick = () => resolve({ passkey: true, remember: host.querySelector('#fmv-remember').checked });
      form.onsubmit = (e) => {
        e.preventDefault();
        err.hidden = true;
        const remember = host.querySelector('#fmv-remember').checked;
        if (useRk) return resolve({ recovery: host.querySelector('#fmv-rk').value, remember, fail: (m) => { err.textContent = m; err.hidden = false; } });
        const v = host.querySelector('#fmv-secret').value;
        if (isSet) {
          if (v.length < 8) { err.textContent = t('setShort'); err.hidden = false; return; }
          if (C.commonPassword(v)) { err.textContent = window.t ? window.t('auth.err.common') : t('setShort'); err.hidden = false; return; }
          if (v !== host.querySelector('#fmv-secret2').value) { err.textContent = t('setMismatch'); err.hidden = false; return; }
        }
        if (!v) return;
        const btn = form.querySelector('button[type=submit]');
        btn.disabled = true; btn.textContent = t('working');
        resolve({ secret: v, remember, fail: (m) => { btn.disabled = false; btn.textContent = isSet ? t('create') : t('unlock'); err.textContent = m; err.hidden = false; } });
      };
    });
  }

  function showRecoveryKey(text) {
    journal('vault_key_shown', {});
    return new Promise((resolve) => {
      const host = overlay(`
        <h2>${esc(t('rkTitle'))}</h2><p>${esc(t('rkLead'))}</p>
        <div class="fmv-rkbox fmv-mono" id="fmv-rktext">${esc(text)}</div>
        <div class="fmv-row">
          <button type="button" class="btn btn-outline fmv-copy"><i class="fas fa-copy" aria-hidden="true"></i> ${esc(t('rkCopy'))}</button>
          <button type="button" class="btn btn-outline fmv-dl"><i class="fas fa-download" aria-hidden="true"></i> ${esc(t('rkDownload'))}</button>
        </div>
        <label class="fmv-check"><input type="checkbox" id="fmv-saved"> ${esc(t('rkSaved'))}</label>
        <button type="button" class="btn btn-primary fmv-wide fmv-go" disabled>${esc(t('rkContinue'))}</button>`);
      host.querySelector('.fmv-copy').onclick = async (e) => {
        const btn = e.currentTarget; // currentTarget is null after the await
        try { await navigator.clipboard.writeText(text); btn.textContent = t('rkCopied'); } catch (_) { /* select manually */ }
      };
      host.querySelector('.fmv-dl').onclick = () => {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([
          'Finman recovery key\n\n' + text + '\n\nAccount: ' + (st.user && st.user.email || '') +
          '\nKeep this file private. It opens your encrypted Finman data if you forget your password.\n'], { type: 'text/plain' }));
        a.download = 'finman-recovery-key.txt';
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      };
      const cb = host.querySelector('#fmv-saved');
      const go = host.querySelector('.fmv-go');
      const sync = () => { go.disabled = !cb.checked; };
      cb.onchange = sync;
      cb.oninput = sync;
      // Copying or downloading the key is saving it: tick the box so Continue opens.
      const saved = () => { cb.checked = true; sync(); };
      host.querySelector('.fmv-copy').addEventListener('click', saved);
      host.querySelector('.fmv-dl').addEventListener('click', saved);
      go.onclick = () => { journal('vault_key_saved', {}); resolve(); };
    });
  }

  // ---------------------------------------------------------------- vault open
  async function kekFromSecret(secret) {
    const m = st.meta;
    const master = await C.deriveMaster(secret, m.salt, m.params);
    return C.kekFromMaster(master);
  }

  // Unwrap with the wraps this screen loaded; if that fails and the server has newer ones, try
  // those. The vault password and a new recovery key may have been set on the first device while
  // this unlock screen was open: the «Never set one?» steps send people there (weekly 14.12).
  async function unwrapFresh(field, kek, aad) {
    const uid = st.user.id;
    try {
      return await C.unwrap(await kek(), st.meta[field], C.wrapAad(uid, aad));
    } catch (e) {
      const fresh = await apiJson('/api/vault/meta').catch(() => null);
      if (!fresh || !fresh[field] || fresh[field] === st.meta[field]) throw e;
      st.meta = fresh;
      return C.unwrap(await kek(), fresh[field], C.wrapAad(uid, aad));
    }
  }

  // weekly 28.12: a second device in front of a vault that has no password yet (quiet start). Five
  // Google sign-ins in a row ended at a field for a password nobody had set. Now the screen says
  // where the records are, tells the first device (a strip there) and goes on by itself.
  function askWait() {
    journal('vault_wait_shown', {});
    apiJson('/api/vault/waiting', { method: 'POST', json: {} }).catch(() => {});
    return new Promise((resolve) => {
      const host = overlay(`
        <h2 tabindex="-1" data-focus>${esc(t('waitTitle'))}</h2><p>${esc(t('waitLead'))}</p>
        <ol class="fmv-wait"><li>${esc(t('wait1'))}</li><li>${esc(t('wait2'))}</li><li>${esc(t('wait3'))}</li></ol>
        <p class="fmv-wait-busy" role="status"><span aria-hidden="true"></span>${esc(t('waitBusy'))}</p>
        <button type="button" class="btn btn-outline fmv-wide fmv-have">${esc(t('waitHave'))}</button>
        <button type="button" class="btn btn-link fmv-wide fmv-signout">${esc(t('signOut'))}</button>`);
      let over = false;
      const done = (v) => { if (over) return; over = true; clearInterval(timer); document.removeEventListener('visibilitychange', look); resolve(v); };
      const look = async () => {
        if (over || document.visibilityState === 'hidden') return;
        const fresh = await apiJson('/api/vault/meta').catch(() => null);
        if (over || !fresh || fresh.quiet || !fresh.wrapped_pw) return;
        st.meta = fresh;
        journal('vault_wait_ready', {});
        done({ ready: true });
      };
      const timer = setInterval(look, 5000);
      document.addEventListener('visibilitychange', look);
      host.querySelector('.fmv-have').onclick = () => done({ have: true });
      host.querySelector('.fmv-signout').onclick = () => done({ signOut: true });
    });
  }

  // The first device of such a person: a strip above any page while another device is waiting.
  async function showWaitStrip() {
    const pending = await protectionPending().catch(() => null);
    const main = document.getElementById('main-content');
    if (!pending || !pending.password || !main || !main.parentNode || document.getElementById('fmv-waiting')) return;
    const bar = document.createElement('div');
    bar.id = 'fmv-waiting'; bar.className = 'container'; bar.setAttribute('role', 'status');
    bar.innerHTML = `<div class="fmv-unsaved fmv-waiting"><i class="fas fa-laptop-house" aria-hidden="true"></i><p>${esc(t('waitStrip'))}</p><button type="button" class="btn btn-primary btn-sm">${esc(t('openOther'))}</button></div>`;
    bar.querySelector('button').onclick = async () => {
      journal('vault_wait_strip_clicked', {});
      let ok = false;
      try { ok = await protect(); } catch (e) { if (typeof window.showNotification === 'function') window.showNotification(e.message, 'error'); }
      if (!ok) return;
      bar.remove();
      if (typeof window.showNotification === 'function') window.showNotification(t('openOtherDone'), 'success');
      const slot = document.getElementById('vault-protect-slot');
      if (slot) protectSlot(slot);
    };
    main.parentNode.insertBefore(bar, main);
    journal('vault_wait_strip_shown', {});
  }
  let waitLook = 0;
  async function lookForWaiting() {
    if (st.mode !== 'vault' || document.visibilityState === 'hidden' || Date.now() - waitLook < 4000) return;
    waitLook = Date.now();
    const p = await protectionPending().catch(() => null);
    if (!p || !p.password) return;
    const fresh = await apiJson('/api/vault/meta').catch(() => null);
    if (fresh && fresh.waiting) showWaitStrip();
  }
  document.addEventListener('visibilitychange', lookForWaiting);

  // «Start with an empty vault» (23.12): for a person who is signed in and cannot open the old
  // records. Asks for the current password and a ticked box; true = erased, false = went back.
  function askErase() {
    journal('vault_erase_shown', {});
    return new Promise((resolve) => {
      const host = overlay(`
        <h2>${esc(t('eraseTitle'))}</h2><p>${esc(t('eraseLead'))}</p><p><strong>${esc(t('eraseBut'))}</strong></p>
        <form class="fmv-form" novalidate>
          <label class="form-label" for="fmv-erase-pw">${esc(t('pw'))}</label>
          <input id="fmv-erase-pw" type="password" class="form-control" autocomplete="current-password" required>
          <label class="fmv-check"><input type="checkbox" id="fmv-erase-ok"> ${esc(t('eraseCheck'))}</label>
          <p class="auth-error fmv-err" role="alert" hidden></p>
          <button type="submit" class="btn btn-danger fmv-wide" disabled>${esc(t('eraseGo'))}</button>
          <button type="button" class="btn btn-outline fmv-wide fmv-back">${esc(t('eraseBack'))}</button>
        </form>`);
      const form = host.querySelector('form');
      const pw = host.querySelector('#fmv-erase-pw');
      const ok = host.querySelector('#fmv-erase-ok');
      const go = form.querySelector('button[type=submit]');
      const err = host.querySelector('.fmv-err');
      let busy = false;
      const sync = () => { go.disabled = busy || !ok.checked || !pw.value; };
      ok.onchange = sync; ok.oninput = sync; pw.oninput = sync;
      host.querySelector('.fmv-back').onclick = () => resolve(false);
      form.onsubmit = async (e) => {
        e.preventDefault();
        if (busy || !ok.checked || !pw.value) return;
        busy = true; err.hidden = true; go.textContent = t('working'); sync();
        try {
          await eraseVault(pw.value);
          resolve(true);
        } catch (ex) {
          busy = false; go.textContent = t('eraseGo'); sync();
          err.textContent = t(ex.code === 'wrong_password' ? 'eraseWrong' : 'eraseFail'); err.hidden = false;
        }
      };
    });
  }

  async function eraseVault(password) {
    const m = st.meta;
    const uid = st.user.id;
    const master = await C.deriveMaster(password, m.salt, m.params);
    const res = await apiJson('/api/vault/erase', { method: 'POST', json: { confirm: 'ERASE', auth_token: await C.authToken(master) } });
    if (res.token) { try { localStorage.setItem('token', res.token); } catch (_) { /* ignore */ } }
    await Promise.all(['blob:', 'dk:', 'protect:'].map((k) => idbDel(k + uid)));
    // An empty vault stays empty: the example household is not loaded into it.
    try { localStorage.setItem('fm_firstrun_skip:' + uid + '_auto', '1'); } catch (_) { /* ignore */ }
    st.loginCtx = { kdf: 'fm1', master, salt: m.salt, params: m.params }; // migrate() builds the new vault with it
    journal('vault_erased', {});
  }

  const ERASED = 'erased';
  async function obtainVaultKey() {
    const m = st.meta;
    const uid = st.user.id;
    await dropStale(uid);
    const dk = await deviceKey(uid);
    if (dk) return dk;
    let afterReset = false; // signed in with a password that does not open the vault
    if (st.loginCtx && st.loginCtx.master && m.wrapped_pw) {
      try {
        const vk = await C.unwrap(await C.kekFromMaster(st.loginCtx.master), m.wrapped_pw, C.wrapAad(uid, 'pw'));
        await rememberDevice(uid, vk);
        return vk;
      } catch (_) { afterReset = m.hasPassword; }
    }
    let lastError = null;
    let readyLead = null;
    if (m.quiet && !m.hasPassword) {
      const w = await askWait();
      if (w.signOut) { signOutNow(); return null; }
      if (w.ready) readyLead = t('waitReady');
    }
    for (;;) {
      const ans = await askSecret({
        title: t('unlockTitle'),
        lead: afterReset ? t('unlockLeadReset') : m.hasPassword ? t('unlockLead') : readyLead || t('unlockLeadSafe'),
        mode: m.hasPassword ? 'unlock-pw' : 'unlock-safe',
        passwordSet: Boolean(readyLead),
        error: lastError,
        // Only where the records stay shut: after a reset, or after an attempt that did not open them.
        canErase: m.kdf === 'fm1' && m.hasPassword && (afterReset || Boolean(lastError)),
      });
      if (ans.signOut) { signOutNow(); return null; }
      if (ans.erase) {
        if (await askErase()) return ERASED;
        continue;
      }
      const how = ans.passkey ? 'passkey' : ans.recovery != null ? 'recovery' : 'password';
      try {
        let vk;
        if (ans.passkey) {
          const secret = await passkeyGet([]);
          if (!secret) throw new Error('no passkey secret');
          vk = await unwrapFresh('wrapped_pw', () => kekFromSecret(secret), 'pw');
        } else if (ans.recovery != null) {
          const rkKek = await C.kekFromRecovery(C.parseRecoveryKey(ans.recovery));
          vk = await unwrapFresh('wrapped_rc', () => rkKek, 'rc');
          if (!m.hasPassword) await resetSafePassword(vk);
        } else {
          vk = await unwrapFresh('wrapped_pw', () => kekFromSecret(ans.secret), 'pw');
        }
        if (ans.remember) await rememberDevice(uid, vk);
        journal('vault_unlocked', { mode: how });
        return vk;
      } catch (e) {
        journal('vault_unlock_failed', { mode: how });
        lastError = ans.passkey ? t('pkFail') : ans.recovery != null ? t('wrongRk') : t('wrongPw');
        await new Promise((r) => setTimeout(r, 400));
      }
    }
  }

  // First opening after a password reset: the vault key is still wrapped by the old password.
  // Wrap it with the password the person has just signed in with, so it opens on every device again.
  async function rewrapAfterReset(vk) {
    const m = st.meta;
    const master = st.loginCtx && st.loginCtx.master;
    if (!master || m.kdf !== 'fm1' || !m.hasPassword) return;
    const aad = C.wrapAad(st.user.id, 'pw');
    const kek = await C.kekFromMaster(master);
    try { await C.unwrap(kek, m.wrapped_pw, aad); return; } catch (_) { /* old wrap: replace it */ }
    const wrapped = await C.wrap(kek, vk, aad);
    const auth = await C.authToken(master);
    await apiJson('/api/vault/rewrap', { method: 'POST', json: { wrapped_pw: wrapped, auth_token: auth, current_auth_token: auth } });
    m.wrapped_pw = wrapped;
  }

  // Google/Apple: забыли пароль сейфа → открыли ключом восстановления → новый пароль сейфа.
  async function resetSafePassword(vk) {
    const ans = await askSecret({ title: t('newPwTitle'), lead: t('setLead'), mode: 'set-safe' });
    if (!ans.secret) return;
    const wrapped = await C.wrap(await kekFromSecret(ans.secret), vk, C.wrapAad(st.user.id, 'pw'));
    await apiJson('/api/vault/rewrap', { method: 'POST', json: { wrapped_pw: wrapped } });
    st.meta.wrapped_pw = wrapped;
  }

  // ---------------------------------------------------------------- unsent requests (debt D9)
  // The local copy alone cannot be merged with a newer version from another device, so the
  // requests the server has not taken yet are stored beside it, encrypted, and replayed.
  const OPS_FILE = 'pending-ops';
  async function sealOps(vk, ops, uid) {
    const json = JSON.stringify(ops, (k, v) => (v instanceof Uint8Array ? { __u8: C.b64(v) } : v));
    return C.encryptFile(vk, new TextEncoder().encode(json), uid, OPS_FILE);
  }
  async function openOps(vk, sealed, uid) {
    if (!sealed) return [];
    try {
      const json = new TextDecoder().decode(await C.decryptFile(vk, sealed, uid, OPS_FILE));
      return JSON.parse(json, (k, v) => (v && typeof v.__u8 === 'string' ? C.unb64(v.__u8) : v));
    } catch (e) { console.warn('Finman Vault: could not read the unsent changes', e.message); return []; }
  }

  // Which requests a copy of the vault already holds is written inside the vault itself, so it
  // travels with every upload and with every save another device builds on it. An upload the
  // page never heard back from is then not applied a second time, however far the server moved.
  const newOpId = () => C.b64(crypto.getRandomValues(new Uint8Array(12)));
  function markApplied(op) {
    if (!op.oid) return;
    st.engine.query('CREATE TABLE IF NOT EXISTS vault_applied_ops (oid TEXT PRIMARY KEY)');
    st.engine.query('INSERT OR IGNORE INTO vault_applied_ops (oid) VALUES (?)', [op.oid]);
    st.engine.query('DELETE FROM vault_applied_ops WHERE rowid <= (SELECT MAX(rowid) FROM vault_applied_ops) - 5000');
  }
  function queueOp(op) {
    if (!st.pending.length) op.base = st.synced; // what both devices know, see replayOps
    st.pending.push(op);
    st.engine.dirty = true;
  }
  function wasApplied(op) {
    if (!op.oid) return false;
    try { return st.engine.query('SELECT 1 FROM vault_applied_ops WHERE oid = ?', [op.oid]).length > 0; } catch (_) { return false; } // no table yet
  }

  // The id a request created («accounts» 5), so later requests that point at it can follow it.
  function madeBy(op, res) {
    if (op.method !== 'POST' || typeof res.body !== 'string') return null;
    try {
      const j = JSON.parse(res.body);
      const row = j.id != null ? j : (j.data && j.data.id != null) ? j.data
        : Object.values(j).find((v) => v && typeof v === 'object' && v.id != null);
      return row ? { res: op.url.split('?')[0].split('/')[2], id: row.id } : null;
    } catch (_) { return null; }
  }
  const REF_FIELDS = {
    accountId: 'accounts', account_id: 'accounts', fromAccountId: 'accounts', toAccountId: 'accounts',
    from_account_id: 'accounts', to_account_id: 'accounts', categoryId: 'categories', category_id: 'categories',
    goalId: 'goals', goal_id: 'goals', debtId: 'debts', debt_id: 'debts', receiptId: 'receipts', receipt_id: 'receipts',
    transactionId: 'transactions', transaction_id: 'transactions', budgetId: 'budgets', budget_id: 'budgets',
    paid_by: 'split/members', from_member: 'split/members', to_member: 'split/members', member_id: 'split/members',
  };
  const REF_LISTS = { tagIds: 'currency/tags', tag_ids: 'currency/tags', transactionIds: 'transactions', transaction_ids: 'transactions', txIds: 'transactions' };
  // Requests that create one row and name it in the answer: later requests can follow it.
  const PLAIN_CREATE = new Set(['accounts', 'transactions', 'goals', 'debts', 'budgets', 'recurring', 'networth/assets', 'calendar/events', 'currency/tags']);
  const PATH_ALIAS = { 'currency/transaction': 'transactions', 'bank-api/sync-transactions': 'accounts', reconcile: 'accounts' };
  const pathKey = (seg, i) => { const k = i === 3 ? seg[2] : seg[2] + '/' + seg[i - 1]; return PATH_ALIAS[k] || k; };
  const createKey = (url) => url.split('?')[0].split('/').slice(2).filter(Boolean).join('/');
  const TABLE_OF = { accounts: 'accounts', transactions: 'transactions', categories: 'categories', budgets: 'budgets', debts: 'debts',
    receipts: 'receipts', goals: 'savings_goals', recurring: 'recurring_payments', 'networth/assets': 'manual_assets',
    'calendar/events': 'calendar_events', 'currency/tags': 'tags', subscriptions: 'subscriptions', rules: 'category_rules',
    reports: 'reports', widgets: 'dashboard_widgets', statements: 'statement_tasks', invoices: 'invoices',
    'invoices/profiles': 'invoice_profiles', 'invoices/payments': 'invoice_payments',
    'investments/portfolios': 'investment_portfolios', 'investments/investments': 'investments',
    'split/groups': 'split_groups', 'split/members': 'split_members', 'split/expenses': 'split_expenses' };

  // The last id given out in every table. SQLite never gives an AUTOINCREMENT id twice, so an id at
  // or below this mark in the version both devices started from means the same row on both.
  function lastIds() {
    const out = {};
    try { for (const r of st.engine.query('SELECT name, seq FROM sqlite_sequence')) out[r.name] = Number(r.seq); } catch (_) { /* nothing inserted yet */ }
    return out;
  }

  // Every id in a request goes through `to` (its collection is known) or `guess` (it is not).
  const isId = (v) => (typeof v === 'number' && Number.isInteger(v)) || (typeof v === 'string' && /^\d+$/.test(v));
  function mapIds(op, to, guess) {
    const [path, query] = op.url.split('?');
    const seg = path.split('/');
    // seg = ['', 'api', 'accounts', '5']: the number after a name belongs to that name
    for (let j = 3; j < seg.length; j++) if (isId(seg[j])) seg[j] = to(pathKey(seg, j), seg[j]);
    // Rows inside a request ({ shares: [{ member_id: 3 }] }).
    const inner = (row) => {
      if (!row || typeof row !== 'object' || Array.isArray(row) || row instanceof Uint8Array) return row;
      const out = Object.assign({}, row);
      for (const [f, v] of Object.entries(out)) if (REF_FIELDS[f] && v != null && v !== '') out[f] = to(REF_FIELDS[f], v);
      return out;
    };
    let body = op.body;
    if (body && typeof body === 'object' && !Array.isArray(body) && !(body instanceof Uint8Array)) {
      body = Object.assign({}, body);
      for (const [f, v] of Object.entries(body)) {
        if (v == null || v === '') continue;
        if (REF_FIELDS[f]) body[f] = to(REF_FIELDS[f], v);
        else if (Array.isArray(v) && v.length && v.every(isId)) {
          const res = REF_LISTS[f] || (f === 'ids' ? seg[2] : null);
          body[f] = v.map((x) => (res ? to(res, x) : guess(x)));
        } else if (/(Id|_id)$/.test(f) && isId(v)) body[f] = guess(v);
        else if (Array.isArray(v)) body[f] = v.map(inner);
      }
    }
    return { url: seg.join('/') + (query != null ? '?' + query : ''), body };
  }

  // After a conflict in an open tab the rows made here may have new numbers, while the page still
  // shows the old ones: number 1 on the screen can now be a row of the other device. Until the page
  // is loaded again, a change of such a number is refused instead of landing on the wrong row.
  function pointsAtOldScreen(op) {
    const { from, to: upTo } = st.shown;
    const within = (t, id) => Number(id) > (from[t] || 0) && Number(id) <= (upTo[t] || 0);
    const guess = (id) => { if (Object.keys(upTo).some((t) => within(t, id))) hit = true; return id; };
    let hit = false;
    mapIds(op, (res, id) => { if (!TABLE_OF[res]) return guess(id); if (within(TABLE_OF[res], id)) hit = true; return id; }, guess);
    return hit;
  }
  function reloadOldScreen(refused, stored) {
    if (!st.shown || !st.engine) return;
    if (st.engine.dirty || st.pending.length || st.syncing) {
      // Some reads write defaults into the vault, and nothing uploads those by itself. After a
      // refusal the reload was promised: store once, then reload. Without a connection it waits.
      if (refused && !stored) syncNow().then(() => reloadOldScreen(true, true)).catch(() => {});
      return;
    }
    const el = document.activeElement;
    const seen = (x) => x && (x.offsetParent !== null || x.getClientRects().length > 0);
    const typed = (x) => /^(text|number|date|email|search|tel|url|textarea)$/.test(x.type || '') && x.value !== x.defaultValue && seen(x);
    const busy = Array.from(document.querySelectorAll('.modal-backdrop')).some(seen)
      || Array.from(document.querySelectorAll('input, textarea')).some(typed) || (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName || ''));
    if (busy && !refused) return; // the person is filling something in: the guard stays until they finish
    location.reload();
  }

  // Marks for a request stored by a version without them, from the requests before it: old is what
  // lies below the first row they created. After one that may create rows it does not name (an
  // import, a payment) nothing is sure to be old.
  function marksOf(ops) {
    const out = {};
    for (const t of Object.values(TABLE_OF)) out[t] = Infinity;
    for (const op of ops) {
      if (op.method !== 'POST') continue;
      const key = createKey(op.url);
      if (!PLAIN_CREATE.has(key) || !op.made) return {};
      out[TABLE_OF[key]] = Math.min(out[TABLE_OF[key]], Number(op.made.id) - 1);
      if (key === 'accounts') out.transactions = 0; // the opening balance is a transaction
    }
    return out;
  }

  // Runs stored requests on the engine that now holds the server's version. A row created again
  // may get another id (the other device used that number): requests about it follow the new one.
  // A request is sent only when every id in it is known to mean the same row: already there in the
  // version the queue was built on (ops[0].base), or created in this queue and followed. All others
  // are dropped, so an offline change never lands on a row of the other device.
  async function replayOps(ops) {
    st.synced = lastIds();
    const had = ops.map(wasApplied); // the server copy holds these already, with everything before them
    const h = had.lastIndexOf(true);
    const known = h < 0 ? ops[0] && ops[0].base : ops[h + 1] && ops[h + 1].top;
    const moved = {}; // 'accounts:5' -> its id now, or null = was not created
    const done = [];
    for (let i = h + 1; i < ops.length; i++) {
      const op = ops[i];
      const base = known || marksOf(ops.slice(h + 1, i));
      const now = op.top || {};
      let lost = false;
      const to = (res, id) => {
        const k = res + ':' + id;
        if (k in moved) {
          if (moved[k] === null) { lost = true; return id; }
          return typeof id === 'string' ? String(moved[k]) : moved[k];
        }
        const table = TABLE_OF[res];
        if (!table) return guess(id);
        if (Number(id) > (base[table] || 0)) lost = true;
        return id;
      };
      // An id of a table we do not know: safe unless some table got a row with this number offline.
      const guess = (id) => {
        if (!op.top || Object.keys(now).some((n) => Number(id) > (base[n] || 0) && Number(id) <= now[n])) lost = true;
        return id;
      };
      const { url, body } = mapIds(op, to, guess);
      const next = Object.assign({}, op, { url, body, base: done.length ? undefined : st.synced, top: lastIds() });
      let made = null;
      if (!lost) {
        try {
          const res = await st.engine.handle(next);
          if (res.status < 400) { markApplied(next); made = madeBy(next, res); next.made = made || undefined; done.push(next); }
        } catch (_) { /* skip op */ }
      }
      const key = createKey(op.url);
      if (op.method === 'POST' && op.made && PLAIN_CREATE.has(key)) moved[key + ':' + op.made.id] = made ? made.id : null;
    }
    if (done.length + h + 1 < ops.length) console.warn('Finman Vault: ' + (ops.length - done.length - h - 1) + ' unsent change(s) no longer applied');
    return done;
  }

  async function loadBytes(vk) {
    const uid = st.user.id;
    const cached = await idbGet('blob:' + uid);
    const ops = cached && cached.dirty ? await openOps(vk, cached.ops, uid) : [];
    // Local copy of the same version: use it; if it was saved locally but never reached
    // the server (tab closed within the debounce), upload it now.
    if (cached && cached.blob && cached.version === st.meta.version) {
      return { bytes: await C.decryptVault(vk, cached.blob, uid), dirty: !!cached.dirty, ops };
    }
    const r = await api('/api/vault/blob');
    if (!r.ok) throw new Error('Could not download the vault (HTTP ' + r.status + ')');
    const blob = new Uint8Array(await r.arrayBuffer());
    st.meta.version = Number(r.headers.get('X-Vault-Version')) || st.meta.version;
    const sent = cached && cached.inflight;
    if (cached && cached.blob && cached.dirty && sent && sent.to === st.meta.version
        && (!sent.sha || sent.sha === await shaHex(blob))) {
      // Our own upload reached the server, but the tab closed before it heard back.
      // The local copy holds everything that was sent plus anything written after it:
      // keep it on top of the new version and upload it again.
      const rest = ops.slice(sent.sent || 0);
      if (rest.length) rest[0].base = rest[0].top; // everything before it is on the server now
      await idbSet('blob:' + uid, { gen: generation(), version: st.meta.version, blob: cached.blob, dirty: true, inflight: null,
        ops: rest.length ? await sealOps(vk, rest, uid) : null });
      return { bytes: await C.decryptVault(vk, cached.blob, uid), dirty: true, ops: rest };
    }
    if (cached && cached.dirty && cached.version < st.meta.version) {
      // Another device saved a newer version meanwhile: the unsent requests go on top of it.
      // The stored copy stays as it is until the replayed result is saved.
      if (ops.length) return { bytes: await C.decryptVault(vk, blob, uid), dirty: true, ops: [], replay: ops };
      console.warn('Finman Vault: a newer version from another device replaced unsent local changes');
    }
    await idbSet('blob:' + uid, { gen: generation(), version: st.meta.version, blob, dirty: false });
    return { bytes: await C.decryptVault(vk, blob, uid), dirty: false, ops: [] };
  }

  // ---------------------------------------------------------------- migration
  async function migrate() {
    const uid = st.user.id;
    const m = st.meta;
    let secret = null;
    let master = st.loginCtx && st.loginCtx.master;
    const raw = st.loginCtx && st.loginCtx.rawPassword;
    let salt = (st.loginCtx && st.loginCtx.salt) || (m.kdf === 'fm1' ? m.salt : null);
    let params = (st.loginCtx && st.loginCtx.params) || (m.kdf === 'fm1' ? m.params : C.DEFAULT_PARAMS);
    let currentPassword = raw || null;
    let quiet = false;
    if (m.kdf === 'fm1' && salt !== m.salt) { master = null; salt = m.salt; params = m.params; } // the key of another attempt
    // New accounts have nothing readable to move: no «Encrypting your data» screen for them.
    const visible = Number(m.legacyRows) > 0;
    const progress = (a, d) => { if (visible) showMigration(a, d); };

    if (!master) {
      if (m.hasPassword) {
        if (m.kdf === 'fm1') {
          for (;;) {
            const ans = await askSecret({ title: t('migTitle'), lead: t('migPwLead'), mode: 'mig-pw' });
            if (ans.signOut) { signOutNow(); return false; }
            master = await C.deriveMaster(ans.secret, m.salt, m.params);
            break;
          }
        } else {
          if (!currentPassword) {
            const ans = await askSecret({ title: t('migTitle'), lead: t('migPwLead'), mode: 'mig-pw' });
            if (ans.signOut) { signOutNow(); return false; }
            currentPassword = ans.secret;
          }
          secret = currentPassword;
        }
      } else {
        // Quiet start (owner 23.11): Google/Apple sign-in asks nothing now. A random secret that
        // only this device knows wraps the vault key; «Protect your data» later sets a real vault
        // password and a fresh recovery key (protect()). The server still sees only ciphertext.
        const r = new Uint8Array(32); crypto.getRandomValues(r);
        secret = Array.from(r, (x) => x.toString(16).padStart(2, '0')).join('');
        quiet = true;
      }
    } else if (raw) {
      currentPassword = raw;
    }
    if (!master) {
      salt = C.newSalt();
      params = C.DEFAULT_PARAMS;
      master = await C.deriveMaster(secret, salt, params);
    }

    progress(0, 0);
    const [dump] = await Promise.all([apiJson('/api/vault/legacy-export'), engineLib()]);
    progress(1, 1);
    const eng = await openEngine(null);
    await eng.importLegacy({ tables: dump.tables || {}, user: dump.user || st.user });
    const counts = eng.counts();
    const vk = C.newVaultKey();
    const rk = C.newRecoveryKey();
    const blob = await C.encryptVault(vk, eng.export(), uid);
    progress(2, 2);
    const body = {
      blob_b64: C.b64(blob),
      wrapped_pw: await C.wrap(await C.kekFromMaster(master), vk, C.wrapAad(uid, 'pw')),
      wrapped_rc: await C.wrap(await C.kekFromRecovery(rk.bytes), vk, C.wrapAad(uid, 'rc')),
      kdf_salt: salt,
      kdf_params: typeof params === 'string' ? params : JSON.stringify(params),
      counts,
    };
    if (m.hasPassword) {
      body.auth_token = await C.authToken(master);
      if (currentPassword && m.kdf !== 'fm1') body.current_password = currentPassword;
    }
    const setup = await apiJson('/api/vault/setup', { method: 'POST', json: body });
    if (setup && setup.token) { try { localStorage.setItem('token', setup.token); } catch (_) { /* ignore */ } }
    st.vaultKey = vk;
    st.version = (setup && setup.version) || 1;
    await idbSet('blob:' + uid, { gen: generation(), version: st.version, blob, dirty: false });
    await rememberDevice(uid, vk);
    // The recovery key (and, for Google/Apple, the vault password) come later, when the person
    // chooses «Protect your data» in First steps — the key made here is never shown.
    await idbSet('protect:' + uid, { password: quiet, recovery: true, at: Date.now(), gen: generation() });
    journal('vault_quiet_setup', { quiet: quiet ? 1 : 0 });
    progress(3, 3);
    if (setup && setup.state === 'active') await clearApiCache(); // a new account: nothing to delete on the server
    else await purge(counts);
    return true;
  }

  // ---------------------------------------------------------------- passkey (WebAuthn PRF)
  // A passkey (Face ID, fingerprint, Google/Apple password manager) that supports the PRF
  // extension gives the same 32 secret bytes for this account on every device it syncs to.
  // Those bytes stand in for the vault password: KDF → KEK → wrapped_pw, nothing new on the server.
  const hasPasskey = () => !!(window.PublicKeyCredential && navigator.credentials && window.isSecureContext);
  const hexOf = (b) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('');
  const shaHex = async (bytes) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (x) => x.toString(16).padStart(2, '0')).join('');
  async function sha(text) { return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))); }
  async function passkeyGet(ids) {
    const salt = await sha('finman-vault-prf:v1:' + st.user.id);
    const a = await navigator.credentials.get({ publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)), rpId: location.hostname, userVerification: 'required', timeout: 120000,
      allowCredentials: (ids || []).map((id) => ({ type: 'public-key', id })),
      extensions: { prf: { eval: { first: salt } } } } });
    const r = a && a.getClientExtensionResults && a.getClientExtensionResults().prf;
    return r && r.results && r.results.first ? 'pk1:' + hexOf(r.results.first) : null;
  }
  async function passkeyCreate() {
    const uid = st.user.id;
    const salt = await sha('finman-vault-prf:v1:' + uid);
    const name = (st.user && st.user.email) || ('finman-' + uid);
    const cred = await navigator.credentials.create({ publicKey: {
      rp: { name: 'Finman', id: location.hostname },
      user: { id: (await sha('finman-user:' + uid)).slice(0, 16), name, displayName: name },
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      timeout: 120000, extensions: { prf: { eval: { first: salt } } } } });
    const out = cred && cred.getClientExtensionResults && cred.getClientExtensionResults().prf;
    if (out && out.results && out.results.first) return 'pk1:' + hexOf(out.results.first);
    if (!out || !out.enabled) return null; // this authenticator has no PRF
    return passkeyGet([cred.rawId]);
  }
  // «Protect your data»: passkey first (when the browser has WebAuthn), vault password otherwise.
  function askProtectWay(note) {
    return new Promise((resolve) => {
      const host = overlay(`<h2>${esc(t('pkTitle'))}</h2><p>${esc(t('pkLead'))}</p>
        ${note ? `<p class="auth-error fmv-err" role="alert">${esc(note)}</p>` : ''}
        <button type="button" class="btn btn-primary fmv-wide fmv-pk-new"><i class="fas fa-fingerprint" aria-hidden="true"></i> ${esc(t('pkCreate'))}</button>
        <button type="button" class="btn btn-outline fmv-wide fmv-pw-new">${esc(t('pkOrPw'))}</button>
        <button type="button" class="btn btn-link fmv-later">${esc(t('later'))}</button>`);
      host.querySelector('.fmv-pk-new').onclick = () => resolve('passkey');
      host.querySelector('.fmv-pw-new').onclick = () => resolve('password');
      host.querySelector('.fmv-later').onclick = () => resolve(null);
    });
  }

  // ---------------------------------------------------------------- protect later
  async function protectionPending() {
    if (!st.user || st.mode !== 'vault') return null;
    const p = await idbGet('protect:' + st.user.id);
    return p && (p.password || p.recovery) ? { password: !!p.password, recovery: !!p.recovery } : null;
  }

  // «Protect your data»: a vault password (Google/Apple accounts that started quietly) and a
  // recovery key. Until then the data opens only on this device.
  async function protect() {
    if (!st.vaultKey) throw new Error('Vault is locked');
    const uid = st.user.id;
    const p = (await idbGet('protect:' + uid)) || { password: false, recovery: true, gen: generation() };
    if (p.password) {
      let secret = null;
      let way = hasPasskey() ? await askProtectWay() : 'password';
      while (way === 'passkey' && !secret) {
        try { secret = await passkeyCreate(); } catch (e) { secret = null; }
        if (!secret) way = await askProtectWay(t('pkNo'));
      }
      if (!secret && way === 'password') {
        const ans = await askSecret({ title: t('setTitle'), lead: t('setLead'), mode: 'set-safe' });
        if (ans && !ans.signOut && ans.secret) secret = ans.secret;
      }
      if (!secret) { closeOverlay(); return false; }
      st.meta = await apiJson('/api/vault/meta'); // the salt saved at setup (this session may predate it)
      if (!st.meta.salt) throw new Error('Vault salt missing');
      const wrapped = await C.wrap(await kekFromSecret(secret), st.vaultKey, C.wrapAad(uid, 'pw'));
      p.way = secret.startsWith('pk1:') ? 'passkey' : 'password';
      await apiJson('/api/vault/rewrap', { method: 'POST', json: { wrapped_pw: wrapped } });
      st.meta.wrapped_pw = wrapped;
      st.meta.quiet = false; st.meta.waiting = false;
      p.password = false;
      await idbSet('protect:' + uid, p);
    }
    await newRecoveryKey();
    p.recovery = false;
    await idbSet('protect:' + uid, p);
    journal('vault_protected', {});
    return true;
  }

  // Settings → Encryption: while the records open only in this browser, say so and offer
  // «Open on other devices» (= protect()). The unlock screen on a new device points here.
  async function protectSlot(el) {
    if (!el) return false;
    const p = await protectionPending().catch(() => null);
    if (!p || !p.password) { el.hidden = true; return false; }
    el.hidden = false;
    el.innerHTML = `<p class="fmv-other-lead">${esc(t('openOtherLead'))}</p>
      <button type="button" class="btn btn-primary" id="vault-open-other"><i class="fas fa-laptop-house" aria-hidden="true"></i> ${esc(t('openOther'))}</button>`;
    el.querySelector('#vault-open-other').onclick = async () => {
      let ok = false;
      try { ok = await protect(); } catch (e) { if (typeof showNotification === 'function') showNotification(e.message, 'error'); }
      if (ok) {
        if (typeof showNotification === 'function') showNotification(t('openOtherDone'), 'success');
        await protectSlot(el);
        ['vault-lock', 'vault-new-rk'].forEach((id) => { const b = document.getElementById(id); if (b) b.hidden = false; });
      }
    };
    return true;
  }

  async function purge(counts) {
    await apiJson('/api/vault/purge-legacy', { method: 'POST', json: { counts } });
    await clearApiCache();
  }
  async function clearApiCache() {
    // Старые ответы API в кэше Service Worker были открытым текстом — убираем.
    try {
      if (navigator.serviceWorker && navigator.serviceWorker.controller) navigator.serviceWorker.controller.postMessage({ type: 'clear-api-cache' });
      if (window.caches) { const keys = await caches.keys(); await Promise.all(keys.filter((k) => /api/i.test(k)).map((k) => caches.delete(k))); }
    } catch (_) { /* ignore */ }
  }

  // Сейф создан, но открытые строки ещё на сервере (прервались на ключе восстановления).
  async function finishInterrupted(vk) {
    const uid = st.user.id;
    const dump = await apiJson('/api/vault/legacy-export');
    const eng = await openEngine(null);
    await eng.importLegacy({ tables: dump.tables || {}, user: dump.user || st.user });
    const counts = eng.counts();
    const blob = await C.encryptVault(vk, eng.export(), uid);
    const v = await putBlob(blob, st.meta.version);
    const rk = C.newRecoveryKey();
    const wrapped_rc = await C.wrap(await C.kekFromRecovery(rk.bytes), vk, C.wrapAad(uid, 'rc'));
    await apiJson('/api/vault/rewrap', { method: 'POST', json: { wrapped_rc } });
    st.version = v;
    await idbSet('blob:' + uid, { gen: generation(), version: v, blob, dirty: false });
    await showRecoveryKey(rk.text);
    showMigration(3, 3);
    await purge(counts);
  }

  // Rows of tables that joined the vault after this account's own migration (the invoices,
  // 23.11.2026) still sit on the server in the open. Bring them into the vault, store the vault,
  // and only then let the server delete exactly those rows (it re-counts them first).
  async function lateImport() {
    const dump = await apiJson('/api/vault/legacy-export');
    const tables = {};
    const counts = {};
    for (const [name, rows] of Object.entries((dump && dump.tables) || {})) {
      if (Array.isArray(rows) && rows.length) { tables[name] = rows; counts[name] = rows.length; }
    }
    if (!Object.keys(tables).length) return;
    showMigration(1, 3);
    const moved = await makeRoom(tables);
    const r = await st.engine.importLegacy({ tables });
    for (const name of Object.keys(counts)) {
      if (((r && r.counts && r.counts[name]) || 0) !== counts[name]) throw new Error('Import check failed: ' + name);
    }
    const blob = await C.encryptVault(st.vaultKey, st.engine.export(), st.user.id);
    showMigration(2, 3);
    st.version = await putBlob(blob, st.version);
    st.engine.dirty = false;
    await idbSet('blob:' + st.user.id, { gen: generation(), version: st.version, blob, dirty: false });
    await apiJson('/api/vault/purge-legacy', { method: 'POST', json: { counts, scope: Object.keys(counts) } });
    if (moved.invoices && Object.keys(moved.invoices).length) {
      await apiJson('/api/invoice-links/rekey', { method: 'POST', json: { map: moved.invoices } }).catch(() => {});
    }
    showMigration(3, 3);
  }

  // Incoming rows never overwrite what is already in the vault (importLegacy writes INSERT OR
  // REPLACE): an id the vault already uses gets the next free one, references follow; an
  // invoice number the vault already has gets a suffix. Returns { table: { oldId: newId } }.
  const LATE_REFS = {
    invoices: [['profile_id', 'invoice_profiles']],
    invoice_payments: [['invoice_id', 'invoices']],
    invoice_repeats: [['invoice_id', 'invoices'], ['last_invoice_id', 'invoices']],
  };
  async function makeRoom(tables) {
    const maps = {};
    for (const name of Object.keys(tables)) {
      const rows = tables[name];
      for (const [col, parent] of LATE_REFS[name] || []) {
        const m = maps[parent];
        if (m) for (const row of rows) if (row[col] != null && m[row[col]] != null) row[col] = typeof m[row[col]] === 'object' ? m[row[col]].to : m[row[col]];
      }
      let local = [];
      try { local = await st.engine.query(`SELECT id${name === 'invoices' ? ', number' : ''} FROM "${name}"`); } catch (_) { local = []; }
      const taken = new Set(local.map((x) => Number(x.id)));
      let next = Math.max(0, ...local.map((x) => Number(x.id) || 0), ...rows.map((x) => Number(x.id) || 0)) + 1;
      const m = {};
      for (const row of rows) {
        if (!taken.has(Number(row.id))) continue;
        // invoices: the number goes along, so the server moves only the link published for THIS one
        m[row.id] = name === 'invoices' ? { to: next, number: String(row.number) } : next;
        row.id = next; next += 1;
      }
      if (Object.keys(m).length) maps[name] = m;
      if (name === 'invoices') {
        const numbers = new Set(local.map((x) => String(x.number)));
        for (const row of rows) {
          let n = String(row.number); let k = 2;
          while (numbers.has(n)) { n = `${row.number}-${k}`; k += 1; }
          row.number = n; numbers.add(n);
        }
      }
    }
    return maps;
  }

  // ---------------------------------------------------------------- sync
  async function putBlob(blob, ifMatch) {
    const r = await api('/api/vault/blob', { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream', 'If-Match': String(ifMatch) }, body: blob });
    if (r.status === 409) { const e = new Error('conflict'); e.code = 'VERSION_CONFLICT'; throw e; }
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    return j.version;
  }

  // Local encrypted copy in IndexedDB. Writes go through one queue and export the
  // engine when they run, so an older snapshot never lands after a newer one.
  // `inflight` marks an upload the server may already have taken (see loadBytes).
  let localQueue = Promise.resolve();
  // `flight` = the mark of the upload that will carry exactly this blob, `sent.ids` = its last ids.
  function saveLocal(dirty, flight, sent) {
    const job = async () => {
      if (sent) sent.ids = lastIds();
      const blob = await C.encryptVault(st.vaultKey, st.engine.export(), st.user.id);
      // What the upload about to start carries, to recognise it on the server after a reload.
      // Only its own save signs the mark: a save still queued from before makes another blob.
      if (flight) flight.sha = await shaHex(blob);
      const ops = dirty && st.pending.length ? await sealOps(st.vaultKey, st.pending, st.user.id) : null;
      await idbSet('blob:' + st.user.id, { gen: generation(), version: st.version, blob, dirty, inflight: st.inflight && st.inflight.sha ? st.inflight : null, ops });
      return blob;
    };
    const p = localQueue.then(job, job);
    localQueue = p.catch(() => {});
    return p;
  }
  function saveLocalBlob(blob, dirty) {
    const job = () => idbSet('blob:' + st.user.id, { gen: generation(), version: st.version, blob, dirty, inflight: null });
    const p = localQueue.then(job, job);
    localQueue = p.catch(() => {});
    return p;
  }

  function scheduleSync() {
    clearTimeout(st.syncTimer);
    st.syncTimer = setTimeout(() => { syncNow().catch(() => {}); }, 1200);
  }

  // The server did not take the save: say so, keep trying (5 s, 10 s … once a minute at most).
  function saveFailed() {
    if (!st.engine) return;
    st.engine.dirty = true;
    st.saveFails = (st.saveFails || 0) + 1;
    clearTimeout(st.syncTimer);
    st.syncTimer = setTimeout(() => { syncNow().catch(() => {}); }, Math.min(60000, 5000 * st.saveFails));
    if (st.saveFails > 1) showUnsaved();
  }
  function saveWorked() {
    st.saveFails = 0;
    const bar = document.getElementById('fmv-unsaved');
    if (!bar) return;
    bar.remove();
    if (typeof window.showNotification === 'function') window.showNotification(t('syncDone'), 'success');
  }
  function showUnsaved() {
    const main = document.getElementById('main-content');
    if (!main || !main.parentNode || document.getElementById('fmv-unsaved')) return;
    const bar = document.createElement('div');
    bar.id = 'fmv-unsaved'; bar.className = 'container'; bar.setAttribute('role', 'status');
    bar.innerHTML = `<div class="fmv-unsaved"><i class="fas fa-triangle-exclamation" aria-hidden="true"></i><p>${esc(t('syncFail'))}</p><button type="button" class="btn btn-outline btn-sm">${esc(t('syncNow'))}</button></div>`;
    const b = bar.querySelector('button');
    b.onclick = async () => { b.disabled = true; try { await syncNow(); } catch (_) { /* the bar stays */ } b.disabled = false; };
    main.parentNode.insertBefore(bar, main);
  }
  window.addEventListener('online', () => { if (st.engine && st.saveFails) scheduleSync(); });

  async function syncNow() {
    if (st.mode !== 'vault' || !st.engine) return;
    if (st.syncing) { await st.syncing; if (!st.engine.dirty && !st.pending.length) return; }
    st.syncing = (async () => {
      for (let attempt = 0; attempt < 4; attempt++) {
        const sent = st.pending.length;
        st.engine.dirty = false;
        const flight = st.inflight = { to: st.version + 1, sent };
        const carried = {};
        const blob = await saveLocal(true, flight, carried);
        try {
          st.version = await putBlob(blob, st.version);
          st.inflight = null;
          st.pending.splice(0, sent);
          st.synced = carried.ids;
          if (st.pending.length) st.pending[0].base = st.synced;
          // Changes made while the upload was in flight are not in `blob`: store the
          // current state on top of the new version and upload it next.
          if (st.engine.dirty || st.pending.length) {
            await saveLocal(true);
            scheduleSync();
          } else {
            await saveLocalBlob(blob, false);
          }
          saveWorked();
          return;
        } catch (e) {
          st.inflight = null;
          if (e.code !== 'VERSION_CONFLICT') {
            saveFailed();
            return;
          }
          // Другое устройство сохранило раньше: берём его версию и повторяем свои запросы.
          const from = Object.assign({}, (st.pending[0] && st.pending[0].base) || st.synced);
          let upTo = {};
          // The version moves only together with the data: otherwise a failed download here would let
          // the next save overwrite what the other device wrote.
          try {
            const meta = await apiJson('/api/vault/meta');
            const r = await api('/api/vault/blob');
            if (!r.ok) throw new Error('HTTP ' + r.status);
            const remote = new Uint8Array(await r.arrayBuffer());
            await openEngine(await C.decryptVault(st.vaultKey, remote, st.user.id), () => { upTo = lastIds(); });
            st.version = Number(r.headers.get('X-Vault-Version')) || meta.version;
            st.meta.version = st.version;
          } catch (_) { saveFailed(); return; }
          // Still the page of an earlier conflict: it may show the numbers of both.
          if (st.shown) for (const k of Object.keys(from)) from[k] = Math.min(from[k], st.shown.from[k] || 0);
          if (st.shown) for (const k of Object.keys(st.shown.to)) upTo[k] = Math.max(upTo[k] || 0, st.shown.to[k]);
          if (Object.keys(upTo).some((k) => upTo[k] > (from[k] || 0))) st.shown = { from, to: upTo };
          const n = st.pending.length;
          const again = await replayOps(st.pending.slice(0, n));
          st.pending = again.concat(st.pending.slice(n));
          if (st.pending.length) st.pending[0].base = st.synced;
        }
      }
      saveFailed(); // four conflicts in a row
    })().finally(() => { st.syncing = null; if (st.shown) setTimeout(reloadOldScreen, 0); });
    return st.syncing;
  }

  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && st.engine && st.engine.dirty) syncNow().catch(() => {}); });

  // ---------------------------------------------------------------- one-time jobs from the server
  // /api/vault/meta.actions (migrations/036): the server cannot read the vault, so a fix inside the
  // data is queued there and runs here after unlock. Done is reported only after the changed vault
  // is on the server (the job is idempotent: if anything fails it simply runs at the next unlock).
  // The report carries row counts only.
  function demoCounts() {
    const one = (sql) => { try { const r = st.engine.query(sql); return Number((r[0] && r[0].n) || 0); } catch (_) { return 0; } };
    return {
      demoAccounts: one('SELECT COUNT(*) AS n FROM accounts WHERE is_demo = 1'),
      demoRows: one('SELECT COUNT(*) AS n FROM transactions t JOIN accounts a ON a.id = t.account_id WHERE a.is_demo = 1'),
      ownAccounts: one('SELECT COUNT(*) AS n FROM accounts WHERE is_demo = 0'),
      ownRows: one('SELECT COUNT(*) AS n FROM transactions t LEFT JOIN accounts a ON a.id = t.account_id WHERE a.id IS NULL OR a.is_demo = 0'),
    };
  }

  async function runActions() {
    const list = (st.meta && Array.isArray(st.meta.actions)) ? st.meta.actions : [];
    for (const job of list) {
      try {
        if (job.action !== 'remove_demo') continue;
        const before = demoCounts();
        if (before.demoAccounts > 0) {
          const op = { method: 'DELETE', url: '/api/onboarding/demo', headers: {}, body: {}, files: [], top: lastIds() };
          const res = await st.engine.handle(op);
          if (res.status >= 400) throw new Error('remove_demo: HTTP ' + res.status);
          op.oid = newOpId();
          markApplied(op);
          queueOp(op);
          await saveLocal(true);
          await syncNow();
          if (st.engine.dirty || st.pending.length) throw new Error('remove_demo: vault not synced yet');
        }
        const after = demoCounts();
        const result = {
          demoAccountsBefore: before.demoAccounts, demoRowsBefore: before.demoRows,
          ownAccountsBefore: before.ownAccounts, ownRowsBefore: before.ownRows,
          demoAccountsAfter: after.demoAccounts, demoRowsAfter: after.demoRows,
          ownAccountsAfter: after.ownAccounts, ownRowsAfter: after.ownRows,
        };
        await apiJson('/api/vault/actions/' + encodeURIComponent(job.id) + '/done', { method: 'POST', json: { result } });
        journal('demo_removed', { local: true, job: 'server' });
      } catch (e) {
        console.warn('Vault job', job && job.action, e && e.message);
      }
    }
  }

  // ---------------------------------------------------------------- fetch interception
  async function toEngineRequest(input, init) {
    const req = input instanceof Request ? input : null;
    const url = new URL(req ? req.url : String(input), location.href);
    const method = String((init && init.method) || (req && req.method) || 'GET').toUpperCase();
    const headers = {};
    new Headers((init && init.headers) || (req && req.headers) || {}).forEach((v, k) => { headers[k] = v; });
    let body = init && init.body !== undefined ? init.body : (req && method !== 'GET' && method !== 'HEAD' ? await req.clone().text() : undefined);
    const files = [];
    if (body instanceof FormData) {
      const obj = {};
      for (const [k, v] of body.entries()) {
        if (typeof v === 'object' && v && 'arrayBuffer' in v) {
          files.push({ fieldname: k, originalname: v.name || 'file', mimetype: v.type || 'application/octet-stream', size: v.size, buffer: new Uint8Array(await v.arrayBuffer()) });
        } else obj[k] = v;
      }
      body = obj;
    } else if (body instanceof URLSearchParams) {
      body = Object.fromEntries(body.entries());
    } else if (typeof body === 'string') {
      const ct = headers['content-type'] || '';
      if (/json/i.test(ct) || /^\s*[[{]/.test(body)) { try { body = JSON.parse(body); } catch (_) { /* keep text */ } }
    } else if (body instanceof Blob) {
      body = await body.text();
      try { body = JSON.parse(body); } catch (_) { /* keep text */ }
    }
    return { method, url: url.pathname + url.search, headers, body: body == null ? {} : body, files };
  }

  function journalWrite(method, pathname, res) {
    try {
      const FE = window.FinmanEngine;
      if (!FE || typeof FE.eventFor !== 'function') return;
      const ok = res.status < 400;
      const event = FE.eventFor(method, pathname, ok);
      if (!event) return;
      const props = { local: true };
      if (!ok && typeof res.body === 'string') {
        try { const b = JSON.parse(res.body); const c = b && (b.code || (b.error && b.error.code)); if (c) props.code = String(c).slice(0, 40); } catch (_) { /* not JSON */ }
      }
      journal(event, props);
    } catch (_) { /* analytics never breaks the app */ }
  }

  const SERVER_ONLY = /^\/api\/(auth|t|vault|health|ready|billing|invoice-links|invoice-shares|family-space|plaid|v1|oauth|mcp)(\/|$)/;

  window.fetch = async function (input, init) {
    let path;
    try { path = new URL(input instanceof Request ? input.url : String(input), location.href); } catch (_) { return origFetch(input, init); }
    if (path.origin !== location.origin || !path.pathname.startsWith('/api/') || st.mode === 'legacy') return origFetch(input, init);
    if (st.mode !== 'vault') {
      // Вход, аналитика, оплата и сам сейф идут на сервер всегда. Всё остальное при
      // наличии сессии ждёт решения ensureReady(): иначе ранний запрос модуля (до
      // открытия сейфа) ушёл бы на сервер, а запись — открытым текстом.
      if (SERVER_ONLY.test(path.pathname) || !token()) return origFetch(input, init);
      await st.readyPromise;
      // The session token may have been renewed while this request waited («start with an empty
      // vault» does that): sent with the old one it would get a 401 and sign the person out.
      const now = token();
      if (now && init && init.headers) {
        const headers = new Headers(init.headers);
        if (headers.has('Authorization')) { headers.set('Authorization', 'Bearer ' + now); init = Object.assign({}, init, { headers }); }
      }
      if (st.mode !== 'vault') return origFetch(input, init);
    }
    const method = String((init && init.method) || (input instanceof Request && input.method) || 'GET').toUpperCase();
    if (!st.engine.isLocal(method, path.pathname)) return origFetch(input, init);
    const op = await toEngineRequest(input, init);
    if (method !== 'GET' && method !== 'HEAD') {
      if (st.shown && pointsAtOldScreen(op)) {
        setTimeout(() => reloadOldScreen(true), 2500);
        // Said here once: several screens do not show the text of a refusal.
        if (typeof window.showNotification === 'function') window.showNotification(t('oldScreen'), 'warning');
        return new Response(JSON.stringify({ message: t('oldScreen'), code: 'OLD_SCREEN' }), { status: 409, headers: { 'content-type': 'application/json' } });
      }
      op.top = lastIds();
    }
    const res = await st.engine.handle(op);
    if (method !== 'GET' && method !== 'HEAD') journalWrite(method, path.pathname, res);
    if (method !== 'GET' && method !== 'HEAD' && res.status < 400) {
      op.made = madeBy(op, res) || undefined;
      op.oid = newOpId();
      markApplied(op); // no await since the write: every export that has one has the other
      queueOp(op);
      saveLocal(true).catch(() => {});
      scheduleSync();
    }
    const h = new Headers(res.headers || {});
    if (res.contentType && !h.has('content-type')) h.set('content-type', res.contentType);
    return new Response(res.status === 204 ? null : res.body, { status: res.status, headers: h });
  };

  // ---------------------------------------------------------------- lifecycle
  function signOutNow() {
    closeOverlay();
    st.mode = 'unknown';
    if (typeof window.logout === 'function') window.logout();
    else { try { localStorage.removeItem('token'); } catch (_) { /* ignore */ } location.reload(); }
  }

  // app.js logout() removes the token right after calling this: keep it for the last save.
  // keepKey: the server ended the session (expired, or the password was changed or reset elsewhere),
  // the person did not press «Sign out». The device key then stays: after a reset it can be the only
  // way to the records. It opens nothing without a new sign-in: the cached copy of the vault goes.
  // erase: the account itself is deleted: nothing is sent and nothing of it stays on this device.
  function onLogout({ keepKey = false, erase = false } = {}) {
    st.leaving = (erase ? forgetAccount() : leave(keepKey)).finally(() => { st.leaving = null; });
    return st.leaving;
  }
  async function forgetAccount() {
    const uid = st.user && st.user.id;
    const upload = st.syncing;
    st.loginCtx = null;
    closeSession();
    // A save that had already started fails without the session; wait for it, so it cannot write the copy back.
    if (upload) { try { await upload; } catch (_) { /* ignore */ } }
    await localQueue;
    clearTimeout(st.syncTimer);
    if (uid) await Promise.all(['blob:', 'dk:', 'protect:'].map((k) => idbDel(k + uid)));
  }
  function closeSession() {
    clearTimeout(st.syncTimer);
    if (st.engine) { try { st.engine.close(); } catch (_) { /* ignore */ } }
    st.engine = null; st.vaultKey = null; st.user = null; st.meta = null; st.pending = []; st.shown = null; st.saveFails = 0;
    st.mode = 'unknown'; st.waiting = false;
    newReady();
  }
  async function leave(sessionEnded) {
    st.loginCtx = null;
    const uid = st.user && st.user.id;
    st.logoutToken = token();
    clearTimeout(st.syncTimer);
    if (st.engine && (st.engine.dirty || st.pending.length)) { try { await syncNow(); } catch (_) { /* ignore */ } }
    st.logoutToken = null;
    // Not on the server: the encrypted copy on this device is the only one. Keep it for the next sign-in.
    const unsaved = !!(st.engine && (st.engine.dirty || st.pending.length));
    clearTimeout(st.syncTimer);
    // A Google/Apple vault that never got a vault password or passkey (quiet start) opens only
    // with this device key: deleting it on sign-out locked the records away for good (16 of 21
    // Google vaults on 14.12). It stays until «Open on other devices»; the cached copy goes, and
    // the records need a sign-in to the same account again to load.
    let keepKey = sessionEnded;
    if (uid && !keepKey) { try { const p = await idbGet('protect:' + uid); keepKey = !!(p && p.password); } catch (_) { keepKey = false; } }
    if (uid) { if (!keepKey) await idbDel('dk:' + uid); if (!unsaved) await idbDel('blob:' + uid); }
    if (unsaved && typeof window.showNotification === 'function') window.showNotification(t('leftUnsaved'), 'warning');
    closeSession();
  }

  // Вызывается из initApp() после /api/auth/me. true — можно рисовать приложение.
  async function ensureReady(user) {
    if (!C || !window.crypto || !window.crypto.subtle || !window.indexedDB) {
      st.mode = 'legacy'; st.readyResolve(); return true;
    }
    if (st.leaving) { try { await st.leaving; } catch (_) { /* ignore */ } } // the last session is still saving
    if (st.mode === 'vault' && st.user && user && st.user.id === user.id) return true;
    st.user = user; st.waiting = true;
    try {
      st.meta = await apiJson('/api/vault/meta');
    } catch (e) {
      if (e.status === 404) { st.mode = 'legacy'; st.waiting = false; st.readyResolve(); return true; }
      throw e;
    }
    try {
      let vk = null;
      if (st.meta.version) {
        vk = await obtainVaultKey();
        if (!vk) return false;
        if (vk === ERASED) st.meta = await apiJson('/api/vault/meta');
      }
      if (!st.meta.version) {
        const ok = await migrate();
        if (!ok) return false;
      } else {
        st.vaultKey = vk;
        // Not fatal: the data is open, the next password sign-in on this device tries again.
        await rewrapAfterReset(vk).catch((e) => console.warn('Vault: could not save the new password wrap:', e.message));
        if (st.meta.state !== 'active') {
          await finishInterrupted(vk);
        } else {
          const loaded = await loadBytes(vk);
          st.version = st.meta.version;
          await openEngine(loaded.bytes);
          st.pending = loaded.ops;
          if (loaded.replay) {
            st.pending = await replayOps(loaded.replay);
            st.engine.dirty = true;
            await saveLocal(true);
            scheduleSync();
          } else if (loaded.dirty) { st.engine.dirty = true; scheduleSync(); }
          else if (st.meta.legacyRows > 0) await lateImport();
        }
      }
      if (!st.pending.length) st.synced = lastIds();
      st.mode = 'vault';
      st.loginCtx = null;
      if (st.meta && Array.isArray(st.meta.actions) && st.meta.actions.length) await runActions();
      closeOverlay();
      st.waiting = false;
      st.readyResolve();
      if (st.meta && st.meta.waiting) setTimeout(() => showWaitStrip().catch(() => {}), 1200); // after the shell is drawn
      return true;
    } catch (e) {
      console.error('Vault:', e);
      // Nothing readable on the server yet: never start writing it there, only try again.
      const fresh = st.meta && st.meta.state !== 'active' && (st.meta.kdf === 'fm1' || !st.meta.legacyRows);
      overlay(`<h2>${esc(t('migTitle'))}</h2><p>${esc(t(fresh ? 'failedNew' : 'failed'))}</p>${fresh ? '' : `<p class="fmv-small">${esc(e.message || '')}</p>`}
        <button type="button" class="btn btn-primary fmv-wide" id="fmv-retry">${esc(t(fresh ? 'tryAgain' : 'rkContinue'))}</button>
        ${fresh ? `<button type="button" class="btn btn-outline fmv-wide" id="fmv-leave">${esc(t('signOut'))}</button>` : ''}`);
      const leave = await new Promise((r) => {
        document.getElementById('fmv-retry').onclick = () => r(false);
        if (fresh) document.getElementById('fmv-leave').onclick = () => r(true);
      });
      if (leave) { signOutNow(); return false; }
      closeOverlay();
      if (st.meta && st.meta.state === 'active') { location.reload(); return false; }
      if (fresh) return ensureReady(user);
      // An account from before the encryption: works as it did until the next sign-in, data untouched.
      st.mode = 'legacy'; st.waiting = false; st.readyResolve();
      return true;
    }
  }

  async function newRecoveryKey() {
    if (!st.vaultKey) throw new Error('Vault is locked');
    const rk = C.newRecoveryKey();
    const wrapped_rc = await C.wrap(await C.kekFromRecovery(rk.bytes), st.vaultKey, C.wrapAad(st.user.id, 'rc'));
    await apiJson('/api/vault/rewrap', { method: 'POST', json: { wrapped_rc } });
    await showRecoveryKey(rk.text);
    closeOverlay();
  }

  function status() {
    return { mode: st.mode, version: st.version, pending: st.pending.length, dirty: !!(st.engine && st.engine.dirty) };
  }

  window.FMVault = {
    prepareLogin, prepareRegister, prepareReset, passwordFields, ensureReady, onLogout, syncNow, newRecoveryKey, status,
    protectionPending, protect, protectSlot,
    afterPasswordChange(wrapped) { if (st.meta && wrapped) st.meta.wrapped_pw = wrapped; },
    lock: async () => { await onLogout(); location.reload(); },
    journal,
    // Фото чека (05.12): шифруется ключом сейфа здесь, ключ из модуля не выходит.
    // null — сейфа нет (старый аккаунт без шифрования): файл уходит как есть.
    async sealFile(bytes, fileId) {
      if (st.mode !== 'vault') return null;
      if (!st.vaultKey || !st.user) throw new Error('Vault is locked');
      return C.encryptFile(st.vaultKey, bytes, st.user.id, fileId);
    },
    async openFile(bytes, fileId) {
      if (!st.vaultKey || !st.user) throw new Error('Vault is locked');
      return C.decryptFile(st.vaultKey, bytes, st.user.id, fileId);
    },
    // для MCP по согласию (страница OAuth): ключ сейфа заворачивается секретом гранта
    async wrapForGrant(secretBytes) {
      if (!st.vaultKey) throw new Error('Vault is locked');
      return C.wrap(await C.kekFromGrant(secretBytes), st.vaultKey, C.wrapAad(st.user.id, 'grant'));
    },
    // Bank feed (28.12): what locks the Plaid access token on the server. One value per connection; the
    // vault key cannot be computed back from it.
    async bankFeedKey(link) {
      if (st.mode !== 'vault' || !st.vaultKey) throw new Error('Vault is locked');
      return C.b64(await C.hkdf(st.vaultKey, `finman/bank-feed/v1:${link}`)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    },
    // Family (22.12): the family key is wrapped with this vault's key, so every device of the
    // person opens it and the server only stores the wrap.
    // The sign-up form is being filled in: fetch the engine now, not after the button.
    prefetch,
    preload: () => { if (window.crypto && window.crypto.subtle && window.indexedDB) engineLib().catch(() => {}); },
    async wrapFamilyKey(familyKey, kind = 'family') {
      if (!st.vaultKey || !st.user) throw new Error('Vault is locked');
      return C.wrap(st.vaultKey, familyKey, C.wrapAad(st.user.id, kind));
    },
    async unwrapFamilyKey(wrapped, kind = 'family') {
      if (!st.vaultKey || !st.user) throw new Error('Vault is locked');
      return C.unwrap(st.vaultKey, wrapped, C.wrapAad(st.user.id, kind));
    },
    _state: st,
  };
})();
