# Più fili sullo stesso contatto nello schema

[English](SCHEMATIC_SHARED_CONTACTS_PLAN.md) · [Русский](SCHEMATIC_SHARED_CONTACTS_PLAN.ru.md)

Questo piano documenta l’implementazione originale nel ramo locale. L’integrazione nell’architettura attuale di Electron e `.hdlib` e la relativa accettazione sono documentate nel [piano di reintegrazione](LOCAL_BRANCH_REINTEGRATION_PLAN.it.md).

## Modifiche concordate

- [x] Mostrare un comando «+» separato su un contatto occupato per trascinare un nuovo filo.
- [x] Consentire la creazione di un nuovo filo e lo spostamento dell'estremità di un filo esistente verso un contatto occupato.
- [x] Aggiungere una riga di tabella separata con lo stesso numero di contatto, mantenendo colore, sezione e destinazione di ciascun filo.
- [x] Mantenere la possibilità di trascinare l'estremità di uno specifico filo esistente.

## Implementazione e verifica

- Riutilizzare il modello dei fili fisici e le relative proiezioni nelle tabelle. Aggiornare le operazioni di collegamento in `src/core/rewire.ts`, l'abbinamento delle righe in `src/core/autolink.ts` e `src/core/wiring.ts`, lo schema in `src/render/schematic.ts`, la gestione del trascinamento in `src/ui/schematic.ts` e gli stili in `src/styles/app.css`.
- [x] Verificare la creazione e lo spostamento dei fili sui contatti condivisi, l'indipendenza dei dati e la rappresentazione dei fili, l'annullamento e il ripristino delle operazioni, il salvataggio e la riapertura di un documento.
- [x] Eseguire i test mirati e completi, il controllo dei tipi, ESLint, la compilazione e un commit locale.
