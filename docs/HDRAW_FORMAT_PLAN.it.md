# Piano del formato file `.hdraw`

[English](HDRAW_FORMAT_PLAN.md) · [Русский](HDRAW_FORMAT_PLAN.ru.md)

Redatto il 23 dicembre 2026. Stato: realizzato il 23 dicembre 2026 (fasi F1a–F1d completate).

## Decisioni e ambito

- Il formato principale di salvataggio del disegno è `.hdraw`: contenitore ZIP con JSON compatto e asset SVG.
- Le revisioni approvate sono archiviate **nello stesso `.hdraw`** del disegno di lavoro.
- Nell'archivio vengono conservate solo le istantanee delle revisioni; i report XLSX/PDF/CSV/SVG vengono generati su richiesta.
- I file `.json` esistenti si aprono come prima; un `.json` collegato continua a salvarsi automaticamente in JSON, senza conversione silenziosa.
- Le vecchie cartelle di revisioni `revisions/Rev-*` non sono supportate né migrate.
- Il recupero (`localStorage`/IndexedDB) e il formato dei checksum delle revisioni restano invariati; `.hdlib` non viene modificato.
- Ipotesi: i disegni esistenti e le istantanee approvate devono continuare ad aprirsi; le modifiche al formato sono ammesse solo con versione e migrazione.

## 1. Formato del contenitore

Estensione `.hdraw`, MIME `application/vnd.harness.hdraw+zip` (per le finestre di sistema — `application/zip`). Uno ZIP con percorsi fissi:

```text
drawing.hdraw (zip)
  manifest.json
  document.json                  // disegno di lavoro corrente
  revisions/
    Rev-A.json                   // istantanea approvata della revisione A
    Rev-B.json
  assets/
    <sha256>.svg                 // asset SVG condivisi da documento e revisioni
```

`manifest.json`:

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
      "sha256": "<sha256 dei byte di Rev-A.json>",
      "checksum": "<release.checksum della revisione>"
    }
  ],
  "assets": [{ "path": "assets/<sha256>.svg", "sha256": "<sha256>", "bytes": 12345 }]
}
```

**`document.json` e `revisions/Rev-*.json`:**

- lo stesso `HarnessDoc` con `version`, `meta`, `revisionInfo` e il precedente ordine dei campi, ma in `components[].artwork[role]` le stringhe SVG sono sostituite da riferimenti `"asset:sha256:<hex>"`;
- in lettura i riferimenti vengono sostituiti da stringhe SVG reali, quindi modello, renderer, schema, esportazione e verifica delle revisioni non cambiano API;
- nell'archivio entrano solo le istantanee effettivamente usate dal documento (`savedDocumentComponents`) o dalle revisioni salvate; gli SVG identici sono memorizzati una sola volta.

**Regole e protezione:**

- `formatVersion` viene verificata; una versione sconosciuta produce un errore localizzato chiaro.
- Allowlist rigorosa dei nomi: solo `manifest.json`, `document.json`, `revisions/Rev-<validRevisionId>.json`, `assets/<64 lowercase hex>.svg`; sono rifiutati duplicati, voci extra, `..`, percorsi assoluti e con barra rovesciata, nomi con codifica `%`.
- Integrità: lo SHA-256 di ogni asset e file di revisione coincide con nome e manifest, e `documentSha256` con il contenuto di `document.json`.
- Verifica delle revisioni: `validReleaseMetadata`, `verifyRevisionSnapshot` dopo la sostituzione degli SVG, `release.id` univoco e valido, nome file coerente con l'id, un unico `projectId`, presenza del genitore `parentId` nell'archivio.
- Limiti predefiniti: file contenitore ≤ 64 MB, totale decompresso ≤ 128 MB, singolo asset ≤ 8 MB (come nella libreria), voci ≤ 20 000; le dimensioni del catalogo centrale vengono controllate prima dell'estrazione per prevenire zip bomb.
- Gli asset SVG superano la verifica di sicurezza esistente per l'arte SVG; asset rotti o vuoti vengono rifiutati.
- Impacchettamento deterministico: nomi ordinati, data e livello di compressione fissi — lo stesso documento produce gli stessi byte.
- `serializeDoc(doc)` resta il precedente JSON formattato con SVG incorporati per `.json` legacy, revisioni e checksum; per l'archivio si usa una coppia separata pack/unpack che non modifica queste funzioni.

## 2. Immutabilità delle revisioni e asset

- Un'istantanea approvata è una voce immutabile: dopo la pubblicazione `revisions/Rev-<id>.json` non viene più sovrascritto. Una nuova revisione viene solo aggiunta; le voci esistenti vengono copiate nel nuovo archivio byte per byte.
- Gli asset sono condivisi tra disegno di lavoro e tutte le revisioni: gli SVG identici sono memorizzati una volta e un asset referenziato da almeno una revisione non viene rimosso durante la pulizia del disegno di lavoro.
- La pubblicazione non salva report: XLSX/PDF/CSV/SVG vengono generati su richiesta dall'istantanea. `buildTrustedReleaseReports` e `releaseData` nel processo principale continuano a verificare i problemi bloccanti prima di aggiungere una revisione.

## 3. Comportamento e scenari

### Apertura, salvataggio e compatibilità

- **Apertura:** sono accettati `.hdraw` e `.json`; il formato si riconosce dalla firma del contenuto (ZIP o JSON), l'estensione è un indizio. I `.json` esistenti si aprono e migrano come prima.
- **Salvataggio:** il nuovo salvataggio e «Salva con nome» creano `.hdraw` per impostazione predefinita.
- **`.json` legacy collegato:** il salvataggio automatico continua a scrivere JSON nello stesso file. Un «Salva con nome» esplicito crea `.hdraw`.
- **Esportazione JSON:** un comando separato «Salva JSON» / «Esporta JSON» salva il disegno di lavoro corrente come JSON formattato, senza collegamento e senza revisioni.
- **Senza File System Access API:** download e `<input type="file">` creano/accettano `.hdraw` (`accept=".hdraw,.json,application/json,application/zip"`); anche i JSON legacy restano leggibili.
- **Salvataggio automatico di un `.hdraw` collegato:** funziona come prima (pausa dopo le modifiche, cambi esterni, Reload, pausa dopo undo, protezione delle revisioni approvate). La scrittura in `.hdraw` preserva sempre le `revisions/` esistenti e gli asset necessari.
- **Fallback browser:** l'apertura di `.hdraw` senza File System Access ricorda le voci di revisione e gli asset nello stato della sessione, così un successivo download `.hdraw` non perde la cronologia.
- **Recupero e revisioni:** recupero/`localStorage` restano come sono; il formato del checksum delle revisioni non cambia. Dentro `.hdraw` i metadati di revisione vengono verificati dopo la sostituzione degli asset SVG; una vecchia `version < DOC_VERSION` dentro `.hdraw` è protetta dalla sovrascrittura come un vecchio JSON.
- **File approvato:** la scrittura in un `.hdraw` approvato è vietata; visualizzazione ed esportazione restano disponibili.

### Pubblicazione di una revisione

- Il comando «Pubblica revisione» lavora con il file `.hdraw` corrente collegato; la scelta della cartella di progetto tramite `pickFolder` viene rimossa.
- Se il disegno è nuovo/scollegato o collegato a un `.json` legacy, viene proposta prima «Salva con nome `.hdraw`», poi la pubblicazione prosegue.
- Prima della pubblicazione vengono salvate le modifiche in sospeso (`flush`), poi l'operazione passa attraverso la coda di scrittura di `FileSession`/servizio file.
- Il processo principale legge e verifica completamente l'archivio corrente, controlla la revisione attesa del file e l'immutabilità dell'istantanea in ingresso, aggiunge `revisions/Rev-<id>.json` e i nuovi asset, aggiorna `manifest.json` e scrive il nuovo archivio in modo atomico (temp + fsync + rename), ricontrollando che il file non sia cambiato. Restituisce la nuova revisione e lo stato del file.
- Al successo il renderer accetta la scrittura come propria (aggiorna stamp/revision/baseline di `DiskFile` per evitare un falso «file modificato dall'esterno»), chiama `recordPublishedRevision` e resta nello stesso disegno di lavoro: si può continuare a modificare e pubblicare la revisione successiva nello stesso file.
- Se il file è cambiato dall'esterno, la revisione esiste già o il genitore manca, viene restituito un errore senza modificare il file e senza un falso `recordPublishedRevision`. La protezione dei percorsi, i token del proprietario e il divieto di scrittura su `.hdraw` approvati restano invariati.

### Visualizzazione delle revisioni e nuova revisione

- `browse` non apre più una cartella: l'elenco delle revisioni si legge dall'attuale `.hdraw` collegato (`revisions/Rev-*.json` verificati). Il confronto tra revisioni funziona come prima.
- «Apri revisione» apre una nuova scheda in sola lettura con lo stesso `.hdraw` ma un selettore di revisione: il servizio file fornisce l'istantanea da `revisions/Rev-X.json` e la scrittura in quella scheda è vietata. File e id della revisione vengono salvati nel manifest delle schede per il ripristino.
- «Nuova revisione» dalla vista di una revisione approvata crea un disegno modificabile; salvando in un nuovo `.hdraw` vengono riportate le revisioni esistenti dell'archivio di origine, così la cronologia del progetto non si perde durante la diramazione.
- Le vecchie cartelle `revisions/Rev-*` non vengono lette né migrate. I vecchi disegni `.json` e i singoli `harness.json` si aprono come documenti normali e non compaiono nell'elenco revisioni.

## 4. Modifiche ai file

- `shared/drawing-archive.mjs` (+ `.d.mts`): manifest con `revisions`, verifica rigorosa dell'archivio, lettura/aggiunta di revisioni, unione degli asset, `packDrawingArchive(doc, { revisions, assets })`, `appendArchiveRevision(...)`, ispettore per il processo principale; limiti e codici di errore. Dipendenza: `fflate` (MIT, browser e Node).
- `src/io/file.ts`, `src/io/filesession.ts`, `src/io/diskfile.ts`: conservare voci di revisione/asset nello stato del file, impacchettare preservando la cronologia, trasporto binario, accettare l'esito della pubblicazione, modalità revisione in sola lettura, riporto della cronologia in una nuova revisione, fallback browser.
- `src/app/desktop.ts`, `electron/preload.cjs`, `electron/files.mjs`: operazioni binarie, aggiunta atomica della revisione al file collegato, ispezione dell'archivio per la protezione approved/legacy, selettore di revisione nel token/scheda; rimuovere `projectToken` e le operazioni di revisione su cartelle.
- `electron/production.mjs`, `electron/main.mjs`: riscrivere `browse`/`publish`/`revisionPath` per l'archivio file; rimuovere scansione cartelle, `revisions/Rev-*`, blocco della cartella e generazione report in pubblicazione; mantenere `buildTrustedReleaseReports` come controllo; aprire una revisione come scheda in sola lettura con selettore; mantenere `exportReport`.
- `src/ui/revisions.ts`, `src/ui/commands.ts`, `src/ui/topbar.ts`, i18n `ru/en/it`: rimuovere la scelta cartella, aggiornare i testi di pubblicazione («salvata nel file»), etichetta scheda revisione in sola lettura, nuovi errori.
- `src/main.ts`, `index.html`: accettare `.hdraw`/`.json` ed esportare JSON.
- `electron/tabs-state.mjs`, `src/app/desktop-session.ts`: memorizzare il selettore di revisione per il ripristino della scheda.
- Documentazione: `FILE_FORMAT` nelle tre lingue con sezioni `document.json`/`revisions`/asset; aggiornare `ARCHITECTURE` e `DEPLOY`; rimuovere la descrizione delle revisioni su cartelle.
- Pacchettizzazione: `fflate` in `dependencies` e `runtimeDependencies`, `drawing-archive.mjs` nella copia di `shared/`, aggiornamento delle note sui componenti di terze parti.

## 5. Verifiche e criteri di accettazione

**Test:**

- `tests/drawing-archive.test.ts`: archivio con 0/1/N revisioni; pool di asset condiviso e deduplicazione tra documento e revisioni; immutabilità delle vecchie `revisions/Rev-*.json` quando si aggiunge una nuova revisione; verifica di manifest, catene parent, projectId, hash e release checksum; rifiuto di revisioni rotte/manomesse, asset mancante, percorsi extra/pericolosi, duplicati e limiti superati.
- `tests/filesession.test.ts`, `tests/diskfile.test.ts`, `tests/filewrites.test.ts`: salvataggio automatico/Reload/stale/undo per `.hdraw` conserva le revisioni; `saveAs` di un nuovo disegno senza cronologia; apertura `.hdraw` in modalità fallback e nuovo download con cronologia; revisioni in sola lettura.
- `electron/files.test.mjs`, `electron/production.test.mjs`, `tests/production-revision.test.ts`, `tests/revisions-ui.test.ts`, `tests/desktop-publish.test.mjs`: pubblicazione nell'archivio collegato (successo, scrittura stale/concorrente, revisione duplicata, genitore mancante, altri projectId, report bloccanti), divieto di scrittura su file approvato, apertura di una revisione in una nuova scheda, nuova revisione con cronologia riportata; rimuovere/riscrivere i test delle revisioni su cartelle.
- Aggiornare i test di menu, schede e i18n.

**Comandi:** `npm run typecheck`, `npm run lint`, `npx prettier --check` sui file modificati, `npm test`, `npm run test:desktop`, `npm run build:renderer`, `npm run library:build`, `npm run library:verify`.

**Scenario manuale in Electron:** nuovo `.hdraw` → pubblicazione di una revisione → la revisione compare nello stesso file → continuare le modifiche e pubblicare la seconda → aprire la prima in sola lettura → nuova revisione/esportazione; verificare che un vecchio `.json` si apra e che le revisioni su cartelle non siano usate. Windows — la stessa prova di fumo.

**Criteri di accettazione:**

- un nuovo disegno si salva e si apre come `.hdraw` con contenuto normalizzato identico e SVG ripristinati;
- le revisioni vengono aggiunte allo stesso file, le vecchie voci e i loro asset restano invariati, e un archivio corrotto o manomesso viene rifiutato senza modificare il documento aperto;
- salvataggio automatico, cambi esterni, Reload e pausa undo per `.hdraw` sono coperti da test;
- i vecchi `.json` e i file `.json` collegati funzionano come prima; l'esportazione JSON è disponibile;
- tutti i controlli sono verdi e la documentazione del formato è aggiornata nelle tre lingue.

## 6. Fuori ambito

- Report XLSX/PDF/CSV/SVG dentro l'archivio.
- Supporto e migrazione delle vecchie cartelle di revisioni `revisions/Rev-*`.
- Passaggio del recupero/`localStorage` a IndexedDB.
- Modifica del formato della libreria `.hdlib`.
- Reimpacchettamento incrementale dell'archivio senza modificare le voci di revisione (la cache in memoria degli asset compressi è ammessa come ottimizzazione interna).
