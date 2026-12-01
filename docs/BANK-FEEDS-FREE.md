# Finman: подключение банков без загрузки выписок — бесплатные пути (01.12.2026)

Задача владельца 01.12.2026: «Посмотри мб чото такое есть в рамках фришных кредитов, грантов, хауатонов (про предложение Plaid подключить банки к Finman)».
Правило: только бесплатное; платные тарифы не заводим.

## 1. Что уже есть у владельца

- Учётка Plaid на ctmakc@ с 07.10.2026 (заводилась для ленты банка UAFest CRM), тариф Trial. Ключи на станции: `~/.config/plaid/keys.env` (в репо не класть).
- Проверка 01.12.2026 18:20 по Торонто запросами к боевому Plaid (`/institutions/search`, `/link/token/create`, без создания подключений):
  - боевой режим открыт, `link_token` для Canada + US с продуктом Transactions выдаётся;
  - найдены с Transactions: RBC Royal Bank (ins_39), TD Canada Trust (ins_42), Scotiabank (ins_38), BMO (ins_41), CIBC (ins_37), Desjardins (ins_46), National Bank of Canada (ins_48), Tangerine (ins_40);
  - GB/FR/ES/IE/DE/NL отклонены (`INVALID_FIELD`, страны не включены на тарифе).
  - Доказательство: `AI_MEMORY/evidence/finman-bank-feeds-free-1201/plaid-prod-linktoken-probe-1201.txt`.

## 2. Варианты по провайдерам (сверено 01.12.2026)

| Провайдер | Страны | Банки Канады | Что бесплатно и в каких пределах | Источник |
|---|---|---|---|---|
| Plaid Trial | США, Канада | RBC, TD, Scotiabank, BMO, CIBC, Desjardins, National Bank, Tangerine (наш запрос к боевому Plaid) | бесплатно 10 боевых подключений (Items) за всё время, удаление места не освобождает; только команды США/Канады, созданные с 15.04.2026; у владельца уже есть (ctmakc@, 07.10), одно подключение ушло на тест UAFest 09.10 | https://plaid.com/docs/account/billing/ |
| Plaid Pay-as-you-go | США, Канада | те же | без минимума и обязательств, платим за использование (платно, не заводим) | https://plaid.com/docs/account/billing/ |
| Plaid ЕС/UK | ЕС, UK | — | для бизнеса из ЕС/UK или с пользователями там — только Custom (договор) | https://plaid.com/docs/account/billing/ |
| Plaid: ранние ИИ-стартапы | любые, Канада в списке | — | бесплатные кредиты, сниженные минимумы, ответ за 2 рабочих дня; подано 01.12 | https://plaid.com/support-for-early-stage-ai-startups/ |
| Plaid x AWS Activate | для новых клиентов Plaid | — | до $30K: $500 на каждый продукт API и без минимумов на 6 месяцев; подано 01.12 | https://plaid.com/aws-activate/ |
| Fintech Cadence, Fintech Hub | Канада | — | бесплатная программа без доли, в пакете кредиты Plaid, IBM, AWS; подача через F6S (капча с картинками) | https://fintechcadence.com/fintech-hub/ |
| Fintech Sandbox | любые | — | данные партнёров до 6 месяцев, Plaid до $21K; нужны 2 сооснователя и выручка < $3M | https://www.fintechsandbox.org/apply/ |
| Flinks | Канада, США | все крупные | бесплатна только песочница; Connect от $500/мес по годовому договору | https://flinks.com/pricing/ |
| Teller | США | нет | 100 боевых подключений за всё время в режиме разработки | https://teller.io/docs/guides/environments |
| MX | США (Канада не проверена) | не проверено | бесплатный кабинет разработчика, до 100 пользователей в части банков | https://dashboard.mx.com/sign_up |
| Mastercard Open Finance (Finicity) | США | не проверено | бесплатно только тестовые данные | https://developer.mastercard.com/open-finance-us/documentation/onboarding/ |
| Akoya | США | нет | бесплатна только песочница | https://akoya.com/fintechs |
| Wealthica | Канада, инвест-счета | банки не заявлены | бесплатного API нет | https://wealthica.com/developers/ |
| GoCardless Bank Account Data | ЕС, UK | — | регистрация новых закрыта | https://bankaccountdata.gocardless.com/new-signups-disabled |
| Enable Banking | 30 стран Европы | — | бесплатно только для личных счетов самого владельца ключа, для сервиса нужен договор | https://enablebanking.com/terms/ |
| Tink, Yapily, TrueLayer, Salt Edge | ЕС, UK | — | бесплатны только песочницы, цены по договору | https://tink.com/faq/ , https://docs.yapily.com/getting-started/get-started |
| monobank, личный токен | Украина | — | токен пользователь берёт сам; данные клиентов на наш сервер — только по договору провайдера (нужны ФОП/ТОВ). В Finman уже есть | https://api.monobank.ua/docs/ , https://api.monobank.ua/docs/corporate.html |
| ПриватБанк Автоклиент | Украина, бизнес-счета | — | «Сервіс безкоштовний для клієнтів банку», токен в Приват24 для бизнеса | https://privatbank.ua/business/intehratsiya |
| Открытый банкинг Канады | Канада | — | закон принят в 2026, проект правил 27.06.2026: плату с пользователя брать запрещено, аккредитация $2 500 + от $10 000 в год; рабочего API пока нет | https://gazette.gc.ca/rp-pr/p1/2026/2026-06-27/html/reg3-eng.html |

Хакатонов и канадских грантов с кредитами на банковские данные на декабрь 2026 – март 2027 не нашли.

## 2а. Рекомендация

Ставим в Finman Plaid (Канада + США) поверх уже действующего Trial владельца: 10 бесплатных подключений хватает на пилот с самим владельцем и первыми пользователями. Кредиты из двух поданных заявок Plaid (ИИ-стартапы и AWS Activate) покрывают рост после 10 подключений. Импорт файлами остаётся для всех остальных банков; monobank и Приват — токен пользователя.

## 3. Как Plaid ложится на шифрование Finman (docs/E2E-ENCRYPTION.md)

Агрегатор отдаёт транзакции только серверу: `access_token` и `secret` нельзя держать в браузере. Значит, лента банка — новое исключение «по согласию», по образцу чтения PDF выписки (§1, §7 п.6):

1. Пользователь нажимает «Подключить банк» → браузер берёт `link_token` у сервера → Plaid Link в браузере → `public_token` уходит на сервер → сервер меняет его на `access_token`.
2. `access_token` сервер хранит только зашифрованным ключом из сейфа пользователя (обёртка как у MCP-гранта §6.3) или отдаёт браузеру зашифрованным, и браузер присылает его при каждой синхронизации.
3. Синхронизация (`/transactions/sync`) идёт, когда открыт сейф: сервер вызывает Plaid, ответ тут же отдаёт браузеру, ничего из него не пишет на диск и в логи; браузер раскладывает строки в сейф тем же импортом, что и CSV/OFX.
4. На экране согласия честно: «пока подключение активно, строки банка проходят через сервер Finman и Plaid; сервер их не хранит». Отключение — `/item/remove` и стирание обёртки.
5. Фоновая синхронизация без открытого сейфа невозможна без хранения данных на сервере — в первой версии обновление при входе пользователя.

Код для начала: `config/bank-api-config.js` (тип `aggregator`), `services/bankApiService.js`, `routes/bank-api.js`, `public/js/bank-api.js`; импорт в сейф — `services/csvImportService.js` / движок `public/js/vault/engine.js`.
