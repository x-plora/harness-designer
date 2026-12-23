# Building the desktop application

[Italiano](DEPLOY.it.md) · [Русский](DEPLOY.ru.md)

Install Node.js 22.12 or newer. From the project root, run:

```bash
npm ci
npm run desktop
```

The `desktop` command first builds `dist-library/x-components.hdlib`, then builds the renderer in `dist/` and opens the local Electron application. Use `npm run build:renderer` to build the renderer alone and `npm run library:build` to build the library independently.

## File format

New drawings are saved as `.hdraw`, a ZIP container that holds the drawing, shared SVG assets and approved revisions. Legacy `.json` drawings still open, linked `.json` files keep saving as JSON and the current drawing can be exported as JSON. See the [file format description](FILE_FORMAT.md) for the archive layout, limits and compatibility rules.

Desktop packages include the runtime dependencies used by the main process, including `fflate` and `@noble/hashes`, and the shared modules `shared/drawing-archive.mjs`, `shared/limits.mjs` and the other files in `shared/`. This lets packaged applications open, save and publish `.hdraw` revisions offline.

## Windows 10/11 x64

```bash
npm run package:win
```

The package is created in `dist-desktop/Harness Designer-win32-x64/`. Launch `Harness Designer.exe` from that folder. The `x-components.hdlib` archive is installed beside the executable. Keep the entire folder when moving the application.

## macOS on Apple Silicon (arm64)

```bash
npm run package:mac
```

This command installs the project dependencies, including development dependencies, before building. The native macOS build creates `dist-desktop/Harness Designer-darwin-arm64/Harness Designer.app`. The component library is installed at `Harness Designer.app/Contents/Resources/x-components.hdlib`.

Prefer building the macOS package on a Mac. When building it on Windows without permissions to create symbolic links, the fallback uses Python 3 and the standard runner to create `dist-desktop/Harness Designer-darwin-arm64.zip`. Extract the archive on a Mac.

Both packages are unsigned local builds. Testing a packaged application on macOS requires a Mac. The packages include Electron, local renderer resources and the prepared component library, so the built application works offline. Both package commands build the component library automatically before packaging. The project documentation directory `docs/` stays in the source repository. Both packages include the built-in help and licence notices.

## Installing and updating libraries

For user libraries and updates, use the `Harness Designer/Libraries/` subfolder in the operating system's Documents folder. This is separate from the program folder and also works for an installed macOS application. A redirected Documents folder, such as one managed by OneDrive, is supported. You can place a complete `.hdlib` archive there while the editor is running. The editor checks the library and updates the available components or reports a problem.

With the project's dependencies installed, you can also verify and install an archive from the command line. Supply the actual destination directory, for example:

```bash
npm run library:install -- ./my-components.hdlib "/path/to/Documents/Harness Designer/Libraries"
```

The installer validates the archive and writes it as `<library-id>.hdlib`, using the identifier in `library.json` as the file name. If replacement fails, the previous file is preserved. The same installer can be used to prepare the program's library directory during packaging. For details of the file format and independent library builder, see the [component library documentation](COMPONENT_LIBRARY.md).
