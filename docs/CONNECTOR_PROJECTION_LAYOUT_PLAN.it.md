# Piano di uniformazione delle proiezioni dei connettori

[English](CONNECTOR_PROJECTION_LAYOUT_PLAN.md) · [Русский](CONNECTOR_PROJECTION_LAYOUT_PLAN.ru.md)

L’utente ha approvato un pannello di 180 × 140 comune a tutti i connettori. I connettori standard hanno attualmente due viste orizzontali piccole, mentre Aptiv ne ha tre verticali grandi, con dimensioni diverse del catalogo, delle tabelle di montaggio e dei riquadri dello schema.

- [x] In `src/core/schematic.ts`, definire dimensioni e spaziature comuni e l’ingombro orizzontale di due o tre viste con la stessa altezza.
- [x] In `src/render/connector-projections.ts`, applicare la stessa geometria dei pannelli a ogni vista, preservando le proporzioni degli SVG, le didascalie e il nome breve del connettore. Usare lo stesso calcolo dell’ingombro nelle tabelle e nello schema.
- [x] In `src/ui/connector-types.ts` e `src/styles/webawesome.css`, riservare un’area di anteprima costante per tutti i tipi di connettore, centrare due o tre viste e ampliare il catalogo per ospitare tre pannelli. Mantenere costante l’altezza del catalogo durante la selezione del connettore e adattare la larghezza allo schermo.
- [x] Verificare la geometria di tabelle e schema, le celle dei contatti, la posizione delle protezioni, la selezione nel catalogo e la rappresentazione nelle due viste. Aggiornare i test di regressione, verificare Vitest, la build e il browser, quindi aggiornare graphify.
