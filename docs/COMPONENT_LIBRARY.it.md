# Libreria X-Components

[English](COMPONENT_LIBRARY.md) · [Русский](COMPONENT_LIBRARY.ru.md)

La libreria in [`libs/x-components/`](../libs/x-components/) raccoglie le descrizioni dei componenti e i disegni SVG. Il [manifesto della libreria](../libs/x-components/library.json) descrive la libreria e lo [schema](../libs/x-components/component.schema.json) definisce il formato JSON dei componenti.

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

## Aggiungere un componente

1. Scegli la cartella e crea il file JSON del componente. Assegna un identificatore univoco in tutta la libreria.
2. Inserisci il codice articolo, i nomi completi e brevi nelle tre lingue, l’unità di misura e le caratteristiche tecniche verificate. Lascia non specificati i dati del produttore sconosciuti.
3. Aggiungi nella stessa cartella i file SVG disponibili e indicali in `views` secondo il loro orientamento. Mantieni contorni e sigle come elementi vettoriali. Per esempi di disegni dei connettori, consulta i [riferimenti SVG](CONNECTOR_SVG_REFERENCE.it.md).
4. Verifica la descrizione rispetto allo schema del componente e compila l’applicazione per includere il nuovo componente.

## Componenti nei disegni salvati

Quando l’applicazione salva un disegno, l’array `components` contiene le descrizioni dei componenti utilizzati nel disegno, nel formato JSON della libreria. Le descrizioni esistenti vengono conservate. Per un componente assegnato, noto e privo di descrizione salvata, l’applicazione copia la descrizione dalla libreria integrata. Gli identificatori privi di una descrizione nota rimangono nel disegno come riferimenti. In ciascun disegno il tipo e il codice ID distinguono le descrizioni dei componenti e consentono di conservare i vecchi componenti personalizzati che condividono un ID con componenti di un altro tipo. Gli ID della libreria sono univoci per tutti i tipi.

L’applicazione apre anche i disegni con il precedente array `connectorTypes`. Al salvataggio successivo, trasferisce le definizioni dei connettori nel nuovo array `components`, conservando nomi personalizzati, codici articolo, sigle dei contatti e geometria delle proiezioni. Se sono presenti entrambe le rappresentazioni, una descrizione valida in `components` ha la precedenza. I nomi localizzati personalizzati presenti nella descrizione salvata di un connettore hanno la precedenza nella visualizzazione del connettore. Il salvataggio aggiorna le descrizioni dei componenti e conserva i collegamenti elettrici, le assegnazioni e i dati inseriti manualmente nel catalogo.

Un disegno di una versione precedente può contenere tabelle degli alloggiamenti e dei terminali compilate manualmente. All’apertura, l’editor trasferisce le definizioni dei componenti in `components` e calcola le righe delle tabelle in base alle assegnazioni. I componenti personalizzati salvati sono disponibili nel catalogo e **+ Nuovo** crea un componente nel disegno corrente. L’editor conserva i dati precedenti del componente anche se manca una proiezione nota. La rimozione dal foglio di una tabella degli alloggiamenti o dei terminali conserva le assegnazioni dei componenti.

Per l’elenco iniziale dei codici articolo e la documentazione di riferimento, consulta la [nomenclatura iniziale dei componenti](HARNESS_COMPONENT_NOMENCLATURE.it.md).
