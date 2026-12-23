# Piano di audit, correzioni e ottimizzazione di Harness Designer

[English](PROJECT_OPTIMIZATION_PLAN.md) · [Русский](PROJECT_OPTIMIZATION_PLAN.ru.md)

Redatto in seguito all'audit del 23 dicembre 2026. Stato: in attesa di approvazione.

## Dati iniziali

- **Piattaforma principale:** Electron per Windows e macOS.
- **Fase:** esercizio pilota.
- **Vincoli:** è possibile modificare le dipendenze e prevedere una rielaborazione a lungo termine.
- **Obiettivi principali:** affidabilità e sicurezza dei dati, prestazioni, sicurezza e pacchettizzazione, usabilità dell'interfaccia, architettura e debito tecnico, contenuti e documentazione.
- **Principali criticità:** interfaccia complessa, testi e traduzioni, manutenzione del codice.
- **Focus dei contenuti:** libreria dei componenti.
- **Ipotesi:** i disegni e l'ordine delle revisioni esistenti devono continuare ad aprirsi; le modifiche al formato JSON sono ammesse solo con versione e migrazione.

## 1. Parte tecnica

### T1. `Store` transazionale — priorità alta

**Cosa fare:** racchiudere `edit()`, `live()` e `finishEdit()` in `try/catch` con ripristino allo snapshot `before`; estendere il ripristino alle eccezioni dei plugin e alle sincronizzazioni interne; aggiungere un test di regressione in cui `mutate` modifica il documento e poi lancia un errore.

**Effetto atteso:** si evitano la corruzione parziale del disegno in memoria, lo stato non valido bloccato senza undo e il suo successivo salvataggio su disco. Un errore di un plugin o di una regola non compromette più il lavoro dell'utente.

### T2. Recupero e salvataggio automatico affidabili — priorità alta

**Cosa fare:** spostare le copie di recupero da `localStorage` a IndexedDB nel browser e a file atomici `userData/recovery/<tabId>.json` in Electron; lasciare `localStorage` solo come fallback per documenti piccoli. Rimuovere la formattazione estesa dai checkpoint frequenti e confrontare lo stato tramite un hash/revisione compatto anziché una stringa completa.

**Effetto atteso:** il recupero smette di fallire silenziosamente con snapshot SVG incorporati e più schede (oggi un singolo snapshot può occupare fino a 8 MB); meno blocchi del thread principale durante il salvataggio; minor rischio di perdere il lavoro non salvato alla chiusura.

### T3. Limiti su dimensione e struttura dei dati in ingresso — priorità alta

**Cosa fare:** verificare la dimensione del file prima della lettura nel browser, in `DiskFile` e in `electron/files.mjs` (un unico limite, ad esempio 64 MB, configurabile per le revisioni approvate); limitare il numero massimo di nodi/tabelle/componenti in `normalizeDoc`; tradurre il messaggio di errore «file troppo grande».

**Effetto atteso:** un file grande accidentale o danneggiato non blocca e non esaurisce la memoria dell'applicazione e non appesantisce il trasferimento IPC; l'utente riceve un errore chiaro invece di un blocco.

### T4. Prestazioni interattive, fase 1 — priorità alta

**Cosa fare:** spostare selezione ed evidenziazione in un livello/classi separati senza `replaceChildren()` completo; durante un gesto `live` rinviare la ricostruzione completa dello schema a `endLive`/`cancelLive`; non invalidare lo schema quando si trascinano pieghe e tabelle che non influiscono sulla sua disposizione; passare dai flag dirty all'invalidazione totale per qualsiasi modifica di `doc`.

**Effetto atteso:** si elimina il collo di bottiglia noto — 20–30 FPS durante il trascinamento su un cablaggio di prova da 128 fili e ridisegno completo alla selezione. Obiettivo della fase: 60 FPS su selezione/hover e un aumento sensibile degli FPS di trascinamento senza cambiare l'aspetto.

### T5. Ridisegno incrementale della geometria — priorità media

**Cosa fare:** dopo la fase T4 aggiornare solo i gruppi SVG interessati (`<g data-id>`): nodo/segmento spostato e etichette dipendenti, invece dell'intero `#world`. Mantenere il ridisegno completo come percorso di riferimento e come verifica di uguaglianza dell'esportazione.

**Effetto atteso:** il trascinamento su disegni grandi non dipende più da un attraversamento completo del DOM; carico minore sui computer più lenti dell'officina. Riferimento: 45+ FPS sul documento sintetico ingrandito.

### T6. Validatore unico dei componenti — priorità alta

**Cosa fare:** spostare le regole semantiche di `equipment` (unicità degli id, coordinate, riferimenti ai nodi, `from !== to`) in un modulo puro `shared/component-rules.mjs` senza dipendenze Node; usarlo sia in `shared/component-library.mjs` sia in `src/core/component-library.ts`. Lasciare JSON Schema solo per la struttura.

**Effetto atteso:** scompaiono la duplicazione delle regole e il rischio di divergenza (ha già causato una discrepanza schema/runtime durante l'aggiunta del BP-2-01); una modifica alla regola si fa una volta e viene verificata dagli stessi test.

### T7. Ottimizzazione del flusso di modifica e della cronologia — priorità media

**Cosa fare:** calcolare una sola volta la serializzazione finale in `Store.finishEdit()`, usare revisioni/hash invece di `JSON.stringify` ripetuti di fili e `wiringInput`; eseguire `syncCatalogs`/`captureDocumentComponents` solo sulle aree dirty; valutare delta di cronologia invece di snapshot completi.

**Effetto atteso:** minore latenza per ogni azione confermata e minor consumo di memoria della cronologia sui disegni grandi; meno micro-blocchi durante la modifica rapida.

### T8. Schema e trascinamento dei fili — priorità media

**Cosa fare:** sostituire le ricerche lineari `doc.nodes.find`/`doc.tables.find` nei cicli caldi di `core/schematic.ts` con `Map` precomputate; in `ui/schematic.ts` sostituire `cloneDoc` con una prova a secco o una copia dei soli tabelle/contatti/fili.

**Effetto atteso:** si eliminano la complessità O(n²) nella ricostruzione dello schema e il clone JSON completo del documento per ogni nuova cavità durante il trascinamento di un filo; schema e anteprima restano reattivi su cablaggi grandi.

### T9. Sicurezza del renderer e di Electron — priorità alta

**Cosa fare:**

- rimuovere `innerHTML` per le traduzioni (`guide.ts`, `pluginGuide.ts`) e costruire i nodi DOM;
- non consentire ai plugin di sovrascrivere le chiavi i18n predefinite, mantenere le loro traduzioni in un overlay separato;
- esporre `window.harness` solo in modalità dev/test;
- verificare la necessità di `protectContents(contents, true)` per le schede dell'editor e vietare la navigazione dei sottoframe verso `about:blank`/`about:srcdoc` se la stampa utilizza il `print.mjs` separato;
- usare `Object.create(null)` per i record provenienti da JSON oppure rifiutare `__proto__`/`prototype`/`constructor`.

**Effetto atteso:** si chiude un potenziale percorso HTML/XSS tramite traduzioni e si riduce la superficie d'attacco nella versione browser; in produzione non resta l'accesso di debug allo store mutabile.

### T10. Dipendenze e catena di fornitura — priorità alta

**Cosa fare:** eseguire `npm audit fix`, poi `overrides` mirati (`cross-spawn`, `minimatch`, `plist`, `parse5` dopo aver verificato la compatibilità); rigenerare il lockfile su Linux con il corretto optional-wasm e passare da `npm install` a `npm ci` in CI e nella pacchettizzazione; fissare le GitHub Actions a uno SHA; aggiungere l'audit delle dipendenze alla CI. Non usare `npm audit fix --force`.

**Effetto atteso:** si eliminano le vulnerabilità critical/high nella catena di sviluppo e build, la build diventa riproducibile e si riduce il rischio di sostituzione o aggiornamento inatteso dei pacchetti.

### T11. Confini tra i livelli — priorità media

**Cosa fare:** spostare `production-payload` in un livello di servizio autorizzato a importare `render` e `serializeDoc` in un modulo `core` puro, senza dipendenza di `core` da `io/file`; vietare gli import inversi con una regola del linter.

**Effetto atteso:** il nucleo non dipende più dal DOM; diminuisce il rischio di uso accidentale di API del browser nel processo principale e si semplifica il test dei report di produzione.

### T12. Suddivisione dei moduli grandi — priorità bassa/lungo termine

**Cosa fare:** suddividere progressivamente `renderer.ts`, `contextmenu.ts`, `core/schematic.ts`, `doc.ts`, `core/equipment.ts` in moduli di dominio con facciate sottili; aggiungere test a ogni estrazione.

**Effetto atteso:** modifiche più economiche e sicure (oggi è il principale dolore di manutenzione), meno conflitti nel lavoro parallelo, revisioni più semplici.

### F1. Formato `.hdraw` — priorità alta

**Cosa fare:** realizzare il piano separato [HDRAW_FORMAT_PLAN.it.md](HDRAW_FORMAT_PLAN.it.md): contenitore ZIP con JSON compatto e asset SVG per SHA-256, revisioni approvate nello stesso `.hdraw` (solo istantanee, senza report), livello file e salvataggio automatico binario-sicuri, apertura dei vecchi `.json` senza convertire i file collegati, esportazione JSON, eliminazione delle revisioni su cartelle, aggiornamento di Electron/UI/pacchettizzazione e documentazione. Dipende da T1, T2, T3, T9, T10 e P1; si esegue prima di P2.

**Effetto atteso:** file più piccoli grazie a compressione e deduplicazione degli SVG, una cronologia di revisioni portabile in un unico file, backup e scambio più semplici; disegni esistenti e istantanee approvate continuano ad aprirsi; la nuova superficie di analisi è protetta da limiti, controlli hash e test.

## 2. Contenuti (libreria dei componenti)

### C1. Standard e flusso di aggiunta dei componenti — priorità alta

**Cosa fare:** fissare una checklist (scheda del componente, fonte, SVG, coordinate di terminali/sedi, unità, colori, nomi RU/EN/IT, anteprima), un template JSON e una verifica automatica tramite il validatore unico T6; ogni nuovo componente passa `library:build` e `library:verify`.

**Effetto atteso:** le nuove voci si aggiungono in modo prevedibile e senza debug manuale; scompaiono errori come SVG e descrittori incoerenti; si riduce il tempo per arricchire la libreria.

### C2. Inventario e insieme prioritario per l'esercizio pilota — priorità alta

**Cosa fare:** raccogliere le voci mancanti dai cablaggi reali (connettori, terminali, guarnizioni, fusibili, custodie, fili), determinare i primi 20/50 per frequenza, annotare le fonti e lo stato «confermato/da verificare».

**Effetto atteso:** la libreria copre scenari reali e non un elenco astratto; gli utenti smettono di creare voci a mano e di sbagliare le designazioni.

### C3. Qualità di SVG e metadati — priorità media

**Cosa fare:** automatizzare i controlli su SVG duplicati, dimensioni/viewBox, colori di riempimento rispetto alla scheda e presenza di tutte le viste; aggiungere la generazione di anteprime e un report sui componenti nuovi/modificati.

**Effetto atteso:** meno difetti visivi su foglio, schema e distinta; più facile notare regressioni negli aggiornamenti della libreria.

### C4. Versionamento e ampliamento della libreria — priorità media

**Cosa fare:** mantenere la versione di X-Components e il registro modifiche, verificare la migrazione degli snapshot dei componenti nei disegni esistenti durante l'aggiornamento della libreria.

**Effetto atteso:** gli aggiornamenti non rompono i disegni salvati in precedenza; l'utente capisce cosa è cambiato nella libreria.

### C5. Descrizioni e applicabilità dei componenti — priorità bassa

**Cosa fare:** aggiungere brevi note (sezione del filo, tipo di custodia, equivalente, applicabilità) e usarle nei suggerimenti di scelta.

**Effetto atteso:** meno errori di selezione e richieste superflue; ricerca più rapida della voce giusta.

## 3. Usabilità e design

### U1. Semplificazione degli scenari principali — priorità alta

**Cosa fare:** condurre uno studio breve con 3–5 utenti (inserimento componente, collegamento fili, terminazione, verifica, rilascio revisione), annotare passaggi superflui e punti poco chiari; semplificare finestre, azioni contestuali e stati vuoti.

**Effetto atteso:** si riducono i tempi delle operazioni tipiche e gli errori dei nuovi utenti; si affronta il principale dolore «interfaccia complessa» senza una riprogettazione totale.

### U2. Terminologia e traduzioni RU/EN/IT — priorità alta

**Cosa fare:** introdurre un glossario unico (cablaggio, ramo, contatto, cavità, terminazione, revisione, fusibile, blocco), eliminare le incoerenze, verificare lunghezze delle stringhe e suggerimenti; mostrare i testi guide in modo sicuro senza `innerHTML` (T9); verificare chiavi e segnaposto con test; se possibile far rileggere a madrelingua.

**Effetto atteso:** meno incomprensioni e meno richieste di supporto; interfaccia e documentazione coerenti nelle tre lingue.

### U3. Riscontro e stati — priorità media

**Cosa fare:** rendere espliciti gli stati di salvataggio/recupero/revisione (cosa è salvato, cosa è stato recuperato, perché il salvataggio è in pausa, cosa fare in caso di errore); includere nelle notifiche di conflitto un'azione concreta successiva.

**Effetto atteso:** l'utente si fida della sicurezza dei dati e capisce cosa è successo; si riducono azioni ripetute e perdite di lavoro.

### U4. Accessibilità e condizioni di officina — priorità media

**Cosa fare:** verificare navigazione da tastiera, focus, contrasto, dimensioni dei bersagli e funzionamento su portatili/tablet; rimuovere etichette troppo piccole nei punti critici.

**Effetto atteso:** lo strumento è adatto a sessioni lunghe e schermi diversi; meno affaticamento e clic accidentali.

### U5. Apprendimento e rifinitura visiva — priorità bassa

**Cosa fare:** breve onboarding/esempi, iconografia coerente e suggerimenti per i primi passi; se necessario un cablaggio dimostrativo che mostri le funzionalità.

**Effetto atteso:** ingresso più rapido per i nuovi utenti, meno domande di formazione, migliore prima impressione durante l'esercizio pilota.

## 4. Processi

### P1. CI verde e utile — priorità alta

**Cosa fare:** formattare i quattro file problematici o aggiungere il materiale di terze parti a `.prettierignore`; includere nei controlli obbligatori `typecheck`, `lint`, `format:check`, test, `test:desktop`, `library:verify` e build; aggiungere il controllo di migrazione dei disegni vecchi e l'audit delle dipendenze.

**Effetto atteso:** la CI smette di essere rossa per impostazione predefinita; gli errori si scoprono prima della revisione e il rilascio non viene bloccato dalla formattazione.

### P2. Processo di rilascio per Windows e macOS — priorità alta

**Cosa fare:** fissare `npm ci`, firma/notarizzazione, build con `asar` e Electron fuses, esclusione delle source map dal pacchetto, test di fumo dell'applicazione installata su entrambi i sistemi (incluso il nuovo `.hdraw`), checklist di rilascio e rollback. Si esegue dopo F1.

**Effetto atteso:** build riproducibile e prevedibile per le due piattaforme, minor rischio di sostituzione/rottura del pacchetto, prontezza a un uso più ampio.

### P3. Benchmark automatici e soglie — priorità media

**Cosa fare:** aggiungere uno script di misura su un cablaggio sintetico (128 fili): `Store.edit`, `buildSchematic`, disegno completo/incrementale, trascinamento; conservare i valori di riferimento e verificare le regressioni in CI o a intervalli.

**Effetto atteso:** le prestazioni diventano una metrica gestita e non una misura manuale occasionale; le regressioni si notano subito.

### P4. Controllo dei confini architetturali — priorità media

**Cosa fare:** introdurre una regola di dipendenza (vietare `core → render/io/ui`), limiti di dimensione/complessità dei file, ADR per le decisioni chiave e un test di regressione obbligatorio per ogni bug corretto.

**Effetto atteso:** il codice non degrada più con la stessa velocità; le modifiche sono più semplici e le revisioni più brevi.

### P5. Processo per componenti e bug — priorità media

**Cosa fare:** template per la richiesta di un componente e per un bug riproducibile, fasi «piano → modifica → verifica → aggiornamento piano/documentazione» (già adottate nel progetto), registrazione dei risultati in `docs/` nelle tre lingue.

**Effetto atteso:** meno requisiti persi e iterazioni ripetute; la conoscenza resta nel progetto e non nella chat.

### P6. Manutenzione regolare delle dipendenze — priorità bassa

**Cosa fare:** audit e aggiornamento mensile delle dipendenze (Dependabot/Renovate con conferma manuale delle major), controllo dei tempi di supporto di Electron/Node.

**Effetto atteso:** le vulnerabilità non si accumulano e gli aggiornamenti non diventano emergenze.

## Roadmap

| Fase                              | Durata        | Composizione                    | Criteri di successo                                                                                                                                                                                                                                                             |
| --------------------------------- | ------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **0. Stabilizzazione**            | 1–2 settimane | T1, T2, T3, T6, T9, T10, P1     | Nessuna perdita di dati in caso di errori o esaurimento dello spazio; CI verde; nessun critical/high nell'audit; il validatore unico funziona in entrambi i punti                                                                                                               |
| **1a. Formato `.hdraw`**          | 3–5 settimane | F1, P2                          | `.hdraw` si salva e si apre, le revisioni vengono aggiunte allo stesso file, i vecchi `.json` funzionano, salvataggio automatico/Reload/Undo e revisioni in sola lettura sono coperti da test; la build Windows/macOS riproducibile e i test di fumo includono il nuovo formato |
| **1b. Esercizio confortevole**    | 3–6 settimane | T4, T7, U1, U2, U3, C1, C2      | Trascinamento e selezione sensibilmente più veloci; glossario approvato e scenari principali semplificati; raccolto l'elenco prioritario dei componenti                                                                                                                         |
| **2. Scalabilità**                | 1–2 mesi      | T5, T8, T11, U4, C3, C4, P3, P4 | Ridisegno incrementale e verifiche a secco dei fili; meno O(n²); benchmark e regole architetturali nel processo; la libreria cresce tramite il flusso dedicato                                                                                                                  |
| **3. Evoluzione a lungo termine** | oltre         | T12, C5, U5, P5, P6             | I moduli grandi sono suddivisi, i processi sono regolari, libreria e suggerimenti evolvono senza aumento del debito tecnico                                                                                                                                                     |

**Ordine delle dipendenze:** T1 → T2/T3 (dati), T2/T3, T9, T10, P1 → F1 → P2 (`.hdraw` dopo stabilizzazione e fissaggio delle dipendenze, pacchettizzazione di rilascio dopo il formato), T6 → C1 (componenti), T4 → T5 (prestazioni), U1/U2 → U3/U5 (prima capire scenari e terminologia, poi rifinire).
