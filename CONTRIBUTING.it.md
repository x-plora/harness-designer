# Contribuire

[English](CONTRIBUTING.md) · [Русский](CONTRIBUTING.ru.md)

Questa guida spiega come avviare il progetto e quali convenzioni seguire quando si contribuisce.

## Per iniziare

Serve Node 22.12 o successivo. L’editor usa TypeScript e Web Awesome Free 3.16 (MIT), integrato localmente da Vite. I pacchetti desktop includono anche Electron.

```bash
npm install
npm run desktop
npm test           # Vitest
npm run typecheck  # tsc senza generare file
npm run lint       # ESLint
npm run format     # Prettier
npm run build:renderer # verifica dei tipi e renderer interno in dist/
```

I comandi `desktop`, `package:win` e `package:mac` compilano automaticamente la libreria di componenti. Usa `npm run library:build` per compilarla o aggiornarla indipendentemente dal renderer. Consulta la [documentazione delle librerie di componenti](docs/COMPONENT_LIBRARY.it.md) per la verifica e l’installazione e le [istruzioni di build](docs/DEPLOY.it.md) per la creazione dei pacchetti.

## Convenzioni

**Ogni modifica al documento passa da `store.edit(...)`.** Per i trascinamenti e la digitazione continua si usano `store.beginLive()`, `store.live(...)` e `store.endLive()`. In questo modo ogni modifica viene salvata e si annulla in un solo passo. `store.edit` registra il passo solo se il documento cambia davvero.

**Il ridisegno è differito.** `renderer.requestRedraw()` accorpa i ridisegni completi in un unico fotogramma. Le modifiche a `doc` ricostruiscono il disegno. Durante la navigazione i renderer riutilizzano gli elementi SVG esistenti e aggiornano il contenuto che dipende dalla vista.

**Ogni stringa visibile all’utente passa da `t("chiave")`.** Aggiungi ogni nuova chiave a `i18n/it.ts`, `i18n/en.ts` e `i18n/ru.ts`. Il test `tests/i18n.test.ts` rileva le chiavi mancanti.

**Integra localmente i componenti e le risorse dell’interfaccia.** Includi nella build i componenti di Web Awesome e le icone di sistema, così l’editor funziona offline. Usa gli strumenti condivisi in `ui/form-controls.ts`, `ui/focus.ts` e `ui/dialogs.ts` per controlli e dialoghi standard. Le liste con ricerca e le tabelle usano HTML e SVG propri dell’editor.

**`normalizeDoc` è il punto di ingresso.** I dati in ingresso, da file aperti, salvataggi automatici o plugin, passano da qui. Gli altri moduli possono quindi dare per scontato che i riferimenti siano validi.

**I commenti spiegano il motivo delle scelte.** Documenta i vincoli, le particolarità dei browser e le decisioni che il codice da solo non rende evidenti.

**Il rilevamento dei clic** usa gli attributi `data-ent` (`node|segment|inline|table`) e `data-id` degli elementi SVG. Le celle delle tabelle hanno anche `data-row` e `data-col`.

**Per i suggerimenti usa `data-tip`.** Il tooltip condiviso di Web Awesome supporta i controlli negli shadow root e nei dialoghi modali. Le parentesi finali indicano una scorciatoia visualizzata come tasti, come in `"Annulla (Ctrl+Z)"`.

**Le barre di scorrimento sono nascoste**, ma si può comunque scorrere. Se il contenuto rischia di essere tagliato, mandalo a capo.

**I colori sono definiti in `styles/app.css`**, sotto `:root[data-theme=…]`. Usa le variabili nei moduli. Il disegno ha una palette propria in `render/palette.ts`. Leggi `palette()` a ogni tratto per usare i colori del tema attivo. `withPaper(...)` imposta uno sfondo bianco per l'esportazione e la stampa, perché il disegno del cablaggio si stampa su carta bianca.

## Documentazione

Mantieni tutta la documentazione del progetto in inglese, italiano e russo. Tieni le tre versioni nella stessa cartella e usa lo stesso nome di base. Per esempio, usa `README.md` per l'inglese, `README.it.md` per l'italiano e `README.ru.md` per il russo. All'inizio di ogni documento inserisci i collegamenti alle altre due versioni.

Quando aggiungi un documento o ne modifichi il contenuto, aggiorna tutte e tre le versioni nella stessa modifica. Verifica che istruzioni, esempi e collegamenti corrispondano nelle tre lingue.

## Prima di aprire una pull request

```bash
npm run typecheck && npm run lint && npm test && npm run test:desktop && npm run build:renderer && npm run library:build && npm run library:verify
```

Raggruppa in ogni commit una sola modifica logica e spiegane il motivo nel messaggio.
