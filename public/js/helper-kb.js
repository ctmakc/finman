// public/js/helper-kb.js — база знаний помощника (справка по реальным экранам). Сверено с кодом 04.12.2026.
// Подписи кнопок: в uk/ru — из locales/uk.js, ru.js; где экран не переведён (меню, Home, Settings,
// Transactions, Accounts, Banks, мастер импорта), подпись английская, в «кавычках», как на экране.
window.FMHelpKB = [
  {
    id: 'remove-demo',
    pages: ['dashboard', 'transactions', 'accounts', 'settings'],
    keys: {
      en: ['delete demo', 'remove demo', 'demo data', 'example data', 'sample data', 'sample household', 'hide example', 'test data', 'fake data', 'clear demo', 'demo'],
      uk: ['видалити демо', 'прибрати демо', 'демо-дані', 'демо дані', 'демо', 'приклад', 'тестові дані', 'прибрати приклад', 'чужі дані', 'очистити демо', 'фейкові дані'],
      ru: ['удалить демо', 'убрать демо', 'демо-данные', 'демо данные', 'демо', 'пример', 'тестовые данные', 'убрать пример', 'чужие данные', 'очистить демо', 'удолить демо']
    },
    q: {
      en: 'How do I remove the demo data?',
      uk: 'Як видалити демо-дані?',
      ru: 'Как удалить демо-данные?'
    },
    a: {
      en: 'Press “Remove demo data”. It is in the strip at the top of every page, in the menu (on a phone: “More” at the bottom) and in Settings, card “Demo data”. On Home, the “First steps” card also has “Hide the example”. Only the sample accounts marked “Demo” and their transactions are deleted; your own accounts and transactions stay.',
      uk: 'Натисніть «Видалити демо-дані». Кнопка є в смужці вгорі кожної сторінки, у меню (на телефоні: «More» внизу) і в «Settings», картка «Демо-дані». На головній у картці «First steps» є ще «Hide the example». Видаляються лише рахунки-приклади з позначкою «Demo» та їхні операції, ваші рахунки й операції залишаються.',
      ru: 'Нажмите «Удалить демо-данные». Кнопка есть в плашке вверху каждой страницы, в меню (на телефоне: «More» внизу) и в «Settings», карточка «Демо-данные». На главной в карточке «First steps» есть ещё «Hide the example». Удаляются только счета-примеры с пометкой «Demo» и их операции, ваши счета и операции остаются.'
    },
    action: { page: 'settings', anchor: '#demo-settings', label: { en: 'Open Settings', uk: 'Відкрити налаштування', ru: 'Открыть настройки' } }
  },
  {
    id: 'import-statement',
    pages: ['dashboard', 'transactions', 'accounts', 'bank-connections', 'week'],
    keys: {
      en: ['import statement', 'upload statement', 'bank statement', 'import pdf', 'import csv', 'ofx', 'qfx', 'photo of statement', 'load transactions', 'import file', 'statment'],
      uk: ['імпорт виписки', 'завантажити виписку', 'виписка', 'виписку з банку', 'pdf', 'csv', 'ofx', 'фото виписки', 'імпортувати', 'завантажити файл', 'выписка'],
      ru: ['импорт выписки', 'загрузить выписку', 'выписка', 'выписку из банка', 'pdf', 'csv', 'ofx', 'фото выписки', 'импортировать', 'загрузить файл', 'выпеска']
    },
    q: {
      en: 'How do I import a bank statement (PDF, photo, CSV, OFX)?',
      uk: 'Як імпортувати банківську виписку (PDF, фото, CSV, OFX)?',
      ru: 'Как импортировать банковскую выписку (PDF, фото, CSV, OFX)?'
    },
    a: {
      en: '1. Press “Import statement” on Home, on Transactions or on the Banks page.\n2. Choose the account in “Import into account”, then drop the file or click to choose it: CSV, OFX, QFX, QBO, or a PDF or photo of the statement.\n3. CSV or OFX: press “Preview”, check the rows and columns, then “Import”. PDF or photo: press “Read statement”; Finman AI reads it and checks the balance to the cent, then press “Import … rows”.\nDuplicates are flagged and nothing is saved until you confirm. A PDF or photo can also create a new account.',
      uk: '1. Натисніть «Import statement» на головній («Home»), у «Transactions» або на сторінці «Banks».\n2. Оберіть рахунок у «Import into account», потім перетягніть файл або клацніть, щоб вибрати: CSV, OFX, QFX, QBO чи PDF або фото виписки.\n3. CSV чи OFX: «Preview», перевірте рядки й колонки, потім «Import». PDF чи фото: «Read statement», Finman AI прочитає виписку й звірить баланс до копійки, далі «Import … rows».\nДублікати позначаються, нічого не записується без вашого підтвердження. PDF чи фото може й створити новий рахунок.',
      ru: '1. Нажмите «Import statement» на главной («Home»), в «Transactions» или на странице «Banks».\n2. Выберите счёт в «Import into account», затем перетащите файл или нажмите, чтобы выбрать: CSV, OFX, QFX, QBO или PDF либо фото выписки.\n3. CSV или OFX: «Preview», проверьте строки и колонки, потом «Import». PDF или фото: «Read statement», Finman AI прочитает выписку и сверит баланс до копейки, дальше «Import … rows».\nДубликаты помечаются, ничего не записывается без вашего подтверждения. PDF или фото может и создать новый счёт.'
    },
    action: { page: 'transactions', anchor: '#import-transactions-btn', label: { en: 'Import a statement', uk: 'Імпортувати виписку', ru: 'Импортировать выписку' } }
  },
  {
    id: 'add-transaction',
    pages: ['dashboard', 'transactions', 'accounts'],
    keys: {
      en: ['add transaction', 'new transaction', 'add expense', 'add income', 'record expense', 'enter manually', 'manual entry', 'add spending', 'log purchase', 'add transacton'],
      uk: ['додати транзакцію', 'нова транзакція', 'додати витрату', 'додати дохід', 'внести вручну', 'записати витрату', 'вручну', 'додати покупку', 'додати операцію', 'добавить транзакцию'],
      ru: ['добавить транзакцию', 'новая транзакция', 'добавить расход', 'добавить доход', 'внести вручную', 'записать трату', 'вручную', 'добавить покупку', 'добавить операцию', 'дабавить трату']
    },
    q: {
      en: 'How do I add a transaction by hand?',
      uk: 'Як додати транзакцію вручну?',
      ru: 'Как добавить транзакцию вручную?'
    },
    a: {
      en: '1. Press “Add” (the + at the bottom of a phone screen, or the button on Home), or “Add transaction” on the Transactions page.\n2. In “New transaction” choose the account, Income or Expense, then the amount, date, category and description.\n3. Press “Create”.\nYou need at least one account. Offline, the entry is kept on this device and sent when you are back online.',
      uk: '1. Натисніть «Add» (плюс унизу екрана телефона або кнопка на головній) чи «Add transaction» на сторінці «Transactions».\n2. У формі «Нова транзакція» оберіть рахунок, «Дохід» або «Витрата», вкажіть суму, дату, категорію й опис.\n3. Натисніть «Створити».\nПотрібен хоча б один рахунок. Без інтернету запис збережеться на пристрої й надішлеться, щойно з’явиться мережа.',
      ru: '1. Нажмите «Add» (плюс внизу экрана телефона или кнопка на главной) или «Add transaction» на странице «Transactions».\n2. В форме «Создание транзакции» выберите счёт, «Доход» или «Расход», укажите сумму, дату, категорию и описание.\n3. Нажмите «Создать».\nНужен хотя бы один счёт. Без интернета запись сохранится на устройстве и отправится, когда появится сеть.'
    },
    action: { page: 'transactions', anchor: '#add-transaction-btn', label: { en: 'Open Transactions', uk: 'Відкрити транзакції', ru: 'Открыть транзакции' } }
  },
  {
    id: 'edit-transaction',
    pages: ['transactions', 'dashboard'],
    keys: {
      en: ['edit transaction', 'change transaction', 'delete transaction', 'remove transaction', 'fix amount', 'wrong category', 'change category', 'correct transaction', 'delete entry', 'edit entry'],
      uk: ['редагувати транзакцію', 'змінити транзакцію', 'видалити транзакцію', 'виправити суму', 'змінити категорію', 'неправильна категорія', 'видалити операцію', 'виправити транзакцію', 'помилка в транзакції', 'редагувати запис'],
      ru: ['редактировать транзакцию', 'изменить транзакцию', 'удалить транзакцию', 'исправить сумму', 'поменять категорию', 'неправильная категория', 'удалить операцию', 'исправить транзакцию', 'ошибка в транзакции', 'отредактировать']
    },
    q: {
      en: 'How do I edit or delete a transaction?',
      uk: 'Як змінити або видалити транзакцію?',
      ru: 'Как изменить или удалить транзакцию?'
    },
    a: {
      en: 'Open Transactions and tap the row or its pencil button: “Edit transaction” opens. Change the fields and press “Save”. To delete, press “Delete” in the same form (or the bin button in the row on a computer) and confirm. Rows in “Recent transactions” on Home open the same way. Transfers and opening balances cannot be edited, only deleted.',
      uk: 'Відкрийте «Transactions» і натисніть на рядок або кнопку з олівцем: відкриється «Редагування транзакції». Змініть поля й натисніть «Зберегти». Щоб видалити, натисніть «Видалити» в цій самій формі (або кошик у рядку на комп’ютері) й підтвердьте. Рядки в «Recent transactions» на головній відкриваються так само. Перекази й початкові баланси не редагуються, їх можна лише видалити.',
      ru: 'Откройте «Transactions» и нажмите на строку или кнопку с карандашом: откроется «Редактирование транзакции». Измените поля и нажмите «Сохранить». Чтобы удалить, нажмите «Удалить» в этой же форме (или корзину в строке на компьютере) и подтвердите. Строки в «Recent transactions» на главной открываются так же. Переводы и начальные балансы не редактируются, их можно только удалить.'
    },
    action: { page: 'transactions', anchor: '#transactions-list', label: { en: 'Open Transactions', uk: 'Відкрити транзакції', ru: 'Открыть транзакции' } }
  },
  {
    id: 'add-account',
    pages: ['accounts', 'dashboard'],
    keys: {
      en: ['add account', 'new account', 'create account', 'bank account', 'credit card', 'savings account', 'cash', 'wallet', 'opening balance', 'add card'],
      uk: ['додати рахунок', 'новий рахунок', 'створити рахунок', 'рахунок у банку', 'картка', 'кредитна картка', 'готівка', 'гаманець', 'початковий баланс', 'додати картку', 'добавить счет'],
      ru: ['добавить счет', 'добавить счёт', 'новый счет', 'создать счет', 'банковский счет', 'карта', 'кредитка', 'наличные', 'кошелек', 'начальный баланс', 'добавить карту']
    },
    q: {
      en: 'How do I add an account?',
      uk: 'Як додати рахунок?',
      ru: 'Как добавить счёт?'
    },
    a: {
      en: '1. Open Accounts and press “Add account”.\n2. In “New account” enter the name, type (Chequing, Savings, Credit card, Loan), whose money (Personal or Business), bank, currency and opening balance.\n3. Press “Create”.\nImporting a PDF or photo statement can also create the account for you.',
      uk: '1. Відкрийте «Accounts» і натисніть «Add account».\n2. У формі «Новий рахунок» вкажіть назву, тип («Поточний рахунок», «Ощадний рахунок», «Кредитна картка», «Кредит»), чиї гроші («Personal» чи «Business»), банк, валюту й початковий баланс.\n3. Натисніть «Створити».\nІмпорт PDF чи фото виписки теж може створити рахунок.',
      ru: '1. Откройте «Accounts» и нажмите «Add account».\n2. В форме «Создание счета» укажите название, тип («Текущий счет», «Сберегательный счет», «Кредитная карта», «Кредит»), чьи деньги («Personal» или «Business»), банк, валюту и начальный баланс.\n3. Нажмите «Создать».\nИмпорт PDF или фото выписки тоже может создать счёт.'
    },
    action: { page: 'accounts', anchor: '#add-account-btn', label: { en: 'Open Accounts', uk: 'Відкрити рахунки', ru: 'Открыть счета' } }
  },
  {
    id: 'transfer',
    pages: ['transactions', 'accounts'],
    keys: {
      en: ['transfer', 'move money', 'between accounts', 'transfer between accounts', 'send to savings', 'top up card', 'move to savings', 'internal transfer', 'tranfer'],
      uk: ['переказ', 'переказ між рахунками', 'перевести гроші', 'перекинути гроші', 'між рахунками', 'на інший рахунок', 'поповнити картку', 'переказати', 'перевод'],
      ru: ['перевод', 'перевод между счетами', 'перевести деньги', 'перекинуть деньги', 'между счетами', 'на другой счет', 'пополнить карту', 'перевести на накопительный', 'первод']
    },
    q: {
      en: 'How do I move money between my accounts?',
      uk: 'Як переказати гроші між своїми рахунками?',
      ru: 'Как перевести деньги между своими счетами?'
    },
    a: {
      en: 'On the Transactions page press “Transfer”. Choose “From account” and “To account”, enter the amount, date and description, then press “Transfer”. Finman records both sides, so a transfer counts as neither income nor spending.',
      uk: 'На сторінці «Transactions» натисніть «Переказ». Оберіть «З рахунку» і «На рахунок», вкажіть суму, дату й опис, натисніть «Переказати». Finman записує обидві сторони, тож переказ не рахується ні доходом, ні витратою.',
      ru: 'На странице «Transactions» нажмите «Перевод». Выберите «Со счёта» и «На счёт», укажите сумму, дату и описание, нажмите «Перевести». Finman записывает обе стороны, поэтому перевод не считается ни доходом, ни расходом.'
    },
    action: { page: 'transactions', anchor: '#transfer-btn', label: { en: 'Open Transactions', uk: 'Відкрити транзакції', ru: 'Открыть транзакции' } }
  },
  {
    id: 'categories-rules',
    pages: ['rules', 'transactions'],
    keys: {
      en: ['category', 'categories', 'new category', 'auto category', 'categorize', 'rules', 'auto rules', 'uncategorized', 'sort transactions', 'categorise'],
      uk: ['категорія', 'категорії', 'нова категорія', 'автокатегорії', 'правила', 'правило', 'без категорії', 'розкласти по категоріях', 'категоризація', 'змінити категорію'],
      ru: ['категория', 'категории', 'новая категория', 'автокатегории', 'правила', 'правило', 'без категории', 'разложить по категориям', 'категоризация', 'поменять категорию']
    },
    q: {
      en: 'How do categories and auto-categorisation rules work?',
      uk: 'Як працюють категорії й правила автокатегорій?',
      ru: 'Как работают категории и правила автокатегорий?'
    },
    a: {
      en: 'You set a category in the transaction form: pick one from the list or type a new name. Imported statements get categories by keywords. For the rest open Rules, write a rule (for example Description contains “Uber” → Transport), press “Add rule”, then “Apply rules”: expenses with no category (or in Other) get one.',
      uk: 'Категорію ставлять у формі транзакції: оберіть зі списку або впишіть нову назву. Імпортовані виписки отримують категорії за ключовими словами. Для решти відкрийте «Rules», задайте правило (наприклад, «Опис» «містить» Uber → Транспорт), натисніть «Додати правило», потім «Застосувати правила»: витрати без категорії (або в «Other») її отримають.',
      ru: 'Категорию ставят в форме транзакции: выберите из списка или впишите новое название. Импортированные выписки получают категории по ключевым словам. Для остальных откройте «Rules», задайте правило (например, «Описание» «содержит» Uber → Транспорт), нажмите «Добавить правило», затем «Применить правила»: расходы без категории (или в «Other») её получат.'
    },
    action: { page: 'rules', anchor: '#rule-value', label: { en: 'Open Rules', uk: 'Відкрити правила', ru: 'Открыть правила' } }
  },
  {
    id: 'budget',
    pages: ['budgets', 'week', 'dashboard'],
    keys: {
      en: ['budget', 'create budget', 'spending limit', 'monthly limit', 'limit category', 'envelope', 'overspending', 'budget alert', 'set limit', 'budjet'],
      uk: ['бюджет', 'створити бюджет', 'ліміт витрат', 'ліміт на місяць', 'обмежити витрати', 'конверт', 'перевитрата', 'сповіщення про бюджет', 'поставити ліміт', 'бюджети'],
      ru: ['бюджет', 'создать бюджет', 'лимит трат', 'лимит на месяц', 'ограничить расходы', 'конверт', 'перерасход', 'уведомление о бюджете', 'поставить лимит', 'бюжет']
    },
    q: {
      en: 'How do I set a budget?',
      uk: 'Як створити бюджет?',
      ru: 'Как создать бюджет?'
    },
    a: {
      en: '1. Open Budgets and press “New budget”.\n2. Enter a name, amount and currency; pick a category, or leave it empty for an overall budget; choose the period (Monthly, Weekly, Daily, Yearly) and “Notify at (%)”.\n3. Press “Create”.\n“Roll over the remainder” carries what is left into the next period.',
      uk: '1. Відкрийте «Budgets» і натисніть «Новий бюджет».\n2. Вкажіть назву, суму й валюту; оберіть категорію або залиште порожнім для загального бюджету; задайте період («Щомісячний», «Щотижневий», «Щоденний», «Річний») і «Сповіщати при досягненні (%)».\n3. Натисніть «Створити».\n«Переносити залишок (конвертний бюджет)» переносить невитрачене в наступний період.',
      ru: '1. Откройте «Budgets» и нажмите «Новый бюджет».\n2. Укажите название, сумму и валюту; выберите категорию или оставьте пустым для общего бюджета; задайте период («Ежемесячный», «Еженедельный», «Ежедневный», «Годовой») и «Уведомлять при достижении (%)».\n3. Нажмите «Создать».\n«Переносить остаток (конвертный бюджет)» переносит непотраченное в следующий период.'
    },
    action: { page: 'budgets', anchor: '#add-budget-btn', label: { en: 'Open Budgets', uk: 'Відкрити бюджети', ru: 'Открыть бюджеты' } }
  },
  {
    id: 'goal',
    pages: ['goals', 'week'],
    keys: {
      en: ['goal', 'savings goal', 'save for', 'saving up', 'new goal', 'target', 'contribute', 'put aside', 'save money', 'goals'],
      uk: ['ціль', 'мета', 'ціль заощаджень', 'накопичити', 'відкласти гроші', 'нова ціль', 'поповнити ціль', 'збирати на', 'накопичення', 'ціли'],
      ru: ['цель', 'цель накопления', 'накопить', 'отложить деньги', 'новая цель', 'пополнить цель', 'копить на', 'накопления', 'коплю на', 'цели']
    },
    q: {
      en: 'How do I set a savings goal?',
      uk: 'Як поставити ціль заощаджень?',
      ru: 'Как поставить цель накопления?'
    },
    a: {
      en: 'Open Goals and press “New goal”: name, amount, currency and target date, then “Create”. To add money, press + on the goal (“Contribute”). Progress is counted automatically, and Weekly review shows how much to set aside each month.',
      uk: 'Відкрийте «Goals» і натисніть «Нова ціль»: назва, сума, валюта й дата, потім «Створити». Щоб додати гроші, натисніть + на цілі («Поповнити»). Прогрес рахується автоматично, а «Weekly review» показує, скільки відкладати щомісяця.',
      ru: 'Откройте «Goals» и нажмите «Новая цель»: название, сумма, валюта и дата, затем «Создать». Чтобы добавить деньги, нажмите + на цели («Пополнить»). Прогресс считается автоматически, а «Weekly review» показывает, сколько откладывать каждый месяц.'
    },
    action: { page: 'goals', anchor: '[data-action="goals:add"]', label: { en: 'Open Goals', uk: 'Відкрити цілі', ru: 'Открыть цели' } }
  },
  {
    id: 'debts',
    pages: ['debts'],
    keys: {
      en: ['debt', 'debts', 'loan', 'i owe', 'owed to me', 'mortgage', 'credit', 'lent money', 'borrowed', 'repay', 'debt payment'],
      uk: ['борг', 'борги', 'позика', 'я винен', 'мені винні', 'іпотека', 'кредит', 'позичив', 'повернути борг', 'платіж по боргу', 'долг'],
      ru: ['долг', 'долги', 'займ', 'я должен', 'мне должны', 'ипотека', 'кредит', 'одолжил', 'вернуть долг', 'платеж по долгу', 'дал в долг']
    },
    q: {
      en: 'How do I track a debt or a loan?',
      uk: 'Як вести борг чи кредит?',
      ru: 'Как вести долг или кредит?'
    },
    a: {
      en: 'Open Debts and press “Add”. Choose the type (I owe, Owed to me, Credit, Loan, Mortgage), the counterparty, amount, interest rate and dates, then “Create”. For each payment press the money button on the debt (“Record payment”), enter the amount and press “Pay”.',
      uk: 'Відкрийте «Debts» і натисніть «Додати». Оберіть тип («Я винен», «Мені винні», «Кредит», «Позика», «Іпотека»), «Кому / від кого», суму, ставку й дати, потім «Створити». Для кожного платежу натисніть кнопку з купюрою на борзі («Записати платіж»), вкажіть суму й натисніть «Сплатити».',
      ru: 'Откройте «Debts» и нажмите «Добавить». Выберите тип («Я должен», «Мне должны», «Кредит», «Займ», «Ипотека»), «Кому/от кого», сумму, процент и даты, затем «Создать». Для каждого платежа нажмите кнопку с купюрой на долге («Записать платёж»), укажите сумму и нажмите «Оплатить».'
    },
    action: { page: 'debts', anchor: '[data-action="debts:add"]', label: { en: 'Open Debts', uk: 'Відкрити борги', ru: 'Открыть долги' } }
  },
  {
    id: 'subscriptions',
    pages: ['subscriptions', 'recurring'],
    keys: {
      en: ['subscriptions', 'subscription', 'netflix', 'spotify', 'find subscriptions', 'recurring charges', 'cancel subscription', 'monthly charges', 'paid services', 'subscribtion'],
      uk: ['підписки', 'підписка', 'netflix', 'spotify', 'знайти підписки', 'регулярні списання', 'скасувати підписку', 'щомісячні списання', 'платні сервіси', 'подписки'],
      ru: ['подписки', 'подписка', 'netflix', 'spotify', 'найти подписки', 'регулярные списания', 'отменить подписку', 'ежемесячные списания', 'платные сервисы', 'подписка нетфликс']
    },
    q: {
      en: 'How do I track my subscriptions?',
      uk: 'Як відстежувати підписки?',
      ru: 'Как отслеживать подписки?'
    },
    a: {
      en: 'Open Subscriptions. “Find subscriptions in transactions” looks for charges that repeat (the same charge at least twice) and lets you add each with “Add”. Or press “Add” to enter one yourself. On a subscription you can mark it “Paid”, edit it or press “Cancel subscription” (this marks it in Finman only).',
      uk: 'Відкрийте «Subscriptions». «Знайти підписки у витратах» шукає списання, що повторюються (те саме щонайменше двічі), і кожне можна додати кнопкою «Додати». Або натисніть «Додати» й внесіть підписку самі. На підписці можна позначити «Сплачено», змінити її або натиснути «Скасувати підписку» (це позначка лише у Finman).',
      ru: 'Откройте «Subscriptions». «Найти подписки в тратах» ищет повторяющиеся списания (одно и то же минимум дважды), каждое можно добавить кнопкой «Добавить». Или нажмите «Добавить» и внесите подписку сами. На подписке можно отметить «Оплачено», изменить её или нажать «Отменить подписку» (это пометка только в Finman).'
    },
    action: { page: 'subscriptions', label: { en: 'Open Subscriptions', uk: 'Відкрити підписки', ru: 'Открыть подписки' } }
  },
  {
    id: 'recurring',
    pages: ['recurring', 'subscriptions', 'calendar'],
    keys: {
      en: ['recurring', 'recurring payment', 'regular payment', 'rent', 'bills', 'scheduled payment', 'repeat transaction', 'automatic transaction', 'salary every month', 'standing order'],
      uk: ['регулярні платежі', 'регулярний платіж', 'оренда', 'комуналка', 'щомісячний платіж', 'повторювати транзакцію', 'автоматична транзакція', 'зарплата щомісяця', 'платіж за розкладом', 'регулярні'],
      ru: ['регулярные платежи', 'регулярный платеж', 'аренда', 'коммуналка', 'ежемесячный платеж', 'повторять транзакцию', 'автоматическая транзакция', 'зарплата каждый месяц', 'платеж по расписанию', 'повторяющийся платеж']
    },
    q: {
      en: 'How do I set up a recurring payment?',
      uk: 'Як налаштувати регулярний платіж?',
      ru: 'Как настроить регулярный платёж?'
    },
    a: {
      en: 'Open Recurring and press “Add payment”: type, amount, category, description, frequency (daily to yearly), start date and how many days before to remind you. Tick “Create transactions automatically” if Finman should add the transaction on each date. Each payment can be marked paid, skipped, paused or edited.',
      uk: 'Відкрийте «Recurring» і натисніть «Додати платіж»: тип, сума, категорія, опис, «Частота» (від щоденної до річної), дата початку й «Нагадувати за (днів)». Позначте «Автоматично створювати транзакції», якщо Finman має сам додавати транзакцію в кожну дату. Кожен платіж можна «Оплатити», «Пропустити», «Призупинити» чи змінити.',
      ru: 'Откройте «Recurring» и нажмите «Добавить платеж»: тип, сумма, категория, описание, «Частота» (от ежедневной до годовой), дата начала и «Напоминать за (дней)». Отметьте «Автоматически создавать транзакции», если Finman должен сам добавлять транзакцию в каждую дату. Каждый платёж можно «Оплатить», «Пропустить», «Приостановить» или изменить.'
    },
    action: { page: 'recurring', anchor: '[data-action="recurring:add"]', label: { en: 'Open Recurring', uk: 'Відкрити регулярні платежі', ru: 'Открыть регулярные платежи' } }
  },
  {
    id: 'invoices',
    pages: ['invoices'],
    keys: {
      en: ['invoice', 'invoices', 'bill a client', 'send invoice', 'client link', 'invoice pdf', 'mark paid', 'invoice template', 'freelance', 'unpaid invoices', 'invoce'],
      uk: ['інвойс', 'рахунок клієнту', 'виставити рахунок', 'рахунок-фактура', 'посилання для клієнта', 'pdf рахунку', 'позначити сплаченим', 'шаблон рахунку', 'фриланс', 'несплачені рахунки', 'инвойс'],
      ru: ['инвойс', 'счет клиенту', 'выставить счет', 'счет-фактура', 'ссылка для клиента', 'pdf счета', 'отметить оплаченным', 'шаблон счета', 'фриланс', 'неоплаченные счета', 'инвойсы']
    },
    q: {
      en: 'How do I send an invoice to a client?',
      uk: 'Як виставити рахунок (інвойс) клієнту?',
      ru: 'Как выставить счёт (инвойс) клиенту?'
    },
    a: {
      en: '1. Open Invoices. The first time, pick a template and enter your company and bank details once.\n2. Press “New invoice”, fill in the client and the lines (“Add line”) and save.\n3. Send it: “Download PDF” or “Client link” (the client opens it in a browser without an account).\n4. When the money arrives, press “Record payment” or “Mark as paid”; Finman offers to add it as income to an account.',
      uk: '1. Відкрийте «Invoices» (сторінка «Рахунки»). Першого разу оберіть шаблон і один раз вкажіть реквізити компанії й банку.\n2. Натисніть «Новий рахунок», заповніть клієнта й рядки («Додати рядок») і збережіть.\n3. Надішліть: «Завантажити PDF» або «Посилання для клієнта» (клієнт відкриє рахунок у браузері без реєстрації).\n4. Коли гроші надійшли, натисніть «Записати оплату» або «Позначити сплаченим», Finman запропонує записати оплату як дохід на рахунок.',
      ru: '1. Откройте «Invoices» (страница «Счета»). В первый раз выберите шаблон и один раз укажите реквизиты компании и банка.\n2. Нажмите «Новый счёт», заполните клиента и строки («Добавить строку») и сохраните.\n3. Отправьте: «Скачать PDF» или «Ссылка для клиента» (клиент откроет счёт в браузере без регистрации).\n4. Когда деньги пришли, нажмите «Записать оплату» или «Отметить оплаченным», Finman предложит записать оплату как доход на счёт.'
    },
    action: { page: 'invoices', label: { en: 'Open Invoices', uk: 'Відкрити рахунки клієнтам', ru: 'Открыть счета клиентам' } }
  },
  {
    id: 'family',
    pages: ['family', 'accounts'],
    keys: {
      en: ['family', 'share', 'shared access', 'partner', 'spouse', 'invite', 'family members', 'joint account', 'share with wife', 'share with husband', 'invite code'],
      uk: ["сім'я", 'сім’я', 'родина', 'спільний доступ', 'поділитися', 'дружина', 'чоловік', 'запросити', 'код запрошення', 'спільний рахунок', 'семья'],
      ru: ['семья', 'общий доступ', 'поделиться', 'жена', 'муж', 'пригласить', 'код приглашения', 'общий счет', 'семейный доступ', 'партнер']
    },
    q: {
      en: 'How do I share accounts with my family?',
      uk: 'Як дати доступ до рахунків родині?',
      ru: 'Как дать доступ к счетам семье?'
    },
    a: {
      en: 'Open Family and press “Create family”, then give the “Invite code” to the other person: they press “Join” on their Family page and enter it. In “Permissions” you choose which accounts each member can view, add to, edit or delete. With end-to-end encryption on (the “Encryption” card in Settings), sharing with other people is not available yet: everyone sees only their own data.',
      uk: 'Відкрийте «Family» і натисніть «Створити сім’ю», потім передайте «Код запрошення» іншій людині: вона натискає «Приєднатися» на своїй сторінці «Family» і вводить код. У «Права доступу» ви обираєте, які рахунки учасник може переглядати, поповнювати, редагувати чи видаляти. Коли увімкнено наскрізне шифрування (картка «Шифрування» в «Settings»), спільний доступ з іншими людьми поки недоступний: кожен бачить лише свої дані.',
      ru: 'Откройте «Family» и нажмите «Создать семью», затем передайте «Код приглашения» другому человеку: он нажимает «Присоединиться» на своей странице «Family» и вводит код. В «Права доступа» вы выбираете, какие счета участник может просматривать, пополнять, редактировать или удалять. Когда включено сквозное шифрование (карточка «Шифрование» в «Settings»), общий доступ с другими людьми пока недоступен: каждый видит только свои данные.'
    },
    action: { page: 'family', anchor: '[data-action="family:create"]', label: { en: 'Open Family', uk: 'Відкрити «Family»', ru: 'Открыть «Family»' } }
  },
  {
    id: 'connect-bank',
    pages: ['bank-connections', 'accounts'],
    keys: {
      en: ['connect bank', 'bank sync', 'link bank', 'monobank', 'bank api', 'automatic import', 'sync bank', 'open banking', 'plaid', 'connect my bank', 'banks'],
      uk: ['підключити банк', 'синхронізація з банком', 'монобанк', 'monobank', 'приватбанк', 'автоімпорт', 'банк автоматично', 'прив’язати банк', 'api банку', 'підключити картку'],
      ru: ['подключить банк', 'синхронизация с банком', 'монобанк', 'monobank', 'приватбанк', 'автоимпорт', 'банк автоматически', 'привязать банк', 'api банка', 'подключить карту']
    },
    q: {
      en: 'Can I connect my bank?',
      uk: 'Чи можна підключити банк?',
      ru: 'Можно ли подключить банк?'
    },
    a: {
      en: 'Most banks give no free personal API, so the reliable way is a statement file: on Banks press “Import statement” (CSV, OFX, QFX, PDF or photo). “Supported banks” lists Canadian banks, Revolut and Wise with where to get the file; any other bank works the same way. Monobank connects with a personal token: “Connect with token”, paste the token from the Monobank app, then “Sync accounts” and “Sync transactions”. With end-to-end encryption on, automatic bank sync is not available; import statements instead.',
      uk: 'Більшість банків не дає безплатного особистого API, тож надійний шлях: файл виписки. На сторінці «Banks» натисніть «Import statement» (CSV, OFX, QFX, PDF чи фото). У «Supported banks» є канадські банки, Revolut і Wise з підказкою, де взяти файл; будь-який інший банк працює так само. Monobank підключається особистим токеном: «Connect with token», вставте токен із застосунку Monobank, далі «Sync accounts» і «Sync transactions». Коли увімкнено наскрізне шифрування, автосинхронізація з банком недоступна, імпортуйте виписки.',
      ru: 'Большинство банков не даёт бесплатного личного API, поэтому надёжный путь: файл выписки. На странице «Banks» нажмите «Import statement» (CSV, OFX, QFX, PDF или фото). В «Supported banks» есть канадские банки, Revolut и Wise с подсказкой, где взять файл; любой другой банк работает так же. Monobank подключается личным токеном: «Connect with token», вставьте токен из приложения Monobank, затем «Sync accounts» и «Sync transactions». Когда включено сквозное шифрование, автосинхронизация с банком недоступна, импортируйте выписки.'
    },
    action: { page: 'bank-connections', label: { en: 'Open Banks', uk: 'Відкрити «Banks»', ru: 'Открыть «Banks»' } }
  },
  {
    id: 'data-export',
    pages: ['data-export', 'settings', 'transactions'],
    keys: {
      en: ['export', 'export data', 'backup', 'download data', 'csv export', 'excel', 'beancount', 'restore backup', 'save my data', 'download transactions'],
      uk: ['експорт', 'вивантажити', 'резервна копія', 'бекап', 'завантажити дані', 'excel', 'beancount', 'відновити з копії', 'зберегти дані', 'експорт транзакцій', 'экспорт'],
      ru: ['экспорт', 'выгрузить', 'резервная копия', 'бэкап', 'скачать данные', 'excel', 'beancount', 'восстановить из копии', 'сохранить данные', 'экспорт транзакций', 'выгрузка в эксель']
    },
    q: {
      en: 'How do I export or back up my data?',
      uk: 'Як експортувати дані чи зробити резервну копію?',
      ru: 'Как выгрузить данные или сделать резервную копию?'
    },
    a: {
      en: 'Open Data export (or Settings → “Backups and data export”). “Download backup (JSON)” saves everything, “Export everything to CSV” opens in Excel or Google Sheets, “Export to Beancount” is for plain-text accounting. “Restore” loads a JSON backup back. Transactions for one period: Settings, card “Export transactions”, “Export CSV”.',
      uk: 'Відкрийте «Data export» (або «Settings» → «Backups and data export»). «Завантажити резервну копію (JSON)» зберігає все, «Вивантажити все в CSV» відкривається в Excel чи Google Sheets, «Експорт у Beancount» для текстової бухгалтерії. «Відновити» завантажує резервну копію JSON назад. Транзакції за період: «Settings», картка «Export transactions», «Export CSV».',
      ru: 'Откройте «Data export» (или «Settings» → «Backups and data export»). «Скачать резервную копию (JSON)» сохраняет всё, «Выгрузить всё в CSV» открывается в Excel или Google Sheets, «Экспорт в Beancount» для текстовой бухгалтерии. «Восстановить» загружает резервную копию JSON обратно. Транзакции за период: «Settings», карточка «Export transactions», «Export CSV».'
    },
    action: { page: 'data-export', anchor: '#btn-backup-json', label: { en: 'Open Data export', uk: 'Відкрити експорт', ru: 'Открыть экспорт' } }
  },
  {
    id: 'base-currency',
    pages: ['currency', 'settings', 'accounts'],
    keys: {
      en: ['currency', 'base currency', 'change currency', 'main currency', 'dollars', 'euro', 'hryvnia', 'exchange rate', 'convert currency', 'multi currency', 'currancy'],
      uk: ['валюта', 'базова валюта', 'змінити валюту', 'основна валюта', 'гривня', 'долар', 'євро', 'курс валют', 'конвертер', 'кілька валют'],
      ru: ['валюта', 'базовая валюта', 'сменить валюту', 'основная валюта', 'гривна', 'доллар', 'евро', 'курс валют', 'конвертер', 'несколько валют']
    },
    q: {
      en: 'How do I change the base currency?',
      uk: 'Як змінити базову валюту?',
      ru: 'Как сменить базовую валюту?'
    },
    a: {
      en: 'Open Currency (or Settings → “Base currency”), tab “Settings”: choose the “Base currency”, the main one for balances and totals, and press “Save settings”. Each account keeps its own currency, set when you create it. The same page has a “Converter” and “Rates”.',
      uk: 'Відкрийте «Currency» (або «Settings» → «Base currency»), вкладка «Налаштування»: оберіть «Базова валюта», основну для балансу й підсумків, і натисніть «Зберегти налаштування». Кожен рахунок має свою валюту, її задають під час створення. Там само є «Конвертер» і «Курси».',
      ru: 'Откройте «Currency» (или «Settings» → «Base currency»), вкладка «Настройки»: выберите «Базовая валюта», основную для баланса и итогов, и нажмите «Сохранить настройки». У каждого счёта своя валюта, её задают при создании. Там же есть «Конвертер» и «Курсы».'
    },
    action: { page: 'currency', anchor: '[data-tab="settings"]', label: { en: 'Open Currency', uk: 'Відкрити валюти', ru: 'Открыть валюты' } }
  },
  {
    id: 'your-ai',
    pages: ['my-ai', 'ai', 'connect-ai'],
    keys: {
      en: ['your ai', 'own ai', 'chatgpt key', 'openai key', 'claude key', 'anthropic', 'gemini key', 'openrouter', 'api key', 'connect chatgpt', 'bring your own ai', 'gpt'],
      uk: ['свій ші', 'ваш ші', 'ключ chatgpt', 'ключ openai', 'ключ claude', 'gemini', 'openrouter', 'api-ключ', 'api ключ', 'підключити chatgpt', 'чатгпт'],
      ru: ['свой ии', 'ваш ии', 'ключ chatgpt', 'ключ openai', 'ключ claude', 'gemini', 'openrouter', 'api-ключ', 'api ключ', 'подключить chatgpt', 'чатгпт']
    },
    q: {
      en: 'How do I plug my own ChatGPT, Claude or Gemini into Finman?',
      uk: 'Як підключити свій ChatGPT, Claude чи Gemini до Finman?',
      ru: 'Как подключить свой ChatGPT, Claude или Gemini к Finman?'
    },
    a: {
      en: '1. Open Your AI (in the menu or Settings → “Your AI”).\n2. Choose your AI: ChatGPT (OpenAI), Claude (Anthropic), Gemini (Google), OpenRouter, DeepSeek, Mistral, Groq, Grok (xAI) or any OpenAI-compatible service.\n3. Paste the API key (there is a link to get one) and press “Check and save”.\nYou pay the provider directly, many have a free tier. Then chat about your money on that page; every change waits for your “Confirm”. To use Finman from inside ChatGPT or Claude instead, open Connect to AI.',
      uk: '1. Відкрийте «Your AI» (у меню або «Settings» → «Your AI»), сторінка «Ваш ШІ».\n2. Оберіть свій ШІ: ChatGPT (OpenAI), Claude (Anthropic), Gemini (Google), OpenRouter, DeepSeek, Mistral, Groq, Grok (xAI) або «Інший сервіс», сумісний з OpenAI.\n3. Вставте API-ключ (там є посилання, де його взяти) і натисніть «Перевірити й зберегти».\nВи платите постачальнику напряму, у багатьох є безплатний тариф. Далі питайте про гроші на цій сторінці; кожна зміна чекає вашого «Підтвердити». Щоб користуватися Finman прямо з ChatGPT чи Claude, відкрийте «Connect to AI».',
      ru: '1. Откройте «Your AI» (в меню или «Settings» → «Your AI»), страница «Ваш ИИ».\n2. Выберите свой ИИ: ChatGPT (OpenAI), Claude (Anthropic), Gemini (Google), OpenRouter, DeepSeek, Mistral, Groq, Grok (xAI) или «Другой сервис», совместимый с OpenAI.\n3. Вставьте API-ключ (там есть ссылка, где его взять) и нажмите «Проверить и сохранить».\nВы платите поставщику напрямую, у многих есть бесплатный тариф. Дальше спрашивайте о деньгах на этой странице; каждое изменение ждёт вашего «Подтвердить». Чтобы пользоваться Finman прямо из ChatGPT или Claude, откройте «Connect to AI».'
    },
    action: { page: 'my-ai', label: { en: 'Open Your AI', uk: 'Відкрити «Ваш ШІ»', ru: 'Открыть «Ваш ИИ»' } }
  },
  {
    id: 'connect-ai',
    pages: ['connect-ai', 'my-ai', 'api-tokens'],
    keys: {
      en: ['finman in chatgpt', 'finman in claude', 'mcp', 'connector', 'custom connector', 'chatgpt plugin', 'claude connector', 'gemini app', 'cursor', 'connect to ai', 'ai app'],
      uk: ['finman у chatgpt', 'finman в claude', 'mcp', 'конектор', 'коннектор', 'плагін chatgpt', 'підключити до ші', 'gemini', 'cursor', 'ші-застосунок'],
      ru: ['finman в chatgpt', 'finman в claude', 'mcp', 'коннектор', 'плагин chatgpt', 'подключить к ии', 'gemini', 'cursor', 'ии-приложение', 'финман в чатгпт']
    },
    q: {
      en: 'How do I use Finman inside ChatGPT or Claude?',
      uk: 'Як користуватися Finman у ChatGPT чи Claude?',
      ru: 'Как пользоваться Finman в ChatGPT или Claude?'
    },
    a: {
      en: 'Open Connect to AI and copy the address https://app.finman.money/mcp.\nChatGPT (paid plans, in a browser): Plugins → Add → Add custom MCP server, name it Finman, paste the address, choose OAuth, Create, then Connect Finman.\nClaude: Customize → Connectors → Add → Add custom connector, paste the address, Continue → Add → Connect.\nThen sign in to Finman and press Allow. The page also has steps for Gemini, Cursor, VS Code and Claude Code, and the list of connected apps with “Disconnect”.',
      uk: 'Відкрийте «Connect to AI» (сторінка «Підключити до ШІ») і скопіюйте адресу https://app.finman.money/mcp.\nChatGPT (платні тарифи, у браузері): Plugins → Add → Add custom MCP server, назвіть Finman, вставте адресу, оберіть OAuth, Create, потім Connect Finman.\nClaude: Customize → Connectors → Add → Add custom connector, вставте адресу, Continue → Add → Connect.\nДалі увійдіть у Finman і натисніть Allow. На сторінці є кроки й для Gemini, Cursor, VS Code та Claude Code, а також список підключених застосунків з кнопкою «Відключити».',
      ru: 'Откройте «Connect to AI» (страница «Подключить к ИИ») и скопируйте адрес https://app.finman.money/mcp.\nChatGPT (платные тарифы, в браузере): Plugins → Add → Add custom MCP server, назовите Finman, вставьте адрес, выберите OAuth, Create, затем Connect Finman.\nClaude: Customize → Connectors → Add → Add custom connector, вставьте адрес, Continue → Add → Connect.\nДальше войдите в Finman и нажмите Allow. На странице есть шаги и для Gemini, Cursor, VS Code и Claude Code, а также список подключённых приложений с кнопкой «Отключить».'
    },
    action: { page: 'connect-ai', label: { en: 'Open Connect to AI', uk: 'Відкрити «Підключити до ШІ»', ru: 'Открыть «Подключить к ИИ»' } }
  },
  {
    id: 'api-tokens',
    pages: ['api-tokens', 'connect-ai'],
    keys: {
      en: ['api token', 'api', 'personal access token', 'rest api', 'token', 'developer', 'script', 'automation', 'bearer', 'integration'],
      uk: ['api-токен', 'api токен', 'токен', 'rest api', 'розробник', 'скрипт', 'автоматизація', 'bearer', 'інтеграція', 'апі'],
      ru: ['api-токен', 'api токен', 'токен', 'rest api', 'разработчик', 'скрипт', 'автоматизация', 'bearer', 'интеграция', 'апи']
    },
    q: {
      en: 'How do I create an API token?',
      uk: 'Як створити API-токен?',
      ru: 'Как создать API-токен?'
    },
    a: {
      en: 'Open API tokens, enter a token name and press “Create token”. Copy it at once: it is shown only once. Send it in the header Authorization: Bearer followed by the token. “Revoke” cuts access right away. With end-to-end encryption on, the REST API cannot read your data; connect AI apps through Connect to AI with sign-in instead.',
      uk: 'Відкрийте «API tokens», вкажіть назву токена й натисніть «Створити токен». Скопіюйте його одразу: більше він не показуватиметься. Передавайте його в заголовку Authorization: Bearer і токен після пробілу. «Відкликати» одразу закриває доступ. Коли увімкнено наскрізне шифрування, REST API не може прочитати ваші дані; ШІ-застосунки підключайте через «Connect to AI» із входом.',
      ru: 'Откройте «API tokens», укажите название токена и нажмите «Создать токен». Скопируйте его сразу: больше он не будет показан. Передавайте его в заголовке Authorization: Bearer и токен через пробел. «Отозвать» сразу закрывает доступ. Когда включено сквозное шифрование, REST API не может прочитать ваши данные; ИИ-приложения подключайте через «Connect to AI» со входом.'
    },
    action: { page: 'api-tokens', label: { en: 'Open API tokens', uk: 'Відкрити API-токени', ru: 'Открыть API-токены' } }
  },
  {
    id: 'encryption',
    pages: ['settings'],
    keys: {
      en: ['encryption', 'is my data safe', 'who can see my data', 'privacy', 'security', 'encrypted', 'data protection', 'can staff see', 'secure', 'end-to-end'],
      uk: ['шифрування', 'чи безпечно', 'хто бачить мої дані', 'приватність', 'безпека', 'зашифровано', 'захист даних', 'конфіденційність', 'чи бачать співробітники', 'безпечно'],
      ru: ['шифрование', 'безопасно ли', 'кто видит мои данные', 'приватность', 'безопасность', 'зашифровано', 'защита данных', 'конфиденциальность', 'видят ли сотрудники', 'безопастность']
    },
    q: {
      en: 'Who can see my data? Is it encrypted?',
      uk: 'Хто бачить мої дані? Вони зашифровані?',
      ru: 'Кто видит мои данные? Они зашифрованы?'
    },
    a: {
      en: 'Your data is end-to-end encrypted: it is encrypted on this device before it reaches our server, and only you hold the key. Finman staff cannot read it. Data leaves the encryption only when you allow it: a PDF or photo statement you give to Finman AI, a client link to an invoice, or an AI app you connect. Settings, card “Encryption”, shows this, with “New recovery key” and “Lock on this device”.',
      uk: 'Ваші дані під наскрізним шифруванням: вони шифруються на цьому пристрої ще до нашого сервера, і ключ є лише у вас. Співробітники Finman їх не прочитають. Дані виходять з-під шифрування лише з вашого дозволу: PDF чи фото виписки, яку ви даєте Finman AI, посилання для клієнта на рахунок або ШІ-застосунок, який ви підключили. У «Settings», картка «Шифрування», це видно, там є «Новий ключ відновлення» і «Закрити на цьому пристрої».',
      ru: 'Ваши данные под сквозным шифрованием: они шифруются на этом устройстве ещё до нашего сервера, и ключ есть только у вас. Сотрудники Finman их не прочитают. Данные выходят из-под шифрования только с вашего разрешения: PDF или фото выписки, которую вы даёте Finman AI, ссылка для клиента на счёт или ИИ-приложение, которое вы подключили. В «Settings», карточка «Шифрование», это видно, там есть «Новый ключ восстановления» и «Закрыть на этом устройстве».'
    },
    action: { page: 'settings', anchor: '#vault-card', label: { en: 'Open Settings', uk: 'Відкрити налаштування', ru: 'Открыть настройки' } }
  },
  {
    id: 'recovery-key',
    pages: ['settings', 'dashboard'],
    keys: {
      en: ['forgot password', 'recovery key', 'lost password', 'reset password', 'fm1', 'cannot unlock', 'unlock data', 'vault password', 'new device', 'restore access', 'passkey'],
      uk: ['забув пароль', 'ключ відновлення', 'втратив пароль', 'скинути пароль', 'fm1', 'не можу відкрити', 'пароль сейфа', 'новий пристрій', 'відновити доступ', 'забыл пароль'],
      ru: ['забыл пароль', 'ключ восстановления', 'потерял пароль', 'сбросить пароль', 'fm1', 'не могу открыть', 'пароль сейфа', 'новое устройство', 'восстановить доступ', 'забыл пароль сейфа']
    },
    q: {
      en: 'I forgot my password. How do I get my data back?',
      uk: 'Я забув пароль. Як повернути доступ до даних?',
      ru: 'Я забыл пароль. Как вернуть доступ к данным?'
    },
    a: {
      en: 'Your data opens with your password, or with a vault password or passkey if you sign in with Google or Apple. On the “Unlock your data” screen press “Use recovery key instead” and paste the key (it looks like FM1-XXXX-…); with Google or Apple you then set a new vault password. Finman never sees your password or key, so without them it cannot open your data. Settings → “Encryption” → “New recovery key” makes a new key (the old one stops working). Signed in with Google or Apple? Press “Protect my data” in “First steps” on Home so your data opens on other devices too.',
      uk: 'Дані відкриваються вашим паролем, а якщо ви входите через Google чи Apple, то паролем сейфа або ключем доступу. На екрані «Відкрийте свої дані» натисніть «Відкрити ключем відновлення» і вставте ключ (вигляд FM1-XXXX-…); з Google чи Apple далі задасте новий пароль сейфа. Finman не бачить ні пароля, ні ключа, тож без них відкрити дані не зможе. «Settings» → «Шифрування» → «Новий ключ відновлення» створює новий ключ (старий перестає діяти). Входите через Google чи Apple? Натисніть «Protect my data» у «First steps» на головній, щоб дані відкривалися й на інших пристроях.',
      ru: 'Данные открываются вашим паролем, а если вы входите через Google или Apple, то паролем сейфа или ключом доступа. На экране «Откройте свои данные» нажмите «Открыть ключом восстановления» и вставьте ключ (вид FM1-XXXX-…); с Google или Apple дальше зададите новый пароль сейфа. Finman не видит ни пароля, ни ключа, поэтому без них открыть данные не сможет. «Settings» → «Шифрование» → «Новый ключ восстановления» создаёт новый ключ (старый перестаёт действовать). Входите через Google или Apple? Нажмите «Protect my data» в «First steps» на главной, чтобы данные открывались и на других устройствах.'
    },
    action: { page: 'settings', anchor: '#vault-card', label: { en: 'Open Settings', uk: 'Відкрити налаштування', ru: 'Открыть настройки' } }
  },
  {
    id: 'billing',
    pages: ['billing', 'settings'],
    keys: {
      en: ['billing', 'plan', 'pricing', 'price', 'upgrade', 'pro plan', 'family plan', 'how much', 'cost', 'free plan', 'pay for finman'],
      uk: ['тариф', 'ціна', 'скільки коштує', 'оплата', 'підписка finman', 'pro', 'сімейний тариф', 'безкоштовно', 'оновити тариф', 'платний'],
      ru: ['тариф', 'цена', 'сколько стоит', 'оплата', 'подписка finman', 'pro', 'семейный тариф', 'бесплатно', 'перейти на pro', 'платный']
    },
    q: {
      en: 'What plans are there and how do I pay?',
      uk: 'Які є тарифи і як оплатити?',
      ru: 'Какие есть тарифы и как оплатить?'
    },
    a: {
      en: 'Open Billing (or Settings → “Plan and billing”). It shows Free, Pro (9 USD a month) and Family (19 USD a month) with what each includes; yours is marked “Current plan”. “Upgrade to …” opens the Stripe checkout. If online payment is off, the page says so and nothing is charged. Connecting Finman to AI apps works on any plan.',
      uk: 'Відкрийте «Billing» (або «Settings» → «Plan and billing»), сторінка «Тарифи та підписка». Там Free, Pro (9 USD на місяць) і Family (19 USD на місяць) з тим, що входить у кожен; ваш позначено «Поточний план». «Перейти на …» відкриває оплату через Stripe. Якщо онлайн-оплата вимкнена, сторінка про це пише, і гроші не списуються. Підключення Finman до ШІ-застосунків працює на будь-якому тарифі.',
      ru: 'Откройте «Billing» (или «Settings» → «Plan and billing»), страница «Тарифы и подписка». Там Free, Pro (9 USD в месяц) и Family (19 USD в месяц) с тем, что входит в каждый; ваш отмечен «Текущий план». «Перейти на …» открывает оплату через Stripe. Если онлайн-оплата выключена, страница об этом пишет, и деньги не списываются. Подключение Finman к ИИ-приложениям работает на любом тарифе.'
    },
    action: { page: 'billing', label: { en: 'Open Billing', uk: 'Відкрити тарифи', ru: 'Открыть тарифы' } }
  },
  {
    id: 'dark-theme',
    pages: [],
    keys: {
      en: ['dark theme', 'dark mode', 'night mode', 'light theme', 'theme', 'black background', 'change colors', 'auto theme', 'darkmode'],
      uk: ['темна тема', 'темний режим', 'нічний режим', 'світла тема', 'тема', 'чорний фон', 'змінити кольори', 'тема оформлення', 'темна'],
      ru: ['темная тема', 'тёмная тема', 'темный режим', 'ночной режим', 'светлая тема', 'тема', 'черный фон', 'сменить цвета', 'тема оформления']
    },
    q: {
      en: 'How do I switch to the dark theme?',
      uk: 'Як увімкнути темну тему?',
      ru: 'Как включить тёмную тему?'
    },
    a: {
      en: 'Press the moon / sun button at the top of the screen. Each press moves Auto (follows your device) → Light → Dark. Finman remembers the choice on this device.',
      uk: 'Натисніть кнопку з місяцем / сонцем угорі екрана. Кожне натискання перемикає «Auto» (як на пристрої) → світла → темна. Finman запам’ятовує вибір на цьому пристрої.',
      ru: 'Нажмите кнопку с луной / солнцем вверху экрана. Каждое нажатие переключает «Auto» (как на устройстве) → светлая → тёмная. Finman запоминает выбор на этом устройстве.'
    },
    action: null
  },
  {
    id: 'language',
    pages: [],
    keys: {
      en: ['language', 'change language', 'ukrainian', 'russian', 'english', 'translate', 'interface language', 'switch language'],
      uk: ['мова', 'змінити мову', 'українська', 'українською', 'російська', 'англійська', 'переклад', 'мова інтерфейсу', 'язык'],
      ru: ['язык', 'сменить язык', 'русский', 'на русском', 'украинский', 'английский', 'перевод интерфейса', 'язык интерфейса', 'поменять язык']
    },
    q: {
      en: 'How do I change the interface language?',
      uk: 'Як змінити мову інтерфейсу?',
      ru: 'Как сменить язык интерфейса?'
    },
    a: {
      en: 'Finman has no language switch on screen yet: the interface opens in English, and only part of the screens is translated into Ukrainian and Russian. These help answers exist in English, Ukrainian and Russian.',
      uk: 'Перемикача мови на екрані у Finman поки немає: інтерфейс відкривається англійською, українською й російською перекладено лише частину екранів. Ці відповіді довідки є англійською, українською й російською.',
      ru: 'Переключателя языка на экране в Finman пока нет: интерфейс открывается на английском, на украинский и русский переведена только часть экранов. Эти ответы справки есть на английском, украинском и русском.'
    },
    action: null
  },
  {
    id: 'feedback',
    pages: ['settings'],
    keys: {
      en: ['feedback', 'report a bug', 'bug', 'suggest idea', 'feature request', 'contact support', 'complain', 'rate finman', 'support', 'write to developers'],
      uk: ['відгук', 'помилка', 'баг', 'запропонувати ідею', 'побажання', 'підтримка', 'написати розробникам', 'скарга', 'оцінити finman', 'зв’язатися', 'отзыв'],
      ru: ['отзыв', 'ошибка', 'баг', 'предложить идею', 'пожелание', 'поддержка', 'написать разработчикам', 'жалоба', 'оценить finman', 'связаться', 'техподдержка']
    },
    q: {
      en: 'How do I send feedback or report a problem?',
      uk: 'Як надіслати відгук чи повідомити про помилку?',
      ru: 'Как отправить отзыв или сообщить об ошибке?'
    },
    a: {
      en: 'Press “Feedback” at the top of the screen or in the menu, or open Settings, card “Feedback”: “Rate Finman” or “Suggest an idea”. The people who build Finman read every message.',
      uk: 'Натисніть «Відгук» угорі екрана чи в меню або відкрийте «Settings», картка «Відгук»: «Оцінити Finman» чи «Запропонувати ідею». Люди, які роблять Finman, читають кожне повідомлення.',
      ru: 'Нажмите «Отзыв» вверху экрана или в меню либо откройте «Settings», карточка «Отзыв»: «Оценить Finman» или «Предложить идею». Люди, которые делают Finman, читают каждое сообщение.'
    },
    action: { page: 'feedback', label: { en: 'Leave feedback', uk: 'Залишити відгук', ru: 'Оставить отзыв' } }
  },
  {
    id: 'reports-analytics',
    pages: ['money-map', 'analytics', 'reports', 'forecast', 'networth', 'dashboard'],
    keys: {
      en: ['reports', 'analytics', 'money map', 'where did my money go', 'spending by category', 'charts', 'forecast', 'net worth', 'statistics', 'tax report', 'pdf report', 'cash flow'],
      uk: ['звіти', 'аналітика', 'карта грошей', 'куди пішли гроші', 'витрати за категоріями', 'графіки', 'прогноз', 'чистий капітал', 'статистика', 'податковий звіт', 'звіт pdf'],
      ru: ['отчеты', 'отчёты', 'аналитика', 'карта денег', 'куда ушли деньги', 'расходы по категориям', 'графики', 'прогноз', 'статистика', 'налоговый отчет', 'отчет pdf']
    },
    q: {
      en: 'Where do I see reports, analytics and a forecast?',
      uk: 'Де подивитися звіти, аналітику й прогноз?',
      ru: 'Где посмотреть отчёты, аналитику и прогноз?'
    },
    a: {
      en: 'Money map shows what came in and where it went by category for this month, last month, 3 months or this year; mark business accounts there to see profit apart. Analytics compares this month with last month. Reports builds monthly, yearly, category, net worth, budget, investment and tax reports for a period, with PDF. Forecast projects your balance for 7, 30 or 90 days and flags unusual charges.',
      uk: '«Money map» показує, що надійшло і куди пішло за категоріями за цей місяць, минулий, 3 місяці чи рік; там можна позначити рахунки бізнесу, щоб бачити прибуток окремо. «Analytics» (Аналітика) порівнює цей місяць з минулим. «Reports» (Звіти) формує місячний, річний, за категоріями, чистий капітал, бюджети, інвестиції й податковий звіт за період, з PDF. «Forecast» (Прогноз) показує баланс на 7, 30 чи 90 днів і позначає незвичні списання.',
      ru: '«Money map» показывает, что пришло и куда ушло по категориям за этот месяц, прошлый, 3 месяца или год; там можно отметить счета бизнеса, чтобы видеть прибыль отдельно. «Analytics» (Аналитика) сравнивает этот месяц с прошлым. «Reports» (Отчёты) формирует месячный, годовой, по категориям, Net Worth, бюджеты, инвестиции и налоговый отчёт за период, с PDF. «Forecast» (Прогнозирование) показывает баланс на 7, 30 или 90 дней и отмечает необычные списания.'
    },
    action: { page: 'money-map', label: { en: 'Open Money map', uk: 'Відкрити карту грошей', ru: 'Открыть карту денег' } }
  },
  {
    id: 'weekly-review',
    pages: ['week', 'dashboard', 'settings'],
    keys: {
      en: ['weekly review', 'week', 'last week', 'weekly summary', 'weekly email', 'monthly summary', 'how was my week', 'spent this week', 'monday email', 'recap'],
      uk: ['тижневий огляд', 'тиждень', 'минулий тиждень', 'підсумок тижня', 'лист щотижня', 'підсумок місяця', 'як пройшов тиждень', 'витратив за тиждень', 'лист у понеділок', 'огляд'],
      ru: ['недельный обзор', 'неделя', 'прошлая неделя', 'итоги недели', 'письмо каждую неделю', 'итоги месяца', 'как прошла неделя', 'потратил за неделю', 'письмо в понедельник', 'обзор']
    },
    q: {
      en: 'What is the weekly review?',
      uk: 'Що таке тижневий огляд?',
      ru: 'Что такое недельный обзор?'
    },
    a: {
      en: 'Weekly review shows “Last week” or “Last month”: spent, came in, kept, savings rate, where the money went compared with the period before, the biggest payments, budgets, goals and AI CFO tips. A weekly email comes on Mondays; turn it on or off in Settings, card “Emails” (encrypted accounts get a reminder without amounts).',
      uk: '«Weekly review» показує «Last week» чи «Last month»: скільки витрачено, скільки надійшло, скільки залишилося, норму заощаджень, куди пішли гроші порівняно з попереднім періодом, найбільші платежі, бюджети, цілі й поради AI CFO. Щопонеділка приходить лист; вмикається й вимикається в «Settings», картка «Emails» (зашифровані акаунти отримують нагадування без сум).',
      ru: '«Weekly review» показывает «Last week» или «Last month»: сколько потрачено, сколько пришло, сколько осталось, норму сбережений, куда ушли деньги по сравнению с прошлым периодом, самые крупные платежи, бюджеты, цели и советы AI CFO. По понедельникам приходит письмо; включается и выключается в «Settings», карточка «Emails» (зашифрованные аккаунты получают напоминание без сумм).'
    },
    action: { page: 'week', label: { en: 'Open Weekly review', uk: 'Відкрити тижневий огляд', ru: 'Открыть недельный обзор' } }
  },
  {
    id: 'install-app',
    pages: [],
    keys: {
      en: ['install app', 'phone app', 'mobile app', 'add to home screen', 'iphone', 'android', 'pwa', 'download app', 'app store', 'google play', 'offline'],
      uk: ['встановити застосунок', 'додаток', 'застосунок на телефон', 'на головний екран', 'iphone', 'android', 'айфон', 'завантажити додаток', 'app store', 'google play', 'офлайн'],
      ru: ['установить приложение', 'приложение на телефон', 'мобильное приложение', 'на главный экран', 'iphone', 'android', 'айфон', 'скачать приложение', 'app store', 'google play', 'офлайн']
    },
    q: {
      en: 'How do I install Finman on my phone?',
      uk: 'Як встановити Finman на телефон?',
      ru: 'Как установить Finman на телефон?'
    },
    a: {
      en: 'Open app.finman.money in your phone browser and add it to the home screen: on iPhone in Safari, Share → “Add to Home Screen”; on Android in Chrome, the ⋮ menu → “Install app” or “Add to Home screen”. Finman then opens full screen like an app. Transactions you add without internet stay on the phone and are sent when you are back online.',
      uk: 'Відкрийте app.finman.money у браузері телефона й додайте на головний екран: на iPhone у Safari «Поділитися» → «На початковий екран»; на Android у Chrome меню ⋮ → «Установити застосунок» або «Додати на головний екран». Далі Finman відкривається на весь екран, як застосунок. Транзакції, додані без інтернету, лишаються на телефоні й надсилаються, щойно з’явиться мережа.',
      ru: 'Откройте app.finman.money в браузере телефона и добавьте на главный экран: на iPhone в Safari «Поделиться» → «На экран «Домой»»; на Android в Chrome меню ⋮ → «Установить приложение» или «Добавить на главный экран». Дальше Finman открывается на весь экран, как приложение. Транзакции, добавленные без интернета, остаются на телефоне и отправляются, когда появится сеть.'
    },
    action: null
  },
  {
    id: 'what-can-you-do',
    pages: ['dashboard'],
    keys: {
      en: ['what can you do', 'help', 'how to use', 'how does this work', 'what is finman', 'assistant', 'who are you', 'guide', 'tutorial', 'getting started'],
      uk: ['що ти вмієш', 'допомога', 'як користуватися', 'як це працює', 'що таке finman', 'помічник', 'хто ти', 'інструкція', 'з чого почати', 'довідка'],
      ru: ['что ты умеешь', 'помощь', 'как пользоваться', 'как это работает', 'что такое finman', 'помощник', 'кто ты', 'инструкция', 'с чего начать', 'справка']
    },
    q: {
      en: 'What can you do?',
      uk: 'Що ти вмієш?',
      ru: 'Что ты умеешь?'
    },
    a: {
      en: 'I answer questions about using Finman and take you to the right screen. I also count from your data on this device: how much you spent this month, on what most, how much is on your accounts, how much came in. Connect your own AI on Your AI, and I can answer any question about your money.',
      uk: 'Я відповідаю на питання про те, як користуватися Finman, і веду на потрібний екран. Ще рахую за вашими даними на цьому пристрої: скільки ви витратили цього місяця, на що найбільше, скільки на рахунках, який дохід. Підключіть свій ШІ на сторінці «Your AI», і я відповім на будь-яке питання про ваші гроші.',
      ru: 'Я отвечаю на вопросы о том, как пользоваться Finman, и веду на нужный экран. Ещё считаю по вашим данным на этом устройстве: сколько вы потратили в этом месяце, на что больше всего, сколько на счетах, какой доход. Подключите свой ИИ на странице «Your AI», и я отвечу на любой вопрос о ваших деньгах.'
    },
    action: { page: 'my-ai', label: { en: 'Connect your AI', uk: 'Підключити свій ШІ', ru: 'Подключить свой ИИ' } }
  }
];
