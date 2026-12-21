# Finestra di assegnazione delle derivazioni

[English](JUNCTION_FITTING_DIALOG_PLAN.md) · [Русский](JUNCTION_FITTING_DIALOG_PLAN.ru.md)

Questo piano documenta l’implementazione originale nel ramo locale. L’integrazione nell’architettura attuale di Electron e `.hdlib` e la relativa accettazione sono documentate nel [piano di reintegrazione](LOCAL_BRANCH_REINTEGRATION_PLAN.it.md).

- [x] Indicare le uscite A, B e C con le rispettive dimensioni nominali NW sulle viste frontali di tutte le derivazioni a T e a Y.
- [x] Mostrare un piccolo schema dei rami effettivi del nodo, numerati come nelle opzioni di selezione. Mostrare l’uscita assegnata sul ramo al variare delle scelte.
- [x] Sostituire le coordinate grezze nelle opzioni con nomi leggibili e dimensioni NW. Usare numeri distinti per i rami che terminano in nodi senza nome o con lo stesso nome. Usare gli identificativi dei segmenti come valori delle assegnazioni.
- [x] All’apertura di una derivazione esistente o alla selezione di una nuova, dedurre le assegnazioni vuote prima dalle dimensioni NW, poi dalle direzioni dei rami e dalla geometria della derivazione, tenendo conto della rotazione. Conservare le scelte manuali e lasciare libere le uscite ambigue.
- [x] Verificare le viste delle derivazioni a T e a Y, i rami senza nome o con lo stesso nome, la selezione e il salvataggio delle assegnazioni e le tre lingue dell’interfaccia. Aggiornare il grafo di conoscenza.
