# Disposizione e ridimensionamento dell'editor dei fili

[English](WIRE_EDITOR_LAYOUT_PLAN.md) · [Русский](WIRE_EDITOR_LAYOUT_PLAN.ru.md)

## Modifiche approvate

- [x] Allineare i controlli di ricerca e filtro in ogni riga anche quando le etichette vanno a capo. Conservare la disposizione adattiva esistente.
- [x] Mostrare il campione di colore accanto al testo nella tabella dei fili, compresi quelli bicolore. Riutilizzare il riconoscimento e la rappresentazione dei colori già disponibili.
- [x] Abbreviare l'intestazione della marcatura nei tre dizionari dell'interfaccia.
- [x] Consentire il ridimensionamento in larghezza e altezza del pannello dei fili dall'angolo inferiore destro. Conservare le dimensioni nella sessione corrente, rispettare i limiti della finestra e mantenere il trascinamento, lo scorrimento della tabella, il focus da tastiera e le operazioni esistenti sul modello.

## Implementazione e verifica

- Aggiornare `src/ui/wire-editor.ts`, `src/ui/panel.ts`, gli stili dell'interfaccia e le chiavi interessate in `src/i18n/{en,it,ru}.ts`. Abilitare esplicitamente il ridimensionamento per il pannello dei fili.
- [x] Eseguire i controlli TypeScript, lint, formattazione e i test di regressione pertinenti. Verificare il pannello nelle tre lingue, nei due temi e con finestre piccole e grandi, compresi ridimensionamento, chiusura e riapertura, fili monocolore e bicolore.
- [x] Compilare e verificare il pacchetto desktop e creare un commit locale.
