# Piano per i tipi di guaina termorestringente

[English](HEAT_SHRINK_TYPES_PLAN.md) · [Русский](HEAT_SHRINK_TYPES_PLAN.ru.md)

L’utente ha approvato l’aggiunta di guaine termorestringenti con e senza adesivo, utilizzando gli SVG forniti in `libs/x-components/protections/`.

- [x] Creare due voci della libreria con nomi completi e brevi nelle tre lingue e collegare gli SVG. Conservare la voce generica per le assegnazioni precedenti con tipo non specificato.
- [x] Come richiesto in seguito, collegare lo SVG generico `terminals/NSHVI.svg` fornito dall’utente a entrambe le definizioni dei puntalini e mostrare l’immagine singola nell’anteprima e nella tabella della tavola di montaggio.
- [x] Estendere il modello di assegnazione (`src/core/types.ts`, `connector-end-protection.ts`, `document-components.ts`) con l’identificativo del tipo selezionato. Conservare la scelta del terminale intero o dei singoli fili, leggere i disegni precedenti e salvare le descrizioni in `components`.
- [x] Aggiungere la selezione del tipo e l’anteprima SVG in `src/ui/connector-end-protection.ts`. Visualizzare il nome breve e lo SVG della guaina selezionata sulla tavola di montaggio (`src/render/connector-end-protection.ts`).
- [x] Distinguere i tipi nella distinta e nel CSV (`src/core/protection-specification.ts`, `src/io/protection-specification.ts`), conservando il calcolo delle quantità in base all’ambito di applicazione e le assegnazioni precedenti con tipo non specificato.
- [x] Aggiornare le traduzioni, la documentazione della libreria e i test di regressione per compatibilità, selezione, salvataggio e calcolo delle quantità. Verificare Vitest, la build e l’interfaccia, quindi aggiornare graphify.

## Correzione della visualizzazione, 19/12/2026

- [x] All’apertura di un disegno salvato la cui descrizione di una guaina termorestringente contiene un riferimento SVG senza includere l’immagine, recuperare la vista dalla libreria disponibile in base al tipo di componente, al ruolo e al nome esatto del file, se il contenuto SVG è univoco. Salvare l’SVG recuperato nella copia del componente (`src/core/document-components.ts`).
- [x] Raggruppare le assegnazioni identiche delle guaine termorestringenti nella tabella del disegno di montaggio per identificatore del componente e ambito equivalente di applicazione, compreso il numero di fili per le assegnazioni sui fili. Mostrare la descrizione, l’elenco dei contatti e un solo SVG per gruppo (`src/render/connector-end-protection.ts`).
- [x] Verificare su una copia di prova il disegno con W05 e W07, la visualizzazione, il salvataggio, la riapertura e l’esportazione. Aggiungere verifiche di regressione per il raggruppamento e il recupero degli SVG, eseguire le verifiche dell’editor e aggiornare Graphify.

Risultati. Superati tutti i 1.239 test Vitest, TypeScript, ESLint, Prettier, la revisione e il confezionamento per Windows/macOS. In una copia isolata del disegno, E12 mostra W05 e W07 insieme con un solo SVG. È stato recuperato anche l’SVG della guaina termorestringente W20 di E29. Il salvataggio della copia, la riapertura senza la libreria e l’esportazione SVG e PDF sono stati verificati in Electron su macOS. L’aumento dell’altezza della tabella E29 causa una sovrapposizione con il simbolo posizionato manualmente; le coordinate del disegno sono conservate. D5 ha una designazione manuale senza codice articolo né SVG e l’utente sceglierà manualmente un terminale specifico dal catalogo. Graphify è stato aggiornato.
