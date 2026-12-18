# Scorciatoie da tastiera indipendenti dal layout

[English](KEYBOARD_LAYOUT_PLAN.md) · [Русский](KEYBOARD_LAYOUT_PLAN.ru.md)

Piano approvato dall'utente. Le scorciatoie con lettere dipendono attualmente dal carattere restituito da `KeyboardEvent.key`, quindi un cambio di layout può impedire l'esecuzione dei comandi. Riconoscere queste scorciatoie tramite il tasto fisico (`KeyboardEvent.code`) nell'editor condiviso.

- [x] Aggiornare il riconoscimento delle scorciatoie in `src/ui/commands.ts` e nel pannello Trova e sostituisci in `src/ui/find.ts` applicando la stessa regola basata sul tasto fisico.
- [x] Mantenere la gestione attuale dei modificatori, dei tasti funzione, delle scorciatoie di zoom (`+` e `−`) e la protezione dei campi di testo attivi e della composizione IME.
- [x] Aggiungere test di regressione per diversi layout ed eseguire le verifiche pertinenti per le versioni web ed Electron. Aggiornare il grafo della conoscenza.
