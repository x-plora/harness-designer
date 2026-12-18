# Build dell'applicazione desktop

[English](DEPLOY.md) · [Русский](DEPLOY.ru.md)

Installa Node.js 22.12 o successivo. Dalla cartella principale del progetto, esegui:

```bash
npm install
npm run desktop
```

Il comando compila il renderer in `dist/` e apre l’applicazione Electron locale.

## Windows 10/11 x64

```bash
npm run package:win
```

Il pacchetto viene creato in `dist-desktop/Harness Designer-win32-x64/`. Avvia `Harness Designer.exe` da quella cartella. Per trasferire l’applicazione, copia l’intera cartella.

## macOS su Apple Silicon (arm64)

```bash
npm run package:mac
```

Il comando installa le dipendenze del progetto, comprese quelle di sviluppo, prima di compilare. La build nativa per macOS crea `dist-desktop/Harness Designer-darwin-arm64/Harness Designer.app`.

È preferibile creare il pacchetto macOS su un Mac. Compilandolo da Windows senza i permessi per creare collegamenti simbolici, la procedura alternativa usa Python 3 e il runner standard per creare `dist-desktop/Harness Designer-darwin-arm64.zip`. Estrai l’archivio su un Mac.

Entrambi i pacchetti sono build locali prive di firma. Per verificare l’applicazione macOS occorre un Mac. I pacchetti includono Electron e le risorse locali del renderer, quindi l’applicazione compilata funziona offline.
