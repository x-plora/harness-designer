# Piano di sincronizzazione del repository

[English](REPOSITORY_SYNC_PLAN.md) · [Русский](REPOSITORY_SYNC_PLAN.ru.md)

Approvato dall'utente il 2026-12-21. Il ramo locale `main` era su `adaca44`, due commit avanti e venti indietro rispetto a `origin/main` (`fe7d9dd`). L'albero di lavoro era pulito. Il merge conserva entrambe le cronologie.

- [x] Aggiornare i riferimenti di `origin` e individuare i conflitti conservando i commit locali.
- [x] Avviare il merge. Conservare l'attività locale di verifica predefinita della libreria in `.vscode/tasks.json`.
- [x] Risolvere `src/core/document-components.ts` e `tests/library-snapshots.test.ts`, conservando il recupero locale delle immagini dei termorestringenti e l'aggiornamento remoto di connettori e terminali.
- [x] Risolvere `src/render/connector-end-protection.ts` e `tests/connector-end-protection-render.test.ts`, conservando il raggruppamento locale dei termorestringenti e le terminazioni condivise, le quantità e la disposizione delle tabelle remote.
- [x] Eseguire la revisione X-Dev, i test, il controllo dei tipi, il lint, la compilazione del renderer e la verifica della libreria. Aggiornare Graphify.

Risultati prima del commit di merge. La revisione X-Dev non ha rilevato errori di integrazione. Superati tutti i 1501 test Vitest e 127 test desktop, TypeScript, ESLint, la compilazione del renderer, la compilazione e la verifica della libreria (368 componenti), Prettier per i file modificati e `git diff --check`. Il controllo completo con Prettier ha segnalato tre problemi preesistenti in `.codex/CREW.md`, `.vscode/settings.json` e `docs/SVG_Prompt.md`, identici a `origin/main`. Graphify è stato aggiornato. La verifica manuale dell'interfaccia e l'avvio nativo su Windows erano esclusi da questa verifica.

Operazioni Git finali. Registrare il merge risolto e le tre versioni linguistiche del piano, inviare `main` a `origin` e verificare la sincronizzazione.
