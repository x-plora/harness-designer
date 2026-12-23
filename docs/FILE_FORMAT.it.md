# Formato del file di disegno `.hdraw`

[English](FILE_FORMAT.md) · [Русский](FILE_FORMAT.ru.md)

Questo documento descrive il formato del file di disegno realizzato in `shared/drawing-archive.mjs`, `src/io/file.ts`, `src/io/filesession.ts`, `electron/files.mjs` e `electron/production.mjs`. Il formato principale è `.hdraw`; i vecchi disegni `.json` restano leggibili e i file `.json` collegati continuano a salvare in JSON.

## Contenitore

`.hdraw` è un archivio ZIP con percorsi fissi e JSON compatto in UTF-8:

```text
drawing.hdraw (ZIP)
  manifest.json
  document.json
  revisions/
    Rev-A.json
    Rev-B.json
  assets/
    <sha256>.svg
```

Il tipo MIME è `application/vnd.harness.hdraw+zip`. I dialoghi nativi usano l’estensione `.hdraw` e aprono sia `.hdraw` sia `.json`; nel browser il campo di scelta file e il download usano `application/zip` per `.hdraw` e `application/json` per `.json`.

Lo ZIP deve essere a disco singolo, senza ZIP64, con voci memorizzate (metodo 0) o compresse in deflate (metodo 8) e solo il flag UTF-8 del nome ammesso. L’intestazione locale e la directory centrale devono coincidere, le voci devono essere contigue e il CRC-32 di ogni voce deve corrispondere. I nomi delle voci contengono solo caratteri ASCII stampabili `0x21`–`0x7e` e rispettano esattamente l’elenco ammesso: `manifest.json`, `document.json`, `revisions/Rev-<id>.json` e `assets/<64 hex minuscoli>.svg`, dove `<id>` è un identificativo di revisione valido. Nomi duplicati, voci non dichiarate e voci elencate nel manifest ma assenti dallo ZIP vengono rifiutati.

## Manifest

`manifest.json` contiene esattamente questi campi:

```json
{
  "format": "hdraw",
  "formatVersion": 1,
  "document": "document.json",
  "documentSha256": "<sha256 dei byte di document.json>",
  "revisions": [
    {
      "id": "A",
      "path": "revisions/Rev-A.json",
      "sha256": "<sha256 dei byte del file di revisione>",
      "checksum": "<release.checksum della revisione>"
    }
  ],
  "assets": [{ "path": "assets/<sha256>.svg", "sha256": "<sha256>", "bytes": 12345 }]
}
```

- `format` deve essere `"hdraw"` e `formatVersion` l’intero `1`.
- `document` deve essere `"document.json"`; `documentSha256` è lo SHA-256 in minuscolo dei byte esatti di `document.json`.
- `revisions` viene ordinato per `id` in scrittura. Ogni voce contiene esattamente `id`, `path`, `sha256` e `checksum`. `path` deve essere `revisions/Rev-<id>.json`, `id` deve superare `validRevisionId` e tutti gli identificativi e i percorsi devono essere unici.
- `assets` viene ordinato per `sha256` in scrittura. Ogni voce contiene esattamente `path`, `sha256` e `bytes`; `path` deve essere `assets/<sha256>.svg`, hash e percorsi devono essere unici e `bytes` è la lunghezza in byte UTF-8 dell’SVG.

I campi sconosciuti o mancanti del manifest vengono rifiutati.

## Documento e revisioni

`document.json` e ogni `revisions/Rev-*.json` contengono un `HarnessDoc` come oggetto JSON compatto (`JSON.stringify` senza indentazione). Entrambi usano l’ordine confermato dei campi del documento e non contengono il campo derivato `connectorTypes`:

- I file `.json` e l’uscita storica usano `serializeDoc`, che produce JSON leggibile con indentazione di uno spazio. Per un normale documento di lavoro `savedDocObject` ricostruisce `components` da `savedDocumentComponents(doc)` e mette `components` per ultimo; un’istantanea approvata (con `revisionInfo.release`) viene salvata con i campi invariati tranne la rimozione di `connectorTypes`.
- Dentro `.hdraw` lo stesso oggetto salvato viene scritto come JSON compatto. Le voci di revisione mantengono l’ordine dei campi dell’istantanea approvata, che a sua volta è prodotta da `serializeDoc`.

Nell’archivio viene inclusa solo la grafica salvata nel documento o nelle sue revisioni. Nel JSON dell’archivio ogni valore stringa di `components[].artwork[role]` è sostituito da un riferimento ad asset `asset:sha256:<hex>`; i valori non stringa della grafica vengono conservati invariati. In lettura, per una revisione o per il documento, i riferimenti vengono ripristinati nelle stringhe SVG originali prima che modello, renderer, verifica, esportazione o controlli delle revisioni vedano il documento. Un riferimento non valido o assente, o una stringa che nel JSON salvato non è un riferimento, produce `invalid-asset`. Il checksum viene calcolato sul documento ripristinato, quindi il `HarnessDoc` logico non cambia durante la pacchettizzazione.

### Metadati della revisione e checksum

Una revisione approvata contiene `revisionInfo`:

```json
{
  "revisionInfo": {
    "projectId": "identificativo del progetto",
    "parentId": "identificativo della revisione precedente (facoltativo)",
    "release": {
      "id": "A",
      "author": "nome dell’autore",
      "approvedAt": "2026-01-02T03:04:05.000Z",
      "locale": "en",
      "checksum": "<64 hex minuscoli>"
    }
  }
}
```

`validReleaseMetadata` richiede un `projectId` non vuoto senza spazi ai lati, un `release.id` valido uguale a `meta.revision`, un `parentId` facoltativo valido diverso da `release.id`, un `author` non vuoto senza spazi ai lati, una data ISO UTC per cui `toISOString()` coincide con `approvedAt`, una lingua conforme a `^[A-Za-z0-9-]{1,64}$` e un `checksum` di 64 caratteri hex minuscoli.

Il checksum della revisione è lo SHA-256 del JSON canonico UTF-8 prodotto da `revisionChecksumPayload(doc)`: l’intero documento salvato con le chiavi degli oggetti ordinate ricorsivamente e senza `revisionInfo.release.checksum`. `verifyRevisionSnapshot` richiede inoltre che `version` sia uguale a `DOC_VERSION` (attualmente `2`), che esistano gli array `nodes`, `segments`, `inlines`, `tables`, `contacts`, `wires` e `components`, che non ci sia `connectorTypes`, che il checksum corrisponda e che il documento normalizzato (senza consultare la libreria installata) coincida con l’originale nel JSON canonico. Nel processo principale desktop `approvedSnapshot` e `releaseData` ripetono i controlli di metadati, checksum e dati dei documenti prima della pubblicazione.

Anche il documento di lavoro può contenere `revisionInfo.projectId` e `revisionInfo.parentId` senza `release`; se `projectId` è presente deve essere una stringa non vuota senza spazi ai lati. All’interno di un archivio gli identificativi di revisione sono unici, ogni `parentId` indica una revisione dello stesso archivio, tutte le revisioni condividono un `projectId` e il `projectId` del documento deve corrispondere a quel progetto. I file di revisione rispettano le stesse regole di metadati e checksum, e `checksum` e `sha256` del manifest devono corrispondere al contenuto del file.

## Asset

- Nomi e riferimenti degli asset sono hash SHA-256 dell’SVG codificato in UTF-8, scritti come 64 caratteri hex minuscoli. Lo stesso contenuto SVG è memorizzato una sola volta in `assets/<sha256>.svg`.
- Il pool di asset è condiviso da `document.json` e da tutte le revisioni. Le revisioni esistenti sono immutabili: aggiungendo una revisione le vecchie voci `revisions/Rev-*.json` e i loro asset vengono copiati byte per byte, i byte correnti di `document.json` vengono conservati e si aggiungono solo la nuova revisione e i nuovi asset. Gli asset necessari a una revisione non vengono rimossi quando cambia il documento di lavoro.
- Ogni asset deve essere una stringa SVG non vuota che supera `assertSafeComponentSvg`; asset vuoti, malformati, non sicuri o con hash non corrispondente vengono rifiutati.
- I limiti sono definiti in `DRAWING_ARCHIVE_LIMITS`: file archivio al massimo 64 MiB (`MAX_DRAWING_BYTES`), dati decompressi complessivi al massimo 128 MiB, singolo asset al massimo 8 MiB e al massimo 20 000 voci, comprese `manifest.json` e `document.json`. Le dimensioni dichiarate nella directory centrale dello ZIP vengono controllate prima della decompressione e le dimensioni decompresse devono corrispondere a quelle dichiarate.
- La pacchettizzazione è deterministica: i nomi delle voci sono ordinati lessicograficamente, ogni voce riceve l’ora locale fissa `1980-01-01T00:00:00`, le voci sono compresse con deflate `fflate` di livello 6 e lo stesso documento, le stesse revisioni e gli stessi asset producono sempre byte identici. Gli asset sono normali voci ZIP secondo questa regola; il formato non definisce compressioni aggiuntive per singolo asset né cifratura.

## Compatibilità e operazioni sui file

- **Apertura:** il formato è rilevato dalla firma del contenuto, non dall’estensione. Uno ZIP che inizia con `PK\x03\x04` o `PK\x05\x06` viene letto come `.hdraw`; un testo JSON che inizia con `{` o `[` come vecchio disegno `.json`. Gli altri byte sono segnalati come sconosciuti; un JSON non valido produce `invalid-archive`.
- **Vecchio `.json`:** i documenti di lavoro versione 2 si aprono e continuano a salvare automaticamente come JSON collegato sul posto, con la formattazione di `serializeDoc` e senza conversione silenziosa. I documenti precedenti a `DOC_VERSION` (2) si aprono ma la sorgente è protetta dalla sovrascrittura; per salvare serve **Salva con nome…** in una nuova copia. I disegni approvati `.json` e `.hdraw` sono di sola lettura.
- **Nuovi salvataggi:** i nuovi disegni e **Salva con nome…** creano `.hdraw` per impostazione predefinita; il dialogo nativo di salvataggio propone un nome `.hdraw` e i filtri `.hdraw` e `.json`. Per un vecchio documento migrato viene usata la scelta di una cartella in cui creare una nuova copia `.hdraw` con un nome libero, e il salvataggio automatico segue quella copia. Nella modalità browser senza File System Access API si scarica `.hdraw` e si leggono `.hdraw`/`.json` tramite il campo di scelta file; lo stato dell’archivio di un `.hdraw` aperto viene conservato nella sessione affinché un download successivo non perda revisioni e asset.
- **Esportazione JSON:** il comando **Salva JSON** (`exportJsonFile`) scrive sempre un JSON leggibile del solo documento di lavoro corrente, senza cronologia delle revisioni né voci di archivio, in un download `.json`.
- **Archivi approvati:** la scrittura in un `.hdraw` approvato è vietata; visualizzazione ed esportazioni restano disponibili. Un archivio danneggiato o malformato che sembra un file approvato viene bloccato in modalità fail closed e non diventa mai scrivibile.
- **Vecchie cartelle di revisione:** le cartelle `revisions/Rev-*` non vengono lette come elenco di revisioni e non vengono migrate. Un vecchio file `revisions/Rev-<id>/harness.json` si apre ancora come normale documento JSON approvato, ma non compare fra le revisioni dell’archivio. La scrittura in qualsiasi percorso sotto una cartella `revisions/Rev-*` è bloccata.

Il salvataggio automatico mantiene il formato del file collegato: un `.hdraw` collegato viene ripacchettizzato con tutte le revisioni e gli asset esistenti, mentre un `.json` collegato viene riscritto come JSON. La memoria di recupero in `localStorage` rimane invariata.

## Revisioni e pubblicazione

- **Memorizzazione:** l’archivio contiene solo istantanee delle revisioni. I documenti (PDF, XLSX, CSV e SVG) non vengono scritti nell’archivio; `exportReport` genera su richiesta i documenti scelti dall’istantanea e dai dati richiesti, raccogliendo più pagine di etichette in uno ZIP.
- **Consultazione:** **Consulta revisioni** legge le voci verificate `revisions/Rev-*.json` dell’attuale `.hdraw` collegato. Se il disegno non è collegato a `.hdraw`, l’applicazione propone prima **Salva con nome…** per crearlo. La finestra permette di confrontare una revisione con un’altra revisione dello stesso progetto o con il documento corrente e di aprire una revisione.
- **Scheda revisione in sola lettura:** aprire una revisione crea una nuova scheda collegata allo stesso `.hdraw` con un selettore di revisione. Il servizio file concede un’autorizzazione protetta di sola lettura per quell’archivio e quell’identificativo di revisione; salvataggio e salvataggio automatico sono disattivati (compare il messaggio di sola lettura). Il manifest delle schede salva percorso del file, revisione del file e identificativo della revisione affinché la revisione scelta venga ripristinata con la scheda. La verifica richiede che il checksum della revisione e l’hash del file coincidano con l’autorizzazione concessa.
- **Nuova bozza da una revisione:** **Nuova bozza** crea un documento modificabile indipendente con lo stesso `projectId`, `parentId` uguale all’identificativo della revisione approvata e un nuovo `meta.revision`. Lo stato dell’archivio (revisioni e asset esistenti) viene portato al successivo **Salva con nome…**, così il nuovo `.hdraw` conserva la storia del progetto; la pubblicazione successiva aggiunge la revisione a quel nuovo file.
- **Pubblicazione:** **Pubblica revisione** funziona solo con un `.hdraw` collegato. Se il disegno non è collegato o è collegato a `.json`, l’applicazione propone di salvarlo come `.hdraw` e si ferma se l’operazione viene annullata. L’interfaccia controlla i problemi bloccanti dei documenti, chiede numero di revisione e autore, verifica l’archivio del progetto e la revisione precedente, prepara l’istantanea firmata e ricontrolla i problemi bloccanti sull’istantanea approvata con i dati attendibili del processo principale. Poi salva le modifiche in attesa (`flush`) e invia al processo principale `snapshotText`, i dati dei documenti e la revisione attesa del file.
- **Aggiunta atomica:** il processo principale rilegge e controlla l’intero archivio, verifica il duplicato dell’identificativo di revisione, l’identificativo del progetto e il genitore, ricostruisce i dati attendibili dei documenti, controlla il checksum dell’istantanea e aggiunge la revisione. L’archivio collegato viene modificato nella coda esclusiva del file con controllo ottimistico della revisione: `appendDrawingArchiveRevision` conserva i byte del documento e le revisioni esistenti, aggiunge la nuova revisione e i suoi asset, ricostruisce il manifest e scrive un nuovo ZIP in modo deterministico tramite file temporaneo, `fsync` e rinomina. Prima del salvataggio definitivo il file deve essere rimasto invariato. In caso di successo l’interfaccia accetta la nuova revisione del file come base, continua a modificare lo stesso documento di lavoro e, se il documento non è cambiato durante la pubblicazione, registra la revisione pubblicata nella cronologia indipendentemente da annulla e ripristina. File obsoleto, revisione già presente, genitore mancante, progetto diverso o problema bloccante lasciano il file invariato e non registrano alcun rilascio.

## Errori

`DrawingArchiveError` contiene uno dei seguenti valori di `code`:

| Codice                | Significato                                                                                                               | Cosa fare                                                                                                   |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `unsupported-version` | `manifest.formatVersion` non è `1`                                                                                        | Aprire con una versione dell’applicazione che supporti questa versione dell’archivio; non modificare a mano |
| `invalid-manifest`    | Campi, percorsi, hash o voci di revisioni e asset del manifest non validi                                                 | L’archivio è danneggiato o alterato; ripristinare un backup                                                 |
| `invalid-entry`       | Nomi, disposizione o duplicati delle voci ZIP errati, oppure voci in più o mancanti                                       | L’archivio è danneggiato o alterato; ripristinare un backup                                                 |
| `invalid-asset`       | Un asset SVG manca, è vuoto, non sicuro, oltre il limite o non corrisponde per hash/dimensione/riferimento                | L’archivio è danneggiato; ripristinare un backup                                                            |
| `invalid-revision`    | Controlli falliti su metadati, id/percorso, checksum, hash del file, genitore, progetto o unicità                         | Ripristinare un backup; in pubblicazione controllare numero di revisione, genitore e progetto               |
| `corrupt`             | Dati ZIP compressi, dimensione o CRC danneggiati                                                                          | L’archivio è danneggiato; ripristinare un backup                                                            |
| `invalid-archive`     | Il contenitore non è un archivio ZIP/JSON valido, un checksum non corrisponde o pacchettizzazione/opzioni non sono valide | Il file non può essere aperto; ripristinare un backup                                                       |
| `too-large`           | Archivio, dati decompressi, asset o numero di voci oltre il limite                                                        | Il file è troppo grande per essere aperto                                                                   |

`src/io/filesession.ts` converte questi codici in messaggi localizzati: `unsupported-version` in un messaggio di versione archivio non supportata, `invalid-asset` in un messaggio di immagine componente non valida, `invalid-revision` in un messaggio di revisione non valida, `too-large` nel messaggio di file troppo grande e gli altri codici archivio nel messaggio di archivio danneggiato. `RevisionIntegrityError` di `verifyRevisionSnapshot` viene mostrato come errore di integrità della revisione. Le operazioni file native segnalano inoltre `stale`, `not-found`, `exists`, `permission`, `invalid`, `io` e `too-large`; la pubblicazione usa gli stessi codici, per esempio `exists` per un identificativo di revisione già presente e `stale` quando il file cambia esternamente. Un’apertura o pubblicazione fallita lascia il disegno corrente sullo schermo; un salvataggio fallito lascia il file invariato e mostra l’errore.

## Versioni e limiti

- La versione del contenitore è `formatVersion: 1`. Le versioni sconosciute vengono rifiutate con `unsupported-version`; qualsiasi modifica futura alla struttura del contenitore o del manifest deve introdurre un nuovo `formatVersion` e una migrazione esplicita, senza reinterpretare in silenzio archivi esistenti.
- Lo schema di documento e revisioni è versionato dal campo `HarnessDoc.version` (`DOC_VERSION = 2`). Le istantanee approvate richiedono la versione 2 e vengono verificate prima della normalizzazione; i documenti vecchi restano leggibili con le regole di migrazione esistenti.
- Il formato non memorizza documenti, non legge né migra le vecchie cartelle `revisions/Rev-*`, non supporta ZIP64, archivi multidisco o ZIP cifrati e rifiuta le voci fuori dall’elenco ammesso. Il formato della libreria di componenti `.hdlib` è indipendente e invariato.
