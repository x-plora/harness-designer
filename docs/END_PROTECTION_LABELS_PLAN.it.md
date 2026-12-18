# Rimozione delle didascalie delle terminazioni

[English](END_PROTECTION_LABELS_PLAN.md) · [Русский](END_PROTECTION_LABELS_PLAN.ru.md)

Il piano è stato approvato dall’utente. Le didascalie delle terminazioni sul piano di montaggio duplicano le informazioni della tabella dei contatti.

- [x] Rimuovere le didascalie e le relative linee di richiamo vicino ai simboli dei connettori. Mantenere il nome del nodo e il riferimento alla nota, i simboli grafici, il contorno della cuffia e le immagini e le didascalie nella tabella dei contatti.
- [x] Aggiornare il rendering e il calcolo dei limiti del piano di montaggio e dell’esportazione in `src/render/connector-end-protection.ts` e `src/render/renderer.ts`, escludendo le didascalie rimosse.
- [x] Aggiornare i test di rendering. Verificare il piano di montaggio, la tabella e l’esportazione SVG, eseguire Vitest, controllo dei tipi, ESLint, le build web e standalone e aggiornare Graphify.

Verifiche: 1181 test Vitest, controllo dei tipi, ESLint, formattazione dei file modificati ed entrambe le build superati in una copia isolata con le modifiche di questa attività. Graphify aggiornato. Chrome 159 in un profilo isolato ha confermato l’assenza delle didascalie, la conservazione dei contorni delle cuffie e delle tabelle, la piena visibilità di E35 [2] in SVG per gli orientamenti a sinistra e a destra, la stabilità dei limiti durante l’assegnazione del termorestringente e i temi chiaro e scuro. Il problema dei limiti del nome rilevato nella revisione è stato corretto e verificato nuovamente.
