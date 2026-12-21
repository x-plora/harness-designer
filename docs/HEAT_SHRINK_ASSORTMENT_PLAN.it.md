# Piano di ampliamento dell’assortimento di guaine termorestringenti

[English](HEAT_SHRINK_ASSORTMENT_PLAN.md) · [Русский](HEAT_SHRINK_ASSORTMENT_PLAN.ru.md)

Questo piano documenta l’implementazione originale nel ramo locale. L’integrazione nell’architettura attuale di Electron e `.hdlib` e la relativa accettazione sono documentate nel [piano di reintegrazione](LOCAL_BRANCH_REINTEGRATION_PLAN.it.md).

L’aggiunta approvata comprende cinque prodotti X-Components, ciascuno con un multiplo d’ordine di 1 m.

- [x] Creare cinque descrittori JSON in `libs/x-components/protections/`: guaine nere con adesivo 4:1 da 4/1, 6/1,5 e 24/6 mm e guaine verdi senza adesivo 2:1 da 3/1,5 e 4/2 mm. Includere nomi localizzati, diametri, rapporto di restringimento, colore e `orderMultipleM: 1`. Conservare l’unità esistente per le protezioni delle estremità dei connettori.
- [x] Collegare l’SVG di anteprima esistente per il tipo corrispondente.
- [x] Verificare il caricamento del catalogo, l’anteprima e la distinta delle protezioni.
