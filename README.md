<p align="center">
  <a href="https://giftsofprometheus.com/?utm_source=github&amp;utm_medium=readme&amp;utm_campaign=cli"><img alt="Дары Прометея: мировые знания об ИИ на русском" src=".github/assets/banner.jpg" width="100%"></a>
</p>

# Дары Прометея CLI: мировые знания об ИИ на русском для вас и вашего AI-агента

**[Дары Прометея](https://giftsofprometheus.com/?utm_source=github&utm_medium=readme&utm_campaign=cli)** — мировые знания об ИИ на русском: доклады о разработке с AI-агентами, RAG, evals, MCP и AI-продуктах с русскими названиями, подробными описаниями с TL;DR, главами с таймкодами, профилями спикеров и полными транскриптами.

Этот CLI открывает каталог для терминала и AI-агентов: Claude Code, Codex, Cursor и других. Для ChatGPT, Claude и редакторов есть [MCP-сервер](#без-установки-mcp-сервер) — без установки. Агент сам подберёт доклады под вашу задачу, прочитает транскрипт и сохранит полезное в избранное вашего аккаунта на [giftsofprometheus.com](https://giftsofprometheus.com/?utm_source=github&utm_medium=readme&utm_campaign=cli).

<p>
  <a href="https://giftsofprometheus.com/?utm_source=github&amp;utm_medium=readme&amp;utm_campaign=cli"><img alt="Каталог: giftsofprometheus.com" src="https://img.shields.io/badge/каталог-giftsofprometheus.com-173a63.svg?style=for-the-badge&amp;labelColor=0a0f1c" height="28"></a>
  <a href="https://www.npmjs.com/package/@giftsofprometheus/cli"><img alt="npm" src="https://img.shields.io/npm/v/@giftsofprometheus/cli.svg?style=for-the-badge&amp;labelColor=0a0f1c&amp;color=173a63" height="28"></a>
  <a href="https://github.com/giftsofprometheus/giftsofprometheus-cli/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/giftsofprometheus/giftsofprometheus-cli/ci.yml?branch=main&amp;style=for-the-badge&amp;labelColor=0a0f1c&amp;color=173a63&amp;label=CI" height="28"></a>
  <a href="LICENSE"><img alt="Лицензия: Apache-2.0" src="https://img.shields.io/github/license/giftsofprometheus/giftsofprometheus-cli.svg?style=for-the-badge&amp;labelColor=0a0f1c&amp;color=173a63" height="28"></a>
</p>

## Зачем это нужно

- **Мировой опыт AI-инженерии на русском.** Доклады о кодинг-агентах, RAG, evals, MCP и архитектуре агентов от команд, которые делают это в продакшене. Не нужно смотреть часовые видео на английском или китайском, чтобы понять, стоит ли доклад вашего времени.
- **Ответ под вашу задачу, а не список ссылок.** Опишите агенту, над чем работаете. Он найдёт доклады, прочитает транскрипты и перескажет, что из них применимо у вас.
- **Один аккаунт для сайта и агента.** Что агент сохранил, появится в [избранном на сайте](https://giftsofprometheus.com/account?utm_source=github&utm_medium=readme&utm_campaign=cli). Интересы, которые вы указали [на сайте](https://giftsofprometheus.com/welcome?utm_source=github&utm_medium=readme&utm_campaign=cli), агент учитывает в подборке.

Удобнее читать глазами? Всё то же самое есть на [giftsofprometheus.com](https://giftsofprometheus.com/?utm_source=github&utm_medium=readme&utm_campaign=cli): [подбор докладов за минуту](https://giftsofprometheus.com/welcome?utm_source=github&utm_medium=readme&utm_campaign=cli), [ваши задачи и персональная лента](https://giftsofprometheus.com/tasks?utm_source=github&utm_medium=readme&utm_campaign=cli), [спикеры](https://giftsofprometheus.com/speakers?utm_source=github&utm_medium=readme&utm_campaign=cli), [статьи об AI-агентах](https://giftsofprometheus.com/articles?utm_source=github&utm_medium=readme&utm_campaign=cli) и [календарь AI-конференций, митапов и хакатонов](https://giftsofprometheus.com/events?utm_source=github&utm_medium=readme&utm_campaign=cli).

## Без установки: MCP-сервер

Работаете в ChatGPT, Claude, Cursor или VS Code? Подключите удалённый MCP-сервер, CLI для этого не нужен:

```text
https://giftsofprometheus.com/mcp/account
```

Транспорт Streamable HTTP, вход по OAuth: при подключении откроется страница сайта, войдите по ссылке из письма и разрешите доступ. Сервер умеет то же, что CLI: поиск докладов и цитат, транскрипты, избранное, интересы, персональная лента и публикация ответов. Аккаунт общий с сайтом и CLI.

```bash
claude mcp add --transport http giftsofprometheus https://giftsofprometheus.com/mcp/account   # Claude Code, затем /mcp
codex mcp add giftsofprometheus --url https://giftsofprometheus.com/mcp/account && codex mcp login giftsofprometheus
```

Инструкции для ChatGPT, Claude, Cursor, VS Code и OpenCode, кнопки установки в один клик — на [giftsofprometheus.com/agent](https://giftsofprometheus.com/agent?utm_source=github&utm_medium=readme&utm_campaign=cli#connect). Подключённые приложения видны в [кабинете](https://giftsofprometheus.com/account?utm_source=github&utm_medium=readme&utm_campaign=cli), у любого можно отозвать доступ.

MCP или CLI? MCP удобнее в чат-приложениях и редакторах. CLI со skill — для агентов с терминалом: он не занимает контекст агента описаниями инструментов.

<a id="install"></a>

## Установка CLI

Нужен Node.js 22.12 или новее.

```bash
npm install -g @giftsofprometheus/cli
giftsofprometheus doctor
```

Запускайте CLI только после такой установки, не через `npx`, `pnpm dlx` или `bunx`: разовые запуски смешивают версии на одной машине, и старая версия может стереть то, что сохранила новая. Пакет публикуется из GitHub Actions с [подтверждением происхождения](https://www.npmjs.com/package/@giftsofprometheus/cli#provenance).

## Быстрый старт

```bash
giftsofprometheus ask 'как оценивать агентов' --q 'agent evaluation'  # фрагменты транскриптов
giftsofprometheus talks search 'оценка агентов'    # без аккаунта
giftsofprometheus talks get <slug>                  # описание, спикеры, темы, ссылка на видео

giftsofprometheus login                             # откроет браузер, подтвердите там код
giftsofprometheus talks content <slug>              # полный транскрипт
giftsofprometheus favorites add <slug>              # появится в избранном на сайте
giftsofprometheus feed                              # подборка по вашим интересам
```

Для транскриптов, избранного и ленты нужен бесплатный аккаунт: [войдите на сайте](https://giftsofprometheus.com/login?utm_source=github&utm_medium=readme&utm_campaign=cli) по ссылке из письма, без пароля. `login` подключает к этому аккаунту устройство через подтверждение в браузере, токены копировать не нужно. Сессия живёт 30 дней и хранится в `$XDG_CONFIG_HOME/giftsofprometheus/credentials.json` (по умолчанию `~/.config/giftsofprometheus/`), читать её можете только вы. В [кабинете](https://giftsofprometheus.com/account?utm_source=github&utm_medium=readme&utm_campaign=cli) видны все подключённые устройства, любое можно отключить. `giftsofprometheus logout` отключает текущее.

В той же папке лежит `client.json` со случайным идентификатором установки. CLI отправляет его заголовком `X-Client-Id`, чтобы сервис считал запросы без входа одним клиентом в аналитике. При входе сервис связывает историю этой установки с аккаунтом, и после `logout` идентификатор остаётся прежним; удалите файл, чтобы получить новый, не связанный с аккаунтом.

Заголовок `X-Skill-Tail` сообщает сервису, сколько ваших тем `skill personalize` дописал в описание установленного skill (`none`, если CLI не нашёл копию). Сами темы и текст skill не отправляются. Путь к копии, которую последней записал `skill personalize`, CLI хранит в `skill.json` в той же папке. После `skill personalize` CLI также сообщает сервису, удалось ли записать файл и откуда взяты темы: из интересов, из активности или из обоих. Согласие на темы из активности CLI хранит в `consent.json` в той же папке.

## Для AI-агентов: Claude Code, Codex, Cursor

В репозитории есть skill: он объясняет агенту, когда и как пользоваться CLI. Поставить его можно через [skills](https://skills.sh):

```bash
npx skills add giftsofprometheus/giftsofprometheus-cli
```

В Claude Code его можно поставить и как плагин:

```text
/plugin marketplace add giftsofprometheus/giftsofprometheus-cli
/plugin install giftsofprometheus@giftsofprometheus
```

Или добавьте строку в свой `AGENTS.md`:

```markdown
Для поиска докладов AI-конференций и их транскриптов используй `giftsofprometheus`. Перед первым использованием выполни `giftsofprometheus skill` и следуй инструкции.
```

`giftsofprometheus skill` печатает skill той же версии, что и установленный CLI, а `giftsofprometheus skill --path` — путь к его папке, чтобы сделать ссылку. Обе команды печатают Markdown и путь как есть, даже с `--json`.

Skill короткий: в нём основной цикл работы и правила ответа вкратце. Подробности по каждому виду задач лежат в темах, и агент читает нужную тему, когда она понадобилась: `giftsofprometheus skill topics` перечисляет темы, `skill read <тема>` печатает одну (`--lines 10:40` — только эти строки), `skill search <слова>` находит темы и строки, где слова запроса начинают слова текста (если таких строк нет — строки с большинством слов). Темы входят в пакет CLI и всегда совпадают с его версией.

Примеры запросов агенту:

- «Найди доклады про оценку качества агентов и перескажи, как команды строят evals».
- «Что рассказывали на AI Engineer про MCP в продакшене? Сохрани два самых практичных доклада».
- «Подбери доклады под мою задачу: переводим поддержку на голосового агента».

По инструкции skill агент меняет избранное и интересы только по вашей просьбе. Поиск и чтение ничего не сохраняют, не лайкают и не скрывают.

## Обновления

Установленный через npm CLI раз в сутки проверяет, не вышла ли новая версия, и после команды пишет в stderr строку `Update: …` с командой обновления. Запуски через `npx` не проверяются: они и так берут последнюю версию. Отключить проверку: `GIFTSOFPROMETHEUS_NO_UPDATE_CHECK=1` (в CI она выключена сама).

Так же раз в сутки CLI находит установленные копии skill в `.agents`, `.claude`, `.codex` и `.cursor` (в домашней папке и в текущем проекте) и сравнивает их по хешу с выпущенными версиями. Строка `description` при сравнении не учитывается, поэтому своё описание не мешает.

- `giftsofprometheus doctor` показывает версию CLI и статус каждой копии: `current`, `outdated`, `modified` (правили вручную) или `linked` (ссылка на папку из пакета).
- `giftsofprometheus skill update` заменяет устаревшие копии и сохраняет ваше описание. Копии, которые правили вручную, заменяются только с `--force`.

## Что есть в каталоге

**Конференции:** [AI Engineer World's Fair 2026](https://giftsofprometheus.com/events/ai-engineer-world-s-fair-2026?utm_source=github&utm_medium=readme&utm_campaign=cli), [AI Engineer World's Fair 2025](https://giftsofprometheus.com/events/ai-engineer-world-s-fair-2025?utm_source=github&utm_medium=readme&utm_campaign=cli), [AI Engineer Europe 2026](https://giftsofprometheus.com/events/ai-engineer-europe-2026?utm_source=github&utm_medium=readme&utm_campaign=cli), [Agentic Dev Conf 2026](https://giftsofprometheus.com/events/agentic-dev-conf-2026?utm_source=github&utm_medium=readme&utm_campaign=cli), [AI Engineer Code 2026](https://giftsofprometheus.com/events/ai-engineer-code-2026?utm_source=github&utm_medium=readme&utm_campaign=cli), [AI Engineer New York 2026](https://giftsofprometheus.com/events/ai-engineer-new-york-2026?utm_source=github&utm_medium=readme&utm_campaign=cli), [AI Engineer NYC 2026 Online Talks](https://giftsofprometheus.com/events/ai-engineer-nyc-2026-online-talks?utm_source=github&utm_medium=readme&utm_campaign=cli), [AI Engineer World's Fair 2024](https://giftsofprometheus.com/events/ai-engineer-world-s-fair-2024?utm_source=github&utm_medium=readme&utm_campaign=cli), [AI Engineer Code 2025](https://giftsofprometheus.com/events/ai-engineer-code-2025?utm_source=github&utm_medium=readme&utm_campaign=cli), [AI Engineer Summit 2025](https://giftsofprometheus.com/events/ai-engineer-summit-2025?utm_source=github&utm_medium=readme&utm_campaign=cli), [AI Engineer Summit 2023](https://giftsofprometheus.com/events/ai-engineer-summit-2023?utm_source=github&utm_medium=readme&utm_campaign=cli), [BAAI Conference 2026 · 北京智源大会](https://giftsofprometheus.com/events/baai-conference-2026?utm_source=github&utm_medium=readme&utm_campaign=cli), [Apsara Conference 2026 · 云栖大会](https://giftsofprometheus.com/events/apsara-conference-2026?utm_source=github&utm_medium=readme&utm_campaign=cli).

**Темы:**

| Раздел | Подтемы |
|---|---|
| Разработка с AI-агентами | [кодинг-агенты](https://giftsofprometheus.com/topics/coding-agents?utm_source=github&utm_medium=readme&utm_campaign=cli), [код-ревью и тесты](https://giftsofprometheus.com/topics/code-review-verification?utm_source=github&utm_medium=readme&utm_campaign=cli), [harness и skills](https://giftsofprometheus.com/topics/harness-skills?utm_source=github&utm_medium=readme&utm_campaign=cli), [спеки и SDD](https://giftsofprometheus.com/topics/spec-driven-development?utm_source=github&utm_medium=readme&utm_campaign=cli) |
| Архитектура агентов | [паттерны агентов](https://giftsofprometheus.com/topics/agent-patterns?utm_source=github&utm_medium=readme&utm_campaign=cli), [мультиагентность](https://giftsofprometheus.com/topics/multi-agent-orchestration?utm_source=github&utm_medium=readme&utm_campaign=cli), [контекст и память](https://giftsofprometheus.com/topics/context-memory?utm_source=github&utm_medium=readme&utm_campaign=cli), [MCP и A2A](https://giftsofprometheus.com/topics/tools-protocols?utm_source=github&utm_medium=readme&utm_campaign=cli) |
| Данные и знания | [RAG и эмбеддинги](https://giftsofprometheus.com/topics/rag-search?utm_source=github&utm_medium=readme&utm_campaign=cli), [документы и OCR](https://giftsofprometheus.com/topics/documents-ocr?utm_source=github&utm_medium=readme&utm_campaign=cli), [графы знаний](https://giftsofprometheus.com/topics/knowledge-graphs?utm_source=github&utm_medium=readme&utm_campaign=cli) |
| Качество и эксплуатация | [evals и бенчмарки](https://giftsofprometheus.com/topics/evals-benchmarks?utm_source=github&utm_medium=readme&utm_campaign=cli), [observability](https://giftsofprometheus.com/topics/observability-tracing?utm_source=github&utm_medium=readme&utm_campaign=cli), [инфраструктура](https://giftsofprometheus.com/topics/infrastructure-reliability?utm_source=github&utm_medium=readme&utm_campaign=cli) |
| Безопасность | [governance](https://giftsofprometheus.com/topics/security-governance?utm_source=github&utm_medium=readme&utm_campaign=cli), [доступ и секреты](https://giftsofprometheus.com/topics/access-auth?utm_source=github&utm_medium=readme&utm_campaign=cli), [песочницы](https://giftsofprometheus.com/topics/sandboxes-execution?utm_source=github&utm_medium=readme&utm_campaign=cli) |
| Модели | [обучение и RL](https://giftsofprometheus.com/topics/training-rl?utm_source=github&utm_medium=readme&utm_campaign=cli), [инференс и открытые модели](https://giftsofprometheus.com/topics/inference-open-models?utm_source=github&utm_medium=readme&utm_campaign=cli), [world models и роботы](https://giftsofprometheus.com/topics/world-models-robotics?utm_source=github&utm_medium=readme&utm_campaign=cli) |
| Интерфейсы и модальности | [голосовые агенты](https://giftsofprometheus.com/topics/voice-speech?utm_source=github&utm_medium=readme&utm_campaign=cli), [мультимодальность](https://giftsofprometheus.com/topics/multimodal-media?utm_source=github&utm_medium=readme&utm_campaign=cli), [computer use](https://giftsofprometheus.com/topics/computer-use?utm_source=github&utm_medium=readme&utm_campaign=cli), [UX AI-продуктов](https://giftsofprometheus.com/topics/ai-ux-design?utm_source=github&utm_medium=readme&utm_campaign=cli) |
| AI-продукт и бизнес | [запуск продукта](https://giftsofprometheus.com/topics/product-launch-growth?utm_source=github&utm_medium=readme&utm_campaign=cli), [экономика](https://giftsofprometheus.com/topics/pricing-economics?utm_source=github&utm_medium=readme&utm_campaign=cli), [отраслевые применения](https://giftsofprometheus.com/topics/industry-applications?utm_source=github&utm_medium=readme&utm_campaign=cli), [автоматизация](https://giftsofprometheus.com/topics/business-automation?utm_source=github&utm_medium=readme&utm_campaign=cli), [агентная коммерция](https://giftsofprometheus.com/topics/agentic-commerce?utm_source=github&utm_medium=readme&utm_campaign=cli) |
| AI в компании и карьера | [внедрение AI](https://giftsofprometheus.com/topics/ai-adoption-org?utm_source=github&utm_medium=readme&utm_campaign=cli), [карьера и стартапы](https://giftsofprometheus.com/topics/careers-startups?utm_source=github&utm_medium=readme&utm_campaign=cli) |

## Команды

В терминале команды печатают текст для человека: списки докладов с номерами и ссылками, транскрипт с главами и таймкодами, подсказку со следующей командой. Когда CLI запускает агент (Claude Code, Codex, Cursor, Gemini CLI, OpenCode и другие, по их переменным окружения) или вывод идёт в pipe, любая команда печатает компактный JSON. Режим можно задать явно: `--json`, `--text` или `-o text|json`, либо переменной `GOP_OUTPUT`. `doctor` показывает выбранный режим и причину. В stdout тогда только данные, а ошибка уходит в stderr одним документом `{"error":{"message","status","code","nextStep"}}`: `code` и `nextStep` приходят от сервиса, когда он их знает, а ошибку вызова CLI помечает кодом `invalid_usage`. `status` — HTTP-статус ответа сервиса, а у ошибки самого CLI — код выхода (2 у `invalid_usage`). JSON в stderr бывает только при ненулевом коде выхода; после успешной команды там только строки-подсказки. Поле `feedback` — готовая команда `giftsofprometheus feedback`, которой агент может рассказать проекту, где CLI его подвёл. Оно есть только у сбоев самого CLI: исключение, ответ, который CLI не смог прочитать, или ошибка сервиса 5xx без кода. У ответов сервиса с кодом, сетевых ошибок и ошибок вызова его нет. С отзывом уходят текст, команда, версия CLI и имя агента, а если вы вошли, то и сессия: проект видит, чей это отзыв. Данных пользователя и его проекта в тексте быть не должно.

Код выхода говорит, кто действует дальше:

| Код | Значение |
|---|---|
| 0 | Готово |
| 1 | Ошибка: причина в `message` и `code` ошибки в stderr. Вход, который закончился без сессии (пользователь отказал или код истёк), печатает итог в stdout: `signedIn: false`, `status`, `message` |
| 2 | Неверный вызов: неизвестная команда, флаг или значение (код `invalid_usage`) или запрос, который сервис отклонил как неверный (`invalid_request`, `invalid_rec_id`, `unknown_topic` и другие). Агент исправляет вызов сам |
| 3 | Нужен человек: вход, подтверждение в браузере или в Telegram, согласие на публикацию. Агент передаёт ссылку или вопрос и заканчивает ход |
| 4 | Человек ещё не ответил: в выводе команда, которая продолжит ожидание |
| 130 | Прервано Ctrl-C |

`--no-fail` превращает 1, 3 и 4 в 0, например для CI; ошибка печатается как обычно. `--raw` печатает ответ сервиса как он пришёл, без обработки CLI. Удаление страницы и публикация для поисковиков требуют `--confirm`, без него CLI ничего не отправляет и выходит с кодом 3. `share create`, `share update` и `profile update` с `--dry-run` проверяют ввод (заголовок до 200 символов, вопрос до 4000, файл до 5 МБ) и показывают, что было бы отправлено; вход и секреты в тексте сервис проверяет только при настоящем вызове. `-` читает текст из pipe, не из терминала, и не больше, чем принимает команда. После обрыва соединения или ответа 502, 503 или 504 от прокси CLI сам повторяет запрос два раза.

<!-- commands:start -->
| Команда | Что делает | Аккаунт |
|---|---|---|
| `login [--start] [--wait] [--timeout <seconds>]` | Подключить CLI к аккаунту через подтверждение в браузере. `--start` сразу печатает ссылку, код и следующий шаг для агента, `--wait` ждёт подтверждения |  |
| `logout` | Отключить это устройство от аккаунта |  |
| `whoami` | Текущий аккаунт | ✓ |
| `doctor` | Проверить настройку, сервис, вход, версию, установленный skill и режим вывода |  |
| `commands` | Все команды с аргументами, флагами, примерами и кодами выхода: справочник для агента |  |
| `ask <query> [--q <query>…] [--limit <n>] [--per-talk <n>]` | Фрагменты транскриптов с цитатами и ссылками на секунду; `--q` повторяется до двух раз. Если ничего не нашлось, подсказка `Next:` говорит агенту не повторять поиск другими словами | ✓ |
| `talks list [--page <page>] [--topic <slug>] [--event <slug>] [--organizer <slug>]` | Каталог по страницам: весь или доклады одного организатора, конференции или темы | по желанию |
| `talks search <query> [--page <page>] [--topic <slug>] [--event <slug>] [--organizer <slug>]` | Поиск опубликованных докладов по 1–3 ключевым словам в названии, описании, спикере и теме; на первой странице — организаторы, конференции, спикеры и темы, чьи названия совпали с запросом, а при слабом результате — более короткие запросы из тех же слов | по желанию |
| `talks get <slug-or-id>` | Доклад с описанием, спикерами (компания и должность), темами и видео |  |
| `talks content <slug-or-id> [--rec-id <recId>] [--from <time>] [--to <time>] [--outline] [--slides]` | Транскрипт на языке доклада: целиком, отрезок (`--from 12:30 --to 18:00`) или только спикеры и главы (`--outline`, не считается чтением доклада) | ✓ |
| `talks similar <slug-or-id>` | До четырёх похожих докладов, у каждого причина | по желанию |
| `talks react <slug-or-id> <reaction> [--rec-id <recId>]` | Отметить, понравился ли доклад; учитывается в подборке | ✓ |
| `favorites list [--page <page>] [--limit <limit>]` | Ваше избранное | ✓ |
| `favorites add <slug-or-id> [--rec-id <recId>]` | Добавить доклад в избранное | ✓ |
| `favorites remove <slug-or-id>` | Убрать доклад из избранного | ✓ |
| `profile get` | Ваши интересы, темы из вашей активности и текущая задача | ✓ |
| `profile update [--interest <topic=level>…] [--remove-interest <topic>…] [--query-text <text>] [--dry-run]` | Изменить интересы (`high`, `interested`, `not_interested`) или добавить задачу; остальное не меняется. `--dry-run` показывает, что будет сохранено | ✓ |
| `onboarding topics` | Темы для выбора интересов |  |
| `onboarding deck [--interest <topic=level>…] [--query-text <text>]` | Новый черновик по темам (`interested`, `not_interested`) и до 8 пронумерованных докладов для оценки |  |
| `onboarding react <answers...>` | Оценить доклады из колоды по номерам и получить рекомендации, к которым они ведут |  |
| `onboarding finish [--query-text <text>]` | Сохранить черновик в аккаунт | ✓ |
| `inbox [--include-read]` | Входящие агента: новости проекта и письмо недели, если вы на них подписались. Выданные сообщения считаются прочитанными | ✓ |
| `inbox subscribe [--mailing <name>]` | Включить входящие агента; почта — `mailings set`, Telegram — `telegram connect` | ✓ |
| `inbox unsubscribe [--mailing <name>]` | Выключить входящие агента | ✓ |
| `mailings` | Рассылки по каналам: почта, инбокс агента, Telegram | ✓ |
| `mailings set <mailing> <state> [--channel <channel>]` | Включить или выключить письмо недели и новости проекта на почте или в инбоксе агента | ✓ |
| `telegram connect [--wait] [--timeout <seconds>]` | Одноразовая ссылка на бота: откройте её в Telegram и нажмите Start, рассылки начнут приходить туда. С `--wait` ждёт подключения | ✓ |
| `telegram status [--wait] [--timeout <seconds>]` | Подключён ли Telegram и какие рассылки в нём включены | ✓ |
| `suggest <text...> [--link <url>…] [--query <query>]` | Рассказать редактору, каких докладов не хватает в каталоге: задача, тема или ссылки на видео; `-` читает текст из stdin. Не больше 5 запросов в сутки | ✓ |
| `feedback <text...> [--command <command>]` | Сообщить проекту, где CLI подвёл агента: непонятная ошибка, нет нужного флага, странный результат. Без входа отзыв анонимный, со входом уходит с сессией: проект видит, чей он. В ошибке JSON о сбое CLI есть готовая команда | по желанию |
| `feed` | Подборка по вашему профилю | ✓ |
| `share create --title <title> --question <question> --file <path> [--dry-run]` | Загрузить ответ агента черновиком страницы: его видите только вы. Печатает ссылку на предпросмотр и что стоит проверить. `--file -` читает stdin, `--dry-run` только проверяет | ✓ |
| `share publish <id> [--visibility <mode>] [--password <password>] [--confirm]` | Опубликовать черновик: по ссылке (по умолчанию), по ссылке и паролю или публично для поисковиков | ✓ |
| `share list` | Ваши страницы: черновики и опубликованные | ✓ |
| `share get <id>` | Одна страница с её вопросом и Markdown | ✓ |
| `share update <id> [--title <title>] [--question <question>] [--file <path>] [--dry-run]` | Заменить содержимое страницы; адрес тот же. `--dry-run` только проверяет | ✓ |
| `share visibility <id> <mode> [--password <password>] [--confirm]` | Сменить доступ к опубликованной странице | ✓ |
| `share delete <id> [--confirm]` | Удалить страницу; нужен `--confirm` после согласия пользователя | ✓ |
| `request <path>` | GET-запрос только на чтение к `/api/knowledge/…` или `/api/account/…`; печатает ответ сервиса как JSON | зависит от пути |
| `skill [--path]` | Skill для агента той же версии, что CLI |  |
| `skill update [--force]` | Обновить установленные копии skill до версии CLI |  |
| `skill topics` | Темы skill: подробности по каждому виду задач |  |
| `skill read <topic> [--lines <from:to>]` | Прочитать тему skill целиком или строки `--lines` |  |
| `skill search <words...>` | Найти темы skill и строки со словами запроса |  |
| `skill personalize --file <path> [--reading <answer>]` | Добавить ваши темы в описание skill: интересы, а с вашего согласия и темы из вашей активности | ✓ |
<!-- commands:end -->

## Настройки

| Переменная | По умолчанию | |
|---|---|---|
| `GIFTSOFPROMETHEUS_URL` | `https://giftsofprometheus.com` | Адрес сервиса. HTTP без TLS разрешён только для `localhost` |
| `XDG_CONFIG_HOME` | `~/.config` | Где хранится сессия; относительный путь игнорируется |
| `GOP_OUTPUT` | не задана | `json` или `text`: режим вывода, если не задан флагом |
| `GOP_AGENT` | не задана | `0` выключает определение агента, `1` включает его, даже если CLI не узнал агента |
| `NO_COLOR` | не задана | Любое значение отключает жирный и приглушённый текст в выводе. Цвет бывает только в терминале у человека |
| `GOP_NO_TELEMETRY`, `DO_NOT_TRACK` | не заданы | `1` (любое значение, кроме пустого, `0` и `false`) выключает отчёт о запуске и номер чата, см. «Телеметрия» и «Номер чата» |

## Телеметрия

После каждой команды CLI отправляет сервису короткий отчёт о запуске (`POST /api/knowledge/telemetry`): какие команды нужны агентам и людям, где они ошибаются в вызове и какие версии ещё работают. В отчёте только имена и числа:

| Поле | Что это |
|---|---|
| `command` | Команда, например `talks search`; пустая строка, если вызов не назвал известной команды |
| `exitCode` | Код выхода до `--no-fail`, в том числе 130 после Ctrl-C |
| `error` | Только у неудачного запуска: код ошибки сервиса или CLI (`invalid_usage`, `unknownOption`, `missingArgument`, `network` и другие), не текст сообщения; код, которого эта версия CLI не знает, уходит как `other` |
| `durationMs` | Сколько миллисекунд шёл запуск |
| `options` | Имена переданных опций без значений, например `["json", "page"]`; неизвестные опции не попадают |
| `version` | Версия CLI |
| `agent` | Агент, которого определил CLI (`claude-code`, `codex` и другие, как для режима вывода), или `null`, если агент не определён: человек, скрипт или незнакомый агент |
| `output` | Режим вывода: `json` или `text` |
| `os`, `node` | Платформа (`process.platform`) и старшая версия Node.js |
| `results` | Только у `talks search`, `ask` и `skill search`: сколько нашлось |

Отчёт никогда не содержит значений опций и аргументов: ни запросов поиска, ни slug, ни путей, ни текста. Его отправляет отдельный фоновый процесс, поэтому команда не ждёт сервиса и не падает из-за него: файлы сессии и установки он читает сам, всё вместе с запросом занимает не больше 3 секунд, одна попытка без повторов, ошибки не видны. С отчётом уходят те же заголовки, что и с запросами CLI: версия в `User-Agent`, случайный id установки (`X-Client-Id`) и сессия, если вы вошли, поэтому отчёт связан с аккаунтом. Сессия уходит только на `/api/knowledge/telemetry` того сервиса, для которого получена. `--help` и `--version` не отправляются, отчёт не отправляется и на адрес без HTTPS вне `localhost` или с путём. `doctor` показывает, включён ли отчёт и чем выключен.

Выключить: `GOP_NO_TELEMETRY=1` или `DO_NOT_TRACK=1` для всех запусков, флаг `--no-telemetry` для одного. Вместе с отчётом выключается и номер чата.

### Номер чата

Если CLI запущен агентом, запросы к `/api/knowledge/` несут заголовок `X-Conversation-Id`: номер чата, из которого они сделаны. По нему сервис видит, какие поиски были в одном чате, и точнее понимает, над чем вы работаете. Если вы вошли, сервис хранит номер рядом с поиском.

Номер – это 32 знака SHA-256 от идентификатора сессии, который агент сам кладёт в окружение: `CLAUDE_CODE_SESSION_ID`, `CODEX_SESSION_ID` (или `CODEX_THREAD_ID`), `OPENCODE_SESSION_ID`. Хеш считается на вашей машине, сам идентификатор и переписка никуда не отправляются. Если агент не задаёт такую переменную или CLI запустил человек, заголовка нет, и всё работает как обычно.

Выключить можно так же, как отчёт: `GOP_NO_TELEMETRY=1`, `DO_NOT_TRACK=1` или `--no-telemetry`.

## Разработка

```bash
pnpm install
pnpm check      # линтер с правилами качества, форматирование, типы (tsrs), сборка и тесты
node dist/index.js --help
```

Устройство репозитория и что обновлять при каждом изменении — в [AGENTS.md](AGENTS.md).

## Участие

Об ошибках пишите в [Issues](https://github.com/giftsofprometheus/giftsofprometheus-cli/issues), идеи и вопросы — в [Discussions](https://github.com/giftsofprometheus/giftsofprometheus-cli/discussions). Pull requests репозиторий не принимает, подробнее в [CONTRIBUTING.md](CONTRIBUTING.md). Об уязвимостях сообщайте приватно, как описано в [SECURITY.md](SECURITY.md).

## Лицензия

Код CLI — [Apache-2.0](LICENSE). Каталог, описания и транскрипты принадлежат [Дарам Прометея](https://giftsofprometheus.com/?utm_source=github&utm_medium=readme&utm_campaign=cli) и авторам докладов.

---

<p align="center">
  <a href="https://giftsofprometheus.com/?utm_source=github&amp;utm_medium=readme&amp;utm_campaign=cli"><b>giftsofprometheus.com</b></a> — мировые знания об ИИ на русском
</p>
