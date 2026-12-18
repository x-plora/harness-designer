# Piano di sviluppo di Harness Designer

[English](HARNESS_DESIGNER_IMPLEMENTATION_PLAN.md) · [Русский](HARNESS_DESIGNER_IMPLEMENTATION_PLAN.ru.md)

> Piano interno. La build standard copia l’intera cartella `docs/` in `dist/docs/`. Quando si distribuisce la build al pubblico, escludere tutte le versioni linguistiche di questo piano.

## Situazione iniziale

L’analisi è stata svolta su `main` al commit `a0d9b27e117907ac849f3929960c2dd0feaf8023`, con l’applicazione alla versione 1.4.0. I requisiti del passaggio di consegne tecnico sono stati verificati con il codice sorgente, il changelog e la documentazione del progetto.

Il file di riferimento è `wire-harness.json`, in un repository separato. Coincide byte per byte con la terza revisione del disegno. Contiene 44 nodi, 43 segmenti e 30 fili nella distinta corrente. Il core trova tutti e 30 i percorsi. Le lunghezze dei 43 segmenti sono ancora sconosciute.

- E20.W13 ed E20.W14 producono due falsi errori `crossMismatch`. La verifica legge la prima riga del contatto su E1, mentre il riferimento di ritorno corretto si trova in una riga successiva. La regola `wire-ends` segnala altri quattro errori in base al colore dei fili. [Verifica](../src/core/validate.ts)
- Nello schema, E1 mostra due porte W13 e due W14. Cambiando il colore di E1.W13–E20.W13 si modifica la riga dell’altro filo, diretto a E26. In un caso sintetico, due fili fra gli stessi contatti confluiscono in un’unica riga della distinta. [Schema](../src/core/schematic.ts) · [Modifica del colore](../src/core/wirecolor.ts) · [Distinta fili](../src/core/wirelist.ts)
- L’editor supporta già la topologia fisica, la modifica grafica dei fili, l’evidenziazione del percorso nelle due viste, l’instradamento automatico, la somma delle lunghezze note, il CSV e la build a file unico. Il piano si basa su queste funzioni. Tutte le modifiche al documento passano da `Store`. [Architettura](ARCHITECTURE.it.md) · [Contribuire](../CONTRIBUTING.it.md)

## P0. Modifica dei fili e preparazione della distinta di taglio

- [x] Correggere la verifica dei riferimenti di ritorno.
- [x] Correggere la modifica del colore sui contatti condivisi.
- [x] Rendere facoltativa la regola dei due capi.
- [x] Aggiungere contatti e fili con ID stabili e migrare i documenti precedenti.
- [x] Aggiungere l’editor dei fili e l’importazione di CSV e TSV.
- [x] Aggiungere percorsi manuali e lunghezze di lavorazione.

### 1. Correggere verifiche e modifiche nel formato corrente

1. Cercare il riferimento di ritorno in tutte le righe del contatto di destinazione. Confrontare le proprietà del filo corrispondente. Mantenere le segnalazioni per riferimenti mancanti, destinazioni errate e dati discordanti.
2. Correggere la modifica del colore sui contatti condivisi. Verificare che l’azione modifichi soltanto il filo fisico selezionato.
3. Rendere `wire-ends` un avviso facoltativo sulle convenzioni di cablaggio. Verificare la continuità elettrica tramite contatti e collegamenti espliciti.

I moduli principali sono `src/core/validate.ts`, `wireends.ts`, `wirecolor.ts`, `src/ui/report.ts`, i dizionari e i test di regressione. Questa fase si può collaudare separatamente, senza migrare il formato.

### 2. Introdurre il modello dei fili e la migrazione

1. Salvare fili fisici e contatti elettrici in un solo `HarnessDoc` con ID stabili. Wxx resta una marcatura dell’utente e può ripetersi. Un contatto di E1 può accogliere più capi di filo e occupa una sola cavità dell’alloggiamento. Salvare la marcatura dei contatti da confermare insieme al loro stato.
2. Derivare dal modello le tabelle dei contatti, lo schema, i percorsi e la distinta. Rappresentare esplicitamente la continuità attraverso connettori accoppiati e giunzioni elettriche. Le pieghe e i punti di diramazione descrivono il percorso fisico.
3. Scrivere i test di migrazione prima di introdurre la nuova versione JSON. Unire le registrazioni speculari solo quando la corrispondenza è univoca. Segnalare le coppie ambigue e conservare i dati originali per la verifica.
4. Conservare metadati, coordinate, geometria dei rami, posizioni e nomi delle tabelle, disposizione manuale dello schema, note, dati di catalogo, colonne personalizzate e testo originale dei percorsi.
5. Migrare in memoria e proteggere il file sorgente collegato dalle scritture. Con «Salva con nome», chiedere all’utente di scegliere una cartella, creare un file con un nome libero e collegare il salvataggio automatico alla nuova copia. Verificare apertura, ricaricamento, annullamento dopo il ricaricamento e riapertura della copia salvata. [Sessione file](../src/io/filesession.ts) · [Changelog](../CHANGELOG.md)

I moduli principali sono `src/core/types.ts`, `doc.ts`, `store.ts`, `catalog.ts`, `schematic.ts`, `routing.ts`, `wirelist.ts`, `src/io/filesession.ts` e i test di compatibilità.

### 3. Aggiungere un editor unico dei fili

1. Aggiungere una tabella con ricerca, filtri, inserimento da tastiera e azioni per creare, eliminare e modificare più fili insieme. L’aggiunta di un secondo filo a un contatto deve essere un’azione esplicita.
2. Collegare la selezione del filo nella tabella al foglio e allo schema. Mostrare i fili collegati a un contatto e quelli che attraversano un ramo.
3. Adattare le azioni di modifica esistenti a `wireId`. Applicare ogni gruppo di modifiche con una sola chiamata a `Store.edit()` e un solo passo di annullamento. Aggiungere i testi dell’interfaccia tramite `t()` e i dizionari esistenti.

I moduli principali sono `src/ui/commands.ts`, `schematic.ts`, `sheet-edit.ts`, `src/app/context.ts`, `src/render/` e `src/i18n/`.

### 4. Aggiungere l’importazione di CSV e TSV

1. Mostrare l’associazione delle colonne, un’anteprima e un resoconto per riga. Accettare testo in cirillico, fili multicolore, sezioni con virgola o punto decimale e il testo originale del percorso.
2. Associare i capi dei fili ai nodi E e i punti intermedi alla topologia fisica. Richiedere l’associazione manuale per le marcature ambigue. Salvare il tipo di terminale e la marcatura del contatto in campi distinti.
3. In una nuova importazione, individuare aggiunte, aggiornamenti e conflitti tramite una chiave d’importazione stabile. Applicare il gruppo confermato con un solo passo di annullamento.

Collocare l’importatore comune in `src/core/` e `src/ui/`. Mantenere l’associazione delle colonne della tabella di origine nell’adattatore locale.

### 5. Aggiungere percorsi manuali e lunghezze di lavorazione

1. Mantenere l’instradamento automatico. Salvare i percorsi manuali come segmenti ordinati con una direzione. Verificare continuità, estremi e passaggi ripetuti. Se un ramo viene diviso o eliminato, aggiornare i percorsi ricostruibili in modo univoco e segnalare gli altri per un controllo.
2. Registrare la lunghezza di ogni segmento con la sua provenienza e conservare il testo originale. Calcolare la lunghezza di taglio usando i segmenti attraversati, le maggiorazioni confermate, la scorta e l’arrotondamento. Salvare separatamente lunghezza calcolata e approvata.
3. Mostrare le misure mancanti e lasciare sconosciuta la lunghezza di taglio finché i dati sono incompleti. Richiedere un nuovo controllo della lunghezza approvata se il percorso cambia. Con dati incompleti si può produrre una distinta di taglio in bozza.

I moduli principali sono `src/core/routing.ts`, `length.ts`, `wirelist.ts` e `src/io/exporters.ts`.

## P0.5. Inserire tipi specifici di connettore nello schema

La [nomenclatura iniziale dei componenti del cablaggio](HARNESS_COMPONENT_NOMENCLATURE.it.md) raccoglie i corpi selezionati, gli altri componenti e i riferimenti ai disegni.

Includere in formato JSON le prime due definizioni di corpo, Delphi/Aptiv `15300027` e TE/AMP `282191-1`. Salvare nel disegno una copia di ogni definizione utilizzata per ripristinare le viste su un altro computer e nella versione autonoma.

- [x] Consentire di scegliere un corpo dal catalogo esistente quando si aggiunge un connettore allo schema. Mostrare il produttore, la serie, il codice articolo e il numero di cavità, quando disponibili, per distinguere le voci simili.
- [x] Mostrare nel catalogo entrambe le viste del corpo selezionato prima di confermare l’inserimento. Aggiornare l’anteprima quando cambia la selezione. Usare lo stesso codice di disegno per l’anteprima e per lo schema.
- [x] Creare un connettore con una propria sigla. Usare le posizioni e i numeri dei contatti del corpo selezionato per inizializzare la tabella dei contatti e conservare l’assegnazione del corpo al salvataggio e alla riapertura del documento.
- [x] Disegnare ogni connettore in due viste schematiche: dal lato di ingresso dei fili e dall’alto, dal lato della linguetta di blocco o della chiave di polarizzazione. Mostrare la linguetta o la chiave nella vista dall’alto e indicare le posizioni dei contatti con i numeri previsti per il corpo selezionato. Usare gli stessi numeri nelle viste e nella tabella dei contatti.
- [x] Mantenere le sigle dei contatti e i dati di catalogo coerenti con il corpo assegnato. Rifiutare le modifiche che introducono un conflitto e segnalare quelli presenti nei disegni aperti, conservando i dati di cablaggio.
- [x] Verificare l’inserimento e il cablaggio di due tipi di corpo con numeri di cavità diversi. Confrontare entrambe le viste, l’orientamento della linguetta o della chiave e la numerazione dei contatti con i dati del corpo. Controllare l’annullamento e verificare che il salvataggio e la riapertura conservino viste, assegnazioni e collegamenti.

### Assegnare un tipo a un connettore esistente

- [x] Riutilizzare il catalogo con l’anteprima dal menu contestuale del connettore. Abbinare automaticamente le sigle identiche e chiedere di associare gli altri contatti utilizzati. Applicare l’assegnazione e gli aggiornamenti dei riferimenti con una sola operazione annullabile. Conservare gli ID del connettore, dei fili e dei contatti, e mantenere insieme i fili che condividono un contatto.
- [x] Mostrare entrambe le viste sotto il titolo della normale tabella dei contatti sul foglio di montaggio. Usare lo stesso disegno dell’anteprima e dello schema, tenendo conto delle viste nelle dimensioni della tabella e nella modifica delle celle.
- [x] Verificare l’assegnazione sui fili già collegati, l’abbinamento manuale, i contatti condivisi, l’annullamento e la riapertura del JSON. Controllare la modifica della tabella, l’esportazione SVG e la stampa nella build standard e in quella autonoma.

#### Dati dei fili nella finestra di abbinamento

- [x] Leggere i fili fisici di ogni contatto esistente in `src/core/connector-types.ts`. In `src/ui/connector-types.ts` mostrare una riga per filo con il colore e la sezione nell’unità del disegno, con entrambi i colori dei fili bicolore. Usare un selettore di posizione per contatto.
- [x] Controllare i contatti W04 e W28 su una copia del cablaggio di riferimento. Verificare i contatti condivisi, i fili bicolore e l’uso della finestra con uno schermo basso. Controllare le build standard e autonoma.

## P1. Protezione del cablaggio

- **Protezioni dei percorsi, delle diramazioni e delle uscite dei connettori.**
  - Assegnare una protezione di catalogo al percorso fisico tra due punti di diramazione, tra una diramazione e un connettore o direttamente tra due connettori. Consentire più strati di protezione, ad esempio nastro isolante sopra la guaina corrugata.
  - Scegliere il tipo di raccordo a T per la guaina corrugata in ogni punto di diramazione. Abbinare automaticamente le uscite del raccordo ai percorsi collegati se la corrispondenza è univoca. Durante il controllo degli errori, verificare che le uscite corrispondano ai percorsi e ai diametri delle relative guaine.
  - Scegliere dal catalogo i singoli terminali di un connettore privo di corpo. Consentire un cappuccio in gomma per l’intero connettore o per un singolo terminale. È possibile usare insieme cappucci e guaina termorestringente. Per un terminale con più fili, consentire di assegnare la guaina termorestringente all’intero terminale o ai singoli fili. Gli SVG dei terminali sono in [`terminals/`](../libs/x-components/terminals/) e quelli delle protezioni in [`protections/`](../libs/x-components/protections/).
  - Quando si divide un percorso, proporre di mantenere la protezione su entrambe le parti o solo su quella scelta. Quando si uniscono percorsi con protezioni diverse, proporre di mantenere una delle due serie di protezioni, definirne una nuova o lasciare i percorsi separati.
  - Mostrare la protezione assegnata sul disegno di montaggio. Includere nella distinta materiali il numero di terminali e protezioni. Calcolare la lunghezza della guaina corrugata dalla lunghezza del percorso con una maggiorazione e il consumo di nastro isolante in base alla quantità prevista per metro di percorso.

### Strati di protezione dei percorsi

- [x] Seguire il percorso fisico tra connettori o diramazioni, comprese le curve e i nodi intermedi con due tratti collegati. Assegnare gli strati dall’interno verso l’esterno. Offrire DKC `4P904`, `4P907`, `4P910` e nastro isolante nel menu contestuale del percorso.
- [x] Salvare gli strati nel JSON, applicare le modifiche con un solo annullamento e mostrare i materiali sul foglio di montaggio.
- [x] Usare una copia del cablaggio di riferimento per verificare curve, due strati, annullamento e riapertura del JSON. Verificare le build standard e autonoma.

### Modifica dei percorsi protetti

- [x] Scegliere quali parti mantengono gli strati quando si divide un percorso protetto. Le divisioni interne conservano gli strati su entrambe le parti.
- [x] Quando si uniscono percorsi con strati diversi, scegliere un insieme esistente o crearne uno prima di applicare la modifica. Annullando, i percorsi restano separati.

### Raccordi di diramazione

- [x] Assegnare un raccordo di catalogo alla diramazione e mostrarlo sul foglio di montaggio. Abbinare le uscite ai percorsi collegati quando la scelta è univoca. Controllare i riferimenti delle uscite e i diametri delle guaine.

### Terminali e protezione dei connettori

- [x] Assegnare terminali di catalogo ai contatti delle estremità senza corpo. Mostrare le cuffie sul connettore o sul contatto. Applicare la guaina termorestringente all’intero terminale o ai singoli fili selezionati.

### Quantità dei materiali di protezione

- [x] Contare i terminali e i componenti di protezione, calcolare la guaina dalla lunghezza del percorso e dalla maggiorazione, e calcolare il nastro dalla lunghezza e dal consumo per metro. Segnalare le lunghezze e i parametri mancanti nella distinta.

Aprire **File → Materiali di protezione (CSV)** e indicare la maggiorazione per la guaina in millimetri per pezzo continuo e il consumo del nastro in metri per metro di percorso. Il disegno conserva questi valori per le esportazioni successive. Il calcolo usa le lunghezze fisiche riportate sul foglio. Il CSV segnala i valori mancanti, le stime e le lunghezze da confermare.

## P1.5. Applicazione desktop con Electron

Politica di distribuzione aggiornata il 19/12/2026: sono supportate esclusivamente le build locali Electron per Windows x64 e macOS arm64. Le fasi di implementazione completate e i risultati del collaudo riportati di seguito si riferiscono al piano originario. [Piano delle build Electron](ELECTRON_ONLY_BUILD_PLAN.it.md)

- **Piattaforme.** Preparare build locali per macOS 27 su Apple Silicon e Windows 10 e 11 su x64.
- **Codice condiviso.** Usare in Electron il modello del documento, l’editor e il disegno SVG esistenti. Mantenere il formato JSON dei disegni e le build web e autonoma.
- **Schede.** Aprire più disegni nella stessa finestra, uno per scheda. Le modifiche e il salvataggio si applicano al disegno selezionato. Ripristinare i disegni aperti al riavvio dell’applicazione. Alla riapertura dello stesso file, passare alla scheda già aperta.
- **Impostazioni.** Salvare le impostazioni dell’editor in un profilo dedicato all’applicazione desktop.
- **File.** Collegare le finestre di sistema per l’apertura e il salvataggio tramite la `FileApi` esistente. Mantenere il salvataggio automatico, il rilevamento delle modifiche esterne e la protezione del file originale dopo la migrazione. Passare le operazioni sui file al processo principale tramite un’interfaccia limitata. Se sono previsti plugin di terze parti, isolarli da questa interfaccia.
- **Interfaccia.** Usare i menu nativi di Electron per il menu principale e i menu contestuali del foglio e dello schema. Sostituire la barra degli strumenti flottante con una barra HTML/CSS fissa sotto la barra del titolo, nello stile del sistema operativo. Riutilizzare i comandi, le scorciatoie e le regole di disponibilità dell’editor.
- **Collaudo.** Nella build locale, aprire senza rete il cablaggio di riferimento e un secondo disegno in due schede. Modificare e salvare il cablaggio di riferimento, controllare il secondo disegno e riaprire il file salvato nell’applicazione e nell’editor web. Verificare il ripristino delle schede al riavvio, il passaggio alla scheda già aperta quando si riapre lo stesso file, l’esportazione e la stampa in PDF.

Rimandare la decisione sul supporto dei plugin di terze parti.

Ordine di implementazione di P1.5:

- [x] Shell Electron, avvio dell’editor condiviso e profilo dedicato.
- [x] Operazioni sui file di sistema, salvataggio automatico e protezione dei documenti migrati.
- [x] Schede, passaggio al file aperto e ripristino della sessione.
- [x] Menu di sistema e barra degli strumenti fissa.
- [x] Build Windows x64 e macOS arm64, verifiche offline e di compatibilità dei file.

Il modulo dei file scrive in un file temporaneo e verifica la revisione del contenuto prima di sostituire atomicamente una destinazione esistente. Un processo esterno può modificare il file nel breve intervallo tra l'ultimo controllo e la sostituzione del sistema operativo. Un disegno migrato viene salvato con un nome univoco e un controllo esclusivo dell'esistenza del file.

I comandi `npm run package:win` e `npm run package:mac` creano i pacchetti locali in `dist-desktop/`. L'applicazione è stata avviata su Windows 10 Pro 22H2 x64. Una copia isolata del pacchetto con accesso alla rete bloccato ha permesso di verificare due disegni collegati, modifiche esterne, migrazione, ripristino di quattro schede e riapertura del JSON salvato nelle build web e autonoma. I test automatizzati hanno selezionato i percorsi nelle finestre di sistema e le voci del menu contestuale tramite adattatori di test. Electron ha generato un PDF vettoriale A4 e sono state verificate le esportazioni SVG e CSV.

L'archivio macOS arm64 è stato creato su Windows conservando i permessi Unix e i collegamenti simbolici di Electron. L'avvio su macOS 27 e Windows 11, la selezione manuale nelle finestre di sistema e la stampa su una stampante fisica richiedono ancora verifiche negli ambienti corrispondenti.

## Rilevamento automatico della lingua e interfaccia russa

- [x] All'avvio usare l'ordine delle lingue preferite del browser o del sistema desktop, con l'inglese come lingua predefinita. Conservare la scelta esplicita dell'utente tra le sessioni e le schede desktop (`src/i18n/index.ts`, `src/main.ts`, `src/app/desktop.ts`, main e preload di Electron).
- [x] Aggiungere il dizionario russo completo per l'editor, i menu, le finestre di dialogo e i plugin integrati, incluse le descrizioni e le etichette native dell'applicazione (`src/i18n/`, `src/ui/`, `src/plugins/`, `public/plugins/`, `electron/`).
- [x] Supportare i nomi russi dei colori dei fili e le intestazioni delle tabelle per modifica, verifica, importazione e conversione delle unità. Mantenere la compatibilità con i disegni esistenti in italiano e inglese (`src/core/`).
- [x] Verificare la copertura dei dizionari, le sostituzioni, la scelta della lingua e la compatibilità dei documenti con test automatici. Verificare l'interfaccia nel browser e su Windows desktop, e ricompilare i pacchetti web, standalone e desktop.

Superati 947 test Vitest e 37 test nativi Electron. In Chrome sono stati verificati il rilevamento automatico, l'inglese come lingua predefinita, la persistenza della scelta, le tabelle russe e i fili bicolore nelle versioni web e standalone. Su Windows 10 l'editor Electron impacchettato ha selezionato il russo dalle preferenze di sistema e ha mantenuto la scelta manuale tra due schede e dopo il riavvio. Lo ZIP macOS arm64 è stato ricompilato e verificato durante la preparazione del pacchetto. Il suo avvio nativo richiede ancora macOS.

## P1.6. Migrazione dell'interfaccia a Web Awesome Free

Usare TypeScript, Web Awesome Free (`@awesome.me/webawesome`), Vite ed Electron. La libreria di componenti gratuita è distribuita con licenza MIT. Mantenere come base lo `Store`, il formato dei documenti, i renderer SVG, il registro dei comandi, l'API dei plugin, le sessioni dei file e i dizionari esistenti. Utilizzare gli elenchi con ricerca e le tabelle HTML/SVG già presenti, poiché Combobox e Data Grid di Web Awesome sono componenti Pro. [Catalogo dei componenti e installazione](https://webawesome.com/docs/) · [Licenza](https://github.com/shoelace-style/webawesome)

### Ordine di implementazione

- [x] **P1.6.1. Integrazione.** Rilevare lo stato iniziale dei test e delle build. Fissare una versione gratuita compatibile di Web Awesome in `package.json` e nel lockfile. Importare solo i componenti, il tema e le risorse locali necessari. Configurare le build web e a file singolo e le informazioni sulle licenze di terze parti (`src/main.ts`, `src/styles/`, `vite*.config.ts`, pacchettizzazione se necessaria). Verificare una finestra di dialogo pilota nelle build web, standalone ed Electron senza accesso alla rete esterna.
- [x] **P1.6.2. Componenti comuni per finestre di dialogo e moduli.** Adattare `src/ui/dialogs.ts` a `wa-dialog` e usare `wa-button`, `wa-input`, `wa-select`, `wa-checkbox` e gli altri controlli gratuiti dove opportuno. Conservare il contratto asincrono di conferma e annullamento. Uniformare spaziature e gestione del focus. Correggere il contorno del campo di ricerca tagliato e la sovrapposizione dell'anteprima del raccordo. Verificare Tab, Invio, Esc, conferma disabilitata, ripristino del focus e finestre ridotte. Considerare lo Shadow DOM dei Web Components nella gestione del focus e della tastiera.
- [x] **P1.6.3. Cataloghi e protezioni.** Migrare `connector-types.ts`, `catalog.ts`, `junction-fittings.ts`, `connector-end-protection.ts` e `route-protection.ts`. Conservare gli elenchi con ricerca, le due proiezioni dei connettori e le anteprime dei componenti, l'abbinamento dei contatti, i colori e le sezioni dei fili, l'assegnazione delle uscite e le verifiche esistenti. Usare i campi e le selezioni gratuiti con la logica di scelta esistente. Distanziare le anteprime dai controlli e dai contorni del focus.
- [x] **P1.6.4. Pannelli e notifiche.** Aggiornare `panel.ts`, `report.ts`, `defaults.ts`, `find.ts`, `pluginsPanel.ts`, `guide.ts`, `toast.ts`, `tooltip.ts` e i relativi controlli. Conservare i pannelli mobili, i contenuti dei plugin, la navigazione dal rapporto e il cambio immediato di lingua e tema. Adattare il selettore dei colori dei fili mantenendo l'ordine dei due colori.
- [x] **P1.6.5. Tabelle e importazione.** Aggiornare i moduli e i controlli in `wire-editor.ts`, `wire-import.ts`, `wire-routing.ts` e `protection-specification.ts`. Conservare le tabelle HTML dei dati e quelle SVG sul disegno. Verificare modifica, ordinamento dove disponibile, anteprima di importazione, unità, controlli, annullamento/ripristino ed esportazione CSV.
- [x] **P1.6.6. Navigazione e comandi.** Migrare la barra degli strumenti comune, i menu web e la tavolozza dei comandi (`topbar.ts`, `menu.ts`, `palette.ts`, `keyboard.ts`) ai componenti gratuiti dove opportuno. Riutilizzare il registro dei comandi e conservare i menu di sistema desktop, quelli contestuali e le sessioni delle schede tramite il bridge Electron esistente.
- [x] **P1.6.7. Pulizia e collaudo.** Dopo la verifica dei flussi migrati, rimuovere gli stili obsoleti e i gestori duplicati. Controllare dimensione dei bundle, reattività dell'editor, gestione del focus e percorsi di stampa ed esportazione esistenti. Aggiornare le tre versioni linguistiche della documentazione architetturale.

### Collaudo di ogni fase

- Verificare i test esistenti e quelli di regressione, TypeScript, ESLint, formattazione e interfaccia nelle tre lingue, nei due temi e con finestre ridotte. Provare la tastiera nei controlli Web Awesome e accertarsi che le scorciatoie del disegno non si attivino durante la digitazione o la selezione.
- Usare una copia del cablaggio di riferimento da `C:\GIT\bt-wire-harness`. Verificare i dati dei documenti, i collegamenti di connettori e fili, annullamento/ripristino, apertura, salvataggio e riapertura. Conservare i risultati di stampa ed esportazione.
- Compilare i target web, standalone, Windows x64 e macOS arm64. Verificare in particolare risorse locali, registrazione e stili dei componenti nel singolo HTML sotto `file://`, la build web in una sottocartella e l'editor impacchettato `harness://app/` senza richieste esterne o indebolimento della Content Security Policy. Registrare le prove di avvio nativo effettivamente svolte e quelle ancora da eseguire.
- Creare un commit Git locale separato dopo l'implementazione e la verifica di ogni fase.

### Risultati del collaudo P1.6 (2026-12-18)

- Superati 981 test dell'editor e 37 test di Electron, oltre alle verifiche TypeScript, ESLint e della formattazione dei file modificati. La verifica di formattazione dell'intero repository segnala ancora quattro file con problemi preesistenti.
- Verificate le tre lingue, entrambi i temi, le finestre ridotte e la gestione del focus durante la migrazione. Utilizzate copie del cablaggio di riferimento (37 nodi, 36 segmenti, 61 tabelle e 30 fili) per modifiche, annullamento/ripristino, salvataggio/riapertura e migrazione di un documento precedente. Il disegno originale è stato preservato.
- Chrome ha verificato la build web in una sottocartella e l'HTML standalone offline sotto `file://`. Servendo l'HTML standalone via HTTP è stata effettuata una sola richiesta locale, senza registrazione di un service worker. È stato avviato e provato separatamente il pacchetto Windows x64 effettivo. Superate le verifiche di download SVG, PNG e CSV, generazione del documento di stampa, salvataggio, generazione PDF e riapertura di Electron dopo il riavvio. La chiamata di stampa e la selezione nativa dei file sono state intercettate in prove isolate. Restano da verificare la stampa fisica e l'avvio nativo su macOS. Lo ZIP macOS arm64 ha superato la verifica dell'archivio.
- I bundle web finali occupano 1.046.851 byte di JavaScript e 85.350 byte di CSS. Il singolo HTML occupa 1.164.236 byte, rispetto ai 755.682 byte precedenti alla migrazione (+54,1%). Risorse locali e informazioni sulle licenze sono incluse. Vite mantiene l'avviso sulle dimensioni dei chunk oltre 700 kB. Il caricamento del disegno di riferimento nella prova Windows ha richiesto circa 287 ms in una singola esecuzione osservata.

## Documentazione di produzione

- **Materiali e rilascio.** Estendere i cataloghi esistenti e aggiungere i dati sulle protezioni dei rami, la distinta materiali, la distinta di crimpatura, la marcatura e la mappa di continuità. Contare ogni contatto fisico una sola volta e ogni filo collegato separatamente. Usare `PluginAPI` per rapporti e formati specializzati dove offre le funzioni necessarie. [API dei plugin](PLUGINS.it.md)

Il rilascio della documentazione di produzione richiede la piedinatura reale, la conferma che la doppia crimpatura è ammessa, le regole sulle maggiorazioni, i dati di catalogo e i requisiti di stampa.

## P2. Revisioni e varianti

Aggiungere il confronto fra documenti per ID stabile, le versioni approvate, le varianti di prodotto e l’esportazione automatica dei rapporti. Per il primo rilascio sono sufficienti la copia e il confronto delle revisioni.

## Fasi successive

- **Banco di montaggio.** Aggiungere una foto di sfondo locale, una calibrazione con riferimento piano, coordinate del disegno distinte dalle dimensioni fisiche e una dima quotata in scala 1:1. Le misure stimate dalla foto restano provvisorie fino alla conferma. Verificare la scala 1:1 della dima stampata.

## Verifiche e collaudo

- **Cablaggio di riferimento.** E1 ha un contatto W13 e uno W14, ciascuno con due fili fisici. W13 e W14 sono elettricamente separati e W12 viene conservato. La modifica o la rimozione di un filo lascia intatti gli altri collegamenti. Salvare e riaprire il file conserva tutti i 44 nodi, i 43 segmenti, i 30 fili, i loro ID e la disposizione personalizzata.
- **Regressioni del core.** Verificare fili paralleli con gli stessi estremi, un riferimento di ritorno realmente interrotto, i contatti dei connettori accoppiati, la reimportazione, annullamento e ripristino e la ricostruzione di un percorso manuale. Un test di taglio con 600 mm di segmenti e 50 mm di maggiorazioni deve produrre 650 mm. Se manca una misura, il risultato resta sconosciuto. Le 43 lunghezze vuote del cablaggio di riferimento restano sconosciute fino alla misurazione.
- **Electron.** Aprire una copia del JSON di riferimento, trovare W13, modificare il filo desiderato, evidenziarne il percorso, verificare il contatto condiviso di E1, salvare una copia e riaprirla. Eseguire lo scenario nel pacchetto Electron con la rete disattivata. Il CI condiviso usa test sintetici. Il file di riferimento viene usato in locale dal repository separato. [Creazione dei pacchetti](DEPLOY.it.md)
- **Verifiche dopo ogni fase.** Eseguire `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm test`, `npm run test:desktop` e `npm run build:renderer`. Per verificare i pacchetti, usare `npm run package:win` e `npm run package:mac`. Installare le dipendenze come indicato dalla configurazione CI corrente. [CI](../.github/workflows/ci.yml)

Durante l’analisi le funzioni del core sono state eseguite direttamente in Node.js. Il collaudo dell’implementazione prevede il ciclo CI completo e gli scenari in Electron.
