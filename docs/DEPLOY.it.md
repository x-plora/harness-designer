# Build dell'applicazione desktop

[English](DEPLOY.md) · [Русский](DEPLOY.ru.md)

Installa Node.js 22.12 o successivo. Dalla cartella principale del progetto, esegui:

```bash
npm ci
npm run desktop
```

Il comando `desktop` compila prima `dist-library/x-components.hdlib`, poi il renderer in `dist/` e apre l’applicazione Electron locale. Usa `npm run build:renderer` per compilare solo il renderer e `npm run library:build` per compilare la libreria separatamente.

## Formato dei file

I nuovi disegni vengono salvati come `.hdraw`, un contenitore ZIP con il disegno, gli asset SVG condivisi e le revisioni approvate. I vecchi disegni `.json` si aprono ancora, i file `.json` collegati continuano a salvare in JSON e il disegno corrente può essere esportato in JSON. Struttura dell’archivio, limiti e regole di compatibilità sono descritti nella [descrizione del formato file](FILE_FORMAT.it.md).

I pacchetti desktop includono le dipendenze di runtime del processo principale, tra cui `fflate` e `@noble/hashes`, e i moduli condivisi `shared/drawing-archive.mjs`, `shared/limits.mjs` e gli altri file di `shared/`. L’applicazione pacchettizzata può quindi aprire, salvare e pubblicare revisioni `.hdraw` offline.

## Confezionamento, asar e Electron fuses

I pacchetti Windows e macOS vengono creati da `scripts/package-desktop.mjs`. L’applicazione e le sue dipendenze vengono impacchettate in un unico archivio `resources/app.asar` (`asar: true`, `prune: false`; lo stage contiene già solo un insieme minimo di file). Le source map `*.map` non vengono copiate nello stage e mancano dalla distribuzione; anche la cartella `docs/` e i file di test `*.test.mjs` sono esclusi. Dopo il confezionamento, il controllo del payload elenca il contenuto di `app.asar` tramite `@electron/asar`, confronta l’elenco esatto dei file e lo SHA-256 di ogni file con lo stage preparato e rifiuta file in eccesso o mancanti, file `.map`, test, `dist/docs` e cartelle inattese `resources/app` o `resources/app.asar.unpacked`.

Nel hook `afterExtract` vengono applicati gli Electron fuses al runtime scaricato: `RunAsNode` disabilitato, `EnableCookieEncryption` abilitato, `EnableNodeOptionsEnvironmentVariable` e `EnableNodeCliInspectArguments` disabilitati, `EnableEmbeddedAsarIntegrityValidation` e `OnlyLoadAppFromAsar` abilitati, `GrantFileProtocolExtraPrivileges` disabilitato. La verifica dopo il confezionamento legge `getCurrentFuseWire` dall’eseguibile finale e controlla lo stato di ogni fuse. Il packager incorpora la validazione dell’integrità asar per impostazione predefinita.

Se un pacchetto macOS viene creato su Windows senza permessi per creare collegamenti simbolici, viene prodotto un ZIP alternativo (`dist-desktop/Harness Designer-darwin-arm64.zip`) con la cartella `Resources/app` non impacchettata: **non supera fuses e firma**, viene segnalato con un avviso ed è destinato solo alla verifica locale, non al rilascio.

## Windows 10/11 x64

```bash
npm run package:win
```

Il pacchetto viene creato in `dist-desktop/Harness Designer-win32-x64/`. Avvia `Harness Designer.exe` da quella cartella. L’archivio `x-components.hdlib` viene installato accanto all’eseguibile. Per trasferire l’applicazione, copia l’intera cartella.

## macOS su Apple Silicon (arm64)

```bash
npm run package:mac
```

Il comando installa le dipendenze del progetto, comprese quelle di sviluppo, prima di compilare. La build nativa per macOS crea `dist-desktop/Harness Designer-darwin-arm64/Harness Designer.app`. La libreria di componenti viene installata in `Harness Designer.app/Contents/Resources/x-components.hdlib`.

È preferibile creare il pacchetto macOS su un Mac. Compilandolo da Windows senza i permessi per creare collegamenti simbolici, la procedura alternativa usa Python 3 e il runner standard per creare `dist-desktop/Harness Designer-darwin-arm64.zip`. Estrai l’archivio su un Mac.

I pacchetti includono Electron, le risorse locali del renderer e la libreria di componenti preparata, quindi l’applicazione compilata funziona offline. Entrambi i comandi di creazione dei pacchetti compilano automaticamente la libreria di componenti prima del confezionamento. La cartella della documentazione `docs/` rimane nel repository dei sorgenti. Entrambi i pacchetti includono la guida integrata e le informazioni sulle licenze.

## Firma e notarizzazione

Per impostazione predefinita la build locale resta senza firma (firma ad-hoc su macOS) e stampa un avviso chiaro; un pacchetto così non è destinato al rilascio. Per un rilascio imposta le variabili d’ambiente prima della build; non inserire mai segreti o password nel repository.

macOS:

- `APPLE_SIGNING_IDENTITY` (oppure `CSC_NAME`) — certificato Developer ID Application; abilita `osxSign` con `hardenedRuntime: true` e `continueOnError: false`.
- `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` — notarizzazione `osxNotarize`. Se l’identità è impostata ma queste tre variabili sono incomplete, la build termina con errore; se non è impostato nulla, viene creata una build locale senza firma con un avviso.

Windows:

- `WINDOWS_CERTIFICATE_FILE`, `WINDOWS_CERTIFICATE_PASSWORD` — file del certificato e password per `windowsSign` con `continueOnError: false`; la password non viene mai registrata nei log.
- `WINDOWS_TIMESTAMP_SERVER` — server di timestamp opzionale.

Se per Windows non è impostata la coppia di certificato, viene creato un pacchetto senza firma con un avviso; una coppia incompleta fa fallire la build.

Verifica di firma e notarizzazione su macOS:

```bash
codesign --verify --deep --strict --verbose=2 "dist-desktop/Harness Designer-darwin-arm64/Harness Designer.app"
spctl -a -vv "dist-desktop/Harness Designer-darwin-arm64/Harness Designer.app"
xcrun stapler validate "dist-desktop/Harness Designer-darwin-arm64/Harness Designer.app"
```

Verifica della firma su Windows:

```bash
signtool verify /pa /v "dist-desktop\Harness Designer-win32-x64\Harness Designer.exe"
```

## Smoke test dell’applicazione installata

```bash
npm run smoke:desktop
```

Lo script `scripts/smoke-desktop.mjs` individua l’artefatto installato (`Harness Designer.app/Contents/MacOS/Harness Designer` su macOS arm64 oppure `Harness Designer.exe` in `dist-desktop/Harness Designer-win32-x64/` su Windows x64; è possibile indicare un percorso con `-- --exe "percorso con spazi"`), crea una cartella profilo temporanea, avvia l’applicazione con `--harness-smoke`, raccoglie stdout/stderr con un timeout di 45 secondi e richiede codice di uscita 0 e la riga `HARNESS_SMOKE_OK <platform> <arch> packaged=<bool>`.

In modalità `--harness-smoke` l’applicazione, dopo `app.whenReady`, verifica l’import pacchettizzato di `../shared/drawing-archive.mjs` (creazione, estrazione e ispezione di un documento minimo con un asset SVG), poi esegue l’avvio normale con finestra, schede, preload, protocollo `harness://`, servizio librerie e scheda di esempio senza mostrare la finestra e termina correttamente. Verifica che il renderer venga caricato da `app.asar` e che il codec `.hdraw` (`fflate`, `@noble/hashes`, `shared`) funzioni nella build pacchettizzata. La `user-data-dir` temporanea e il superamento del single-instance lock evitano conflitti con l’applicazione in esecuzione.

Scenario manuale di smoke test dell’applicazione installata: avvia l’applicazione installata, crea un disegno e salvalo come `.hdraw`, chiudi e riapri il file; pubblica due revisioni nello stesso file; apri la prima revisione in sola lettura; esporta il disegno in JSON; apri un vecchio file `.json`; verifica che le revisioni sopravvivano al salvataggio automatico. Su Windows esegui lo stesso scenario con l’eseguibile installato `Harness Designer.exe`.

## Installare e aggiornare le librerie

Per le librerie dell’utente e gli aggiornamenti usa la sottocartella `Harness Designer/Libraries/` nella cartella Documenti del sistema operativo. È separata dalla cartella del programma ed è utilizzabile anche con un’applicazione macOS già installata. È supportata anche una cartella Documenti reindirizzata, ad esempio tramite OneDrive. Puoi copiarvi un archivio `.hdlib` completo durante l’uso dell’editor. L’editor verifica la libreria e aggiorna i componenti disponibili o segnala un problema.

Con le dipendenze del progetto installate, puoi verificare e installare un archivio anche dalla riga di comando. Specifica la cartella di destinazione effettiva, ad esempio:

```bash
npm run library:install -- ./my-components.hdlib "/path/to/Documents/Harness Designer/Libraries"
```

L’installatore verifica l’archivio e lo salva come `<library-id>.hdlib`, usando come nome file l’identificatore in `library.json`. Se la sostituzione non riesce, il file precedente viene conservato. Lo stesso programma di installazione può essere usato per preparare la cartella delle librerie del programma durante il confezionamento. Per dettagli sul formato e sullo strumento di compilazione indipendente, vedi la [documentazione delle librerie di componenti](COMPONENT_LIBRARY.it.md).

## Checklist di rilascio e rollback

1. Incrementa la versione in `package.json`, rivedi le modifiche e crea il tag di rilascio.
2. Su un albero pulito esegui: `npm ci`, `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm test`, `npm run test:desktop`, `npm audit --audit-level=high`, `npm run library:build && npm run library:verify`.
3. Crea il pacchetto sul sistema operativo di destinazione con le variabili di firma e notarizzazione impostate: `npm run package:mac` oppure `npm run package:win`. Assicurati che nessun segreto finisca nel repository o nei log.
4. Esegui `npm run smoke:desktop` sul sistema di destinazione e lo scenario manuale con `.hdraw` e vecchio `.json`.
5. Controlla l’artefatto: presenza di `resources/app.asar`, assenza di file `.map`, elenco dei fuse e firma/notarizzazione con i comandi sopra.
6. Conserva l’artefatto firmato precedente per un eventuale rollback.
7. Pubblica il nuovo artefatto.
8. Per il rollback reinstalla l’artefatto firmato precedente. Non ripristinare il formato dati: i vecchi file `.hdraw` e `.json` sono leggibili dalla nuova versione e il ritorno dell’applicazione non richiede conversioni dei file.
