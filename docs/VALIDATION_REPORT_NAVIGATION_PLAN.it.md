# Finestra di verifica dei collegamenti e navigazione ai problemi

[English](VALIDATION_REPORT_NAVIGATION_PLAN.md) · [Русский](VALIDATION_REPORT_NAVIGATION_PLAN.ru.md)

Questo piano documenta l’implementazione originale nel ramo locale. L’integrazione nell’architettura attuale di Electron e `.hdlib` e la relativa accettazione sono documentate nel [piano di reintegrazione](LOCAL_BRANCH_REINTEGRATION_PLAN.it.md).

## Modifiche concordate

- [x] Impostare la larghezza iniziale della finestra di verifica a 600 px e consentire il ridimensionamento entro i limiti dello schermo.
- [x] Mostrare nel disegno il punto interessato quando si seleziona un errore o un avviso. Evidenziare le righe pertinenti della tabella per i contatti e il nodo stesso per i problemi dei nodi.
- [x] Mantenere aperta la finestra di verifica per passare al problema successivo.

## Implementazione e verifica

- Aggiungere ai risultati della verifica in `src/core/types.ts` e `src/core/validate.ts` i riferimenti alle righe interessate, mantenendo i riferimenti esistenti. Aggiornare la finestra in `src/main.ts` e `src/ui/report.ts`, la navigazione e l'evidenziazione nel disegno.
- [x] Verificare la navigazione verso contatti duplicati, più fili sullo stesso contatto, nodi con problemi e altri elementi segnalati. Controllare le modalità tavola di montaggio e schema, il ridimensionamento della finestra, la permanenza della finestra e lo scorrimento dell'elenco.
- [x] Eseguire i test mirati e completi, il controllo dei tipi, ESLint, la compilazione, aggiornare il grafo del codice e creare un commit locale.
