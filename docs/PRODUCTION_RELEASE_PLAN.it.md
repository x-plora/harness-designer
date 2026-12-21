# Documenti di produzione e revisioni del cablaggio

[English](PRODUCTION_RELEASE_PLAN.md) · [Русский](PRODUCTION_RELEASE_PLAN.ru.md)

Il piano è stato approvato dall'utente. Il ramo `main` iniziale è `afec198`; l'albero di lavoro è pulito. Ogni revisione viene conservata come file JSON completo separato nella cartella del progetto selezionata. Le varianti del prodotto sono rinviate.

## Fasi approvate

- [x] Estendere il modello dei parametri di produzione e i cataloghi `.hdlib` per le assegnazioni di materiali dei fili e dei componenti aggiuntivi. Conservare le istantanee esatte delle assegnazioni, i JSON precedenti e il modello dei fili fisici.
- [x] Distinta materiali: conteggiare i fili fisici secondo la lunghezza di taglio approvata, i gusci, i terminali per contatto fisico, le protezioni, i raccordi, i materiali di assemblaggio e i componenti aggiunti esplicitamente. Mostrare consumo, quantità da acquistare con multipli d'ordine, codice, produttore, unità e stato di completezza.
- [x] Distinta di crimpatura: raggruppare per contatto fisico e mostrare ogni estremità del filo in una riga separata. Inserire spelatura, utensile, matrice, altezza/larghezza, numero ammissibile di fili e fonte tecnica da dati confermati. L'approvazione si riferisce alla combinazione esatta di contatto, terminale, fili e parametri; le modifiche richiedono un nuovo controllo.
- [x] Marcatura: due etichette per filo fisico. Contenuto, dimensioni del foglio e dell'etichetta, margini e spaziatura configurabili, anteprima, SVG/PDF in unità fisiche.
- [x] Mappa di continuità: reti elettriche effettive secondo contatti, fili fisici, giunzioni e connettori accoppiati. Collegamenti attesi, verifiche d'isolamento tra reti indipendenti, campi per risultato e note; indicare i fili paralleli indistinguibili nella verifica di continuità comune.
- [x] Scheda assemblaggio connettori: designazione, codice, proiezioni e orientamento, cavità e pin, tutti i fili, terminali, guarnizioni e cavità libere/tappi, fermi secondari, cuffie e sequenza di montaggio confermata. Una scheda separata per ogni guscio con geometria salvata.
- [x] Sezione Produzione unica, modifica dei parametri tecnologici tramite Store, anteprima dei rapporti, esportazione PDF, Excel (.xlsx), CSV e SVG per le etichette. Rapporti ed esportazioni usano la stessa rappresentazione dei dati con stato di bozza e motivi di incompletezza.
- [x] Revisioni: istantanea JSON completa in `revisions/Rev-<numero>/harness.json` con i file di produzione accanto. ID del progetto stabile, collegamento alla revisione precedente, autore, data e checksum. File approvati consultabili in sola lettura, creazione di una nuova revisione di lavoro, confronto per ID stabili ed esportazione del confronto. Pubblicare il rilascio completo in modo atomico dopo la verifica dei dati obbligatori, preservando i file precedenti in caso di errore e il relativo stato di errore.
- [x] I rapporti di bozza sono disponibili con informazioni incomplete. Per l'approvazione sono obbligatori lunghezze di taglio confermate, materiali/codici assegnati, parametri di protezione e dati tecnologici necessari, conferme di crimpatura e assemblaggio, collegamenti corretti e impostazioni di marcatura. Non stimare i parametri mancanti del produttore.
- [x] Documentazione e dizionari EN, IT e RU. Revisione X-Dev, test mirati e regressione completa, controllo tipi, lint, formattazione, verifica libreria, entrambi i pacchetti desktop e flusso di produzione su copia del cablaggio reale e su un esempio completo. Verificare JSON precedenti, Undo/Redo, salvataggio, riproducibilità, protezione delle revisioni da sovrascrittura, errori di pubblicazione, formati reali esportati e dimensioni delle etichette. Aggiornare Graphify e creare un commit locale.

## Aree interessate

`src/core/production-*`, modello in `types.ts`, `doc.ts`, `store.ts`, istantanee dei componenti, `.hdlib` e validatori condivisi; `src/ui/production-*`, `src/ui/revisions.ts`, comandi, menu, stili, dizionari; `src/io/production-*`, `vite.production.config.ts`, bridge Electron di file/stampa, moduli di esportazione strutturata e pubblicazione, test. Riutilizzare i meccanismi attuali di CSV, ZIP, stampa e file.

## Risultati delle verifiche

- PASS — 1.360 test Vitest, 110 test Electron (due test specifici di piattaforma saltati su Windows), TypeScript, ESLint, formattazione dei file modificati e `git diff --check`.
- PASS — Build del renderer e del modulo di produzione nel processo principale, libreria X-Components v2 con 52 componenti, pacchetto Windows x64 e ZIP macOS arm64 verificato. L'avvio nativo su macOS non è stato possibile sull'host Windows.
- PASS — L'applicazione Windows isolata ha generato tutti e cinque i rapporti dell'esempio sintetico completo e approvato le revisioni A (22 file) e B (25 file). Sono stati verificati SHA-256, apertura in sola lettura, nuova bozza, annullamento/ripristino, salvataggio/riapertura ed esportazione del confronto. Revisioni duplicate, istantanee alterate e tentativi di sovrascrittura dei file approvati sono stati respinti. Il cablaggio precedente con 30 fili fisici ha consentito modifica, annullamento/ripristino, salvataggio/riapertura ed esportazioni di bozza, bloccando la pubblicazione. Il renderer locale e la libreria si sono caricati con l'emulazione di rete offline di Chromium.
- PASS — File CSV, PDF, SVG e XLSX effettivi, inclusi 12 file Excel aperti con openpyxl. I fogli di etichette di bozza mostrano lo stato localizzato. Le dimensioni SVG corrispondono ai millimetri configurati. Le dimensioni delle pagine PDF sono soggette all'arrotondamento in punti di Chromium (100 × 70 mm misurati come 99,82 × 69,85 mm).
- PASS — Tutti i problemi confermati durante la revisione e le prove di accettazione X-Dev sono stati risolti e verificati nuovamente. Il grafo del codice Graphify è stato aggiornato.
- Gli errori di pubblicazione sono stati verificati con guasti I/O simulati. La stampa fisica e un guasto reale al disco durante la pubblicazione non sono stati provati.
- Il controllo generale di Prettier segnala i file preesistenti non modificati `.codex/CREW.md`, `.vscode/settings.json` e `docs/SVG_Prompt.md`.
