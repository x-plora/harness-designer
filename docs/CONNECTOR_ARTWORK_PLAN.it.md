# Disegni dei connettori

[English](CONNECTOR_ARTWORK_PLAN.md) · [Русский](CONNECTOR_ARTWORK_PLAN.ru.md)

- [x] In `src/render/connector-projections.ts`, sostituire i contorni semplificati di Delphi/Aptiv 15300027 e TE/AMP 282191-1 con le viste posteriore e dall’alto di `connectors/`. Usare lo stesso codice di disegno nelle anteprime, sul foglio e nello schema. Mantenere le proporzioni e le sigle delle cavità degli SVG.
- [x] Mostrare i disegni nei cablaggi nuovi e già salvati. Mantenere il formato del documento, l’ordine delle righe delle cavità e i collegamenti. Incorporare i disegni nell’applicazione e nei suoi elaborati.
- [x] Verificare entrambi i tipi in un nuovo disegno e in una copia salvata. Eseguire i test ed entrambe le build. Verificare l’applicazione autonoma, le esportazioni SVG e PNG e la stampa.

## Estensione del catalogo

- [x] Aggiungere sei tipi a `src/core/connector-types.json`: Delphi 12162279, i due corpi DC SM 4P, DIN 43650-C 8 mm ed entrambe le varianti SB202-L. Mantenere `1`, `2` e `PE` come nomi dei contatti nella variante con diodo. Le viste SVG mostrano il diodo e la polarità. Mantenere il formato di salvataggio e salvare contorni semplificati e coordinate dei contatti per le build precedenti.
- [x] Abbinare i 12 SVG forniti in `src/render/connector-projections.ts` per catalogo, foglio, schema ed esportazione. Aggiungere le didascalie delle viste dei morsetti e delle prese di DIN e SB202-L in `src/i18n/en.ts` e `src/i18n/it.ts`. Aggiornare le tre versioni della guida agli SVG.
- [x] Abilitare in `src/ui/connector-types.ts` lo scorrimento già disponibile nel corpo della finestra anche quando si aggiunge un connettore. Verificare che il pulsante di conferma resti visibile e che tutte le otto voci del catalogo siano raggiungibili a 320 × 480.
- [x] Aggiornare `tests/connector-types.test.ts`. Eseguire i test ed entrambe le build. Verificare tutti e sei i tipi nel browser, anche alla riapertura di un disegno, e controllare l’esportazione e l’uso offline.
