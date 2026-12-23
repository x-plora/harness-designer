# Architettura

[English](ARCHITECTURE.md) · [Русский](ARCHITECTURE.ru.md)

Guida per chi mette le mani nel codice. Il [README](../README.it.md) racconta cosa fa il programma; qui si spiega **com'è fatto e perché**.

Regole valide ovunque: TypeScript **strict** (con `noUncheckedIndexedAccess`, `noUnusedLocals`, `noUnusedParameters`, `noImplicitOverride`), **Web Awesome Free 3.16 (MIT)** per i componenti dell’interfaccia dell’editor condiviso, integrato da Vite con le sue risorse locali, alias di importazione `@/…` = `src/…` e testi dell'editor attraverso `t("chiave")`. La distribuzione desktop include il runtime Electron.

---

## 1. Sguardo d'insieme

Cinque livelli, con le dipendenze sempre rivolte verso il basso:

```
  ui/  ─────────────┐          plugins/  (estensioni dell'utente)
  (barra, pannelli, │              │
   menù, tastiera)  │              ▼
        │           └────────►  app/context.ts   ← i contratti fra i servizi
        ▼                          ▲
  render/  (SVG dal documento)     │
        │                          │
        ▼                          │
  core/  (documento, store, regole, geometria, serializzazione) ──── i18n/
        ▲
        │
  io/   (localStorage, file, esportazioni)

  production/  (payload di produzione e build nativa delle revisioni) ──► core/, render/
```

- **`core/`** non conosce il DOM. Sono dati e funzioni pure (più lo `Store`): si può provare con i test senza browser. Non importa `render/`, `io/`, `ui/`, `app/`, `plugins/` né `production/`; una regola ESLint `no-restricted-imports` garantisce questo confine per `src/core/**/*.ts`, compresi gli import relativi.
- **`render/`** legge il documento e produce SVG. Non modifica mai nulla.
- **`ui/`** raccoglie gli eventi dell'utente e li traduce in chiamate allo `Store`.
- **`io/`** parla con il mondo esterno: `localStorage`, file, appunti del sistema, stampa.
- **`production/`** è il livello di servizio per l'esportazione di produzione e la build attendibile delle revisioni in Electron. Può usare `core/` e `render/`, con un XML DOM al posto del DOM del browser.
- **`app/context.ts`** definisce le **interfacce** dei servizi (dialoghi, messaggi, comandi, plugin, disegno) senza implementarne nessuno: è il punto in cui i moduli si incontrano senza importarsi a vicenda.

### Applicazione desktop

Il processo principale di Electron (`electron/main.mjs`) gestisce la finestra, le schede, le finestre di sistema per i file e i menu. In ogni scheda gira un'istanza dell'editor Vite condiviso in un `WebContentsView` isolato. Il protocollo locale `harness://app/` serve i file di `dist/` inclusi nel pacchetto. Il preload espone l'interfaccia limitata `DesktopBridge` in `src/app/desktop.ts`, usata dall'editor in ambiente desktop.

- `electron/library-service.mjs` individua gli archivi `.hdlib` nelle cartelle del programma e dei documenti dell’utente, legge i dati verificati nel processo principale e invia gli aggiornamenti del catalogo alle schede dell’editor tramite `DesktopBridge`. Gli strumenti di compilazione, installazione e caricamento condividono i controlli in `shared/component-library.mjs`.
- `electron/files.mjs` assegna token per file e cartelle alla vista richiedente. I percorsi effettivi, il controllo degli archivi e i controlli delle revisioni restano nel processo principale. Verifica il contenuto di `.hdraw` e dei vecchi `.json`, protegge i disegni approvati dalla scrittura, aggiorna gli archivi in modo atomico e concede permessi di sola lettura alle schede di revisione. `src/io/desktop-files.ts` collega queste operazioni ai moduli condivisi `DiskFile` e `FileSession`.
- `electron/tabs-state.mjs` salva l'ordine delle schede, quella attiva, le revisioni dei file collegati e il selettore di revisione delle schede in sola lettura in `desktop-tabs.json` nel profilo dell'applicazione. `electron/production.mjs` legge le istantanee delle revisioni dal `.hdraw` collegato, le verifica e pubblica una nuova revisione nello stesso archivio. `src/app/desktop-session.ts` conserva il documento di recupero e lo stato del file per ogni scheda nella chiave `harness.doc.desktop.ID`. Una modifica esterna al file sospende il salvataggio automatico di un documento recuperato con modifiche locali.
- `electron/menus.mjs` riceve le descrizioni delle voci dei menu e restituisce gli identificatori delle azioni selezionate. Il `CommandRegistry` condiviso e i gestori dell'editor eseguono le azioni. La barra desktop riutilizza i controlli dell'editor con stili limitati a `data-desktop`.
- `electron/popup-windows.mjs` gestisce le finestre figlie e le finestre di messaggio di sistema per ogni scheda dell'editor. `src/ui/popup-host.ts` monta i moduli e i pannelli nel documento attendibile `harness://app/popup.html`. I gestori usano lo Store della scheda proprietaria. Il processo principale controlla la modalità, la visibilità al cambio di scheda, la geometria e la chiusura delle finestre. Ogni finestra figlia registra i propri componenti Web Awesome e riceve il tema e la lingua dell'editor.
- `electron/print.mjs` stampa lo SVG inline in una sessione isolata e salva il PDF nel percorso scelto nella finestra di sistema. Il modello di stampa condiviso è in `shared/print-document.mjs`.

La sessione desktop persistente condivide fra le schede le impostazioni di lingua e tema. L’applicazione è distribuita senza plugin e il caricamento di plugin esterni è disabilitato. L’host e PluginAPI rimangono nel codice sorgente.

---

## 2. Mappa dei moduli

### `src/core/`: modello e logica, senza DOM

| File                          | Contenuto                                                                                                                                                                                                                                  |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `types.ts`                    | Il modello dati: `HarnessDoc`, `HNode`, `Segment`, `Inline`, `Table`, `DocMeta`, `Selection`, `Issue`, `WireRow` e `DOC_VERSION`                                                                                                           |
| `ids.ts`                      | `uid(prefisso)` genera identificativi univoci; `seedIds(n)` riparte oltre il massimo trovato in un documento aperto                                                                                                                        |
| `geometry.ts`                 | Passo della griglia, `clamp`/`snapTo`, distanze, punto lungo un segmento, proiezione parametrica, angoli sempre leggibili, unione di riquadri                                                                                              |
| `colors.ts`                   | Dai nomi colore italiani, inglesi e russi (e dai `#hex`) ai campioni a fasce dei fili bicolore; i plugin registrano nomi nuovi                                                                                                             |
| `doc.ts`                      | Costruzione, **normalizzazione** e interrogazione del documento: creazione di nodi e rami, divisione di un ramo, rinomina propagata alle tabelle, riconoscimento delle colonne e delle tabelle cavità, eliminazione con le sue conseguenze |
| `catalog.ts`                  | Migrazione delle vecchie voci, ricerca dei componenti salvati e delle librerie caricate, tabelle derivate di alloggiamenti e terminazioni. `syncCatalogs` aggiorna quantità, utilizzi e simboli dei connettori dopo ogni modifica          |
| `component-library.ts`        | Conserva le voci e le viste SVG delle librerie correnti e aggiorna gli indici derivati del catalogo.                                                                                                                                       |
| `document-components.ts`      | Conserva nel disegno le descrizioni dei componenti e le copie delle viste SVG, con identificatori locali distinti per versioni diverse.                                                                                                    |
| `connector-types.ts`          | Selezione e assegnazione degli alloggiamenti, associazione dei contatti e rimozione dei componenti                                                                                                                                         |
| `connector-end-protection.ts` | Assegnazione di terminali, cuffie, isolanti e guaine termorestringenti per contatto                                                                                                                                                        |
| `wire-edit.ts`                | Operazioni sui fili fisici per ID, compresa la modifica delle proprietà e l’eliminazione                                                                                                                                                   |
| `wire-import.ts`              | Anteprima e applicazione dell’importazione dei fili e dei dati delle tabelle contatti                                                                                                                                                      |
| `store.ts`                    | Lo `Store`: unico punto di modifica, cronologia annulla/ripristina, selezione, vista, strumento attivo, eventi                                                                                                                             |
| `validate.ts`                 | Le regole della verifica di coerenza, in un registro estendibile dai plugin                                                                                                                                                                |
| `wirelist.ts`                 | Distinta fili ricavata dalle tabelle cavità (le coppie speculari contano una volta sola), esportazione e lettura CSV                                                                                                                       |
| `factories.ts`                | Tabelle predefinite già intestate nella lingua attiva: cavità, note, revisioni, cartiglio                                                                                                                                                  |
| `sample.ts`                   | Il documento di esempio caricato al primo avvio                                                                                                                                                                                            |
| `schematic.ts`                | La vista schema ricavata dal documento: un riquadro per connettore con le sue cavità, un filo per riga di distinta, disposizione a colonne che riduce gli incroci, percorso squadrato di ogni filo e corrispondenze fra le due viste       |
| `serialization.ts`            | Costruisce l’oggetto salvato del documento e genera le forme JSON leggibile e compatta usate da file, revisioni e copie di recupero                                                                                                        |

### `src/render/`: dal documento all'SVG

| File            | Contenuto                                                                                                                                                              |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `svg.ts`        | Aiutanti minimi: creazione di elementi nel namespace SVG, testo, misura e troncamento delle stringhe                                                                   |
| `connectors.ts` | Registro dei simboli di terminazione (`plug`, `round`, `ring`, `faston`, `pin`, `splice`, `none`), aperto ai plugin                                                    |
| `tables.ts`     | Disegno delle tabelle e del cartiglio, con il calcolo delle larghezze di colonna                                                                                       |
| `boot.ts`       | Il simbolo della giunzione (il «boot» del fascio)                                                                                                                      |
| `renderer.ts`   | Disegna `#world`, aggiorna la vista e l'anteprima dei fili durante la navigazione, gestisce i riquadri, cerca il nodo vicino e produce l'SVG per esportazione e stampa |
| `schematic.ts`  | Il disegno della vista schema: riquadri, fili colorati, evidenziazione, e una vista propria perché affiancate le due si muovono separatamente                          |

### `src/ui/`: interfaccia

L’interfaccia condivisa usa TypeScript e web component. Il modello del documento, Store, il rendering SVG, l’API dei plugin e i menu nativi di Electron mantengono le rispettive responsabilità. Gli elenchi con ricerca e le tabelle di modifica usano HTML e SVG propri dell’editor. Componenti e icone si caricano dalla build locale.

| File                  | Contenuto                                                                                                                                          |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `interaction.ts`      | Puntatore sul foglio: selezione, trascinamenti, panoramica, zoom, disegno del ramo. Usa i **Pointer Events**, quindi vale anche per dita e pennino |
| `schematic.ts`        | Puntatore sullo schema: scelta di riquadri e fili, trascinamento dei riquadri, panoramica e zoom                                                   |
| `menu.ts`             | Menu contestuale con `wa-popup`, voci, separatori, intestazioni e navigazione da tastiera                                                          |
| `contextmenu.ts`      | Quali voci mostrare per il bersaglio del clic destro, comprese quelle dei plugin                                                                   |
| `commands.ts`         | Registro dei comandi e comandi di serie: sono l'unica definizione di ogni azione, e da lì li pescano barra, palette e tastiera                     |
| `keyboard.ts`         | Scorciatoie globali: confronta l'evento con le scorciatoie dichiarate dai comandi                                                                  |
| `palette.ts`          | Elenco ricercabile dei comandi `Ctrl+K`, basato su HTML nativo e controlli condivisi                                                               |
| `topbar.ts`           | Pulsanti Web Awesome della barra, accessi ai menu, lingua e stato delle azioni da annullare o ripristinare                                         |
| `viewmode.ts`         | Quale vista è a schermo (foglio, schema o entrambe), ricordata come il tema e la lingua                                                            |
| `sheet-edit.ts`       | Apre l'editor per un elemento sul foglio e aggiorna i collegamenti quando cambia una riga di cavità                                                |
| `report.ts`           | Rapporto della verifica nel pannello flottante; ogni voce porta al colpevole                                                                       |
| `catalog.ts`          | Ricerca comune nel catalogo, inserimento e rimozione delle tabelle dei componenti e selezione di una tabella cavità esistente                      |
| `connector-delete.ts` | Finestra comune per la rimozione del connettore nel foglio di montaggio e nello schema                                                             |
| `wire-actions.ts`     | Conferma ed eliminazione condivise dei fili selezionati                                                                                            |
| `wire-import.ts`      | Anteprima dell’importazione e associazione delle colonne                                                                                           |
| `webawesome.ts`       | Registra i componenti di Web Awesome utilizzati, gli stili, le traduzioni e le icone offline all’avvio del browser                                 |
| `form-controls.ts`    | Funzioni comuni per creare e leggere pulsanti, campi, aree di testo, selettori e caselle di controllo                                              |
| `focus.ts`            | Funzioni per tastiera e focus negli elementi HTML nativi e nello Shadow DOM                                                                        |
| `tooltip.ts`          | Suggerimenti condivisi con `wa-tooltip` e `data-tip`, anche nello Shadow DOM e nel livello superiore dei modali                                    |
| `dialogs.ts`          | Conferme, moduli e avvisi asincroni in finestre native sul desktop e con `wa-dialog` nel browser                                                   |
| `panel.ts`            | Pannelli non modali in finestre figlie sul desktop e pannelli HTML flottanti nel browser                                                           |
| `popup-host.ts`       | Caricamento del documento figlio, focus, ciclo di vita, sincronizzazione del tema e della lingua sul desktop                                       |
| `toast.ts`            | Notifiche di Web Awesome in coda, in una regione accessibile che segue la finestra attiva                                                          |
| `pluginsPanel.ts`     | Pannello di gestione dei plugin, attualmente inaccessibile dall’interfaccia                                                                        |

`src/ui/navigation.ts` normalizza gli incrementi della rotella e i gesti espliciti di zoom a due dita,
classifica automaticamente le sequenze di input e le indirizza alle viste indipendenti del foglio e dello schema.
In Electron, il classificatore usa i dati degli eventi DOM e criteri euristici. In
caso di input ambiguo, lo scorrimento verticale attiva lo zoom e quello orizzontale sposta la vista. Electron
45.8.1 non fornisce identificatori affidabili del dispositivo fisico o metadati estesi della rotella tramite le
callback degli eventi in ingresso. Mouse ad alta precisione (tra cui Magic Mouse) e trackpad possono generare
eventi indistinguibili, per cui due sequenze sovrapposte di questo tipo non si possono classificare separatamente.

### `src/io/`: mondo esterno

| File           | Contenuto                                                                                             |
| -------------- | ----------------------------------------------------------------------------------------------------- |
| `storage.ts`   | Accesso a `localStorage` protetto da `try/catch`: distingue «non disponibile» da «spazio esaurito»    |
| `file.ts`      | Legge e scrive archivi `.hdraw` e vecchi disegni `.json`, esporta JSON e ricava il nome dal cartiglio |
| `tabs.ts`      | Ascolta l'evento `storage` per accorgersi che lo stesso schema è aperto in un'altra scheda            |
| `exporters.ts` | Esportazioni di serie: SVG, PNG (dall'SVG, scala 2×), distinta fili CSV, stampa                       |

### `src/production/`: payload di produzione e revisioni attendibili

| File                    | Contenuto                                                                                                                                                  |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `production-payload.ts` | Costruisce il payload deterministico dei report di produzione, disegnando la grafica dei connettori tramite `render/` con un XML DOM                       |
| `production-native.ts`  | Ricostruisce i report di revisione da istantanee verificate per il processo principale di Electron; viene compilato in `dist-native/production-native.mjs` |

### `src/plugins/`: estensioni

| File      | Contenuto                                                                                                             |
| --------- | --------------------------------------------------------------------------------------------------------------------- |
| `api.ts`  | Il contratto pubblico verso chi scrive un plugin (`HarnessPlugin`, `PluginAPI`)                                       |
| `host.ts` | Caricamento, attivazione e disattivazione: ogni contributo è **revocabile** e ogni chiamata è protetta da `try/catch` |

### `src/i18n/`: lingue

| File       | Contenuto                                                                                                               |
| ---------- | ----------------------------------------------------------------------------------------------------------------------- |
| `index.ts` | `t()` con interpolazione `{nome}`, lingua attiva memorizzata, notifica del cambio lingua, dizionari aggiunti dai plugin |
| `it.ts`    | Dizionario italiano: è il riferimento, tutte le chiavi nascono qui                                                      |
| `en.ts`    | Dizionario inglese                                                                                                      |
| `ru.ts`    | Dizionario russo                                                                                                        |

### Il resto

| File                 | Contenuto                                                                                                                                                            |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/main.ts`        | Avvio: costruisce store, renderer e servizi, li assembla nell'`AppContext`, collega gli eventi e carica il documento                                                 |
| `src/app/context.ts` | Le interfacce dei servizi. **Da leggere per primo** prima di aggiungere una funzionalità                                                                             |
| `src/app/version.ts` | La versione dell'applicazione                                                                                                                                        |
| `src/styles/app.css` | Unico foglio di stile; nella sua intestazione c'è l'inventario delle classi, che vale come contratto per i moduli dell'interfaccia                                   |
| `index.html`         | Lo scheletro del DOM: `#topbar`, `#svg` con `#world`, `#overlay` (editor sul posto), `#panels`, `#hint`, `#zoomLabel`, `#toasts` e i due `input[type=file]` nascosti |

---

## 3. Il flusso di una modifica

Ogni modifica al documento percorre sempre la stessa strada:

```
azione dell'utente
      │  (clic, tasto, campo del pannello)
      ▼
store.edit(doc => { … })            ← unica porta d'ingresso alle modifiche
      │  1. fotografa il documento (JSON)
      │  2. applica la mutazione
      │  3. normalizeConnectors(doc) ripristina le invarianti
      │  4. se nulla è cambiato, si ferma qui e restituisce false
      │  5. impila lo stato precedente per l'annullamento
      │  6. persister → salvataggio automatico in localStorage
      ▼
emit("doc")
      │
      ├──► drawViews()     → programma il ridisegno delle viste visibili
      └──► topbar         → aggiorna lo stato della barra
```

Punti che vale la pena conoscere:

- **`edit()` è atomico**: un `edit` = un passo di annullamento. Se la funzione non cambia nulla, non viene registrato niente e l'annulla non compie mai passi a vuoto.
- **Modifiche continue** (trascinamento di un nodo, digitazione in un campo): `beginLive()` → tanti `live(…)` quanti servono → `endLive()`. Durante il trascinamento si ridisegna ma non si tocca la cronologia; alla fine resta **un solo** passo annullabile. `cancelLive()` riporta tutto com'era (per esempio quando si preme `Esc`).
- **Il ridisegno è differito**: `requestRedraw()` accorpa più richieste in un unico ridisegno al prossimo `requestAnimationFrame`. Anche cento eventi di puntatore al secondo producono un ridisegno per frame. `redrawNow()` esiste solo per quando serve leggere subito il risultato (misure, esportazione).
- **La selezione passa dallo store** (`store.select`), che emette sia `selection` sia `doc` (il disegno si ridisegna con l'evidenziazione).
- **Annulla e ripristina** scambiano istantanee complete; dopo lo scambio la selezione che punta a un elemento sparito viene azzerata.
- **Sostituire il documento** (apertura di un file, «Nuovo», «Esempio») si fa con `store.load(input)`: passa da `normalizeDoc` e per impostazione predefinita azzera la cronologia.

---

## 4. Modello dati e invarianti

Tutto lo stato del disegno sta in un unico oggetto serializzabile, `HarnessDoc`. È **contemporaneamente** il documento logico memorizzato negli archivi `.hdraw` e nei file `.json`, il contenuto del salvataggio automatico e l'unità di annullamento. Da qui la regola: **deve restare serializzabile con `JSON.stringify`**: niente `Map`, `Set`, funzioni, riferimenti circolari o classi.

Dentro `.hdraw` il documento salvato e le istantanee delle revisioni approvate sono voci JSON dell’archivio. La grafica SVG condivisa è memorizzata una volta in `assets/<sha256>.svg` e indicata in `components[].artwork[role]` come `asset:sha256:<hex>`, poi ripristinata nelle stringhe SVG prima che il modello veda il disegno. `shared/drawing-archive.mjs` realizza pacchettizzazione, verifica, deduplicazione degli asset e aggiunta delle revisioni; struttura del contenitore, limiti e compatibilità sono descritti nella [descrizione del formato file](FILE_FORMAT.it.md).

```ts
doc = {
  version,                    // documents without the field are still accepted
  meta,                       // cartiglio: titolo, descrizione, part number, revisione, azienda, autore, data
  nodes:    [{ id, x, y, kind: "junction"|"connector", name, style, refs }],
  segments: [{ id, a, b, len, refs }],     // a, b: id di nodi
  inlines:  [{ id, seg, t, text, color }], // t: posizione lungo il segmento
  tables:   [{ id, x, y, kind: "table"|"title", title?, head?, rows, node? }],
}
```

Invarianti garantite da `normalizeDoc()` all'apertura e da `normalizeConnectors()` dopo ogni modifica:

1. **Identificativi univoci** in ogni collezione; i duplicati vengono scartati.
2. **Nessun riferimento pendente**: un segmento esiste solo se esistono entrambi i suoi nodi, un'etichetta inline solo se esiste il suo segmento, il legame `table.node` solo se il nodo esiste.
3. **Niente cappi né rami doppi**: un segmento non può unire un nodo a se stesso, e due nodi non possono essere collegati da due segmenti.
4. **I connettori vivono solo alle estremità**: `kind: "connector"` è ammesso solo su un nodo con al più un ramo. Se un ramo viene disegnato attraverso una terminazione, questo torna giunzione. (È il motivo per cui uno splice a metà fascio si realizza con un rametto dedicato.)
5. **Righe rettangolari**: tutte le righe di una tabella hanno lo stesso numero di celle dell'intestazione.
6. **Un solo cartiglio**: `kind: "title"` compare al massimo una volta.
7. **`t` di un'etichetta inline** resta in `[0.05, 0.95]`, così non finisce mai sopra un nodo.

Grazie a queste garanzie il resto del programma **non si difende**: il renderer non controlla se un segmento ha i suoi nodi, perché non può non averli. La barriera è una sola, all'ingresso.

Convenzioni sui dati, non imposte dal tipo ma usate dalle funzioni: la colonna **Verso** contiene valori `NOME.cavità` (es. `C13.4`), che alimentano verifica e distinta fili; i campi `refs` contengono riferimenti alle note in forma `[1, 5]`; `len` e le celle delle tabelle sono **testo libero** (l'utente scrive `12 ft` o `30 cm` come preferisce).

### Retrocompatibilità

`normalizeDoc()` accetta qualunque oggetto, compresi i `.json` prodotti dalla precedente versione a file unico. Da qui una regola per chi aggiunge campi: **si aggiunge, non si rinomina né si toglie**. Ogni campo nuovo deve avere un valore predefinito sensato quando manca, così un file `.json` o `.hdraw` vecchio continua ad aprirsi e un file nuovo non rompe una copia vecchia del programma. I nuovi salvataggi usano `.hdraw`; il vecchio `.json` resta leggibile ed esportabile.

---

## 5. Perché queste scelte

### Ridisegno e aggiornamento della vista

Le modifiche al contenuto o alla presentazione del disegno provocano un ridisegno completo a partire dal documento. Lo spostamento e lo zoom riutilizzano gli elementi SVG già disegnati e aggiornano la trasformazione della vista. Sul disegno, l'anteprima dei fili selezionati conserva i percorsi, l'ordine delle corsie e la geometria dei tracciati tra i ridisegni completi. I cambi della vista riutilizzano i percorsi SVG dei fili e le marcature colorate visibili, applicando le regole dell'area visibile e della dimensione minima per inserire, rimuovere o aggiornare i percorsi quando necessario. Ogni vista conserva la propria inquadratura.

Il passaggio del puntatore, la linea temporanea di un ramo e le evidenziazioni ricevute dallo schema aggiornano solo il livello di sovrapposizione sul disegno. Lo schema disegna l'anteprima temporanea del filo trascinato in un livello separato sopra gli altri livelli. I renderer raggruppano gli aggiornamenti differiti della vista e dei livelli interattivi nello stesso fotogramma. Un ridisegno completo in attesa ha la precedenza su entrambi. Lo Store riconosce le notifiche della vista indipendentemente dal motivo della modifica indicato da chi lo chiama. Le modifiche ai simboli dei connettori e ai nomi dei colori forniti dai plugin richiedono un ridisegno, e quelle dei colori invalidano anche il modello dello schema in cache. L'esportazione e la stampa continuano a usare un ridisegno completo sincrono per generare l'SVG autonomo.

### Annullamento a istantanee

La cronologia è fatta di stringhe JSON dell'intero documento, non di comandi invertibili. Un sistema a comandi sarebbe più leggero in memoria, ma richiederebbe di scrivere (e mantenere corretta) l'operazione inversa di ogni azione: la sorgente di bug più insidiosa in un editor. Con le istantanee, **una funzione che modifica il documento non deve sapere nulla dell'annullamento**: basta che passi da `store.edit`.

Il prezzo è la memoria, ed è tenuto sotto controllo con due limiti: al massimo 120 passi e 24 MB complessivi; oltre, gli stati più vecchi vengono scartati. L'uguaglianza fra istantanee serve anche da rilevatore di modifiche gratuito (`edit()` restituisce `false` se non è cambiato nulla).

### Hit-testing con `data-ent` / `data-id`

Ogni elemento SVG cliccabile porta due attributi: `data-ent` (`node`, `segment`, `inline`, `table`) e `data-id`. Chi gestisce il puntatore risale il DOM con `ev.target.closest("[data-ent]")` e sa immediatamente cosa è stato colpito.

Il vantaggio è che **il browser fa il lavoro geometrico**: niente calcoli di distanza da linee e rettangoli, niente indici spaziali da tenere aggiornati, e la zona sensibile coincide esattamente con ciò che si vede, comprese le aree di aggancio invisibili e più larghe che disegniamo apposta sotto i rami sottili, per rendere il tocco con le dita affidabile.

### Un solo punto di modifica

Tutto passa dallo `Store`. Cronologia, salvataggio automatico, ripristino delle invarianti e ridisegno sono conseguenze automatiche di `edit()`, non cose da ricordarsi. Un modulo che modificasse `doc` direttamente non romperebbe subito nulla di visibile, e sarebbe proprio questo il problema: niente annullamento, niente salvataggio, schermo fermo.

### I comandi come unica definizione delle azioni

Barra superiore, palette, scorciatoie da tastiera e plugin non definiscono azioni proprie: registrano o invocano **comandi**. Un comando dichiara titolo (chiave i18n), scorciatoia, condizione di abilitazione e cosa fa. Aggiungerne uno lo rende automaticamente ricercabile con `Ctrl+K` e assegnabile a una scorciatoia, senza toccare altri file.

Le scorciatoie vanno confrontate **con i modificatori**: guardando solo `key === "f"`, `Ctrl+F` farebbe scattare «adatta vista» e ruberebbe la ricerca del browser.

### Testi solo attraverso `t()`

Nessuna stringa rivolta all'utente compare nel codice: c'è sempre una chiave. Il cambio di lingua funziona a caldo, un test confronta i dizionari e segnala le chiavi mancanti, e un plugin può aggiungere una lingua senza toccare il programma. Definire le chiavi nuove in tutti e tre i dizionari inclusi. Al primo avvio, l’app segue quelle del sistema operativo. Una scelta manuale salvata ha la precedenza. Per le lingue non supportate e i testi mancanti si usa l’inglese.

### Contributi dei plugin revocabili

Ogni funzione di registrazione (comandi, regole, esportatori, simboli, voci di menù, sezioni del pannello plugin) restituisce la funzione che **disfa** la registrazione. L'host le raccoglie e, quando un plugin viene disattivato, le chiama tutte: l'estensione sparisce senza ricaricare la pagina. Il codice del plugin gira nel contesto del renderer e ne condivide i permessi. L'host intercetta gli **errori** (`try/catch` attorno a caricamento, attivazione e a ogni chiamata di contributo).

### Build del renderer e pacchetti desktop

Vite integra i componenti Web Awesome e le risorse locali in `dist/`. La documentazione di progetto in `docs/` rimane nei sorgenti e il renderer conserva la guida integrata. Il file `THIRD_PARTY_NOTICES.md` raccoglie le licenze delle dipendenze e le attribuzioni delle icone SVG di sistema di Font Awesome Free (CC BY 4.0). Con `base: "./"`, gli indirizzi delle risorse sono relativi al punto di ingresso del renderer servito da `harness://app/`. I pacchetti desktop includono la versione fissata di Electron e si preparano localmente con `scripts/package-desktop.mjs`. I comandi `desktop`, `package:win` e `package:mac` richiamano lo strumento di compilazione indipendente della libreria prima di compilare il renderer. Lo strumento fornisce `dist-library/x-components.hdlib`, installato all’esterno dei file del renderer. `build:renderer` funziona indipendentemente dalla libreria. Le [istruzioni di build](DEPLOY.it.md) descrivono la struttura dei pacchetti e l’installazione delle librerie.

---

## 6. Dove intervenire

| Voglio aggiungere…                           | Tocco…                                                                                                       |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Una nuova azione (con scorciatoia e ricerca) | Un comando in `ui/commands.ts` + la chiave `cmd.*` in `i18n/it.ts`, `en.ts` e `ru.ts`                        |
| Una voce del menù contestuale                | `ui/contextmenu.ts` (o, da plugin, `menu.contribute`)                                                        |
| Un controllo nella verifica                  | Una `ValidationRule` in `core/validate.ts` (o, da plugin, `validation.addRule`)                              |
| Un formato di esportazione                   | Un `Exporter` in `io/exporters.ts` (o, da plugin, `exporters.register`)                                      |
| Un simbolo di terminazione                   | `render/connectors.ts` (o, da plugin, `symbols.registerConnector`)                                           |
| Una modifica sul foglio                      | `ui/sheet-edit.ts` (quale editor aprire) + `ui/inline-edit.ts` (il campo)                                    |
| Un campo nel modello dati                    | `core/types.ts` + il valore predefinito in `core/doc.ts` (`normalizeDoc`), poi disegno e modifica sul foglio |
| Una lingua                                   | Un dizionario nuovo in `src/i18n/` (o, da plugin, `i18n.add`)                                                |
| Uno stile                                    | Solo `src/styles/app.css`, riusando le classi già inventariate nella sua intestazione                        |
