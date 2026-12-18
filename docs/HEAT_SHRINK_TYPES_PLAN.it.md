# Piano per i tipi di guaina termorestringente

[English](HEAT_SHRINK_TYPES_PLAN.md) · [Русский](HEAT_SHRINK_TYPES_PLAN.ru.md)

L’utente ha approvato l’aggiunta di guaine termorestringenti con e senza adesivo, utilizzando gli SVG forniti in `libs/x-components/protections/`.

- [x] Creare due voci della libreria con nomi completi e brevi nelle tre lingue e collegare gli SVG. Conservare la voce generica per le assegnazioni precedenti con tipo non specificato.
- [x] Come richiesto in seguito, collegare lo SVG generico `terminals/NSHVI.svg` fornito dall’utente a entrambe le definizioni dei puntalini e mostrare l’immagine singola nell’anteprima e nella tabella della tavola di montaggio.
- [x] Estendere il modello di assegnazione (`src/core/types.ts`, `connector-end-protection.ts`, `document-components.ts`) con l’identificativo del tipo selezionato. Conservare la scelta del terminale intero o dei singoli fili, leggere i disegni precedenti e salvare le descrizioni in `components`.
- [x] Aggiungere la selezione del tipo e l’anteprima SVG in `src/ui/connector-end-protection.ts`. Visualizzare il nome breve e lo SVG della guaina selezionata sulla tavola di montaggio (`src/render/connector-end-protection.ts`).
- [x] Distinguere i tipi nella distinta e nel CSV (`src/core/protection-specification.ts`, `src/io/protection-specification.ts`), conservando il calcolo delle quantità in base all’ambito di applicazione e le assegnazioni precedenti con tipo non specificato.
- [x] Aggiornare le traduzioni, la documentazione della libreria e i test di regressione per compatibilità, selezione, salvataggio e calcolo delle quantità. Verificare Vitest, la build e l’interfaccia, quindi aggiornare graphify.
