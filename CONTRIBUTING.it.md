# Contribuire

[English](CONTRIBUTING.md) · [Русский](CONTRIBUTING.ru.md)

Questa guida spiega come avviare il progetto e quali convenzioni seguire quando si contribuisce.

## Per iniziare

Serve Node 22.12 o successivo. Tutti gli strumenti qui sotto servono allo sviluppo. L'applicazione funziona senza dipendenze a runtime.

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # Vitest
npm run typecheck  # tsc senza generare file
npm run lint       # ESLint
npm run format     # Prettier
npm run build      # verifica dei tipi e sito statico in dist/
```

`npm run build:standalone` genera `dist-standalone/index.html`, un singolo file che si apre con un doppio clic e funziona senza un server.

## Convenzioni

**Ogni modifica al documento passa da `store.edit(...)`.** Per i trascinamenti e la digitazione continua si usano `store.beginLive()`, `store.live(...)` e `store.endLive()`. In questo modo ogni modifica viene salvata e si annulla in un solo passo. `store.edit` registra il passo solo se il documento cambia davvero.

**Il ridisegno è completo e differito.** `renderer.requestRedraw()` accorpa più richieste in un unico ridisegno al frame successivo. Ogni modifica a `doc` fa ridisegnare l'intero disegno. Questo semplifica la sincronizzazione con il documento.

**Ogni stringa visibile all'utente passa da `t("chiave")`.** Aggiungi ogni nuova chiave sia a `i18n/it.ts` sia a `i18n/en.ts`. Il test `tests/i18n.test.ts` rileva le chiavi mancanti.

**Zero dipendenze a runtime.** L'applicazione deve poter essere installata copiando una cartella via FTP e deve funzionare offline.

**`normalizeDoc` è il punto di ingresso.** I dati in ingresso, da file aperti, salvataggi automatici o plugin, passano da qui. Gli altri moduli possono quindi dare per scontato che i riferimenti siano validi.

**I commenti spiegano il motivo delle scelte.** Documenta i vincoli, le particolarità dei browser e le decisioni che il codice da solo non rende evidenti.

**Il rilevamento dei clic** usa gli attributi `data-ent` (`node|segment|inline|table`) e `data-id` degli elementi SVG. Le celle delle tabelle hanno anche `data-row` e `data-col`.

**Per i suggerimenti usa `data-tip`.** Il tooltip nativo di `title` appare in ritardo, ha uno stile fisso e sui dispositivi touch resta invisibile. Le parentesi finali indicano una scorciatoia da visualizzare come tasti, come in `"Annulla (Ctrl+Z)"`.

**Le barre di scorrimento sono nascoste**, ma si può comunque scorrere. Se il contenuto rischia di essere tagliato, mandalo a capo.

**I colori sono definiti in `styles/app.css`**, sotto `:root[data-theme=…]`. Usa le variabili nei moduli. Il disegno ha una palette propria in `render/palette.ts`. Leggi `palette()` a ogni tratto per usare i colori del tema attivo. `withPaper(...)` imposta uno sfondo bianco per l'esportazione e la stampa, perché il disegno del cablaggio si stampa su carta bianca.

## Documentazione

Mantieni tutta la documentazione del progetto in inglese, italiano e russo. Tieni le tre versioni nella stessa cartella e usa lo stesso nome di base. Per esempio, usa `README.md` per l'inglese, `README.it.md` per l'italiano e `README.ru.md` per il russo. All'inizio di ogni documento inserisci i collegamenti alle altre due versioni.

Quando aggiungi un documento o ne modifichi il contenuto, aggiorna tutte e tre le versioni nella stessa modifica. Verifica che istruzioni, esempi e collegamenti corrispondano nelle tre lingue.

## Prima di aprire una pull request

```bash
npm run typecheck && npm run lint && npm test && npm run build
```

Raggruppa in ogni commit una sola modifica logica e spiegane il motivo nel messaggio.
