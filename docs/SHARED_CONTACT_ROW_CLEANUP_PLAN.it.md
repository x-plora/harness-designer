# Rimozione delle righe ridondanti dei contatti condivisi

[English](SHARED_CONTACT_ROW_CLEANUP_PLAN.md) · [Русский](SHARED_CONTACT_ROW_CLEANUP_PLAN.ru.md)

## Risultato concordato

- [x] Quando si scollega o sposta un filo, rimuovere subito una riga vuota ridondante del contatto condiviso, nella stessa operazione. Mantenere una riga per un pin libero.
- [x] Quando si collega un filo a un contatto occupato, riutilizzare una riga libera esistente se i suoi dati e gli altri fili rimangono integri. Aggiungere una riga quando necessario.
- [x] All'apertura di un disegno modificabile, rimuovere le righe doppie vuote accumulate e conservare i dati dell'utente. Aprire le revisioni approvate con il loro checksum nella modalità di sola lettura esistente.
- [x] Quando si rimuovono righe, aggiornare i riferimenti alle righe di origine degli altri fili. Conservare collegamenti, marcature, sezioni, colori, assegnazioni di terminazione, note e altri dati compilati. Il piano di montaggio e lo schema si aggiornano insieme al modello.
- [x] Verificare su una copia del disegno gli spostamenti ripetuti del secondo filo tra i pin, scollegamento e ricollegamento, contatti liberi, apertura di un documento con righe ridondanti, salvataggio, annulla/ripristina, piano di montaggio e schema. Eseguire i test mirati e le verifiche complete pertinenti, aggiornare il grafo e creare un commit locale.

## File

`src/core/rewire.ts`, `wire-edit.ts`, `cavity-table.ts`, `store.ts`, `doc.ts` (ordine della pulizia durante l'apertura), `catalog.ts` (riconoscimento delle proiezioni delle assegnazioni e conservazione dei valori storici), `tests/rewire.test.ts` e `tests/schematic.test.ts`.

## Risultato delle verifiche

- Su una copia isolata di `076fc3ff` con la correzione sono passati 1426 test Vitest, 114 test desktop (due saltati per limitazioni di Windows), il controllo dei tipi, ESLint, la build del renderer, la build e la verifica della libreria X-Components v3 (343 componenti) e la formattazione di tutti i file dell'attività. Il controllo completo della formattazione conserva tre avvisi preesistenti in file estranei all'attività.
- In Chromium sono stati eseguiti dieci trascinamenti effettivi delle estremità dei fili in C2, anche nella vista divisa del piano di montaggio e dello schema. Il numero di righe sul contatto condiviso passa da due a una e viceversa. Gli identificativi e i parametri dei cinque fili sono mantenuti, i riferimenti alle righe di origine sono corretti e annulla/ripristina e riapertura funzionano.
- L'apertura della copia di prova interessata riduce le nove righe di C2 a sei. I casi con una nota compilata o una terminazione storica diversa mantengono sette righe, i relativi valori e i collegamenti. La riapertura è stabile, anche quando una riga storica è l'unica rimasta su un pin libero.
- Il grafo del codice è stato aggiornato. L'avvio ordinario di Electron isolato non è riuscito; l'interfaccia è stata verificata con eventi di input attendibili in Chromium isolato.
