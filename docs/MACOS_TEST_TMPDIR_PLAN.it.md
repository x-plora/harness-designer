[English](MACOS_TEST_TMPDIR_PLAN.md) | [Русский](MACOS_TEST_TMPDIR_PLAN.ru.md)

# Piano: correggere il test desktop sui file in macOS

- **Comportamento attuale:** `missing restored sources retain their capability and protection without being recreated` fallisce con `stale` perché la cartella temporanea è raggiunta tramite un collegamento simbolico.
- **Comportamento atteso:** il test passa; il comportamento dell'applicazione non cambia.
- **File:** `electron/files.test.mjs`.

## Passaggi

1. [x] In `fixture`, risolvere la cartella temporanea con `fs.realpath` subito dopo `mkdtemp`.

## Verifica

Eseguire `npm run test:desktop` con il `TMPDIR` predefinito.

Risultato: 131 test superati su 131.
