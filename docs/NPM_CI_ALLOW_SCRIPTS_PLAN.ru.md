# Сборка пакета при глобальном `allow-scripts` в npmrc

[English](NPM_CI_ALLOW_SCRIPTS_PLAN.md) · [Italiano](NPM_CI_ALLOW_SCRIPTS_PLAN.it.md)

`npm run package:win` падал сразу с `EALLOWSCRIPTS`: `npm run` экспортирует значение `allow-scripts` из глобального `~/.npmrc` дочерним скриптам как `npm_config_allow_scripts`, а npm 11.19 отклоняет env-слой `allow-scripts` во вложенном проектном `npm ci` и предлагает перенести записи в `package.json` или `.npmrc` проекта. Значение `frida` в профиле разработчика к этому проекту не относится, поэтому глобальную настройку не трогаем. Пользователь утвердил исправление в скриптах сборки.

- [x] Добавить `scripts/npm-ci.mjs`: копировать env без `npm_config_allow_scripts` и `NPM_CONFIG_ALLOW_SCRIPTS`, запускать `npm ci` с переданными аргументами через `npm_node_execpath` + `npm_execpath` (запасной путь — `npm`, на win32 с shell) и пробрасывать код выхода или сигнал.
- [x] В `package:win` и `package:mac` заменить вызов `npm ci --include=dev --no-audit --no-fund` на `node scripts/npm-ci.mjs --include=dev --no-audit --no-fund`. Остальные шаги и аргументы не меняются.
- [x] Проверить исходный сценарий командой `npm run package:win` до готового артефакта, прямой запуск helper без npm-обёртки, проброс ненулевого кода, `npx prettier --check scripts/npm-ci.mjs package.json` и `npm run lint`. Обновить граф кода.

Правка в `.npmrc` или `package.json` проекта исходный сценарий не закрывает: env-слой имеет приоритет и всё равно вызывает исключение. Политика `allowScripts` в проекте не задаётся, поэтому неописанные скрипты пакетов выполняются по умолчанию, включая postinstall `fsevents` на macOS.

Проверено: `npm run package:win` с `allow-scripts=frida` в глобальном npmrc дважды завершился с кодом 0, сборка дошла до `dist-desktop\Harness Designer-win32-x64`, `node scripts/smoke-desktop.mjs` вернул `HARNESS_SMOKE_OK win32 x64 packaged=true`, lockfile не изменился, `npm run lint` и Prettier без замечаний. Ограничения: на Windows запасной путь без `npm_execpath` печатает предупреждение DEP0190 (args и shell), `npm.cmd` без shell на Node 24 даёт `EINVAL`; перевод сигнала в код на win32 даёт 1; в `graphify-out` нет узлов `*.mjs`, поэтому `graphify update .` этот helper не индексирует.
