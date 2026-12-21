# Importazione dei fili ПВАМ

[English](PVAM_WIRES_IMPORT_PLAN.md) · [Русский](PVAM_WIRES_IMPORT_PLAN.ru.md)

## Risultato concordato

Aggiungere a X-Components 291 fili unipolari ПВАМ del [catalogo Snabcable](https://snabcable.ru/car/pvam-pvame-pvamde/pvam/). I dati del catalogo sono stati verificati il 21 dicembre 2026. I prodotti bipolari sono esclusi dall'importazione.

## File e attività

- [x] Creare una descrizione JSON separata in `libs/x-components/wires/` per ogni combinazione di sezione e colore. Mantenere l'ordine dei colori, i nomi in tre lingue, l'unità `m` e il tipo `wire`.
- [x] Utilizzare la denominazione del catalogo come codice d'acquisto e registrare i produttori indicati dal fornitore, il nome del fornitore «Снабкабель» e il collegamento alla categoria dei prodotti. Indicare specifica tecnica, materiale e classe di flessibilità del conduttore, materiale isolante, diametro esterno massimo in mm, massa in g/m, intervallo di temperature, tensione nominale e tensione di prova. Precisare nella descrizione che il catalogo non indica il produttore di ogni singola posizione.
- [x] Aggiungere la categoria `wires` in `libs/x-components/library.json` e incrementare la versione della libreria.
- [x] Compilare e verificare l'archivio X-Components. Confrontare con il catalogo il numero e l'unicità delle descrizioni, le caratteristiche delle sezioni e i colori. Verificare la selezione del materiale e la generazione della distinta base (BOM) per ПВАМ.
