# Finman: временные заплатки и долг

Строка на каждую заплатку. Дата прошла — `project-standard check` не проходит. Снял — поставь [x].

- [ ] D1 чтение PDF держится на бесплатном лимите Google (500 чтений в день у основной модели, у запасных меньше) · платить за ключ владелец не поручал · services/statement/agent.js platformModels · снять до 2027-01-31 · задача finman-app-finman-money-finansovyi-menedzher
- [ ] D2 после удаления участника ключ семьи не меняется: сервер перестаёт отдавать ему данные, но старый ключ у него остаётся · для смены нужно, чтобы каждый участник заново зашифровал свою часть · services/familySpace.js removeMember · снять до 2027-02-15 · задача finman-app-finman-money-finansovyi-menedzher
- [ ] D3 старая семья и деление расходов внутри одного аккаунта (routes/family.js, часть routes/split.js) живут рядом с новой семьёй · у людей могут быть старые группы, убирать только с переносом · routes/family.js, public/js/split.js · снять до 2027-02-15 · задача finman-app-finman-money-finansovyi-menedzher
- [ ] D4 80 страниц finman.money пишут, что семейный доступ ещё в разработке · они на замере до 18.01.2027, переписывать нельзя; остальные 97 страниц исправлены 22.12 · репозиторий finman-money-site: index.html, features, faq, blog/family-finance-app и другие; список даёт поиск "in development" · снять до 2027-01-25 · задача finman-app-finman-money-finansovyi-menedzher
- [ ] D5 GitHub Actions не запускаются, тесты гоняются вручную на облачных машинах · ограничение учётки GitHub · .github/workflows/ci.yml · снять до 2027-01-31 · задача finman-app-finman-money-finansovyi-menedzher
- [ ] D6 чат AI CFO с моделью без инструментов видит сводку и 15 последних операций, старые покупки не найдёт; Your AI их находит · первая версия чата · services/userAi, public/js/ai · снять до 2027-02-15 · задача finman-app-finman-money-finansovyi-menedzher
- [ ] D7 CSV и OFX другого банка по-прежнему предлагают первый счёт в списке; для PDF и фото банк уже сверяется · в CSV название банка видно только по раскладке файла · public/js/bank-api.js showImportWizard · снять до 2027-01-31 · задача finman-app-finman-money-finansovyi-menedzher
