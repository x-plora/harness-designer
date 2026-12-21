# Selezione preliminare del materiale del filo

[English](PRODUCTION_WIRE_SUGGESTIONS_PLAN.md) · [Русский](PRODUCTION_WIRE_SUGGESTIONS_PLAN.ru.md)

## Risultato concordato

- [x] Nei parametri di produzione cercare una corrispondenza esatta di sezione e colore per i fili privi di materiale secondo le regole esistenti per unità e colori. Preselezionare una corrispondenza univoca. In caso di più corrispondenze, spostarle all'inizio dell'elenco per consentire la scelta. Mantenere la selezione manuale.
- [x] Mostrare in grigio il materiale preliminare. Dopo «Assegna», mostrare l'assegnazione confermata nel colore normale del testo. Assegnare il materiale soltanto ai fili selezionati e sincronizzare il loro tipo con quello del materiale attraverso il modello dei fili.
- [x] Salvare le modifiche, compresi i tipi dei fili e le loro proiezioni, con «Applica» mediante un'unica operazione Store. Consentire l'annullamento della finestra e il comando Annulla. La preselezione non viene salvata automaticamente.
- [x] Verificare le corrispondenze e l'ordine dell'elenco, l'assenza di corrispondenze, la modifica del tipo, la selezione parziale del gruppo, l'applicazione e l'annullamento, il comando Annulla e la distinta base per i fili ПВАМ.

## File

`src/core/production-bom.ts`, `src/ui/production-settings.ts`, `src/styles/production-settings.css`, test specifici e documentazione di produzione in tre lingue.
