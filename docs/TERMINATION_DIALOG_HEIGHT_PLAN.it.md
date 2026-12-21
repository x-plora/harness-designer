# Altezza della finestra di terminazione

[English](TERMINATION_DIALOG_HEIGHT_PLAN.md) · [Русский](TERMINATION_DIALOG_HEIGHT_PLAN.ru.md)

- [x] Eliminare il limite di altezza interno del pannello destro `.connector-end__editor` in `src/styles/app.css`, utilizzando lo spazio disponibile del corpo della finestra. Mantenere accessibile l'elenco dei fili con numerosi contatti. Il corpo della finestra scorre quando lo spazio è insufficiente, mentre i pulsanti di conferma e annullamento restano visibili.
- [x] Con una finestra di 860 × 720, verificare che con un cappuccio e un terminale selezionati, ciascuno con due viste SVG, il campo del termorestringente risulti visibile senza ulteriore scorrimento del pannello destro. Verificare il ridimensionamento, l'accesso ai campi e il salvataggio dell'assegnazione termorestringente. Creare l'editor ed eseguire le verifiche X-Dev.
