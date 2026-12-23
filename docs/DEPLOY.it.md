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

Entrambi i pacchetti sono build locali prive di firma. Per verificare l’applicazione macOS occorre un Mac. I pacchetti includono Electron, le risorse locali del renderer e la libreria di componenti preparata, quindi l’applicazione compilata funziona offline. Entrambi i comandi di creazione dei pacchetti compilano automaticamente la libreria di componenti prima del confezionamento. La cartella della documentazione `docs/` rimane nel repository dei sorgenti. Entrambi i pacchetti includono la guida integrata e le informazioni sulle licenze.

## Installare e aggiornare le librerie

Per le librerie dell’utente e gli aggiornamenti usa la sottocartella `Harness Designer/Libraries/` nella cartella Documenti del sistema operativo. È separata dalla cartella del programma ed è utilizzabile anche con un’applicazione macOS già installata. È supportata anche una cartella Documenti reindirizzata, ad esempio tramite OneDrive. Puoi copiarvi un archivio `.hdlib` completo durante l’uso dell’editor. L’editor verifica la libreria e aggiorna i componenti disponibili o segnala un problema.

Con le dipendenze del progetto installate, puoi verificare e installare un archivio anche dalla riga di comando. Specifica la cartella di destinazione effettiva, ad esempio:

```bash
npm run library:install -- ./my-components.hdlib "/path/to/Documents/Harness Designer/Libraries"
```

L’installatore verifica l’archivio e lo salva come `<library-id>.hdlib`, usando come nome file l’identificatore in `library.json`. Se la sostituzione non riesce, il file precedente viene conservato. Lo stesso programma di installazione può essere usato per preparare la cartella delle librerie del programma durante il confezionamento. Per dettagli sul formato e sullo strumento di compilazione indipendente, vedi la [documentazione delle librerie di componenti](COMPONENT_LIBRARY.it.md).
