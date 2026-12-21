# Ordinamento dei contatti nelle tabelle

[English](CONTACT_TABLE_SORT_PLAN.md) · [Русский](CONTACT_TABLE_SORT_PLAN.ru.md)

La modifica approvata ordina i contatti visualizzati secondo l'ordine numerico e alfabetico naturale (1, 2, …, 10; A, B, C; A1, A2, A10, B1). Attualmente il raggruppamento delle terminazioni fisiche segue l'ordine della prima occorrenza delle righe, quindi dopo l'assegnazione dei fili una tabella può mostrare 1, 3, 2, 4.

- [x] Ordinare i gruppi di contatti fisici e i contatti all'interno dei gruppi nella proiezione esistente delle tabelle. Mantenere unite le terminazioni condivise, conservare l'ordine originale di più fili sullo stesso contatto e l'identità delle righe di origine.
- [x] Applicare la proiezione a tutte le tabelle dei contatti, comprese quelle senza terminazioni condivise e con posizioni libere. Utilizzare lo stesso ordine per visualizzazione, selezione e modifica delle celle, ricerca ed esportazione.
- [x] Verificare le sigle numeriche, alfabetiche e miste, più fili sullo stesso contatto, le posizioni vuote, la modifica, la conservazione delle assegnazioni elettriche e l'esportazione.

File di implementazione: `src/core/termination-table.ts`, `src/render/connector-end-protection.ts`, eventuali moduli che utilizzano la proiezione delle tabelle e test mirati.

## Verifica

Sono riusciti tutti i 1544 test Vitest, il controllo dei tipi, il lint, la formattazione dei file modificati, le build del renderer e native e l'aggiornamento del grafo. In Electron su macOS è stata verificata la tabella C4 dello scenario utente: le righe originali 1, 3, 2, 4, 1, 2 sono visualizzate nell'ordine 1, 1, 2, 2, 3, 4. La modifica di una riga visualizzata ha modificato la riga di origine corretta. L'annullamento e la riapertura hanno conservato le assegnazioni originali. La tabella alfanumerica è visualizzata come A, A1, A2, A10, B. Sono state verificate le esportazioni effettive SVG e PDF. La revisione indipendente non ha rilevato problemi.

Test desktop: 128 su 129 riusciti. L'errore `missing restored sources retain their capability and protection without being recreated` si riproduce sul commit iniziale `5911113`. Il controllo completo della formattazione segnala tre avvisi preesistenti in file estranei all'intervento.
