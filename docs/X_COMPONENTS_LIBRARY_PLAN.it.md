# Piano di migrazione della libreria X-Components

[English](X_COMPONENTS_LIBRARY_PLAN.md) · [Русский](X_COMPONENTS_LIBRARY_PLAN.ru.md)

Il piano è stato approvato dall’utente. Le definizioni di connettori, terminali e protezioni sono distribuite tra i moduli dell’applicazione. L’utente ha spostato gli SVG in `libs/x-components`. La libreria fornirà i dati per la selezione, la rappresentazione e le distinte dei componenti.

- [x] Organizzare gli SVG nelle cartelle `connectors/`, `terminals/`, `conduits/`, `tapes/`, `fittings/`, `protections/` e `fuses/` di `libs/x-components`. Collegare lo SVG del nastro fornito dall’utente.
- [x] Creare `library.json`, `component.schema.json` e una definizione JSON per ciascun componente del catalogo esistente e della distinta iniziale. Inserire nomi e nomi brevi nelle tre lingue, codici articolo, unità, caratteristiche confermate e riferimenti agli SVG.
- [x] Trasferire la geometria dei connettori preservando gli identificativi e le coordinate originali dei contatti. Conservare la possibilità di aprire i disegni esistenti e i componenti personalizzati.
- [x] Come approvato in seguito, scrivere i disegni esistenti e nuovi, con Salva, Salva con nome e il salvataggio automatico su disco, con una sola sezione `components` di definizioni dei componenti utilizzati. Convertire le copie `connectorTypes` precedenti preservando geometria, identificativi e dati dell’utente. Conservare i riferimenti ai componenti, i collegamenti e le assegnazioni. Leggere sia i file precedenti sia quelli nuovi.
- [x] Creare `src/core/component-library.ts` e utilizzare questa fonte in `connector-types.ts`, `connector-end-protection.ts`, `protection.ts`, `junction-fittings.ts` e nelle procedure delle distinte correlate.
- [x] Caricare gli SVG dalla libreria in `src/render/`. In `src/ui/`, mostrare sulla stessa riga il nome completo e il codice articolo allineato a destra. Usare i nomi brevi nei disegni e i codici articolo nelle distinte.
- [x] Documentare il formato e aggiornare i riferimenti in inglese, italiano e russo.
- [x] Verificare la completezza di JSON e SVG, la selezione e l’assegnazione dei componenti, l’apertura dei disegni esistenti, Vitest e le build standard e autonoma. Aggiornare graphify.
