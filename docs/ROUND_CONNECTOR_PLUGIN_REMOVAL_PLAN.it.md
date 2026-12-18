# Rimozione del plugin del connettore circolare

[English](ROUND_CONNECTOR_PLUGIN_REMOVAL_PLAN.md) · [Русский](ROUND_CONNECTOR_PLUGIN_REMOVAL_PLAN.ru.md)

Approvato il 19/12/2026. L'unico plugin incluso registra un simbolo per connettore circolare DIN e codici colore già presenti nella tavolozza del core. Integrare il simbolo nell'editor e conservare l'API di estensione.

- [x] Spostare il simbolo `round` in `src/render/connectors.ts`, conservando identificatore, geometria, ruolo del corpo e distanza della punta. Usare l'helper SVG esistente. Localizzare il nome del simbolo nei tre dizionari. I riferimenti a `round` nei JSON esistenti continuano a funzionare indipendentemente dalle preferenze precedenti del plugin. I codici DIN restano disponibili nella tavolozza dei colori esistente.
- [x] Rimuovere `public/plugins/connettore-tondo.js`, la sua registrazione in `src/main.ts` e i metadati specifici in `src/plugins/host.ts` e nei dizionari. Adeguare i test interessati, conservando la copertura generica di PluginAPI e la gestione dei plugin inclusi ritirati.
- [x] Rimuovere l'accesso al pannello Plugin vuoto dalla barra degli strumenti, dalla tavolozza dei comandi e dal menu Strumenti nativo (`src/ui/topbar.ts`, `src/ui/commands.ts`, `src/ui/desktop-menu.ts`). Conservare l'API di estensione e la relativa implementazione.
- [x] Aggiornare la documentazione corrente in inglese, italiano e russo. Conservare i risultati storici. Verificare il disegno del simbolo e la riapertura di vecchi JSON, i colori DIN, l'assenza del plugin e dei suoi comandi, i tipi, lint, formattazione, i test Vitest ed Electron, entrambi i pacchetti e l'avvio nativo su macOS. Aggiornare Graphify.

## Verifiche

- Superati TypeScript, ESLint, 1207 test Vitest e 37 test Electron in una copia isolata contenente solo questa modifica. I file modificati hanno superato il controllo di formattazione. Restano i tre problemi preesistenti di Prettier nei file estranei all'attività.
- Entrambi i pacchetti desktop sono stati verificati e collocati in `dist-desktop/`. Nessuno contiene `connettore-tondo.js`. Su macOS arm64 è stato aperto e riaperto un disegno di prova in versione 2 con un corpo DIN precedente e il simbolo `round`. In entrambi i casi sono stati conservati la geometria del simbolo e tutti gli otto codici colore DIN, anche con una preferenza del plugin disattivata salvata nel profilo. Il percorso del file è stato fornito tramite l'adattatore di test della finestra di sistema. I byte originali sono rimasti intatti, i comandi dei plugin erano assenti e le richieste di rete esterne bloccate. L'avvio nativo su Windows non è stato verificato. Graphify è stato aggiornato.
