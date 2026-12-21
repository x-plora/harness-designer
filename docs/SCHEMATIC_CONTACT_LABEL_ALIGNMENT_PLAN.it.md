# Allineamento delle etichette dei contatti condivisi nello schema

[English](SCHEMATIC_CONTACT_LABEL_ALIGNMENT_PLAN.md) · [Русский](SCHEMATIC_CONTACT_LABEL_ALIGNMENT_PLAN.ru.md)

- [x] Allineare le etichette dei contatti condivisi e singoli allo stesso margine sinistro all'interno del blocco del connettore nello schema. Mantenere il centraggio verticale dell'etichetta della cella condivisa. Tenere conto dello spazio per le maniglie di connessione, affinché il testo rimanga nella cella e non si sovrapponga ai controlli.
- [x] Verificare C2 con i pin condivisi 1C e 8C e pin singoli liberi, nonché W13/W14 in una tabella con marcature dei fili. Controllare le coordinate del testo, i separatori delle celle e la posizione delle maniglie di connessione. Verificare gli SVG effettivi e i test automatici pertinenti, aggiornare il grafo e creare un commit locale.

File: `src/render/schematic.ts` e test di regressione del rendering dello schema.

La verifica è stata completata su una copia isolata di `e9da8c1`. In Chromium sono state controllate quattro configurazioni di C2 e W13/W14, incluse le maniglie sinistre esterne e interne. Le coordinate orizzontali delle etichette coincidono in ogni blocco, le etichette condivise sono centrate verticalmente e i fili e le maniglie rimangono presenti. Sono passati 1457 test Vitest, 124 test desktop (due saltati su Windows), TypeScript, ESLint, la build del renderer, la build e la verifica della libreria da 343 componenti e Prettier per tutti i file dell'attività. Il controllo completo Prettier ha segnalato solo tre avvisi preesistenti. Il grafo è stato aggiornato.
