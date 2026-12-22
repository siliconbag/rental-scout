# Architecture / Архитектура

[English guide](guide.md) · [Руководство](guide.ru.md) · [Roles / Роли](agents.md)

```mermaid
flowchart LR
  F[Files / Файлы] --> A[Adapters / Адаптеры]
  H[Authorized HTTP] --> A
  A --> W[Worker / Цикл]
  W --> V[Zod / Проверка]
  V --> DB[(SQLite WAL)]
  W --> M[Sharp + FFmpeg]
  M --> DB
  M -. opt in .-> AI[Vision / Text]
  W -. translation and drafts .-> AI
  U[Household / Семья] --> UI[Next.js]
  UI --> API[Role checks / Роли]
  API <--> DB
  CLI[Agent JSON Lines] --> G[Workflow / Согласование]
  API --> G
  W --> G
  G <--> DB
  G -. authorized .-> B[Optional messaging gateway]
  U --> LH[Local Chromium / Браузер]
  LH -->|Scoped import and approval| API
  LH -->|Recurring checks / Обход| R[Rental threads / Чаты по аренде]
  R -->|New turns / Новые реплики| API
  API -->|Opt in / По разрешению| RP[Routine replies / Автоответы]
  RP -->|Terms or visit / Условия или просмотр| UI
  RP -->|Recheck context / Сверка переписки| LH
  MCP[Optional MCP client] -->|List, read, draft, delegated reply, release| LH
  API -. optional .-> Maps[Places / Routes / Sheets]
  G -. confirmed .-> C[Calendar]
```

```mermaid
sequenceDiagram
  participant S as Source / Поиск
  participant D as SQLite
  participant I as Inspector / Осмотр
  participant N as Negotiator / Переговоры
  participant O as Owner / Владелец
  participant G as Gateway / Шлюз
  participant P as Planner / Маршрут
  S->>D: Upsert offer and price / Карточка и цена
  I->>D: Evidence and duplicates / Материалы и дубли
  G->>D: Incoming turn / Входящее
  N->>D: Draft tied to revision / Черновик по версии
  O->>D: Approve exact draft / Согласовать текст
  D->>G: Check context / Сверить диалог
  alt conflict or active user
    G-->>O: Review / Пауза
  else unchanged and enabled
    D->>G: Send once / Отправить один раз
    G-->>D: Receipt and later reply / Квитанция и ответ
    O->>P: Confirm accepted visit / Подтвердить встречу
    P->>P: FreeBusy and private event / Проверка и запись
  end
```

## Design decisions

The field workflow combined a regional feed scraper, spreadsheets, a hosted catalog, agent instructions and browser-assisted conversations. Private snapshots, personal calendars, active sessions and provider-specific deployment scripts are intentionally excluded. The portable implementation replaces snapshot synchronization with one local source of truth. The database uses direct Node SQLite statements, transactions and version checks. Both processes share a local volume. There is no dependency on the original hosting service or an ORM.

- **Identity.** Hash source and external ID into the card key. Skip unchanged normalized input. A changed feed replaces source facts, resets checks, retains attendance, explicit archive and attached media. Reverify manual corrections after a refresh. Price history uses the effective rate. Archived and viewed cards remain available for cross-checks.
- **Matching.** Compare shared URLs, exact pins, normalized streets, title and rate, or 64-bit difference hashes within five bits. Resolve pairs manually. A decision keeps offers distinct in storage. The pairwise scan and full snapshots suit one household with hundreds of listings. Index candidate pairs and paginate before scaling.
- **Learning.** Start at 50, add 6 per preferred trait and 12 for preferred area, subtract 15 per avoided trait and a price penalty relative to budget. For each voter and home the visit vote replaces the photo vote with double weight. Aggregate by type, area and tags, capped at six points either way per feature. Feedback cannot change exclusion rules.
- **State.** The worker polls enabled sources, inspects media, imports conversations, optionally translates and drafts, then handles approved deliveries. A 30-minute lease limits overlapping cycles. One failed provider is logged independently. Actions bind to configuration, listing revision and latest thread ID. Stale approvals need a new draft. A claimed send without a reliable receipt requires reconciliation. Calendar booking is a separate guarded write. Planner uses a nearest-neighbor heuristic with a 48-hour horizon and flags conflicts. It cannot infer acceptance.

## Решения по архитектуре

В исходном процессе сочетались региональный сборщик, таблицы, размещенный в облаке каталог, инструкции агентов и работа с диалогами через браузер. В переносимой системе исключены частные снимки данных, личные календари, сессии и скрипты исходного хостинга. Два процесса используют одну локальную базу с транзакциями и проверкой версий. Запросы идут напрямую в SQLite из Node без обязательной ORM.

- **Идентификация.** Ключ карточки строится из источника и внешнего ID. Повтор неизмененных данных пропускается. Изменение источника обновляет факты и сбрасывает проверки. Сохраняются посещение, ручной архив и привязанные материалы. Перепроверьте ручные исправления после обновления. История отражает применимую ставку. Архив и посещенные дома доступны для сверки.
- **Дубли.** Сравниваются ссылки, точные метки, улицы, заголовки с ценами и 64-битные отпечатки с расстоянием до пяти бит. Решение принимается по каждой паре вручную. Предложения хранятся отдельно. Попарное сравнение и полный снимок рассчитаны на семейный каталог из сотен объявлений. Для роста потребуются индекс кандидатов и разбивка на страницы.
- **Предпочтения.** Начальный балл 50. За каждый желательный признак добавляется 6, за район 12, за нежелательный признак вычитается 15. Учитывается доля цены в бюджете. Голос после визита заменяет голос по фото с двойным весом. Вклад голосов по каждому типу, району и признаку ограничен шестью баллами в обе стороны. Обязательные ограничения не меняются.
- **Состояния.** Цикл получает объявления, анализирует материалы, принимает переписку, при необходимости переводит и создает черновики, затем проверяет разрешенные отправки. Блокировка на 30 минут ограничивает пересечения. Сбой одного поставщика фиксируется отдельно. Действие связано с конфигурацией, версией карточки и последним сообщением. При изменении нужен новый черновик. Доставка без квитанции требует сверки. Календарь записывается отдельно. Маршрут выбирает ближайшую следующую точку в пределах 48 часов и отмечает конфликты. Согласие на время проверяет человек.
