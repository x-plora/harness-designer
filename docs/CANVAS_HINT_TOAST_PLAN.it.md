# Notifica di aiuto sul foglio

[English](CANVAS_HINT_TOAST_PLAN.md) · [Русский](CANVAS_HINT_TOAST_PLAN.ru.md)

Ambito approvato: sostituire il suggerimento a pillola, i cui angoli arrotondati si sovrappongono al testo lungo, con il componente Web Awesome `wa-toast-item` già disponibile, usando il suo aspetto standard. Mantenerlo in basso a sinistra sul foglio di montaggio. Mostrare l'aiuto all'apertura dell'editor e al cambio dello strumento attivo, e nasconderlo quando l'utente interagisce con una delle due viste del disegno. Continuare a usare i messaggi di aiuto già tradotti.

- [x] Aggiornare `index.html`, `src/styles/app.css` e, se necessario, `src/styles/webawesome.css` per usare la notifica standard e contenerla nel foglio senza coprire l'indicatore dello zoom.
- [x] Aggiornare la visibilità in `src/main.ts` e, se necessario, nel codice di interazione esistente. Sincronizzare il testo con lo strumento e la lingua correnti. I normali aggiornamenti dell'interfaccia non devono far ricomparire una notifica già nascosta.
- [x] Verificare la notifica nel browser in inglese, italiano e russo, nei due temi e con diverse dimensioni della finestra. Controllare l'apertura, il cambio di strumento, l'interazione con entrambe le viste e i successivi aggiornamenti dell'interfaccia.
- [x] Eseguire i test pertinenti dell'editor, il controllo dei tipi, il lint, entrambe le build web e aggiornare il grafo del codice.

## Verifica

Tutti i 1.132 test dell'editor, il controllo dei tipi, il lint, la formattazione dei file modificati, entrambe le build web e l'aggiornamento del grafo sono andati a buon fine. Una verifica indipendente in Chrome ha coperto le tre lingue e i due temi a 1280 × 840 e 900 × 520 pixel CSS nella vista affiancata. La notifica e il testo rientravano nel foglio e l'indicatore dello zoom restava libero. I clic e lo scorrimento sulle viste del disegno, il pulsante di chiusura e il cambio di strumento funzionavano come previsto. La regola esistente che nasconde il suggerimento fino a 860 px di larghezza è stata mantenuta e verificata a 800 px.

La verifica separata in Electron è stata omessa per evitare di influire sulle misurazioni delle prestazioni desktop in corso.
