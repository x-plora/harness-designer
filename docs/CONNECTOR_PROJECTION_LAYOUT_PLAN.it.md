# Disposizione uniforme delle proiezioni dei connettori

[English](CONNECTOR_PROJECTION_LAYOUT_PLAN.md) · [Русский](CONNECTOR_PROJECTION_LAYOUT_PLAN.ru.md)

Attualmente un connettore con `topSide` presenta pannelli ingranditi in colonna. L'utente ha approvato il limite comune per ogni immagine e una riga orizzontale per tutte le proiezioni. Ogni pannello misura 114 × 108 unità di disegno con un'area SVG di 98 × 92. Due pannelli occupano 256 × 145 unità; tre occupano 382 × 145 unità.

- [x] In `src/core/schematic.ts` e `src/render/connector-projections.ts`, calcolare l'ingombro della riga e le posizioni dei pannelli dalle stesse dimensioni, con due o tre viste in base alla definizione del connettore.
- [x] Conservare l'ordine e le didascalie delle viste, le proporzioni degli SVG, i dati dei contatti e l'uso condiviso nel catalogo, nelle tabelle del piano di montaggio e nello schema. Usare l'ingombro risultante nella geometria esistente delle tabelle e dello schema, compresi i blocchi di protezione delle terminazioni.
- [x] Aggiornare i test interessati delle proiezioni e della geometria delle tabelle. Verificare i connettori con due e tre viste, il rilevamento delle celle al puntatore, le posizioni delle connessioni nello schema e le viste renderizzate. Eseguire i test pertinenti e le build, aggiornare il grafo del codice.

## Risultati

Verificati il Delphi 12162279 con due viste e l’Aptiv 33504115 con tre viste nel catalogo, nel piano di montaggio e nello schema delle build web e autonoma. Le posizioni dei pannelli renderizzati sono x=8, 134 e 260, y=0, con pannelli di 114 × 108 e aree SVG di 98 × 92. Anche un contorno personalizzato normalizzato rientra nella stessa area, con un disegno centrato di 92 × 92. Il rilevamento delle celle al puntatore, le posizioni dei contatti nello schema e i blocchi di protezione delle terminazioni sono stati verificati con successo. Tutti i 1122 test dell’editor, incluso il nuovo test del contorno personalizzato, e i 37 test desktop con `TMPDIR` canonico sono riusciti. Build web, autonoma e macOS arm64, controllo dei tipi, ESLint, formattazione dei file modificati e aggiornamento del grafo sono riusciti.

Durante la [reintegrazione del ramo locale](LOCAL_BRANCH_REINTEGRATION_PLAN.it.md) sono stati conservati i pannelli approvati da 114 × 108 e la disposizione orizzontale; l’anteprima del catalogo riserva lo spazio per tre viste e vi centra due viste.
