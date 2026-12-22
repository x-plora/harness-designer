[English](MACOS_TEST_TMPDIR_PLAN.md) | [Italiano](MACOS_TEST_TMPDIR_PLAN.it.md)

# План: исправить файловый desktop-тест на macOS

- **Сейчас:** `missing restored sources retain their capability and protection without being recreated` падает с `stale`, потому что временная папка доступна через символьную ссылку.
- **Ожидается:** тест проходит, поведение приложения не меняется.
- **Файл:** `electron/files.test.mjs`.

## Шаги

1. [x] В `fixture` привести временную папку через `fs.realpath` сразу после `mkdtemp`.

## Проверка

Запустить `npm run test:desktop` с обычным `TMPDIR`.

Результат: пройден 131 тест из 131.
