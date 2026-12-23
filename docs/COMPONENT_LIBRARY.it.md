# Libreria X-Components

[English](COMPONENT_LIBRARY.md) · [Русский](COMPONENT_LIBRARY.ru.md)

La cartella sorgente [`libs/x-components/`](../libs/x-components/) raccoglie le descrizioni dei componenti e i disegni SVG. Il [manifesto della libreria](../libs/x-components/library.json) descrive la libreria e lo [schema](../libs/x-components/component.schema.json) definisce il formato JSON dei componenti. Le librerie sono distribuite come archivi ZIP con estensione `.hdlib` e possono essere compilate, installate e aggiornate indipendentemente dall’editor.

## File della libreria

L’archivio contiene `library.json` e le cartelle delle categorie con i file JSON dei componenti e le relative viste SVG. Il manifesto contiene i campi seguenti.

- `schemaVersion` — versione del formato della libreria, attualmente `1`.
- `version` — numero intero positivo che identifica la versione della libreria. Incrementalo quando pubblichi un aggiornamento.
- `id` — identificatore permanente della libreria, usato come nome dell’archivio al momento dell’installazione. Usa da 1 a 128 lettere ASCII, cifre, punti, trattini bassi o trattini, iniziando con una lettera o una cifra. Scegli un nome file valido in Windows.
- `name` — nome della libreria.
- `categories` — elenco dei nomi delle cartelle delle categorie.

Per creare una libreria personalizzata, usa la stessa struttura con un identificatore, un nome e descrizioni dei componenti propri. Assegna ai componenti identificatori univoci anche rispetto alle altre librerie.

## Cartelle dei componenti

| Cartella       | Tipi di componente (`type`)                                                                                      |
| -------------- | ---------------------------------------------------------------------------------------------------------------- |
| `connectors/`  | `connector` — corpo connettore                                                                                   |
| `terminals/`   | `terminal` — terminale o puntalino                                                                               |
| `conduits/`    | `conduit` — guaina corrugata                                                                                     |
| `tapes/`       | `tape` — nastro per avvolgimento cablaggi                                                                        |
| `fittings/`    | `fitting` — derivazione a T o a Y                                                                                |
| `protections/` | `boot` — cappuccio di protezione, `insulator` — isolatore per contatti, `heat-shrink` — guaina termorestringente |
| `fuses/`       | `fuse` — fusibile                                                                                                |
| `equipment/`   | `equipment` — apparecchiatura elettrica con cavo originale                                                       |

Le guaine corrugate e i nastri per avvolgimento proteggono il percorso del cablaggio. Ogni componente ha un file JSON nella cartella del proprio tipo, insieme alle relative viste SVG.

La libreria contiene due tipi di guaina termorestringente, con e senza adesivo. Seleziona il tipo quando assegni la guaina in **Terminale…**. Le assegnazioni dei disegni precedenti con tipo non specificato conservano tale valore finché non viene selezionata una guaina specifica.

## Descrizione del componente

| Campo                    | Contenuto                                                                                                                                           |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `schemaVersion`          | Versione del formato del componente, attualmente `1`                                                                                                |
| `id`                     | Identificatore univoco e permanente usato nei riferimenti al componente                                                                             |
| `type`                   | Tipo di componente indicato nella tabella precedente                                                                                                |
| `partNumber`             | Codice articolo del produttore come stringa, vuota se sconosciuto                                                                                   |
| `manufacturer`, `series` | Produttore e serie, se noti                                                                                                                         |
| `name`                   | Nome per la selezione nella libreria in `ru`, `en` e `it`                                                                                           |
| `shortName`              | Dicitura breve per il disegno nelle stesse tre lingue                                                                                               |
| `description`            | Informazioni aggiuntive facoltative nelle stesse tre lingue                                                                                         |
| `unit`                   | Unità di misura, `piece` o `m`                                                                                                                      |
| `order`                  | Ordine facoltativo nella categoria                                                                                                                  |
| `properties`             | Caratteristiche tecniche specifiche del tipo di componente                                                                                          |
| `views`                  | Oggetto che associa i ruoli delle viste ai nomi dei file SVG nella cartella del componente. Un oggetto vuoto indica che non sono presenti immagini. |

Ad esempio, la [descrizione della guaina DKC 4P904](../libs/x-components/conduits/4P904.json) contiene la misura nominale NW 4,5, i diametri interno ed esterno effettivi in millimetri e due viste SVG. La misura NW determina la compatibilità con le uscite delle derivazioni.

Per i corpi connettore, `properties.pins` elenca le sigle dei contatti e `properties.wireSide`, `properties.latchSide` e il campo facoltativo `properties.topSide` definiscono la geometria delle proiezioni. Conserva il campo `catalogName` esistente per i riferimenti del catalogo. I ruoli delle viste SVG dei connettori corrispondono ai nomi di queste proiezioni. Per gli altri tipi, usa i ruoli di vista appropriati nello schema, ad esempio `side`, `top`, `opening`, `end`, `front` o `preview`.

Nelle descrizioni dei corpi connettore, in `properties` si possono indicare anche i terminali compatibili.

- `compatibleTerminalIds` è un elenco degli identificatori dei terminali compatibili con l’intero corpo.
- `compatibleTerminalIdsByPin` associa le sigle dei contatti elencate in `pins` (identificativi delle cavità) agli elenchi degli identificatori dei terminali compatibili. L’elenco specifico di un contatto ha la precedenza sull’elenco generale del corpo.

Usa dati di compatibilità verificati. In **Terminale…**, l’editor limita le nuove assegnazioni ai terminali indicati nell’elenco applicabile. Se non si applica alcun elenco, l’editor usa la regola precedente `terminalSelection` quando è presente in una descrizione salvata nei disegni. In assenza di entrambi, la scelta del terminale è libera. Quando si cambia il corpo connettore, l’editor conserva le assegnazioni dei terminali già presenti anche se incompatibili e le segnala nei controlli del disegno.

## Apparecchiature elettriche

Per le apparecchiature elettriche usa `type: "equipment"` e `unit: "piece"`. La cartella della categoria è `equipment/`. È possibile creare un componente personalizzato anche senza SVG. Sono supportate apparecchiature con cavo originale e apparecchiature con collegamento diretto dei fili.

### Cavo originale

La vista SVG con ruolo `body` rappresenta il corpo dell’apparecchiatura.

In `properties` specifica i campi seguenti.

- `nominalLengthMm` — lunghezza originale del cavo in millimetri, maggiore di zero.
- `outerDiameterMm` — diametro esterno del cavo in millimetri, maggiore di zero.
- `conductors` — array non vuoto di conduttori del cavo. Il numero di conduttori corrisponde al numero di elementi dell’array. Per ciascun conduttore indica un `id` alfanumerico univoco nel cavo, `color` (colore), `section` (sezione numerica), `sectionUnit` (`mm2` o `awg`) e `func` (funzione). Usa una sezione positiva in mm² oppure un valore AWG intero da −3 a 40.
- `connector` — definizione facoltativa del connettore all’estremità del cavo. Il campo `componentId` fa riferimento al corpo connettore nella libreria. L’oggetto `pins` associa gli identificatori dei conduttori alle sigle delle cavità del corpo. A ogni conduttore deve corrispondere una cavità esistente e distinta.

Quando inserisci un’apparecchiatura nel disegno, vengono creati insieme il suo cavo e i relativi conduttori. La lunghezza effettiva del cavo è modificabile per ciascuna istanza. Deve essere maggiore di zero e non superare la lunghezza originale. Il disegno e il calcolo del percorso utilizzano questa lunghezza. Puoi anche assegnare un connettore nel disegno e accoppiarlo a un connettore del cablaggio.

I nuovi dispositivi ricevono le sigle S1, S2 e così via. Per ciascun dispositivo puoi impostare un nome, visualizzato sul foglio di montaggio, nello schema e nella scheda di montaggio del connettore.

Usa **Unisci i cavi in un unico connettore** per scegliere il connettore da mantenere e assegnare ogni conduttore aggiunto a una delle sue cavità. Più conduttori possono condividere la stessa cavità. Ogni cavo conserva la propria lunghezza effettiva e il connettore mantenuto conserva l’accoppiamento esistente. Puoi scollegare singoli cavi o eliminare un dispositivo mantenendo il connettore condiviso per gli altri dispositivi.

La distinta materiali considera ogni dispositivo con il suo cavo originale come un unico articolo da acquistare. Il corpo del connettore condiviso e i relativi terminali vengono conteggiati in base al connettore fisico e alle cavità occupate. I conduttori dei cavi originali sono esclusi dalla distinta di taglio dei fili. Nella scheda di montaggio del connettore e nella relativa esportazione, accanto alle proiezioni e alla tabella dei terminali, vengono mostrati i dispositivi collegati con le loro sigle, i nomi, i disegni SVG, le lunghezze effettive dei cavi, i colori dei conduttori e i numeri delle cavità.

### Collegamento diretto dei fili

Per le apparecchiature i cui contatti ricevono singoli fili del cablaggio, imposta `connection: "direct"` in `properties`. La vista SVG `body` rappresenta il lato di collegamento, mentre la vista facoltativa `front` rappresenta il lato di servizio.

In `properties` specifica i campi seguenti.

- `nodes` — elenco non vuoto di sigle univoche dei nodi elettrici interni.
- `pins` — array non vuoto di contatti fisici. Ogni contatto ha un `id` univoco (per esempio `A1.1`), coordinate `x` e `y` non negative nel sistema di coordinate SVG della vista `body` o `front` e `node`, una sigla di `nodes`.
- `fuseSlots` — array di alloggiamenti dei fusibili. Ogni alloggiamento ha un `id` univoco, le coordinate `x` e `y` e i nodi `from` e `to` di `nodes` che collega quando è installato un fusibile. Un alloggiamento vuoto resta aperto; per apparecchiature senza fusibili usa un array vuoto.
- `fuseStyle` — stile facoltativo dei fusibili (`properties.style` nella descrizione di un fusibile) ammessi negli alloggiamenti.
- `designationPrefix` — prefisso facoltativo per le sigle automatiche, per esempio `FB`. Se non indicato, si usa `S`.

Durante l’inserimento vengono creati un nodo con la sigla basata sul prefisso, una tabella nascosta con una riga per ogni contatto fisico e i contatti per assegnare terminali e guaina termorestringente. I fili si collegano nello schema con l’indirizzo del contatto, per esempio `FB1.A1.1`. Il fusibile si sceglie facendo clic su un alloggiamento nel foglio: la vista frontale mostra i fusibili colorati installati e lo schema mostra la commutazione attraverso di essi. La distinta materiali considera un’apparecchiatura e i fusibili installati; i bus interni non sono voci separate.

Per un fusibile specifica `ratedCurrentA` — la corrente nominale in ampere, lo `style` facoltativo e il `color` facoltativo — il colore del corpo mostrato nel disegno e nella finestra di scelta.

## Aggiungere un componente

La scheda della posizione, i requisiti SVG, i modelli e il percorso completo sono descritti nella [guida all’aggiunta di un componente](COMPONENT_ADDITION.it.md).

1. Scegli la cartella e crea il file JSON del componente. Assegna un identificatore univoco in tutta la libreria.
2. Inserisci il codice articolo, i nomi completi e brevi nelle tre lingue, l’unità di misura e le caratteristiche tecniche verificate. Lascia non specificati i dati del produttore sconosciuti.
3. Aggiungi nella stessa cartella i file SVG disponibili e indicali in `views` secondo il loro orientamento. Mantieni contorni e sigle come elementi vettoriali. Usa SVG autonomi con riferimenti locali e attributi di presentazione. Script, risorse esterne e dichiarazioni del tipo di documento vengono rifiutati. Per esempi di disegni dei connettori, consulta i [riferimenti SVG](CONNECTOR_SVG_REFERENCE.it.md).
4. Compila e verifica la libreria con i comandi riportati di seguito.

## Compilare e verificare le librerie

L’avvio dell’applicazione desktop o la creazione dei suoi pacchetti compilano automaticamente X-Components. Per compilare o aggiornare solamente la libreria, installa le dipendenze Node.js del progetto come indicato nelle [istruzioni di build](DEPLOY.it.md). Dalla cartella principale del progetto, compila e verifica X-Components.

```bash
npm run library:build
npm run library:verify
```

Lo strumento crea `dist-library/x-components.hdlib`. Per compilare una libreria di terze parti e verificare il suo archivio, specifica la cartella sorgente e il percorso di destinazione.

```bash
npm run library:build -- ./my-components ./my-components.hdlib
npm run library:verify -- ./my-components.hdlib
```

Lo strumento di verifica accetta anche una cartella sorgente. Per verificare qualsiasi libreria usa lo schema dei componenti del progetto. Controlla le definizioni JSON, gli identificatori dei componenti, la geometria, i riferimenti e la sicurezza degli SVG e l’integrità dell’archivio. Usa il file `.hdlib` ottenuto per installare la libreria seguendo le [istruzioni di installazione](DEPLOY.it.md#installare-e-aggiornare-le-librerie).

## Usare più librerie

L’editor carica insieme le librerie standard e quelle dell’utente disponibili. Se trova lo stesso identificatore di libreria in più file, ha precedenza la versione valida più recente. Se le versioni coincidono ma i contenuti differiscono, la sostituzione della versione standard con quella dell’utente richiede conferma. Anche la sostituzione di componenti con lo stesso identificatore in librerie diverse richiede conferma. Il dialogo indica le librerie, le versioni e i componenti in conflitto. L’applicazione ricorda la scelta per quei contenuti specifici e chiede una nuova conferma se cambiano.

L’editor rileva l’aggiunta, l’aggiornamento e la rimozione delle librerie durante l’uso. Se un aggiornamento non è valido, la versione funzionante precedente rimane disponibile in memoria. Le librerie rimosse cessano di fornire componenti del catalogo per nuove assegnazioni. Se l’editor si avvia senza librerie disponibili, compare un avviso e puoi comunque aprire e usare i disegni con i componenti salvati al loro interno.

## Componenti nei disegni salvati

Quando assegni un componente, la sua descrizione e le relative viste SVG vengono copiate nel disegno. L’array `components` contiene le descrizioni e il contenuto degli SVG in `artwork`, in base al ruolo di ciascuna vista. Se aggiorni la libreria mentre un disegno è aperto, il disegno continua a usare le descrizioni esistenti fino alla successiva apertura o ricarica. Se un componente cambia nella libreria, la versione attuale e quella già salvata nel disegno possono coesistere. Quando serve, ogni versione riceve un identificatore locale distinto e `sourceComponentId` identifica il componente originale. Il selettore dei componenti indica quale versione stai scegliendo.

Quando apri un disegno, usi **Ricarica** o ripristini dal file una scheda senza modifiche, l’editor aggiorna le descrizioni salvate dei corpi connettore dalla libreria attuale. Cerca i componenti con lo stesso identificatore originale (`sourceComponentId` se presente, altrimenti `id`) e tipo, e aggiorna proprietà, codici articolo, proiezioni, viste SVG, piedinatura e regole di compatibilità. Gli identificatori locali, i riferimenti, i collegamenti elettrici e le assegnazioni vengono conservati. Se la piedinatura è cambiata, l’editor conserva i contatti e le tabelle esistenti e segnala il conflitto nei controlli del disegno. Se il corpo connettore non è disponibile nella libreria, usa la descrizione salvata.

Quando aggiorni la libreria, le apparecchiature salvate mantengono la versione associata del connettore consigliato e la corrispondenza tra conduttori e cavità. Le apparecchiature selezionate dalla versione attuale della libreria utilizzano il connettore consigliato in quella versione.

L’editor integra inoltre le viste SVG mancanti dei singoli terminali salvati quando identificatore e caratteristiche coincidono con quelli della libreria. Le viste già presenti e le altre proprietà salvate vengono conservate. La versione 5 di X-Components aggiunge le viste SVG laterali e dall’alto di 23 terminali. Per gli altri componenti assegnati nei disegni precedenti, l’editor può completare i dati mancanti con quelli dei componenti corrispondenti disponibili, conservando descrizioni e geometrie salvate. Dove le viste SVG rimangono indisponibili, usa immagini semplificate. In ciascun disegno il tipo e il codice ID distinguono le descrizioni e consentono di conservare i vecchi componenti personalizzati che condividono un ID con componenti di un altro tipo. Gli identificatori dei componenti di una libreria sono univoci per tutti i tipi.

Questi aggiornamenti avvengono in memoria. Le descrizioni aggiornate vengono scritte nel file con **Salva** o con il salvataggio automatico successivo a una modifica. Le revisioni approvate in sola lettura conservano le descrizioni originali dei componenti.

L’applicazione apre anche i disegni con il precedente array `connectorTypes`. Al salvataggio successivo, trasferisce le definizioni dei connettori nel nuovo array `components`. Se sono presenti entrambe le rappresentazioni, una descrizione valida in `components` ha la precedenza. Per i corpi connettore senza un componente corrispondente nella libreria, l’editor conserva nomi personalizzati, codici articolo, sigle dei contatti e geometria delle proiezioni e usa i nomi localizzati personalizzati salvati per visualizzarli. I collegamenti elettrici, le assegnazioni e i dati inseriti manualmente nel catalogo vengono conservati.

Un disegno di una versione precedente può contenere tabelle degli alloggiamenti e dei terminali compilate manualmente. All’apertura, l’editor trasferisce le definizioni dei componenti in `components` e calcola le righe delle tabelle in base alle assegnazioni. I componenti personalizzati salvati sono disponibili nel catalogo e **+ Nuovo** crea un componente nel disegno corrente. L’editor conserva i dati precedenti del componente anche se manca una proiezione nota. La rimozione dal foglio di una tabella degli alloggiamenti o dei terminali conserva le assegnazioni dei componenti.

Per l’elenco iniziale dei codici articolo e la documentazione di riferimento, consulta la [nomenclatura iniziale dei componenti](HARNESS_COMPONENT_NOMENCLATURE.it.md).
