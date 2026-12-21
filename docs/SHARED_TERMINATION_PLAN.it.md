# Terminazioni condivise dei fili

[English](SHARED_TERMINATION_PLAN.md) · [Русский](SHARED_TERMINATION_PLAN.ru.md)

## Risultato concordato

- [x] Mantenere visibile l'elenco dei fili nell'editor delle terminazioni. Selezionando un filo si apre la relativa terminazione e si spuntano tutti i membri del gruppo. Selezionando un altro filo si apre il gruppo corrispondente. Se le assegnazioni differiscono, l'unione usa la terminazione del filo attivo dopo la conferma. Togliendo la spunta a un membro, dopo la conferma si separa solo quel filo e gli si copiano terminale e termorestringente. L'annullamento conserva il gruppo.
- [x] Consentire il raggruppamento esplicito delle estremità dei fili sui terminali ad anello E28 ed E32, mantenendo le marcature Wxx. Nei connettori con corpo (C2), i fili con lo stesso numero di pin costituiscono automaticamente un contatto fisico. I singoli fili rimangono indipendenti. Una cavità del corpo accoglie un terminale, quindi lo spostamento tra pin usa l'operazione esistente di modifica delle connessioni.
- [x] Mostrare una riga per ciascun filo nelle tabelle del piano di montaggio e dello schema. Visualizzare i membri di un gruppo in righe adiacenti, mantenendo l'ordine dei pin e quelli liberi. Unire la cella della terminazione per un terminale condiviso e anche la cella del contatto per un pin condiviso. Mantenere l'identità delle righe di origine, la selezione e modifica dei fili, l'output e l'esportazione.
- [x] Salvare gruppi fisici e assegnazioni comuni nel documento con identificativi stabili. L'apertura dei documenti precedenti conserva le assegnazioni indipendenti con lo stesso codice prodotto. Conteggiare un terminale fisico e un termorestringente sul terminale per gruppo, mantenendo la modalità di termorestringente per singolo filo. Una sezione totale fuori intervallo genera un avviso e consente raggruppamento, assegnazione e salvataggio. I rapporti di produzione rispecchiano i gruppi e l'avviso sulla sezione totale, mantenendo i requisiti esistenti di approvazione del processo di crimpatura.
- [x] Allineare descrizioni e testi dell'interfaccia in inglese, italiano e russo. Verificare E28 (W01 + W21, W07 separato), E32 (W27 + W28), C2 (due fili su ciascuno dei pin 1C e 8C), annullamento, separazione parziale, assegnazioni differenti, ricalcolo quantità, salvataggio, apertura dei JSON precedenti, annulla/ripristina, schema, esportazione e navigazione alle righe. Eseguire i test Vitest mirati, le verifiche complete del progetto, Electron e Graphify.
- [x] Come concordato successivamente, per assegnare un corpo a un terminale ad anello condiviso occorre prima separarne manualmente i fili. L'unico membro rimasto nel gruppo può essere associato a un pin con l'operazione consueta. Fino a quel momento il documento conserva le connessioni e le assegnazioni precedenti.

## Integrazione: documentazione di produzione

- [x] Mantenere una riga per filo nei rapporti di crimpatura e assemblaggio. Descrivere le celle unite per tutti i parametri comuni (contatto, terminale, processo di crimpatura, guarnizione e altri dati condivisi) in base all'identità del terminale fisico o del pin condiviso. I dati dei singoli fili, compresa la lunghezza di spelatura, rimangono in celle separate.
- [x] Aggiungere i metadati facoltativi dei gruppi in `src/core/production-types.ts` e generarli in `production-crimp.ts` e `production-assembly.ts`. Usare un'unica proiezione delle celle unite nell'anteprima in `src/ui/production.ts`, tenendo conto della ricerca, e nell'HTML PDF in `shared/production-export.mjs`.
- [x] Validare i metadati nello stesso esportatore nativo e scrivere effettive `mergeCells` OOXML in XLSX. Aggiungere al CSV una colonna «Terminale condiviso» con la designazione del gruppo in ogni riga dei suoi membri, ad esempio `E28 · W01 + W21` o `C2 · 1C`. La cella rimane vuota per un singolo filo. Localizzare l'intestazione in tutte le lingue.
- [x] Verificare anteprima e filtri, HTML PDF, contenuti effettivi XLSX e CSV, E28, E32, C2, pin liberi, gruppi distinti con lo stesso codice prodotto e rapporti precedenti senza metadati di gruppo. Eseguire i test di regressione delle esportazioni di produzione e tutte le verifiche.

## File e sequenza

1. Modello e proiezioni in `src/core/types.ts`, `connector-end-protection.ts`, `catalog.ts` e operazioni del documento e validazione correlate. Concordare il contratto con gli altri implementatori prima delle modifiche dipendenti.
2. Quantità fisiche, processo produttivo, continuità elettrica e distinta base in `src/core/protection-specification.ts` e nei file `production-*.ts` pertinenti.
3. Elenco visibile e operazioni di selezione in `src/ui/connector-end-protection.ts`, stili e localizzazione. Proiezione comune di righe e celle in `src/render/connector-end-protection.ts`, `tables.ts`, `src/core/schematic.ts`, `src/render/schematic.ts` e relativi punti di selezione/modifica.
4. Test di regressione, revisione, correzioni, nuove verifiche, aggiornamento del grafo e commit locale.

## Risultato delle verifiche

- Su una copia isolata delle modifiche finali basata su `f47f900a` sono passati 1395 test Vitest e 114 test desktop, il controllo dei tipi, ESLint, la build del renderer, la build e la verifica di X-Components v3 (343 componenti) e la formattazione di tutti i file dell'attività. Un test della libreria fallisce anche sul commit pulito `f47f900a` (attende nove tipi di componenti, mentre l'aggiunta dei fili li porta a dieci). Due test desktop sono stati saltati per limitazioni di Windows. Il controllo completo della formattazione ha segnalato tre avvisi preesistenti in file estranei all'attività.
- Chromium isolato ha verificato E28, E32, C2, la separazione dei contatti vuoti, l'assegnazione manuale del corpo, annulla/ripristina, schema, recupero del salvataggio automatico, anteprima e ricerca nelle tabelle di produzione. L'interfaccia completa dell'editor è stata verificata in Chromium per una limitazione ACL nell'avvio ordinario di Electron. La stampa di PDF effettivi è stata eseguita in Electron 45.8.1 con un profilo separato.
- Sono stati esaminati i file di prova CSV, XLSX e PDF. Il rapporto di crimpatura del cablaggio di prova contiene 48 celle unite e quello di assemblaggio ne contiene 26. Il grafo del codice è stato aggiornato. Il pacchetto di installazione completo non è stato generato.
