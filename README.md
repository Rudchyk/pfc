# PFC

Project Foundation Canon — Канон фундаменту проєкту.

## Підготовка середовища

Використовуйте версію Node.js із `.nvmrc` і версію pnpm із поля `packageManager` кореневого `package.json`. Встановлення залежностей відповідно до зафіксованих версій:

```bash
pnpm install --frozen-lockfile
```

Git hooks автоматично ініціалізуються під час встановлення залежностей.

## Форматування

| Команда             | Призначення                                     |
| ------------------- | ----------------------------------------------- |
| `pnpm format`       | Форматування всіх підтримуваних файлів проєкту. |
| `pnpm format:check` | Перевірка форматування без внесення змін.       |

Для форматування використовується Prettier.

## Лінтинг

| Команда         | Призначення                                                       |
| --------------- | ----------------------------------------------------------------- |
| `pnpm lint`     | Перевірка коду на відповідність правилам ESLint.                  |
| `pnpm lint:fix` | Автоматичне виправлення помилок, які підтримують автовиправлення. |

## Git hooks

Husky та lint-staged автоматично перевіряють підготовлені до коміту файли:

- JavaScript та TypeScript — ESLint з автовиправленням, після чого Prettier.
- Інші підтримувані файли — форматування за допомогою Prettier.
- Невиправлені помилки лінтингу блокують створення коміту.
- Обробляються лише staged-файли.

Для ручної ініціалізації або відновлення Git hooks:

```bash
pnpm prepare
```

## Готовність до збірки

```bash
pnpm check
```

Канонічна загальна перевірка перед фінальним комітом задачі, build, відкриттям PR та merge. Послідовно виконує `env:check`, `format:check`, `lint`, `typecheck` та `test` (unit, DB-free регресії пакета БД і component). Не дублює `db:check`: ці тести вже входять до `test:unit`. Будь-яка помилка зупиняє перевірку з ненульовим кодом завершення.

Перевіряється весь проєкт, а не лише staged-файли або окремий застосунок. Команда не виправляє вихідні файли, не потребує локальних секретів, не підключається до БД, не запускає інтеграційні тести, міграції, backup або build. `env:check` перевіряє структуру env-файлів, а не значення змінних чи доступність сервісів. `lint-staged` залишається швидкою перевіркою перед комітом.

Перед фінальним прийманням задачі виконайте `pnpm check` і `pnpm build`; якщо зміни потребують перевірки БД, окремо погодьте інтеграційні тести на явно вибраному тестовому ресурсі. Не додавайте повний gate до staged-хука. Локальна збірка перевіряє компіляцію на поточній ОС, але не є Linux-релізом.

## Інструкції для AI-агентів

Універсальні правила розробки та взаємодії з репозиторієм визначені у файлі [AGENTS.md](AGENTS.md) і пов’язаних документах `docs/agents/`. Плани в `docs/plans/` застосовуються за погодженням власника з урахуванням брифу конкретного проєкту. PFC — референсна реалізація, а не набір обов’язкових продуктових функцій. Загальні правила архітектури: [Architecture and Module Boundaries](docs/agents/architecture.md); вимоги безпеки: [Application Security](docs/agents/security.md); реагування на інциденти: [Production Incident Management](docs/agents/incident-management.md); логування: [Logging and Centralized Log Collection](docs/agents/logging.md).

## Статичний вебсайт (Astro)

Незалежний демонстраційний workspace `apps/astro` (`@pfc/astro`) — мінімальний Astro-фундамент із головною сторінкою, сторінкою «Про фундамент», спільними header/footer/layout, favicon, адаптивною навігацією та 404. Не потребує БД, runtime env чи окремого серверного застосунку.

| Команда                              | Призначення                                                     |
| ------------------------------------ | --------------------------------------------------------------- |
| `pnpm --filter @pfc/astro dev`       | Локальна розробка на http://127.0.0.1:4321.                     |
| `pnpm --filter @pfc/astro build`     | Статична збірка в `apps/astro/dist/`.                           |
| `pnpm --filter @pfc/astro preview`   | Локальний preview вже зібраного сайту на http://127.0.0.1:4321. |
| `pnpm --filter @pfc/astro typecheck` | Перевірка Astro та TypeScript.                                  |

Перед прийманням: `pnpm check` і `pnpm build`. Для незалежної браузерної перевірки вже зібраного Astro-артефакту встановіть Chromium через зафіксований Playwright і виконайте:

```bash
pnpm exec playwright install chromium
pnpm exec playwright test --config=apps/astro/playwright.config.ts
```

Тестовий preview використовує окремий loopback-порт 4322 (має бути вільним); перевірки не потребують БД. `pnpm dev` та `pnpm build` охоплюють також Astro, тоді як `pnpm dev:web` і `pnpm build:web` залишаються Next.js-специфічними.

Структура: `src/pages/` — маршрути, `src/layouts/` — оболонка та метадані, `src/components/` — спільні компоненти, `src/styles/` — CSS, `public/` — статичні assets. Демо завжди noindex, не містить публічного sitemap чи аналітики. Статичний `dist/` можна розмістити на погодженому статичному хостингу без Node.js runtime; preview не є production-сервером.

### Незалежний реліз Astro

З чистої закоміченої робочої копії, з установленим Docker:

```bash
pnpm build:linux --app=astro
```

Команда використовує той самий pinned builder, повну перевірку PFC, але компілює тільки `@pfc/astro`. Публікує окремий незмінний реліз у `releases/astro/<release-id>/` (або погодженому `RELEASES_DIR`):

```text
astro-static.tar.gz
astro-static.tar.gz.sha256
revision.txt
```

Архів містить `release.json` з ідентичністю та `site/` із шістьма явно визначеними файлами демонстраційного сайту: три HTML-сторінки, дві іконки та `robots.txt`. Лише `site/` є document root. Зайві файли, symlinks, невідповідна ідентичність або відсутні очікувані файли блокують пакування; список файлів референсу змінюється явно разом із його контрактом. Немає Node.js entrypoint, `node_modules`, конфігурації середовища чи БД. `build:linux` без параметра й надалі збирає `web`.

Локальний запуск виконується з уже зібраного архіву, незалежно від робочої копії сайту:

```bash
pnpm start:linux --app=astro
# Явний реліз та/або інший вільний loopback-порт:
pnpm start:linux --app=astro --release='<release-id>' --port=4323
```

За замовчуванням вибирається найновіший реліз Astro та порт `4323`. Runner перевіряє SHA-256, ревізію, внутрішню ідентичність і точний склад tar; відхиляє зайві, дубльовані, відсутні файли, links, traversal і неочікуваний формат. Витягує лише дозволені байти в тимчасову директорію, монтує її read-only в окремий непривілейований контейнер Nginx `1.30.9-alpine3.24`, без Node.js, БД або доступу до робочого `dist/`. HTTP document root — `site/`; ідентичність та конфігурація Nginx не публікуються. `--env` для Astro відхиляється. Архів не змінюється, тимчасова директорія видаляється після виходу runner. Зупинка — Ctrl+C.

Для ручної перевірки відкрийте http://127.0.0.1:4323/ та виконайте в іншому терміналі:

```bash
curl -i http://127.0.0.1:4323/
curl -I http://127.0.0.1:4323/about/
curl -I http://127.0.0.1:4323/about
curl -i http://127.0.0.1:4323/missing-page/
curl -I http://127.0.0.1:4323/release.json
curl -I http://127.0.0.1:4323/favicon.svg
curl -i -X POST http://127.0.0.1:4323/
```

Очікування: відповідно 200, 200, 301 з переходом на `/about/`, 404 із власною сторінкою, 404, 200 із SVG MIME type, 405. Усі відповіді містять noindex/no-store headers. Це окремий локальний Nginx-контракт, не production vhost.

### E2E та Lighthouse для Astro-артефакту

Не зупиняючи контейнер, після встановлення зафіксованого Chromium (`pnpm exec playwright install chromium`) виконайте в іншому терміналі:

```bash
pnpm test:linux:e2e --app=astro --release='<release-id>'
pnpm test:linux:lighthouse --app=astro --release='<release-id>'
```

Обидві команди знаходять саме активний статичний контейнер на loopback (порт 4323 або явно заданий `--port`), перевіряють SHA-256 і внутрішню ідентичність архіву, фактичні байти HTML/assets/404, redirect, заголовки та недоступність метаданих до й після сценаріїв. Вони не стартують і не перебудовують сервер, не приймають `--env` і не звертаються до БД. Playwright перевіряє наявні Astro сценарії на Desktop Chrome і Pixel 7; звіти у `tmp/e2e/<run>/`.

Lighthouse перевіряє окремо `/` і `/about/`, mobile та desktop, по три вимірювання (усього 12). Звіти HTML/JSON та медіани у `tmp/lighthouse/<run>/`. Погоджена політика `astroPolicy` у `scripts/lighthouse-policy.mjs` застосовується до медіани кожного route/profile:

| Показник            | PASS     | WARN     | FAIL    |
| ------------------- | -------- | -------- | ------- |
| Performance         | 95–100   | 90–94    | 0–89    |
| Accessibility       | 100      | 95–99    | 0–94    |
| JavaScript transfer | 0 B      | —        | >0 B    |
| Stylesheet transfer | 0 B      | —        | >0 B    |
| Total transfer      | ≤8192 B  | —        | >8192 B |
| LCP                 | ≤1000 мс | >1000 мс | —       |
| TBT                 | ≤100 мс  | >100 мс  | —       |
| CLS                 | ≤0,05    | >0,05    | —       |

1 KiB = 1024 байти. Міряємо мережевий transferSize, а не розпакований розмір; inline CSS враховується в HTML. Відсутність індексації перевіряється в кожному окремому запуску; занижений SEO score через noindex не є помилкою. `FAIL`, відсутні/некоректні звіти чи незавершені вимірювання — ненульовий код завершення; `WARN` — діагностичне попередження. Це лабораторні вимірювання референсу, не універсальні бюджети для Astro. Тільки погоджені зміни політики дозволені за новим baseline. Для Web існуючі команди та політика не змінюються.

Погоджена архітектура повного циклу: [ADR 083](docs/architecture/adr-083-astro-static-delivery.md). Незалежне ядро статичного встановлення, перевірки, активації та відновлення реалізовано в `infra/deploy/static_release.py` і перевіряється на окремій тимчасовій файловій системі (Linux/POSIX):

```bash
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s infra/deploy -p 'test_static_release.py' -v
```

Це поки не серверна CLI-команда. Інтеграція довіреного приймача/оператора, Nginx та реальний деплой потребують наступного приймання. `pnpm deliver --app=astro` навмисно відмовляє до SSH: старий приймач не розпізнає Astro receipt і може заблокувати поточні Web-операції. Не доставляйте архів вручну до готовності статичного серверного контракту. Cloudflare Workers/Pages та CMS/admin залишаються окремими варіантами для реальних продуктів.

Опційний план: [Astro Foundation](docs/plans/astro-foundation.md).

## Вебзастосунок (Next.js)

Вебзастосунок розташований у каталозі `apps/web`.
Для оркестрації задач монорепозиторію використовується Turborepo.

### Запуск та збірка

| Команда            | Призначення                                                                 |
| ------------------ | --------------------------------------------------------------------------- |
| `pnpm dev`         | Запуск усіх застосунків у режимі розробки.                                  |
| `pnpm dev:web`     | Запуск вебзастосунку в режимі розробки.                                     |
| `pnpm build`       | Збірка всіх workspace-пакетів із командою build.                            |
| `pnpm build:web`   | Збірка вебзастосунку та його залежностей.                                   |
| `pnpm start:web`   | Запуск зібраного вебзастосунку.                                             |
| `pnpm build:linux` | Підготовка Linux-артефакту обраного застосунку (web за замовчуванням).      |
| `pnpm start:linux` | Локальний запуск Linux-релізу обраного застосунку через Docker.             |
| `pnpm deliver`     | Доставка перевіреного Linux-релізу через SSH (найновіший за замовчуванням). |

### Налаштування порту

За замовчуванням вебзастосунок запускається на порту `3000`.
Для запуску на іншому порту використовуйте параметр `--port`.

```bash
pnpm dev:web --port=1111
```

Для запуску застосунку з ізольованою базою даних робочої гілки:

```bash
pnpm dev:web:branch --branch=feat/11-todo-crud --port=1111
```

Допустимий діапазон портів — від `1024` до `65535`.

Параметр дозволяє вибрати порт без зміни конфігурації та `.env`-файлів.
Обидві команди запускають Next.js на localhost; для одночасної роботи з окремими checkout використовуйте різні порти.
Налаштування діє лише для поточного запуску.

Адреса застосунку: http://localhost:1111

### Перевірка якості коду

| Команда                 | Призначення                                                     |
| ----------------------- | --------------------------------------------------------------- |
| `pnpm lint:web`         | Перевірка коду вебзастосунку за допомогою ESLint.               |
| `pnpm typecheck`        | Перевірка типів усіх workspace-пакетів із відповідною командою. |
| `pnpm typecheck:web`    | Перевірка типів вебзастосунку.                                  |
| `pnpm format:web`       | Форматування файлів вебзастосунку.                              |
| `pnpm format:check:web` | Перевірка форматування вебзастосунку без внесення змін.         |
| `pnpm env:check`        | Перевірка канонічної структури env-файлів                       |

### Локальна standalone-збірка

```bash
pnpm check
pnpm build:web
pnpm start:web
```

Виконуйте наступну команду лише після успішної попередньої. `start:web` запускає локальний production-сервер; необхідні runtime-змінні передавайте явно через середовище процесу. Кореневий `.env.local` ця команда явно не завантажує.

Готовий артефакт: `apps/web/.next/standalone/`. Збірка копіює `public/` та `.next/static/` до каталогу `apps/web` всередині артефакту. Для розгортання переноситься весь standalone-каталог, а сервер запускається командою `node apps/web/server.js` з його кореня. Збірка повинна відповідати ОС та архітектурі цільового середовища. Порт задається через `PORT`, адреса прив'язки — через `HOSTNAME`.

### Linux-збірка та локальний запуск через Docker

Docker потрібен для створення та локальної перевірки Linux-артефакту на робочому комп'ютері; на сервері Docker не потрібен. Використовується Debian Bookworm (glibc), Node з `.nvmrc` і pnpm з `packageManager`, залежності встановлюються з frozen lockfile. Ціль PFC — Linux/amd64; перевірте відповідність ОС, архітектури та системних бібліотек цільового середовища. Потрібен Docker з Buildx.

З чистого checkout погодженої ревізії (усі потрібні зміни закомічені):

```bash
pnpm build:linux
# Еквівалентний явний вибір застосунку:
pnpm build:linux --app=web
```

Команда виконує локальний `pnpm check`, перевіряє чистоту checkout, передає лише закомічений Git archive до builder, повторює `pnpm check` усередині Docker і компілює лише обраний workspace-застосунок та необхідні залежності через Turbo filter. `pnpm check` залишається загальним для всього монорепозиторію. Після встановлення залежностей перевірка та компіляція не мають доступу до мережі. Локальні env, backup, CMS-дані, попередні релізи та згенеровані файли не входять до контексту збірки. Секрети не передаються під час збірки.

Параметр `--app=<name>` є спільним для `build:linux` і `start:linux`. Підтримувані застосунки та їхні окремі контракти описані в `scripts/release-apps.mjs`. `web` підтримує Node.js standalone build/runtime; `astro` підтримує окрему статичну збірку та локальний Nginx runner (див. розділ Astro). API, Admin, Worker тощо додаються після реалізації їхнього контракту. Невідомий застосунок або непідтримуваний runtime відхиляється до Docker, без fallback до web. Не вважайте всі майбутні застосунки Next.js standalone.

За замовчуванням результат зберігається в кореневому `releases/`. За потреби задайте в кореневому `.env.local` (не в QA чи env застосунку):

```dotenv
RELEASES_DIR=D:/artifacts/pfc/releases
```

Абсолютний шлях або шлях від кореня репозиторію; відсутнє чи порожнє значення означає `releases/`. Якщо сховище всередині репозиторію, воно має залишатися під ігнорованим `releases/`. Зовнішній каталог підтримується, але не передається до Docker як контекст або runtime-конфігурація.

Кожен застосунок має власне сховище `releases/<app>/<timestamp>_<commit>/`. Наприклад, для Web (UTC timestamp і коротка ревізія в назві каталогу):

```text
releases/web/<timestamp>_<commit>/
├── web-standalone.tar.gz
├── web-standalone.tar.gz.sha256
└── revision.txt
```

`releases/` ігнорується Git та перевірками вихідного коду. Кожна успішна збірка створює новий каталог; невдала не публікує реліз і не зачіпає попередні артефакти. Архіви не комітяться. Автоматичного видалення немає; збереження останніх п'яти релізів і віддалене сховище артефактів — окрема узгоджувана політика.

#### Локальний запуск Linux-релізу

З кореня репозиторію (за замовчуванням найновіший опублікований реліз вибраного застосунку, або web без `--app`):

```bash
pnpm start:linux
# Еквівалентний явний вибір застосунку:
pnpm start:linux --app=web
```

Команда використовує той самий `RELEASES_DIR`, перевіряє SHA-256 та ревізію, запускає Linux/amd64 контейнер з Node 24.23.0 і розпаковує архів у тимчасовий каталог контейнера. Вихідний реліз монтується лише для читання. Повторна збірка, встановлення залежностей і підключення робочої копії не потрібні; smoke не потребує доступу до БД. Найновіший реліз визначається за UTC timestamp у назві каталогу, а не за датою зміни файлів. Пошкоджений найновіший реліз блокує запуск — автоматичного переходу до старішого немає. Для явного вибору іншого релізу, навіть якщо поточна Git-ревізія змінилася:

```bash
pnpm start:linux --release="<timestamp>_<commit>"
```

Підставте фактичну назву каталогу релізу замість `<timestamp>_<commit>`. Відкрийте http://127.0.0.1:3017. Зупинка — Ctrl+C; Docker видаляє завершений тимчасовий контейнер, а реліз залишається. Інший локальний порт можна задати через `--port=9999`. Порт 3000 залишається внутрішнім портом контейнера.

Runtime-конфігурація: без `--env` використовуються синтетичні smoke-значення. Для ручних перевірок, QA або staging вкажіть шлях до одного конкретного env-файлу, без фіксованих аліасів:

```bash
pnpm start:linux --app=web --env="runtime-env/web.env.staging" --port=9999
pnpm start:linux --env="D:/configs/pfc/web.env.qa"
```

Відносні шляхи обчислюються від кореня репозиторію; дозволені абсолютні шляхи та будь-які назви файлів. Приватні runtime-файли зберігайте поза репозиторієм або в ігнорованому `runtime-env/`, окремо від артефактів та канонічних dev/QA env-файлів. Файл можна безпечно передати окремо від релізу до захищеного каталогу сервера та використати як `EnvironmentFile` служби (простий формат `KEY=value`; уникайте платформозалежного синтаксису, значення адаптуйте до середовища). Не комітьте і не копіюйте credentials до артефактів.

Файл явно завантажується через dotenv-cli, без підмішування root/app local/QA. Якщо обраний файл відсутній або не є звичайним читабельним файлом, запуск припиняється. Явний файл має містити валідний `DATABASE_URL` для staging/staging-test; відсутній або порожній URL блокує запуск, а не перемикає його на smoke. У поточному reference-застосунку передаються лише перевірений `DATABASE_URL` та дозволені ключі `TEST_ROOT_RUNTIME_VAR`, `TEST_WEB_RUNTIME_VAR`, `NEXT_TEST_WEB_VAR`, `GA4_MEASUREMENT_ID`, `SEO_PUBLIC_ORIGIN` і `SEO_INDEXABLE` (обмеження аналітики та SEO наведено нижче). Непогоджені ключі не передаються. Smoke без `--env` встановлює внутрішній перемикач `SMOKE_MODE=1`; додавати його у runtime-файли не потрібно. Інші runtime-змінні додаються до дозволеного контракту за потреби та після погодження; конфігурація не є авторизацією доступу до БД. Змінні, які Next.js вбудовує під час build (наприклад, `NEXT_PUBLIC_*`), не змінюються через runtime-файл.

Для smoke перевірте `/`, `/demo`, `/demo/envs` (передані значення), `/mark.svg`, `/favicon.ico`, `/apple-touch-icon.png`, CSS/JS з `/_next/static/`, `/demo/404` та демонстрації помилок і завантаження відповідно до їхнього призначення. У smoke модуль TODO вимкнений; головна має відображати відповідне повідомлення без доступу до БД. Для звичайного запуску функціонал однаковий незалежно від середовища; `NODE_ENV` визначає режим фреймворку, а не бізнес-логіку.

Архів зберігає Linux symlinks і права доступу. Не розпаковуйте артефакт на Windows для подальшого перенесення файлів. На сумісному Linux достатньо перевірити checksum, розпакувати архів у новий каталог та запустити `node apps/web/server.js` від непривілейованого користувача з Node >=24.23.0 <25 і погодженим середовищем процесу. На сервер передається той самий перевірений артефакт, без повторної збірки або `pnpm install`.

Фінальні Playwright E2E і Lighthouse перевірки проводьте на запущеному Linux-артефакті в production-режимі з погодженою runtime-конфігурацією та ізольованими тестовими ресурсами. Канонічна команда Lighthouse: `pnpm test:linux:lighthouse` (#18). Канонічна команда Playwright: `pnpm test:linux:e2e` (#19). Локальний dev/start та Lighthouse у dev-режимі залишаються допоміжними для діагностики.

Це не деплой і не CI/CD. Загальний план: [Linux Build Implementation Plan](docs/plans/linux-build.md).

### HTTP health та ідентичність Web-релізу

Внутрішні маршрути (loopback; публічний доступ має закрити reverse proxy у #38):

| Метод і маршрут       | Успіх | Відмова | Призначення                              |
| --------------------- | ----- | ------- | ---------------------------------------- |
| GET /api/health/live  | 200   | —       | HTTP-процес відповідає, незалежно від БД |
| GET /api/health/ready | 200   | 503     | Доступна й перевірена критична БД        |
| GET /api/version      | 200   | 503     | Вбудовані app, revision та release       |

Усі відповіді мають `Cache-Control: no-store`. Readiness використовує окреме read-only підключення з лімітом 750 мс на connect і query, один активний probe на процес, внутрішній TTL 1 с і HTTP deadline 2 с. Помилка БД не є причиною рестарту служби. Smoke без БД повертає 503 на readiness; readiness не замінює перевірку міграцій.

`pnpm build:linux` пакує `apps/web/release.json` всередині standalone-архіву з повним Git SHA та ID директорії релізу. Файл не потребує Git або runtime-конфігурації. Звичайний native build не містить production identity, тому version закономірно повертає 503.

Після запуску погодженого DB-free Linux-релізу локально (`pnpm start:linux`):

```bash
curl -i http://127.0.0.1:3017/api/health/live
curl -i http://127.0.0.1:3017/api/health/ready
curl -i http://127.0.0.1:3017/api/version
```

Очікування: 200, 503, 200 відповідно; `revision` має точно збігатися з `revision.txt`, а `release` — з назвою запущеної директорії релізу. Для перевірки readiness=200 та поведінки при недоступній БД потрібен окремо погоджений ізольований тестовий runtime. Метрики експортуються окремим endpoint (див. наступний розділ).

### HTTP metrics Web (#41)

Внутрішній `GET /api/metrics` експортує Prometheus text format 0.0.4 з `Cache-Control: no-store`. Працює в тому самому Node.js процесі, що й Web; не потребує окремого сервісу, порту, конфігурації або секретів. Використовується `@prometheus-io/client` — наступник `prom-client`; реєстр створюється один раз на процес.

| Метрики                                                                                           | Семантика                                                                                   |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `process_start_time_seconds`                                                                      | Unix timestamp запуску процесу (gauge)                                                      |
| `process_cpu_seconds_total`, `process_cpu_user_seconds_total`, `process_cpu_system_seconds_total` | Накопичений CPU time (counter) від ініціалізації колектора                                  |
| `process_resident_memory_bytes`, `nodejs_heap_size_used_bytes`, `nodejs_heap_size_total_bytes`    | Поточний RSS та Node.js heap (gauge, bytes)                                                 |
| `process_open_fds`, `process_max_fds`                                                             | Відкриті та максимально доступні файлові дескриптори (gauge, Linux)                         |
| `nodejs_eventloop_lag_seconds`, `nodejs_eventloop_lag_p99_seconds`                                | Затримка event loop, p99 за інтервал збору (gauge, seconds)                                 |
| `nodejs_gc_duration_seconds`                                                                      | GC duration histogram, label `kind` від Node.js; samples з'являються після GC               |
| `pfc_web_ready`                                                                                   | 1 — readiness пройдено, 0 — ні; gauge, спільний з health/ready probe                        |
| `pfc_web_request_errors_total`                                                                    | Counter сповіщень Next.js onRequestError; label `kind`: render, route, action, proxy, other |

Останній counter не є лічильником HTTP 5xx або всіх запитів: рахує лише серверні помилки, які перехопив Next.js. Не експортуємо маршрути, параметри URL, заголовки, ідентифікатори, SQL або повідомлення помилок. Дозволений перелік runtime metric families фіксований; цільовий бюджет — не більше 100 samples та 16 KiB на scrape. Не додавайте змінні labels із даних запиту.

Scrape виконує ту саму readiness-перевірку з TTL 1 с та deadline 2 с; паралельні scrape об'єднуються без додаткових DB connections. Недоступність БД означає `pfc_web_ready 0` у валідній HTTP 200 відповіді; лише збій експорту повертає 503 без діагностичних деталей. `up` створює сам Prometheus, застосунок його не експортує. Метрики не замінюють health/version або migration gate.

Локальна перевірка після запуску DB-free Linux smoke (`pnpm start:linux`):

```bash
curl -fsS http://127.0.0.1:3017/api/metrics
curl -fsS http://127.0.0.1:3017/api/metrics | promtool check metrics
```

`promtool` — окремо встановлений інструмент Prometheus, не runtime dependency. Очікування: HTTP 200, readiness 0, counters від 0. Для контрольованої серверної помилки відкрийте на локальному smoke `/demo/error` і повторіть scrape: counter з `kind="render"` має зрости. У нормальному погодженому staging runtime readiness має бути 1. Не запускайте навмисні помилки в production.

На `shared` Prometheus може збирати production з `http://127.0.0.1:7100/api/metrics` (15 с, timeout 5 с); staging — опційно `127.0.0.1:7101`, без алертів на штатно зупинене середовище. Labels `job`, `instance`, `environment` задає центральний Prometheus. Nginx блокує метрики публічно (404); перевіряємо локальний scrape та зовнішній 404 після окремо погодженого deployment. Shared Infrastructure володіє центральним конфігом і загальними правилами; PFC володіє власним scrape-фрагментом і правилами. Інсталяція, оновлення та видалення: [server Prometheus runbook](docs/runbooks/server-prometheus.md).

Моніторинг production-бекапів (#103) має незалежний scope `backup-monitoring`: PFC володіє oneshot/timer, textfile-метриками та alert rules; наявні Shared Prometheus і Node Exporter лише підхоплюють файли. Порядок доставки, перевірки та видалення — у [backup monitoring runbook](docs/runbooks/server-backup-monitoring.md).

### Референс централізованих логів Web (#124)

Окремі `infra/alloy/pfc-web-production.alloy` та `infra/alloy/pfc-web-staging.alloy` описують privacy-safe збір існуючих Nginx access/error logs для Shared Alloy/Loki. Це опційна референсна конфігурація, не встановлення collector або активація середовища. Передумови, контракт даних, ізольовані тести та окремі release gates: [server Alloy runbook](docs/runbooks/server-alloy.md).

### Серверні середовища: systemd service Web

План: [Production Infrastructure Implementation Plan](docs/plans/production.md). Systemd запускає готовий Linux-артефакт, не створює реліз і не встановлює залежності. Це референсний unit для staging та production; автоматизовані доставка, активація, rollback та встановлення інфраструктури — окремі механізми (#54, #66; колишня #55).

Передумови на погодженому Linux/amd64-сервері: сумісні системні бібліотеки, systemd як PID 1, стабільний Node >=24.23.0 <25 за шляхом `/usr/bin/node` (точна версія з `.nvmrc` використовується для розробки та Docker build/smoke; підтримуються новіші minor/patch в межах тієї ж major) та погоджений вільний TCP-порт. Bootstrap створює непривілейованого користувача і групу `pfc-web-staging` або `pfc-web-production` без інтерактивного входу та окремі root-owned каталоги. Обліковий запис застосунку має лише читацький доступ до артефакту, його батьківських каталогів, unit і preflight; не може змінювати `current`, інфраструктуру або env-файл. Не надавайте йому sudo. Операції з БД та production-сервером погоджуються окремо.

| Призначення                                                 | Шлях                                                     |
| ----------------------------------------------------------- | -------------------------------------------------------- |
| Незмінні розпаковані релізи Web                             | `/srv/pfc/<environment>/apps/web/releases/<release-id>/` |
| Активний реліз (symlink, керований deployment-користувачем) | `/srv/pfc/<environment>/apps/web/current`                |
| Майбутнє сховище infra-ревізій (незалежне від релізів)      | `/srv/pfc/<environment>/infra/revisions/<revision-id>/`  |
| Приватна конфігурація (root-owned, mode `0600`)             | `/srv/pfc/<environment>/shared/config/web.env`           |
| Встановлений unit (root-owned, mode `0644`)                 | `/etc/systemd/system/pfc-web-<environment>.service`      |
| Встановлений preflight (root-owned, mode `0644`)            | `/usr/local/libexec/pfc/<environment>/web-preflight.mjs` |

Серверні staging і production мають незалежні release pointers, infra revision, env-файли, бази та service accounts. Використовується той самий Linux-артефакт і `NODE_ENV=production` в обох середовищах. Staging — спрощене середовище без регулярного production backup та відповідних alert rules; перевірки безпечності міграцій і відокремлення БД залишаються чинними. Ні staging, ні production не використовують локальні dev/QA credentials.

Зберігайте unit обраного середовища та preflight з `infra/systemd/` однієї погодженої infra-ревізії. Встановлюйте їх разом через bootstrap, не редагуйте встановлені копії вручну. Для кожного іншого застосунку додається власний unit, runtime-конфігурація та release/entrypoint контракт; не копіюйте Web-specific перевірку PostgreSQL до сервісів без БД. Bootstrap підтримує явні `--environment=staging|production` і `--app=web`; непідтримувані застосунки відхиляються.

#### Перший bootstrap сервера

Покрокова процедура доставки bootstrap, первинного встановлення та перевірки: [Production deployment runbook](docs/runbooks/production-deploy.md).

Погодьте порт із власником shared host (не лише за відсутністю активного listener: перевірте зарезервовані для інших сервісів порти). Приклад read-only інвентаризації: `sudo ss -ltnp`, `sudo systemctl list-sockets --all --no-pager`, `cat /proc/sys/net/ipv4/ip_local_port_range`. Приклади портів: production 7100, staging 7101. На конкретному сервері погодьте allocation окремо.

Доставте перевірену Git-ревізію `infra/` разом із `.nvmrc` (наприклад, через `git archive` та SSH/SCP) у приватний staging-каталог адміністратора. Виконуйте лише перевірений власником код із довіреної ревізії, не запускайте завантажені з неперевірених джерел скрипти через sudo. З кореня доставленої структури спочатку виконайте read-only перевірку:

```bash
sudo bash infra/bootstrap.sh --environment=staging --app=web --port=7101 --check
```

Після приймання результату та явного погодження встановлення:

```bash
sudo bash infra/bootstrap.sh --environment=staging --app=web --port=7101 --apply
```

Для production замініть `--environment=staging --port=7101` на погоджені `--environment=production --port=7100`. Bootstrap перевіряє також порт, зарезервований конфігурацією іншого середовища, навіть якщо його служба зупинена.

Bootstrap створює лише початкові project-owned каталоги, локального runtime-користувача/групу, `web.env` з одним рядком `PORT`, unit та preflight. Він перевіряє Node, зайнятість TCP-порту, права й наявну конфігурацію; не перезаписує наявні файли, не змінює права існуючих каталогів, не створює `current`, не розпаковує реліз, не створює БД, не виконує `daemon-reload`, `enable` або `start`. Повторний запуск до першої активації можливий за ідентичної конфігурації; існуючий `current` або drift — відмова, а не мовчазне виправлення. У разі часткової помилки перевірте стан та повторіть з тією ж ревізією після погодження; installer не видаляє вже створені ресурси. Подальші app та infra оновлення належать #54 і #55.

Після окремого погодження конфігурації, доповніть створений `web.env` на сервері (не передавайте credentials через CLI або Git). Зберігайте один простий `PORT=<ціле число>` без повторів та погоджені runtime-ключі. Нижче синтетичний приклад, не готові credentials:

```dotenv
PORT=7101
DATABASE_URL=postgresql://<staging-runtime-role>:<encoded-password>@127.0.0.1:5432/pfc_staging
```

Для production використовуйте окрему роль, `pfc_prod` та погоджений production-порт. Unit встановлює `NODE_ENV=production` та `HOSTNAME=127.0.0.1`; preflight відхиляє перевизначення цих значень, відсутній/неправильний порт, `SMOKE_MODE` та URL іншої БД, зокрема production у staging і навпаки. Він не підключається до PostgreSQL та не виводить значення env. systemd завантажує приватний файл перед стартом непривілейованого процесу. Перевірка URL не створює і не мігрує БД. Сервіс перезапускається після збою з паузою 5 секунд і обмеженням частоти; ручний stop залишається зупинкою. Вивід — journal. Реліз доступний лише для читання; якщо функціонал потребує runtime-cache або uploads, погодьте конкретний зовнішній writable path та перевірте його під hardening, не відкривайте запис до всього релізу.

#### Активація та перевірка служби

Доставка та активація розділені: `pnpm deliver` перевіряє та передає вибраний Linux-реліз через SSH; окремо встановлений root-owned `infra/deploy/release.py` приймає його через stdin, перевіряє SHA-256 та identity, безпечно розпаковує і зберігає immutable release. Операції `activate`, `status`, `rollback` і `recover` використовують явні environment/app/host, блокування та HTTP-перевірки. Активація не створює БД, не мігрує її, не змінює unit-файли і не вмикає автозапуск. Потрібні окремо погоджені runtime-конфігурація та сумісність схеми.

```bash
pnpm deliver
pnpm deliver --app=web --host=shared --release="<exact-release-id>"
```

Доставка не завантажує `.env.local` і не потребує runtime credentials. Типове сховище — `releases/`; для зовнішнього сховища передайте `RELEASES_DIR` явно через середовище процесу. Для автоматизації з чистим JSON stdout використовуйте `pnpm --silent deliver` з тими самими параметрами. За замовчуванням — застосунок `web`, host із `delivery.config.json` (для PFC — `shared`) і найновіший опублікований реліз за UTC timestamp. Усі три параметри можна перевизначити; для CD явно фіксуйте release, app і host. Неоднозначний або пошкоджений найновіший реліз блокує доставку без fallback. Середовище визначається лише серверним installer.

Host може бути SSH-аліасом, DNS-іменем, IPv4 або IPv6. Необов'язкові `--user` та `--port` перевизначають SSH-конфігурацію; при зміні host не успадковуються user/port іншого сервера з конфігурації проєкту. Наприклад:

```bash
pnpm deliver --host=192.0.2.10 --user=deploy --port=2222
pnpm deliver:db --host=shared
```

Команди доставки релізів та інфраструктури використовують спільний SSH-транспорт і публікують перевірений архів та квитанцію доставки. Інфраструктура доставляється з погодженої Git-ревізії (HEAD за замовчуванням), незалежно від релізу застосунку та DB toolkit:

```bash
pnpm deliver:infra
pnpm deliver:infra --host=shared --revision='<full-Git-SHA>'
```

Одноразовий trusted bootstrap і подальші `sudo pfc-infra install`, `status`, `rollback`, `recover` описані в [server infrastructure runbook](docs/runbooks/server-infrastructure.md). Явний SHA-256 з Work підтверджує привілейовані байти. Ревізії staging, production, Nginx, backup, Prometheus та спільних операторських інструментів незалежні; доставка не інсталює конфігурацію, не мігрує БД та не перезапускає застосунок.

Web reverse proxy (поточний reference: production `https://pfc.viking-r.pp.ua` → `127.0.0.1:7100`; staging `https://pfc-staging.viking-r.pp.ua` → `127.0.0.1:7101`) належить окремому scope `nginx`. Головний домен пісочниці не належить PFC. Staging можна зупинити, його піддомен тоді повертає 503 без впливу на production. Потрібні Cloudflare Proxy, Full (strict), приватний origin key і сертифікат на Shared. Встановлення та rollback конфігу не перезапускають застосунок і не перезавантажують Nginx автоматично. Див. [Nginx runbook](docs/runbooks/server-nginx.md).

Контент доставляється незалежно від Git, застосунку та DB toolkit, через той самий SSH-транспорт:

```bash
pnpm deliver:content --package=todo-example
```

Доставлений пакет залишається у приватному каталозі SSH-користувача до явного видалення. Серверний імпорт перевіряє SHA-256 та використовує тимчасову приватну копію. Якщо доставлено різні версії одного пакета, вкажіть `--sha256` потрібної версії. Видалення доставлених файлів: `sudo pfc-db-content --package=todo-example --remove-delivery` (з підтвердженням; без видалення записів із БД).

Серверні операторські команди після одноразової інсталяції (див. [server database runbook](docs/runbooks/server-database.md)):

```bash
sudo pfc-db-create --db=pfc_staging
sudo pfc-db-migrate --db=pfc_staging
sudo pfc-db-seed --db=pfc_staging --set=todo-categories
sudo pfc-db-content --db=pfc_staging --package=todo-example
sudo pfc-staging-deploy
```

Додайте `--check` для перевірки; `sudo pfc-db-seed --list` показує доступні сіди. Вибір точного артефакту підтримує `--release`. Деплой використовує DB toolkit тієї самої ревізії, не імпортує дані та не вмикає автозапуск. Видалення дозволене лише для порожньої початкової staging БД через `sudo pfc-db-drop --db=pfc_staging` з інтерактивним підтвердженням. Production налаштовується окремо; його БД не можна видалити цією командою.

#### Резервні копії PostgreSQL

Окремий інфраструктурний scope `backup`: ручні копії обох середовищ, автоматичний production backup о 03:15 Europe/Kyiv, retention 14 днів, незалежно від migration backups. Див. [server backup runbook](docs/runbooks/server-backup.md). Локальний backup не захищає від втрати хоста; encrypted offsite backup (#97) залишається окремою задачею. Production backup metrics та алерти належать незалежному scope `backup-monitoring` (#103).

```bash
sudo pfc-db-backup --db=pfc_staging
sudo pfc-db-backup --db=pfc_prod
sudo pfc-db-backup --db=pfc_prod --list
```

Покрокові команди, вимоги до сервера, старт/stop/restart, перевірка фактичного PID, loopback, journal та відновлення описані в [deployment runbook](docs/runbooks/production-deploy.md#6-install-the-trusted-release-tool-54). Спочатку перевіряйте staging, потім окремо погоджуйте promotion того самого артефакту в production.

### Середовища застосунку та локальна staging БД

Один артефакт використовується для staging і production. Кожне середовище має незалежний env-файл з однаковими назвами змінних. Не потрібні `APP_ENV` або окремі назви URL для кожного середовища.

| Середовище  | Файл (приклад)                   | `DATABASE_URL`     |
| ----------- | -------------------------------- | ------------------ |
| Development | `.env.local`                     | `pfc`              |
| Integration | `.env.qa.local`                  | `pfc_test`         |
| Smoke       | Без `--env`                      | Без БД             |
| Staging     | `runtime-env/web.env.staging`    | `pfc_staging`      |
| Staging E2E | `runtime-env/web.env.e2e`        | `pfc_staging_test` |
| Production  | Приватний файл служби на сервері | `pfc_prod`         |

DB CLI обирає один кореневий env-файл за явно названою БД:

| Цільова БД                                          | Файл за замовчуванням |
| --------------------------------------------------- | --------------------- |
| `pfc`, `pfc_dev_<suffix>`, `pfc_staging`            | `.env.local`          |
| `pfc_test`, `pfc_test_<suffix>`, `pfc_staging_test` | `.env.qa.local`       |

Назва з `--db` визначає фактичну БД; URL вибраного файлу має містити її точну назву або дозволену базову назву відповідної групи (`pfc` / `pfc_test`). Файли не змішуються. `--env=<path>` необов'язковий для DB CLI й потрібен лише для явного вибору інших credentials або backup storage. Створення БД використовує той самий профіль для службового підключення до `postgres`; власник ролі повинен мати необхідні права, зокрема CREATEDB для створення. Для runtime staging і staging-test використовуйте окремі приватні файли поза репозиторієм або в ігнорованому `runtime-env/`:

`runtime-env/web.env.staging`:

```dotenv
DATABASE_URL=postgresql://<local-role>:<encoded-password>@127.0.0.1:5432/pfc_staging
```

`runtime-env/web.env.e2e`:

```dotenv
DATABASE_URL=postgresql://<qa-role>:<encoded-password>@127.0.0.1:5432/pfc_staging_test
```

Runtime-профілі точні, лише localhost, без fallback до development. Ролі мають мати права на конкретні погоджені операції. Після окремого погодження реальних операцій виконайте послідовно, зупиняючись при першій помилці:

```bash
pnpm db:create --db=pfc_staging
pnpm db:status --db=pfc_staging
pnpm db:migrate --db=pfc_staging --confirm=pfc_staging
pnpm db:status --db=pfc_staging

pnpm db:create --db=pfc_staging_test
pnpm db:migrate --db=pfc_staging_test --confirm=pfc_staging_test
pnpm db:status --db=pfc_staging_test

pnpm db:seed:plan --db=pfc_staging --set=todo-categories
pnpm db:seed:apply --db=pfc_staging --set=todo-categories --confirm=pfc_staging
pnpm db:content:validate --package=packages/db/content/todo-example
pnpm db:content:plan --db=pfc_staging --package=packages/db/content/todo-example
pnpm db:content:apply --db=pfc_staging --package=packages/db/content/todo-example --confirm=pfc_staging
```

Перший запуск міграцій постійної staging без backup дозволено лише після перевірки, що ledger відсутній і каталоги PostgreSQL підтверджують порожню БД. Якщо перевірка не підтверджує початковий стан або є хоча б одна застосована міграція, потрібен перевірений migration backup: `pnpm db:backup --db=pfc_staging --for-migration --confirm=pfc_staging`. Зупиніть всі інші процеси запису до міграції. Якщо перевірка початкового стану змінюється перед застосуванням, runner відмовляє без записів. Тестову БД не клонують і не наповнюють вручну; створюють порожньою та мігрують окремо. CLI відхиляє міжсередовищне staging restore та seed/content writes у staging-test. Для інтеграційних тестів після окремого GO використовуйте `pnpm test:integration --db=pfc_staging_test`.

Той самий файл можна передати Docker Desktop; за потреби додайте демонстраційні змінні:

```dotenv
DATABASE_URL=postgresql://<local-role>:<encoded-password>@127.0.0.1:5432/pfc_staging
TEST_ROOT_RUNTIME_VAR=staging-root
TEST_WEB_RUNTIME_VAR=staging-web
NEXT_TEST_WEB_VAR=staging-next
```

Окремий файл `runtime-env/web.env.e2e` задає власний `DATABASE_URL` із точною назвою `pfc_staging_test`. За необхідності для DB CLI можна явно вибрати той самий файл через `--env=<path>`. `start:linux` валідує точну staging-ціль і замінює лише localhost/127.0.0.1 на `host.docker.internal` у переданому контейнеру URL, зберігаючи порт, БД та credentials; файл не редагується. Старий Docker-specific URL працює у runner, але для спільного файлу змініть хост на `127.0.0.1`. Для серверного deployment або за потреби різних прав адміністратора й застосунку використовуйте окремі credentials та явні файли з тим самим ключем. Наявність мережевого доступу та правил PostgreSQL не гарантована; перевіряйте окремо, не змінюйте firewall/pg_hba.conf без GO.

Для збірки та запуску Linux-релізу з явною staging-конфігурацією:

```bash
pnpm build:linux --app=web
pnpm start:linux --app=web --env=runtime-env/web.env.staging --port=9999
```

Для тестового запуску оберіть файл E2E та інший порт. Не запускайте інтеграційні тести одночасно з веб-застосунком на тій самій тестовій БД. Відсутній або невірний runtime URL не підмінюється development URL; runtime перед роботою з моделями перевіряє фактичну назву БД, користувача та порт. Без `--env` залишається DB-free smoke.

Production: той самий артефакт на погодженому Linux-сервері приймає `DATABASE_URL` з точною назвою `pfc_prod` (у поточному контракті — локальний PostgreSQL). Локальний DB CLI та Docker runner навмисно **не** приймають production-цілі. Серверне provisioning, backup/migrate, seeds/content, credentials, авторизація/обмеження доступу до демонстрацій та деплой — окремі погоджені процедури. Ніяка БД не створюється або мігрується автоматично при запуску.

### Базовий UI

- Світла, темна та системна тема; перемикач у header.
- Спільні header, main і footer, сторінки 404 та помилок, індикатор завантаження і skeleton.
- `useNotifier()` — черга сповіщень; виклик `notify('Повідомлення', 'success')`.
- `useGlobalLoading()` — початок операції повертає функцію завершення; викликати її у `finally`. Індикатор не приховується, доки всі активні операції не завершені.

Базова вебідентичність є складовою Web Foundation незалежно від PWA: `public/mark.svg` (SVG favicon і вихідний знак), `public/favicon.ico` (16/32/48 px), `public/apple-touch-icon.png` (180 px). Глобальні metadata (`src/config/identity.ts`) підключають усі три файли. `identity.unit.test.ts` перевіряє metadata та реальний формат/розміри файлів; `identity.spec.ts` перевіряє head і HTTP-відповіді на desktop/mobile навіть із заблокованим Service Worker.

### TODO

Головна сторінка `/` містить референсний модуль TODO: створення, редагування, видалення з підтвердженням та зміна статусу задач. Дані зберігаються в PostgreSQL через Sequelize; Server Actions перевіряють вхідні дані, а UI використовує спільні loader та notifications.

Перед першим запуском застосуйте міграції до явно вибраної локальної БД. Для окремої гілки використовуйте описаний нижче workflow клонування. Збірка й імпорт модулів не підключаються до БД та не запускають міграцій. Модуль не має авторизації та призначений для локальної розробки й ізольованого тестування; публічний запуск потребує окремого рішення щодо доступу.

### Демонстрація системних компонентів

Запустіть `pnpm dev:web` і відкрийте [каталог демонстрацій](http://localhost:3000/demo).
У desktop-версії демонстрації доступні через меню в header, у мобільній — через повноекранне меню зліва.

| Маршрут                                                           | Призначення                                              |
| ----------------------------------------------------------------- | -------------------------------------------------------- |
| [/](http://localhost:3000/)                                       | Головна сторінка з модулем TODO.                         |
| [/demo](http://localhost:3000/demo)                               | Каталог усіх демонстрацій.                               |
| [/demo/404](http://localhost:3000/demo/404)                       | Справжня сторінка 404 для навмисно неіснуючого маршруту. |
| [/demo/error](http://localhost:3000/demo/error)                   | Error Boundary.                                          |
| [/demo/global-error](http://localhost:3000/demo/global-error)     | Глобальна обробка помилок застосунку.                    |
| [/demo/loading](http://localhost:3000/demo/loading)               | Loader та Skeleton із затримкою 3 секунди.               |
| [/demo/global-loading](http://localhost:3000/demo/global-loading) | Глобальний індикатор, паралельні операції та помилки.    |
| [/demo/notifications](http://localhost:3000/demo/notifications)   | Чотири типи сповіщень і черга.                           |
| [/demo/layout](http://localhost:3000/demo/layout)                 | Footer на коротких і довгих сторінках.                   |
| [/demo/theme](http://localhost:3000/demo/theme)                   | Темізація, кольори та типографіка.                       |
| [/demo/pwa](http://localhost:3000/demo/pwa)                       | Встановлення PWA, offline fallback та повторна спроба.   |
| [/robots.txt](http://localhost:3000/robots.txt)                   | Правила сканування пошуковими роботами.                  |
| [/sitemap.xml](http://localhost:3000/sitemap.xml)                 | XML-карта дозволених до індексації сторінок.             |

Демонстрації PFC призначені для development і production. Навмисні помилки та затримки виконуються лише під час відповідного запиту або дії користувача. Production-перевірку виконуємо окремо перед розгортанням. У реальних продуктах демонстраційні маршрути слід видалити або обмежити доступ до них перед публічним запуском.

## Плани реалізації

Обирайте лише плани, потрібні для конкретного проєкту. Вони не замінюють правила агентів і не зобов’язують переносити демонстраційний код PFC.

| План                                                        | Призначення                                                                                                      |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| [Web Foundation](docs/plans/web-foundation.md)              | Базовий вебзастосунок, вебідентичність, UI, навігація та системні компоненти.                                    |
| [Astro Foundation](docs/plans/astro-foundation.md)          | Опційний статичний frontend Astro, CMS/admin boundary та варіанти доставки.                                      |
| [Linux Build](docs/plans/linux-build.md)                    | Відтворювана збірка та перевірка Linux-артефакту.                                                                |
| [Analytics & Consent](docs/plans/analytics-consent.md)      | Опційна аналітика GA4 та керування згодою.                                                                       |
| [PWA Foundation](docs/plans/pwa-foundation.md)              | Опційне встановлення та контрольована offline-поведінка.                                                         |
| [SEO Foundation](docs/plans/seo-foundation.md)              | Впровадження SEO для публічних сторінок відповідно до правил SEO.                                                |
| [Google Authentication](docs/plans/auth-google.md)          | Опційний Google OAuth через Auth.js, ідентичність, сесії та безпечний доступ.                                    |
| [Keycloak Authentication](docs/plans/auth-keycloak.md)      | Опційний централізований OIDC через Auth.js, сесії, оновлення токенів та SSO-вихід.                              |
| [Login First](docs/plans/login-first.md)                    | Опційна політика закритого застосунку незалежно від провайдера, захищені маршрути та серверний контроль доступу. |
| [Internationalization (i18n)](docs/plans/i18n.md)           | Опційна мультимовність Next.js, локалізовані маршрути, UI, контент і SEO.                                        |
| [RBAC](docs/plans/rbac.md)                                  | Опційна модель ролей, дозволів, ресурсних обмежень та серверного контролю доступу.                               |
| [Admin Panel](docs/plans/admin-panel.md)                    | Опційна захищена адміністративна панель, навігація, таблиці, форми та операції з даними.                         |
| [CMS Foundation](docs/plans/cms.md)                         | Опційний редакційний цикл контенту, чернетки, публікації, ревізії та захищений preview.                          |
| [Media Storage](docs/plans/media-storage.md)                | Опційне завантаження, обробка, зберігання, доступ та життєвий цикл файлів і медіа.                               |
| [Email Foundation](docs/plans/email.md)                     | Опційні транзакційні та підписні листи, шаблони, безпечна доставка й ізольовані перевірки.                       |
| [Background Jobs](docs/plans/background-jobs.md)            | Опційні фонові задачі, планування, outbox, контроль повторів та відновлення.                                     |
| [Application Observability](docs/plans/observability.md)    | Опційна діагностика помилок і релізів (Sentry), tracing, source maps та захист даних.                            |
| [API & OpenAPI](docs/plans/api-foundation.md)               | Опційні HTTP-контракти, DTO, авторизація, OpenAPI та Swagger UI для розробників.                                 |
| [Notifications Foundation](docs/plans/notifications.md)     | Опційні доменні сповіщення, inbox, налаштування та канали доставки.                                              |
| [Trust & Safety Foundation](docs/plans/trust-and-safety.md) | Опційні скарги, модерація, scoped санкції, аудит та апеляції.                                                    |
| [User Account Lifecycle](docs/plans/account-lifecycle.md)   | Опційне керування профілем, станом акаунта, сесіями, власними даними та їх видаленням.                           |

Приклад завдання агенту після погодження відповідного плану:

```text
Implement the web application foundation according to docs/plans/web-foundation.md
```

## Змінні середовища

Спільні змінні середовища розташовуються в корені
монорепозиторію, специфічні — у директоріях відповідних
застосунків.

| Файл              | Призначення              |
| ----------------- | ------------------------ |
| `.env.example`    | Шаблон конфігурації      |
| `.env.local`      | Локальна конфігурація    |
| `.env.qa.example` | Шаблон QA-конфігурації   |
| `.env.qa.local`   | Локальна QA-конфігурація |

Для локальної розробки:

```bash
cp -n .env.example .env.local
cp -n apps/web/.env.example apps/web/.env.local
```

Для QA — лише за потреби:

```bash
cp -n .env.qa.example .env.qa.local
cp -n apps/web/.env.qa.example apps/web/.env.qa.local
```

QA-конфігурація створюється та завантажується лише за потреби.

Next.js використовує нативний механізм завантаження змінних
середовища. Для спільної локальної конфігурації використовується
dotenv-cli.

Turborepo працює в Loose Mode.

Детальні правила: [Environment Configuration](docs/agents/environment.md).

## PostgreSQL

PFC — еталонна реалізація універсального канону. У наведених нижче командах `pfc` — фактичний префікс саме цього репозиторію, а не обов'язковий префікс інших проєктів. У власному проєкті використовуйте його затверджений префікс `<project>` і відповідні назви `<project>_test`, `<project>_dev_<suffix>` та `<project>_test_<suffix>`. Адаптуйте конфігурацію та захист цільових БД до цього префікса; не копіюйте команди з назвою `pfc` дослівно.

Спільний серверний пакет — `packages/db`. Для локальної розробки створіть бази `pfc` та `pfc_test` у pgAdmin або PostgreSQL CLI. Можна використовувати наявного локального користувача PostgreSQL. На staging і production застосовуються окремі обмежені ролі та процедури.

У кореневому `.env.local` задайте `DATABASE_URL` для `pfc`, у `.env.qa.local` — також `DATABASE_URL`, але для `pfc_test`. Якщо оновлюєте попередню версію, перейменуйте `TEST_DATABASE_URL` у `.env.qa.local` без зміни URL; окремі staging-змінні з root-файлів приберіть. Використовуйте локальний TCP endpoint (`127.0.0.1` або `localhost`) і URL-кодування пароля. DB CLI завантажує лише один вибраний файл через dotenv-cli, без успадкування URL або backup storage з іншого профілю. `--env=<path>` необов’язковий для всіх локальних DB-команд: дозволяє явно вибрати незалежний файл з точним цільовим URL або дозволеною базовою назвою відповідної групи. За замовчуванням staging використовує development-профіль, staging-test — QA-профіль. Вибраний файл також може містити необов’язковий `DATABASE_BACKUP_DIR`; інакше діє стандартний каталог. Звичайні dev/build/start не завантажують QA-файл.

Додаткові локальні цілі: `pfc_dev_*`, `pfc_test_*`, а також явні `pfc_staging` і `pfc_staging_test` з окремими профілями, описаними вище. Вони використовують той самий локальний сервер і користувача свого профілю. Немає автоматичного створення баз або fallback до робочої БД.

| Команда                                                                        | Призначення                           |
| ------------------------------------------------------------------------------ | ------------------------------------- |
| `pnpm db:check`                                                                | DB-free перевірка захисту цільової БД |
| `pnpm db:create --db=pfc_dev_example`                                          | Явне створення БД                     |
| `pnpm db:status --db=pfc_test`                                                 | Статус міграцій без змін              |
| `pnpm db:migrate --db=pfc_test --confirm=pfc_test`                             | Застосування міграцій                 |
| `pnpm db:backup --db=pfc`                                                      | Custom-format дамп і SHA-256          |
| `pnpm db:restore --db=pfc_test_restore --confirm=pfc_test_restore --file=NAME` | Відновлення в порожню БД              |
| `pnpm db:drop --db=pfc_dev_example --confirm=pfc_dev_example`                  | Видалення явно підтвердженої БД       |

Для backup/restore потрібні `pg_dump` та `pg_restore` у PATH. Стандартна директорія — `packages/db/backups/<database>/`, виключена з Git. Необов'язкова `DATABASE_BACKUP_DIR` перевизначає корінь зберігання; відносний шлях визначається від кореня репозиторію. Інший шлях усередині репозиторію поза канонічною директорією не дозволяється. Використовуйте лише довірені архіви із сусіднім файлом `.sha256`. `--file` — лише точна канонічна назва файла дампа. CLI визначає вихідну БД з назви та шукає файл у відповідній піддиректорії налаштованого сховища; довільні шляхи не допускаються. Backup виводить назву файла для подальшого restore. Restore не переносить вихідних власників та ACL і не очищає цільову БД. Перед міграцією чи відновленням зупиніть конкурентні операції.

Детальні правила: [Database Configuration and Operations](docs/agents/database.md).

### Міграції та ізольовані БД гілок

Кожне фактичне звернення до БД (навіть read-only) потребує погодження власника на конкретну ціль і операцію. `--confirm` — технічне підтвердження ідентичності назви, а не заміна погодження. Для робочої БД `pfc` кожен етап потребує окремого погодження власника: read-only preflight, backup, застосування. Зупиніть усі процеси запису та конкурентні операції перед backup і не запускайте їх до фінальної перевірки.

```bash
# Після окремого дозволу на read-only preflight:
pnpm db:status --db=pfc

# Після окремого дозволу на резервне копіювання, якщо є pending migrations:
pnpm db:backup --db=pfc --for-migration --confirm=pfc

# Після окремого дозволу на застосування:
pnpm db:migrate --db=pfc --confirm=pfc
```

Для першої міграції `pfc` або `pfc_staging` можна обійтися без backup тільки якщо відсутній ledger, немає застосованих міграцій і незалежна перевірка системних каталогів підтверджує порожню БД (без об’єктів застосунку, додаткових схем, розширень, великих об’єктів та інших користувацьких об’єктів). Перевірка повторюється під advisory lock перед застосуванням; невизначений результат не дає винятку. Для наступних міграцій або непорожньої БД діє звичайний обов’язковий backup-gate. CLI автоматично вибирає найновішу за UTC-часом у канонічній назві резервну копію в директорії саме цільової БД та виводить назву перевіреного архіву. Потрібен архів, створений у режимі `--for-migration`, із сусідніми файлами `.sha256` та `.migration.json`. Він чинний 30 хвилин від початку backup, лише для тієї самої БД, стану ledger і реєстру міграцій. Якщо найновіший архів відсутній, неоднозначний, неповний, звичайний, прострочений або невалідний, міграція відмовляється без пошуку старіших копій. Зміна ідентичності БД або перезапуск PostgreSQL вимагають нового backup. Команда migrate не створює backup автоматично та не приймає `--file`. За відсутності pending migrations дозволено підтверджений no-op без архіву. Для `pfc_test`, `pfc_staging_test`, `pfc_dev_*` і `pfc_test_*` потрібні окреме погодження та `--confirm`, але обов'язковий backup не потрібен. Режим `--for-migration` у CLI призначений для `pfc` та `pfc_staging` з непорожнім планом міграцій.

Manifest і SHA-256 не доводять відсутність змін даних між командами. Зберігайте архіви й manifest у довіреному локальному сховищі та забезпечуйте відсутність записів до завершення міграції. Архів і обидва sidecar-файли мають бути звичайними файлами без символічних посилань у точній директорії цільової БД. Не змінюйте manifest, checksum або системний час для обходу перевірки. Прострочений архів можна зберігати як історичний доказ або для окремо погодженого відновлення, але він не дозволяє міграцію.

Після застосування перевірте, що CLI повідомив успішний результат, а всі міграції виконані; окремо перевірте реальну схему й збереження даних за погодженим планом. Для ізольованої БД із синтетичними даними приклад послідовності (кожна операція — лише після погодження):

```bash
pnpm db:status --db=pfc_dev_11
pnpm db:migrate --db=pfc_dev_11 --confirm=pfc_dev_11
pnpm db:status --db=pfc_dev_11
```

#### Створення нової міграції

- Додайте наступний файл з послідовним ідентифікатором `NNNN-short-kebab-case.ts` у `packages/db/migrations/` і запис до `packages/db/src/migration-registry.ts` з режимом `transactional` та SHA-256 UTF-8 джерела (нормалізуються лише CRLF до LF).
- Не змінюйте застосовані або випущені міграції та їхні контрольні суми. Виправлення оформлюйте наступною міграцією. Сіди та контент не є міграціями.
- Використовуйте передану runner транзакцію для всіх DDL/DML. Кожен новий крок і запис ledger фіксуються атомарно; це не одна транзакція на весь пакет. Міграції з нетранзакційними операціями потребують окремого дизайну.
- Запустіть DB-free `pnpm db:check`, потім окремо погодьте перевірку чистої схеми, оновлення з попередньої стабільної версії на синтетичних даних та інтеграційні тести в ізольованій БД.

#### Блокування та відновлення після відмови

Статус читає реєстр і `public.sequelize_meta` без створення таблиці. Ledger має містити точний послідовний префікс реєстру; незнайомі, дубльовані, некоректні чи пропущені записи блокують подальше виконання. Ledger не підтверджує повну відповідність фактичної схеми.

Міграції, CLI backup та інтеграційні тести використовують спільний advisory lock на відповідній БД (ключ `(741319, 13)` у реалізації PFC; інші проєкти визначають власний стабільний ключ). Якщо lock зайнятий, операція відмовляється без виконання. Lock не блокує сторонні записи, seed/import або довільні SQL-операції та не утримується між командами. Зупиніть інші процеси окремо.

Історичні міграції 0001–0003 зберігають legacy-режим. Runner записує recovery marker перед виконанням legacy DDL і замінює його назвою міграції після успіху. При відмові marker може залишитися разом із частково або повністю застосованою DDL; status і migrate блокуються.

Якщо операція завершилася помилкою, з'єднання втрачено або з'явився recovery marker (`__pfc_migration_in_progress__:<name>`):

1. Зупиніть подальші операції, збережіть стан і backup.
2. За окремим погодженням перевірте ідентичність БД, raw ledger, схему та дані у read-only транзакції.
3. Узгодьте конкретний план відновлення. Не повторюйте міграцію автоматично, не видаляйте marker, не редагуйте ledger і не очищайте БД для проходження перевірки.

Перевірка checksum та офлайн-вмісту архіву через `pg_restore --list` не є перевіркою успішного restore. Restore, ручне виправлення та видалення тестових цілей потребують окремого погодження.

Для one-off діагностики використовуйте окремий процес з одним явно вибраним env-файлом та без успадкованого `DATABASE_URL`. Не змішуйте dev і QA; не виводьте URL або секрети. DB-free перевірка резолвера не підтверджує фактичне підключення.

Для задач, яким потрібна незалежна копія робочих даних:

```bash
pnpm db:clone --branch=feat/11-todo-crud
pnpm db:migrate --db=pfc_dev_11 --confirm=pfc_dev_11
pnpm dev:web:branch --branch=feat/11-todo-crud
```

Clone створює перевірений backup `pfc`, створює `pfc_dev_11` і відновлює в неї архів. Назва формується за номером Issue. Наявна цільова БД не перезаписується. У разі неповного клонування перевірте стан цілі перед повторним запуском; backup зберігається. Використовуйте лише дозволені локальні дані.

Запуск web для гілки перевіряє наявність та ідентичність цільової БД і передає її URL лише процесу розробки. Не змінює env-файли; звичайний `pnpm dev:web` використовує основну конфігурацію.

Після завершення роботи, зупинки застосунку та погодження видалення:

```bash
pnpm db:drop --db=pfc_dev_11 --confirm=pfc_dev_11
```

Тестові БД не клонують робочі користувацькі дані. Інтеграційні тести повинні очищати власні дані після кожного тесту, зберігаючи схему та migration ledger. Між запусками тестова БД не містить сідів, контенту чи fixtures.

### Сіди

Сіди — окремі версійовані набори даних, які зберігаються в Git. Reference seeds містять довідники, demo seeds — синтетичні приклади. Реальний контент CMS не є сідом. `--set` вибирає конкретний зареєстрований набір, а `--db` — явно визначену локальну БД.

Після міграцій, із зупиненими конкурентними операціями:

```bash
pnpm db:seed:list
pnpm db:seed:plan --db=pfc_dev_15 --set=todo-categories
pnpm db:seed:apply --db=pfc_dev_15 --set=todo-categories --confirm=pfc_dev_15
pnpm db:seed:remove --db=pfc_dev_15 --set=todo-categories --confirm=pfc_dev_15
```

List не підключається до БД; plan не змінює дані. Apply повторно не створює дублікатів. Remove — окрема операція, а не обов'язковий крок після apply; вона блокується для змінених, сторонніх або використаних категорій. Перед записом перевірте план. Нові версії та конфлікти не перезаписуються автоматично.

Набір `todo-categories` містить десять категорій товарів, включно з «Інше». Міграція створює тільки схему. Сіди не запускаються автоматично при збірці, запуску, міграції або загальному запуску тестів. Окремі інтеграційні сценарії можуть явно підготувати потрібні сіди та видалити їх після тесту.

Детальні правила: [Seed Data Lifecycle](docs/agents/seeds.md).

Для TODO після міграції `0003-create-todo-categories` застосуйте сід `todo-categories` до тієї самої БД, яку використовує web. Категорії у формі завантажуються з БД; для нових задач за замовчуванням обрано «Інше». Старі записи без категорії залишаються доступними й відображаються як «Інше». Якщо довідник неповний, створення та редагування заблоковані до явного застосування сіду.

### Імпорт контенту (CMS-first)

CMS та керовані ним БД і сховище медіа є джерелом істини для реального контенту. Git зберігає код, міграції, визначення сідів та синтетичні приклади використання імпорту, а не редакційний контент. Статті, переклади, реальні медіафайли, експорт CMS та пакети реальних даних не комітяться. Вони зберігаються й резервуються поза Git за погодженими правилами.

Директорія `packages/db/content/` ігнорується Git за замовчуванням. Виняток — лише два синтетичні файли прикладу `todo-example/`: `manifest.json` і `data.json`. Для реального імпорту створюйте окремий локальний пакет, наприклад `packages/db/content/local-import/`; не підміняйте дані в прикладі та не додавайте ігноровані файли примусово. Нові винятки дозволені лише для погоджених синтетичних прикладів.

Імпорт — явна операція з даними, а не частина збірки чи деплою та не механізм синхронізації CMS. Сам CMS не входить до поточного фундаменту.

Контент — окремі пакети даних у `packages/db/content/`, не міграції, сіди або тестові fixtures. Приклад `packages/db/content/todo-example/` містить `manifest.json` (ідентифікатор, версія схеми, тип) та `data.json` (три задачі зі стабільними UUID, назвами, кодами категорій і статусом виконання). Категорії мають існувати в БД; імпорт їх не створює. Файли медіа та локалізації додаються лише за потреби окремого типу контенту.

З кореня репозиторію, після міграцій і застосування потрібних сідів, із зупиненими конкурентними операціями:

```bash
pnpm db:content:validate --package=packages/db/content/todo-example
pnpm db:content:plan --db=pfc_dev_16 --package=packages/db/content/todo-example
pnpm db:content:apply --db=pfc_dev_16 --package=packages/db/content/todo-example --confirm=pfc_dev_16
```

`--package` — шлях до каталогу пакета всередині `packages/db/content/`, `--db` — явна локальна ціль. Validate перевіряє JSON без БД; plan перевіряє також наявність категорій і стан записів без змін. Перед apply перегляньте план. Apply повторно обчислює план у транзакції та перевіряє результат перед commit.

Політика insert-only: відсутній UUID — insert, ідентичний запис — unchanged, відмінні дані або відсутня категорія — блокування всього пакета. Перший імпорт прикладу в порожній щодо цих UUID стан додає три записи (`changed: 3`), повторний — нуль. Імпорт не перезаписує та не видаляє користувацькі записи, не публікує контент і не запускається автоматично.

Детальні правила: [Content Import Lifecycle](docs/agents/content-import.md).

## Тестування

Unit-тести використовують вбудований `node:test`, component-тести React — Vitest, jsdom і React Testing Library. Обидва набори працюють без PostgreSQL, секретів, dev-сервера та production-збірки.

```bash
pnpm test:unit
pnpm test:component
pnpm test
pnpm db:check
```

`test:unit` запускає лише файли `*.unit.test.ts` у `apps/*/src` і `packages/*/src` та `*.unit.test.mjs` у `scripts/`. `db:check` залишено для окремої DB-free перевірки пакета БД. `test:component` запускає лише `*.component.test.tsx` у web; `test` послідовно запускає обидва набори.

Для цільової перевірки:

```bash
node --test apps/web/src/features/todo/validation.unit.test.ts
pnpm --filter @pfc/web test:component src/features/todo/TodoList.component.test.tsx
```

Component-тести використовують синтетичні props, реальні MUI-компоненти та провайдери, але підміняють серверну дію. Інтеграційні `*.integration.test.ts` та Playwright `*.spec.ts` не входять до цих наборів. Реальна БД використовується лише в окремо погодженому інтеграційному тестуванні.

Детальні правила: [Testing](docs/agents/testing.md).

### Інтеграційні тести PostgreSQL

Після окремого погодження доступу до БД, зупинки інших споживачів і перевірки актуальної схеми:

```bash
pnpm test:integration --db=pfc_test
```

Команда читає QA-конфігурацію, перевіряє явну локальну тестову ціль, ідентичність БД, migration ledger і порожні таблиці TODO та категорій. Дозволено також явно створену `pfc_test_<suffix>` або `pfc_staging_test` з окремим QA-профілем. Немає fallback, автоматичних міграцій, створення чи видалення БД. Тести виконуються послідовно через Sequelize, використовують справжні механізми сідів та імпорту й очищають лише власні fixtures. Після кожного сценарію перевіряється порожня БД та незмінний ledger. Якщо очищення не вдалося, зупиніть роботу та перевірте БД; не запускайте автоматичне видалення сторонніх даних.

Для епіку, що потребує окремої БД, використовуйте номер батьківської задачі: наприклад, `pfc_dev_100` для розробки та `pfc_test_100` для інтеграційних тестів. Тестова БД створюється порожньою, міграції застосовуються окремо з гілки епіку; дані з dev не клонуються. Після погодження цільових операцій використовуйте наявні `db:create`, `db:migrate`, `test:integration` з явним `--db=pfc_test_100` (для `db:migrate` також `--confirm=pfc_test_100`). Підзадачі зі сумісною схемою можуть використовувати пару епіку послідовно за погодженням; паралельні підзадачі з несумісними схемами потребують окремих явно погоджених цілей. Після завершення епіку перевіряються постійні БД на змерженій схемі, тимчасові БД видаляються лише після окремого дозволу. `pfc_test` не мігрується на незмержену схему епіку.

## Lighthouse: локальний аудит Linux-релізу

Потрібні встановлені залежності з frozen lockfile, локальний Chrome/Chromium (за потреби явно задайте `CHROME_PATH`) та Docker. Використовуйте окремі термінали; запустіть останній реліз і перевірте його на тому самому порту:

```bash
pnpm start:linux --port=9999
pnpm test:linux:lighthouse --port=9999
```

За замовчуванням порт 3017, застосунок web. `start:linux` вибирає останній реліз, а Lighthouse визначає фактично запущений реліз за метаданими контейнера на вибраному порту. За потреби `--release=<name>` додатково вимагає збігу конкретного релізу; новіша збірка не змінює ціль аудиту. За замовчуванням runner приймає лише DB-free smoke runtime, запущений актуальною командою `start:linux`, що додає не секретні Docker labels. Явний `--env=<path>` дозволяє окрему перевірку лише погодженого ізольованого staging-test runtime і лише маршрутів, які не працюють із БД; конфігурація активного контейнера порівнюється з вибраним файлом без виведення значень. Він перевіряє SHA-256 і revision обраного артефакту, відповідність SHA-256 активного контейнера та loopback-порту і не запускає/не зупиняє сервер. Для staging з даними потрібен окремо погоджений сценарій.

Базовий smoke-аудит послідовно перевіряє `/`, `/demo`, `/demo/theme`: Mobile і Desktop, по три запуски; медіана кожної метрики. Не запускайте паралельно інші навантаження; порівнюйте результати за однакових умов. Lighthouse CLI використовує стандартні профілі та headless Chrome.

| Метрика       | PASS     | WARN     | FAIL |
| ------------- | -------- | -------- | ---- |
| Performance   | ≥90      | 80–<90   | <80  |
| Accessibility | ≥95      | 90–<95   | <90  |
| LCP           | ≤2500 мс | >2500 мс | —    |
| TBT           | ≤200 мс  | >200 мс  | —    |
| CLS           | ≤0,1     | >0,1     | —    |

Весь цикл завершується ненульовим кодом за FAIL або неповного/невалідного вимірювання. WARN не блокує. Звіти HTML/JSON і `summary.json` зберігаються в окремому каталозі `tmp/lighthouse/` (ігнорується Git). Не завантажуйте їх публічно. У summary також є медіани переданих байтів JavaScript, CSS та всього трафіку. Погоджені бюджети ресурсів наведено нижче; їх перевищення також є FAIL. Лабораторний TBT не є польовим INP; автоматичний accessibility score не гарантує повної доступності.

### Бюджети ресурсів

| Маршрут       | JS budget, KiB | CSS budget, KiB | Total budget, KiB |
| ------------- | -------------- | --------------- | ----------------- |
| `/`           | 300            | 5               | 320               |
| `/demo`       | 275            | 5               | 300               |
| `/demo/theme` | 275            | 5               | 300               |

Однакові бюджети застосовуються окремо до mobile та desktop. 1 KiB = 1024 байти. Бюджети у `scripts/lighthouse-policy.mjs` перевіряються за медіаною трьох вимірювань кожного типу ресурсу: рівність ліміту — PASS, перевищення — FAIL (ненульовий код завершення). У `summary.json` вказано фактичні значення, медіани, ліміти та статуси. Це мережевий transferSize Lighthouse, а не розпакований bundle; CSS-in-JS та inline CSS не обліковуються окремо як stylesheet. Зміна бюджету потребує нового погодження власника.

## Playwright: E2E Linux-релізу

Встановіть браузер один раз після frozen install: `pnpm exec playwright install chromium`. За окремим погодженням доступу до локальної `pfc_staging_test` перевірте, що вона існує, усі міграції застосовано, таблиці TODO та категорій порожні. Не запускайте інших writers, staging-test runtime або інтеграційні тести паралельно. Не створюйте, не мігруйте та не наповнюйте БД автоматично.

У двох терміналах:

```bash
pnpm start:linux --env=runtime-env/web.env.e2e --port=9999
pnpm test:linux:e2e --env=runtime-env/web.env.e2e --port=9999
```

Runner вимагає явно вибраний файл з точним `DATABASE_URL` для `pfc_staging_test`. Порт за замовчуванням 3017; опціональний `--release=<name>` додає перевірку ідентичності фактично запущеного контейнера. Smoke, звичайний staging, dev/prod, відсутній/невірний файл, невідповідність runtime та невалідна БД блокують запуск без fallback. Не передаються credentials у браузер.

Послідовні Chromium Desktop Chrome / Pixel 7 сценарії розділені за контрактами:

- `foundation.spec.ts` — адаптивна навігація, keyboard/focus, тема та її збереження, layout, route/global loading, черга сповіщень, 404, route/global error та відновлення в production.
- `release.spec.ts` — CRUD синтетичної TODO та збереження змін після reload.
- `identity.spec.ts` — базові іконки незалежно від PWA.
- `analytics.spec.ts`, `pwa.spec.ts`, `seo.spec.ts` — відповідні контракти аналітики, PWA та SEO.

Runner тримає спільний DB advisory lock, перевіряє migration ledger і schema-only baseline перед/після кожного профілю, застосовує довідник у контрольованому setup, створює унікальну синтетичну категорію та перевіряє її у браузері до запису. Після тесту видаляє лише TODO з точними власними назвами та категорією, власну категорію і контрольовані сіди. Невідповідність або помилка cleanup блокує подальші тести. Не перезапускайте після аварійного завершення, поки власник не перевірить залишкові fixtures; заборонено blanket cleanup.

Результати: `tmp/e2e/<run>/summary.json`, `desktop/` та `mobile/` з HTML/JSON, traces і screenshots для невдалих тестів. Не комітьте й не публікуйте звіти. `pnpm check` не звертається до БД або браузера. Прямий запуск Playwright config без параметрів перевіреного runner відхиляється.

## Опційна аналітика та згода

План: [`docs/plans/analytics-consent.md`](docs/plans/analytics-consent.md). GA4 використовує Basic Consent Mode v2: без явної згоди Google tag не завантажується. Рекламні категорії завжди вимкнені. Налаштування доступні у footer; вибір зберігається на 180 днів окремо для кожного measurement ID.

Аналітика вимкнена, якщо ID відсутній, порожній або невалідний. Для демонстрації додайте до `apps/web/.env.local` (dev) або в погоджений приватний runtime env файл ізольованого Linux-релізу:

```dotenv
GA4_MEASUREMENT_ID=G-PFCDEMO01
```

Це dummy ID, який використовує той самий Google tag, що і справжня GA4 property. Google endpoint реальний: після згоди браузер може надсилати запити, але приймання даних dummy property не підтверджено. Окремий режим не потрібен. Після успішного створення TODO надсилається один `todo_created` із порожніми параметрами, без назви, категорії та ID задачі. Редагування, виконання, видалення й неуспішні створення не генерують цю подію. Також доступні звичайні `page_view`. `/api/analytics/config` повертає лише перевірений публічний measurement ID або null з runtime-конфігурації без кешування. Один білд підтримує різні ID; `.env.local` та runtime env файли не додаються у Git.

Для вимкнення приберіть змінну або залиште її порожньою. Реальний ID потребує окремого погодження property, privacy/CSP та фактичної мережевої перевірки; локальні Linux runner-команди дозволяють лише dummy ID або вимкнену аналітику. У реальній property потрібно також вимкнути автоматичні history page views та зайве Enhanced Measurement; деталі у плані.

Перевірки: `pnpm check` (unit/component); погоджений Linux release та `pnpm test:linux:e2e --env=runtime-env/web.env.e2e --port=9999` (ізольована staging-test БД). E2E використовує синтетичну конфігурацію, перехоплює тег та блокує зовнішні запити. Реальні Google-запити не є частиною автоматизованих перевірок.

## Опційний фундамент PWA

План: [`docs/plans/pwa-foundation.md`](docs/plans/pwa-foundation.md). У PFC використано наявний знак `mark.svg`, manifest `/manifest.webmanifest`, PNG 192/512 px та окремий maskable 512 px у `public/pwa/`. Apple touch icon і favicon належать базовому Web Foundation та залишаються в `public/`. Дія «Встановити застосунок» у footer відкриває нативний install prompt, якщо браузер його надає, або інструкції; у standalone-режимі дія прихована. Демо: `/demo/pwa`. Android — через меню встановлення Chrome; iPhone/iPad — Safari → Поділитися → На початковий екран → Відкрити як вебзастосунок (якщо доступно) → Додати. На desktop використовуйте підтримуваний браузер.

Service worker `/sw.js` реєструється в production mode на secure context, не в dev. Для dev і release використовуйте різні локальні origins/порти, оскільки вже встановлений worker може залишитися активним на тому самому origin. HTTPS потрібен на реальному пристрої; localhost/127.0.0.1 є локальним винятком, звичайний HTTP LAN IP — ні. Він зберігає лише статичний `/pwa/offline.html`, не кешує TODO/HTML застосунку/RSC/API, не чергує записи або push. Після успішної активації при недоступній мережі та повному перезавантаженні сторінки показує offline fallback; після повернення мережі «Спробувати знову» повторює навігацію. Відсутність мережі не означає доступ до даних задач. При зміні worker або offline HTML збільшуйте версію `pfc-pwa-offline-v1` у worker; нова версія чекає закриття старих контрольованих вікон і очищає тільки власні застарілі кеші. Проксі має зберігати no-store для `/sw.js`.

Перевірка: `pnpm check`, `pnpm build:linux`, `pnpm start:linux --port=9999` та `pnpm test:linux:lighthouse --port=9999`. Для E2E окремо запустіть погоджений ізольований staging-test runtime з `--env=runtime-env/web.env.e2e`, потім `pnpm test:linux:e2e --env=runtime-env/web.env.e2e --port=9999`; окремі сценарії перевіряють базові іконки (заблокований worker) та PWA manifest, PNG, guide, worker, offline/online і єдиний дозволений cache. `manifest.unit.test.ts` перевіряє PWA-контракт і PNG ще до build. Для приймання вручну перевірте встановлення і standalone запуск Android/iOS на HTTPS та оновлення між ревізіями за планом. Автоматизована Chromium-емуляція не замінює системне встановлення на реальному пристрої.

## Технічне SEO

Універсальні правила: [SEO](docs/agents/seo.md). План впровадження: [SEO Foundation](docs/plans/seo-foundation.md). Референсні інформаційні сторінки — `/about` і `/about/foundation`; TODO та демонстрації не індексуються. Сторінки мають власні title/description, H1, Open Graph та Twitter Cards. Увімкнений режим додає абсолютний canonical, соціальне зображення та JSON-LD WebPage/WebSite. Невідомий topic повертає 404, `/about-pfc` перенаправляє на `/about` зі статусом 308. Tracking-параметри не змінюють canonical.

### Конфігурація

За замовчуванням індексація вимкнена. Для погодженої локальної перевірки публічної SEO-конфігурації задайте в приватному staging-test runtime-файлі:

```dotenv
SEO_PUBLIC_ORIGIN=https://pfc.example
SEO_INDEXABLE=true
```

`pfc.example` — зарезервоване синтетичне значення для локальної перевірки, **не** фактичний домен. У production підставте погоджений HTTPS origin без шляху, query, fragment, credentials або нестандартного порту. Без валідного origin та точного `true` усі сторінки мають noindex, sitemap порожній і не рекламується в robots.txt. За увімкнення індексуються лише маршрути allowlist; sitemap містить тільки їхні canonical URL. `robots.txt` дозволяє crawler прочитати noindex; noindex не захищає приватні дані. У development і staging залишайте індексацію вимкненою; production публічного сайту використовує реальний погоджений HTTPS origin та `SEO_INDEXABLE=true`, production закритого застосунку — вимкнену індексацію. Конфігурація не є дозволом публікувати застосунок. Повторна збірка не потрібна.

### Локальна перевірка

Зберіть канонічний Linux-реліз. Звичайний DB-free smoke і Lighthouse перевіряють існуючі performance/accessibility бюджети та очікуваний noindex. Для перевірки SEO при увімкненій індексації додайте дві синтетичні SEO-змінні вище до існуючого погодженого `runtime-env/web.env.e2e` (з валідним `DATABASE_URL` для `pfc_staging_test`). Зупиніть звичайний runtime та в двох терміналах запустіть:

```bash
pnpm start:linux --env=runtime-env/web.env.e2e --port=9999
pnpm test:linux:lighthouse --env=runtime-env/web.env.e2e --port=9999
```

Явний аудит потребує однакового runtime-файлу для запуску й перевірки; runner відхиляє інші БД та невідповідність конфігурації. Він не підключається до БД, не створює fixtures і відвідує лише інформаційні маршрути без доступу до БД. Аудит перевіряє `/about` та `/about/foundation` у mobile/desktop по три вимірювання. SEO ≥95 — PASS, 90–94 — WARN, <90 — FAIL; невідповідність очікуваної crawlability — FAIL незалежно від оцінки. Поріг SEO застосовується лише до навмисно індексованих сторінок. У smoke та при вимкненій індексації noindex обов'язковий, SEO-оцінка діагностична. Чинні performance/accessibility бюджети не змінюються; для нових SEO-маршрутів окремі бюджети потребують погодження.

`pnpm check` перевіряє fail-closed конфігурацію, узгодженість metadata/JSON-LD/sitemap, безпечну серіалізацію та social image. Для Playwright застосуйте існуючу процедуру staging-test і виконайте E2E з вимкненою індексацією, потім із тими самими явно погодженими тестовими credentials і двома синтетичними SEO-змінними вище у `runtime-env/web.env.e2e`. Зупиняйте runtime перед зміною конфігурації; runner дозволяє позитивний сценарій лише для `pfc_staging_test` і точного `https://pfc.example`. Перевіряються initial HTML, heading, canonical, соціальні метадані, JSON-LD, robots, sitemap, посилання на SEO-документи в каталозі та адаптивному меню демонстрацій, 308/404 та зображення. Після тесту поверніть змінні до вимкненого стану.

Schema Markup Validator, Rich Results Test (для підтримуваних типів) та Google Search Console застосовуйте лише після окремого погодження; вони не є частиною локальної автоматизованої перевірки.
