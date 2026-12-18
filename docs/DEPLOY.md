# Building the desktop application

[Italiano](DEPLOY.it.md) · [Русский](DEPLOY.ru.md)

Install Node.js 22.12 or newer. From the project root, run:

```bash
npm install
npm run desktop
```

This builds the renderer in `dist/` and opens the local Electron application.

## Windows 10/11 x64

```bash
npm run package:win
```

The package is created in `dist-desktop/Harness Designer-win32-x64/`. Launch `Harness Designer.exe` from that folder. Keep the entire folder when moving the application.

## macOS on Apple Silicon (arm64)

```bash
npm run package:mac
```

This command installs the project dependencies, including development dependencies, before building. The native macOS build creates `dist-desktop/Harness Designer-darwin-arm64/Harness Designer.app`.

Prefer building the macOS package on a Mac. When building it on Windows without permissions to create symbolic links, the fallback uses Python 3 and the standard runner to create `dist-desktop/Harness Designer-darwin-arm64.zip`. Extract the archive on a Mac.

Both packages are unsigned local builds. Testing a packaged application on macOS requires a Mac. The packages include Electron and the local renderer resources, so the built application works offline.
