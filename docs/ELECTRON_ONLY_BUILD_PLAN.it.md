# Build solo per Electron

[English](ELECTRON_ONLY_BUILD_PLAN.md) · [Русский](ELECTRON_ONLY_BUILD_PLAN.ru.md)

Approvato il 19/12/2026. Sostituire le distribuzioni del sito e a file unico con i pacchetti Electron locali per Windows x64 e macOS arm64. Mantenere Vite per la compilazione del renderer e conservare il formato dei disegni e il comportamento dell'applicazione desktop.

- [x] Rimuovere la configurazione Vite autonoma e gli script di distribuzione web e a file unico. Usare `build:renderer` per i file interni in `dist/` utilizzati da `desktop`, `package:win` e `package:mac`. Rimuovere le attività obsolete di VS Code e il risultato della build a file unico (`package.json`, `vite*.config.ts`, `tsconfig.json`, `.vscode/tasks.json`).
- [x] Rimuovere i workflow di pubblicazione del sito e delle release, le risorse PWA, la registrazione e l'aggiornamento della versione del service worker. Conservare il plugin incluso, le risorse locali dell'interfaccia, le licenze e la documentazione. Adeguare i test dei plugin coinvolti e conservare il comportamento di caricamento desktop (`public/`, `index.html`, `src/main.ts`, `src/plugins/`, `src/i18n/`, `tests/`).
- [x] Aggiornare CI, istruzioni di verifica e documentazione pubblica corrente in tutte e tre le lingue, compresi la guida integrata dei plugin e i suggerimenti per il salvataggio e i plugin desktop. Registrare la nuova modalità di distribuzione nei piani di implementazione e delle attività successive. Conservare i risultati storici.
- [x] Eseguire i controlli dei tipi, lint, formattazione e i test dell'editor e di Electron. Creare entrambi i pacchetti desktop e verificare l'avvio e le risorse offline su macOS con un profilo isolato. Aggiornare Graphify.

## Verifiche

- Superati TypeScript, ESLint, 1204 test Vitest e 37 test Electron. Prettier ha segnalato tre problemi preesistenti in `.vscode/settings.json`, `AGENTS.md` e `docs/SVG_Prompt.md`; i file modificati hanno superato il controllo.
- I pacchetti Windows x64 e macOS arm64 sono stati creati e il loro contenuto è stato verificato. Entrambi includono il renderer, le risorse locali di Web Awesome, il plugin incluso, la documentazione e le licenze. Le risorse PWA e della build a file unico sono assenti. L'avvio nativo su Windows non è stato verificato su macOS.
- L'applicazione macOS pacchettizzata (Electron 45.8.1) è stata avviata con un profilo isolato e le richieste esterne bloccate. L'editor, le risorse locali, l'attivazione e la disattivazione del plugin e la guida integrata nelle tre lingue hanno funzionato. Graphify è stato aggiornato.
