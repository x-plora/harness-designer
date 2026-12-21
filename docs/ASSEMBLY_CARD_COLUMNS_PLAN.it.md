# Tabella della scheda di assemblaggio del connettore

[English](ASSEMBLY_CARD_COLUMNS_PLAN.md) · [Русский](ASSEMBLY_CARD_COLUMNS_PLAN.ru.md)

La modifica approvata semplifica la scheda di assemblaggio del connettore, compila il campo del corpo e aggiunge l'indicazione visiva del colore dei conduttori.

- [x] Rimuovere quattro colonne dalla scheda: stato della cavità, ID del contatto, ID del filo e destinazione. Conservare i relativi valori nel modello e le verifiche esistenti.
- [x] Nella colonna del corpo mostrare il nome salvato del corpo e il codice articolo quando disponibile. Se il nome contiene già il codice, visualizzarlo una sola volta. Continuare a segnalare la mancanza dei dati di acquisto.
- [x] Nella colonna del colore mostrare un campione colorato sopra il codice testuale, su due righe. Conservare l'ordine di tutte le bande nei fili multicolore. Riutilizzare le regole esistenti di riconoscimento dei colori. Lasciare un codice sconosciuto come testo.
- [x] Utilizzare le stesse colonne principali e informazioni sul colore nell'editor e nella scheda esportata. PDF ed Excel mostrano il campione sopra il testo. CSV conserva il codice testuale e la colonna aggiuntiva esistente del terminale condiviso per il raggruppamento. Gli altri report mantengono le proprie colonne. L'integrità delle approvazioni e delle revisioni salvate è preservata.
- [x] Verificare un corpo DC SM reale senza codice articolo, un corpo con codice articolo, codici di colore semplici e composti, più fili sullo stesso contatto, l'anteprima e le esportazioni effettive PDF, Excel e CSV.
- [x] In base al requisito aggiuntivo approvato, eliminare il fondo rettangolare bianco sotto gli SVG dei corpi delle apparecchiature sulla tavola di montaggio, nello schema e nella scheda di assemblaggio. Conservare gli SVG e i colori originali.

Le aree interessate sono `src/core/production-assembly.ts`, il contratto dati di produzione, `src/ui/production.ts`, gli stili dei report, `shared/production-export.mjs` e i test mirati.

## Verifica

Sono riusciti tutti i 1562 test Vitest, il controllo dei tipi, il lint, la formattazione dei file modificati, le build del renderer e native e l'aggiornamento del grafo. In Electron su macOS sono stati verificati i 14 campi principali della scheda di assemblaggio, i contatti condivisi, il corpo DC SM senza codice, Delphi 15300027 senza ripetizioni, i campioni a uno e due colori sopra il codice, un colore sconosciuto come testo e l'assenza del fondo rettangolare bianco sotto l'SVG dell'apparecchiatura. Gli altri report hanno conservato le proprie colonne. Il PDF effettivo è stato verificato visivamente, mentre i file XLSX e CSV esportati sono stati controllati tramite XML e testo. Nel file XLSX sono stati confermati i frammenti di testo colorato, il ritorno a capo e la formattazione della cella. L'applicazione Excel e la stampa fisica non sono state verificate separatamente. I problemi emersi dalla revisione sono chiusi.

Test desktop: 130 su 131 riusciti. L'errore `missing restored sources retain their capability and protection without being recreated` si riproduce sul commit iniziale `60297b9`. Il controllo completo della formattazione segnala tre avvisi preesistenti fuori dai file modificati.
