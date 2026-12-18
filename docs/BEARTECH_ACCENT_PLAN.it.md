# Colore d'accento BearTech per l'interfaccia

[English](BEARTECH_ACCENT_PLAN.md) · [Русский](BEARTECH_ACCENT_PLAN.ru.md)

Approvato: usare l'arancione BearTech `#EE6B1E` per l'accento dei controlli dell'interfaccia, come definito nella palette del sito BearTech locale.

- [x] Aggiornare `src/styles/app.css` e `src/styles/webawesome.css` con l'accento arancione per controlli, focus, stati attivi e hover, ombre e simbolo della barra. Usare colori in primo piano contrastanti in entrambi i temi.
- [x] Applicare lo stesso accento alla barra delle schede desktop in `electron/tabs.css` e aggiornare il nome del chip delle icone dell'interfaccia in `src/ui/icons.ts`.
- [x] Verificare l'interfaccia nei temi chiaro e scuro, eseguire i test pertinenti e le build web, autonoma e macOS, aggiornare il grafo del codice.

## Risultati

Verificato in Chromium 159 nelle build web e autonoma (13 scenari ciascuna, nessuna eccezione JavaScript) e in Electron 45.8.1 nativo su Apple Silicon (10 scenari, nessuna eccezione). Il contrasto del testo sul colore arancione principale è 6,08:1; i colori del focus delle schede nei temi chiaro e scuro sono `#B54708` e `#EE6B1E`. Tutti i 1122 test dell’editor e i 37 test desktop con `TMPDIR` canonico sono riusciti. Il problema già osservato con `TMPDIR` predefinito di macOS interessa un test desktop. Controllo dei tipi, ESLint, formattazione dei file modificati, le tre build e l’aggiornamento del grafo sono riusciti.
