# Modello di inventario X-Components

[English](COMPONENT_INVENTORY.md) · [Русский](COMPONENT_INVENTORY.ru.md)

Questo documento è il modello di lavoro per l’attività C2 del [piano di ottimizzazione](PROJECT_OPTIMIZATION_PLAN.it.md): raccogliere le posizioni mancanti di X-Components dai cablaggi reali e scegliere un insieme prioritario per l’esercizio pilota. L’inventario non è ancora stato raccolto; tabelle e regole sono pronte da compilare e qui non sono inventati dati o risultati. Per il formato della libreria vedi la [guida alla libreria X-Components](COMPONENT_LIBRARY.it.md); per aggiungere una posizione dopo la conferma vedi la [guida all’aggiunta di un componente](COMPONENT_ADDITION.it.md).

## Come raccogliere i dati

- **Fonti.** Specifiche e disegni reali dei cablaggi (disegni di lavoro `.hdraw` e revisioni approvate, vecchi disegni `.json`), schede tecniche e passaporti dei produttori, codici e serie da etichette, ordini e documenti di lotto, e analoghi di serie documentati. Contare una posizione una volta per applicazione fisica nel cablaggio; un analogo di serie si conta solo con una nota sulla fonte.
- **Chi compila e verifica.** Un ingegnere o tecnologo che conosce il cablaggio inserisce la riga; una seconda persona controlla fonte, duplicati e stato di conferma. Annotare autore e verificatore dell’elenco accanto alla tabella.
- **Conferma.** Una riga è `confirmed` solo con scheda tecnica o passaporto (designazione del documento, pagina e data di verifica), misurazione (calibro o calibro a corsoio con valore e metodo), foto leggibile (dell’etichetta o del pezzo) oppure link al fornitore o produttore con data di accesso. Indicare il metodo in **Fonte/conferma** e conservare il documento o la foto originale con l’elenco. Se è disponibile solo la foto dell’etichetta, usare `photo needed`; se i dati sono incompleti o contraddittori, usare `to verify`.
- **Cosa non includere.** Non includere posizioni già presenti in X-Components con un `id` esistente e caratteristiche corrispondenti; controllare [`libs/x-components/library.json`](../libs/x-components/library.json) e correggere o completare la voce esistente. Non includere righe duplicate di una stessa posizione, posizioni fuori standard o una tantum senza conferma, oggetti non elettrici, né codici, produttori e proprietà inventati. Lasciare vuoti i campi sconosciuti e usare lo stato invece di valori inventati.

Prima di inserire righe concordare l’elenco dei cablaggi/disegni reali usati per il conteggio e annotarne fonte e data.

## Modello di tabella

Colonne: **Priorità** (`1` = blocca gli scenari attuali o si usa nei cablaggi pilota; `2` = serve per i prossimi cablaggi; `3` = raro o facoltativo), **Tipo** (`type` dello schema: `connector`, `equipment`, `fuse`, `terminal`, `boot` per un cappuccio di protezione, `heat-shrink`, `insulator`, `conduit`, `tape`, `fitting`, `wire`, `accessory`; `cover` non è un tipo dello schema), **Posizione/serie/codice**, **Produttore**, **Dove si usa** (cablaggio / giunzione o nodo / revisione), **Frequenza** (numero di applicazioni), **Fonte/conferma**, **Stato** (`confirmed` / `to verify` / `photo needed`), **Note**. Le righe sotto sono segnaposto con la nota **esempio — eliminare**.

| Priorità | Tipo        | Posizione/serie/codice | Produttore     | Dove si usa                            | Frequenza  | Fonte/conferma                  | Stato        | Note                |
| -------- | ----------- | ---------------------- | -------------- | -------------------------------------- | ---------- | ------------------------------- | ------------ | ------------------- |
| 1        | `connector` | `<serie / codice>`     | `<produttore>` | `<cablaggio> / <giunzione> / Rev <id>` | `<numero>` | `<scheda e pagina>, <data>`     | confirmed    | esempio — eliminare |
| 2        | `terminal`  | `<serie / codice>`     | `<produttore>` | `<cablaggio> / <giunzione> / Rev <id>` | `<numero>` | `<foto dell’etichetta>, <data>` | photo needed | esempio — eliminare |
| 3        | `equipment` | `<serie / codice>`     | `<produttore>` | `<cablaggio> / <giunzione> / Rev <id>` | `<numero>` | `<link del fornitore>, <data>`  | to verify    | esempio — eliminare |

## Regola per la scelta del top-20 e del top-50

- Negli elenchi prioritari entrano solo le righe con stato `confirmed`; le righe `to verify` e `photo needed` restano in coda e vengono ricalcolate dopo la conferma.
- Le posizioni confermate si ordinano per frequenza, cioè il numero totale di applicazioni nell’insieme concordato di cablaggi reali. A parità si confronta il numero di cablaggi distinti in cui si usa la posizione, poi la priorità `1` prima di `2`, poi la copertura dei tipi per non escludere un’intera categoria usata nei cablaggi.
- **Top-20:** le 20 posizioni confermate con il rango più alto. **Top-50:** il top-20 più le successive posizioni confermate con lo stesso ordinamento. Se esistono meno di 50 posizioni confermate, completare l’elenco con le altre confermate in ordine di rango e non aggiungere righe non confermate.
- Scrivere l’ordinamento in una tabella riassuntiva con l’insieme concordato di cablaggi, la data e i campi «compilato da/verificato da».

| Rango | Posizione/serie/codice | Frequenza | Numero di cablaggi | Priorità | Stato |
| ----- | ---------------------- | --------- | ------------------ | -------- | ----- |
|       |                        |           |                    |          |       |

## Passo successivo

Per ogni posizione confermata del top-20 e del top-50 creare un’attività separata secondo la [guida all’aggiunta di un componente](COMPONENT_ADDITION.it.md): compilare la scheda della posizione, scegliere tipo, cartella di categoria e `id` univoco, aggiungere JSON e SVG, eseguire `library:build` e `library:verify`, verificare il componente nell’editor e aggiornare versione della libreria e documenti per il rilascio. Prima di creare l’attività controllare componenti e varianti esistenti nella libreria; nelle note della riga indicare il riferimento all’attività o alla modifica e conservare il documento originale con l’attività. Non aggiungere posizioni alla libreria direttamente da questo modello.

## Stato del modello

La tabella dell’inventario e la tabella riassuntiva sono vuote per scelta e attendono di essere compilate con cablaggi reali e fonti confermate. Aggiornare il documento solo con dati effettivamente raccolti; fino ad allora resta un modello.
