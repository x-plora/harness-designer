# Disposizione uniforme delle proiezioni dei connettori

[English](CONNECTOR_PROJECTION_LAYOUT_PLAN.md) · [Русский](CONNECTOR_PROJECTION_LAYOUT_PLAN.ru.md)

Attualmente un connettore con `topSide` presenta pannelli ingranditi in colonna. L'utente ha approvato il limite comune per ogni immagine e una riga orizzontale per tutte le proiezioni. Ogni pannello misura 114 × 108 unità di disegno con un'area SVG di 98 × 92. Due pannelli occupano 256 × 145 unità; tre occupano 382 × 145 unità.

- [x] In `src/core/schematic.ts` e `src/render/connector-projections.ts`, calcolare l'ingombro della riga e le posizioni dei pannelli dalle stesse dimensioni, con due o tre viste in base alla definizione del connettore.
- [x] Conservare l'ordine e le didascalie delle viste, le proporzioni degli SVG, i dati dei contatti e l'uso condiviso nel catalogo, nelle tabelle del piano di montaggio e nello schema. Usare l'ingombro risultante nella geometria esistente delle tabelle e dello schema, compresi i blocchi di protezione delle terminazioni.
- [x] Aggiornare i test interessati delle proiezioni e della geometria delle tabelle. Verificare i connettori con due e tre viste, il rilevamento delle celle al puntatore, le posizioni delle connessioni nello schema e le viste renderizzate. Eseguire i test pertinenti e le build, aggiornare il grafo del codice.

## Risultati

Verificati il Delphi 12162279 con due viste e l’Aptiv 33504115 con tre viste nel catalogo, nel piano di montaggio e nello schema delle build web e autonoma. Le posizioni dei pannelli renderizzati sono x=8, 134 e 260, y=0, con pannelli di 114 × 108 e aree SVG di 98 × 92. Anche un contorno personalizzato normalizzato rientra nella stessa area, con un disegno centrato di 92 × 92. Il rilevamento delle celle al puntatore, le posizioni dei contatti nello schema e i blocchi di protezione delle terminazioni sono stati verificati con successo. Tutti i 1122 test dell’editor, incluso il nuovo test del contorno personalizzato, e i 37 test desktop con `TMPDIR` canonico sono riusciti. Build web, autonoma e macOS arm64, controllo dei tipi, ESLint, formattazione dei file modificati e aggiornamento del grafo sono riusciti.

Durante la [reintegrazione del ramo locale](LOCAL_BRANCH_REINTEGRATION_PLAN.it.md) sono stati conservati i pannelli approvati da 114 × 108 e la disposizione orizzontale; l’anteprima del catalogo riserva lo spazio per tre viste e vi centra due viste.

## Disposizione adattiva delle schede di terminazione, 2026-12-22

Approvata dall'utente. L'intestazione di una tabella larga, come E34 con il connettore TE/AMP 282191-1, dispone attualmente le schede della cuffia e del terminale in verticale anche quando lo spazio accanto alle viste del connettore è sufficiente.

- [x] Misurare le schede di terminazione in base al contenuto in `src/render/connector-end-protection.ts`. Disporle da sinistra a destra accanto alle viste del connettore sfruttando la larghezza disponibile della tabella. Portare le schede rimanenti sulle righe successive, conservare il blocco delle viste del connettore e il requisito attuale di larghezza minima della tabella. Conservare le dimensioni delle immagini, la dimensione del testo, i raggruppamenti e le quantità.
- [x] Usare le posizioni e l'altezza risultanti per la geometria condivisa in `src/render/tables.ts`, inclusi il disegno, le dimensioni della tabella, i limiti delle righe e il rilevamento delle celle. Centrare l'intestazione nella larghezza della tabella.
- [x] Aggiornare `tests/connector-end-protection-render.test.ts` e `tests/table-layout.test.ts`. Verificare le disposizioni strette, larghe e su più righe, le immagini e i limiti, la geometria condivisa delle righe e il disegno/esportazione in un editor isolato. Eseguire la revisione X-Dev, i controlli automatici e l'aggiornamento di Graphify.

Risultati. Superati la revisione X-Dev, 1502 test Vitest, 129 test desktop, TypeScript, ESLint, Prettier sui file modificati, la compilazione del renderer e `git diff --check`. Graphify è stato aggiornato. In una copia isolata del disegno dell'utente con Electron 45.8.1 su macOS arm64, E34 ha mantenuto la larghezza di 954,754 unità di disegno, mentre l'altezza è diminuita da 322 a 230. Le schede della cuffia e del terminale sono sulla stessa riga e le viste del connettore mantengono le dimensioni 114 × 108. Le cornici delle immagini rimangono 112 × 70 e gli SVG interni 104 × 62. Quantità, etichette dei contatti e larghezze delle colonne sono state conservate. Le tre righe del corpo si sono spostate verso l'alto di 92 unità. L'SVG esportato corrispondeva al disegno visualizzato e il checksum del disegno è rimasto invariato. La selezione nativa dei file durante il test è stata fornita da un gestore di test. Il pacchetto macOS è stato compilato e la firma ad hoc locale verificata, con un backup del pacchetto precedente prima dell'avvio dell'applicazione aggiornata.
