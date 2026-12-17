# Документация проекта

Веди документацию проекта на английском, итальянском и русском. При создании документа или изменении его содержания обновляй все три версии в рамках одной правки. Используй схему имён и ссылки между переводами из [руководства для участников](CONTRIBUTING.ru.md#документация).

## Работа команды

Прочитай инструкции в файле `.codex/CREW.md` перед работой.

Для разработки и любых правок кода в этом репозитории после утверждения плана всегда подключай команду X-Dev и веди работу по `.codex/CREW.md`. Это постоянное поручение пользователя на командную работу по коду. Самостоятельные задачи по анализу и правке инструкций выполняй без запуска команды, если пользователь отдельно его не поручил.

## graphify

This project has a knowledge graph at graphify-out/ with god nodes, community structure, and cross-file relationships.

When the user types `/graphify`, use the installed graphify skill or instructions before doing anything else.

Rules:
- For codebase questions, first run `graphify query "<question>"` when graphify-out/graph.json exists. Use `graphify path "<A>" "<B>"` for relationships and `graphify explain "<concept>"` for focused concepts. These return a scoped subgraph, usually much smaller than GRAPH_REPORT.md or raw grep output.
- Dirty graphify-out/ files are expected after hooks or incremental updates; dirty graph files are not a reason to skip graphify. Only skip graphify if the task is about stale or incorrect graph output, or the user explicitly says not to use it.
- If graphify-out/wiki/index.md exists, use it for broad navigation instead of raw source browsing.
- Read graphify-out/GRAPH_REPORT.md only for broad architecture review or when query/path/explain do not surface enough context.
- After modifying code, run `graphify update .` to keep the graph current (AST-only, no API cost).
- A committed graphify-out/graph.json is rewritten whole on every build, so a large diff to it in a pull request is expected. Do not flag it as churn or suggest skipping the graph rebuild or its hooks.

## Требования и согласование изменений

- Сначала определи, что поручено сейчас: объяснить, исследовать, предложить план, реализовать, проверить, установить или закоммитить. «Добавь в план», ответ на уточнение, согласие с отдельным пунктом и просьба составить описание коммита разрешают только соответствующее действие. Если поручена диагностика с прогоном, выполняй её на тестовой копии.
- Для разработки и любых правок кода, включая тесты и скрипты, применяй `plan-first`. Уточни только вопросы, влияющие на результат, и дождись ответов. Затем покажи план: текущее и ожидаемое поведение, изменяемые файлы, порядок операций и способ проверки. Начинай правки и подключай X-Dev только после явного утверждения конкретного плана. После согласования сохрани план в `docs/` по правилам навыка.
- Сверяй решения с поручением, последним уточнением пользователя и утверждённым планом. Указывай отдельно, что подтверждено кодом или наблюдением, что согласовано пользователем и что ты предлагаешь. Отсутствие требования в плане не даёт разрешения придумать исключение для старых данных, запасной режим или новый способ хранения.
- Вынеси на согласование до правок всё, что меняет наблюдаемое поведение или данные: порядок сохранения и обработки ошибок, статусы и доступность команд, состав и пути файлов, поведение старых версий и охват смежных команд. Если это выяснилось после старта, приостанови затронутую часть, опиши расхождение и дождись утверждения поправки к плану. Если уже вышел за его рамки, сразу назови конкретные файлы и правки. Сохрани чужие изменения. Внутренние детали реализации в пределах утверждённого плана решай самостоятельно.
- Применяй бритву Оккама и YAGNI. Переиспользуй существующую реализацию. Если выгрузка и окно сравнения должны применять одно правило сравнения, обе команды вызывают одну и ту же процедуру. Обосновывай промежуточную копию, дополнительный режим или новый слой конкретной операцией либо согласованным сценарием восстановления.