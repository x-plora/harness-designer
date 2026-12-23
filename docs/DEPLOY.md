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

## Packaging, asar and Electron fuses

Windows and macOS packages are built by `scripts/package-desktop.mjs`. The application and its dependencies are packed into a single `resources/app.asar` archive (`asar: true`, `prune: false`; the stage already contains only a minimal file set). Source maps `*.map` are not copied into the stage and are absent from the distribution; the `docs/` directory and `*.test.mjs` test files are also excluded. After packaging, the payload check lists the contents of `app.asar` through `@electron/asar`, compares the exact file list and SHA-256 of every file with the prepared stage, and rejects extra or missing files, `.map` files, tests, `dist/docs`, and unexpected `resources/app` or `resources/app.asar.unpacked` directories.

Electron fuses are applied to the downloaded runtime in the `afterExtract` hook: `RunAsNode` disabled, `EnableCookieEncryption` enabled, `EnableNodeOptionsEnvironmentVariable` and `EnableNodeCliInspectArguments` disabled, `EnableEmbeddedAsarIntegrityValidation` and `OnlyLoadAppFromAsar` enabled, and `GrantFileProtocolExtraPrivileges` disabled. Post-packaging verification reads `getCurrentFuseWire` from the final executable and checks each fuse state. The packager embeds the asar integrity validation by default.

When a macOS package is built on Windows without permission to create symbolic links, a fallback ZIP (`dist-desktop/Harness Designer-darwin-arm64.zip`) is created with an unpacked `Resources/app` directory: it **does not pass fuses or signing**, is marked with a warning, and is intended for local inspection only, not for release.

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

The packages include Electron, local renderer resources and the prepared component library, so the built application works offline. Both package commands build the component library automatically before packaging. The project documentation directory `docs/` stays in the source repository. Both packages include the built-in help and licence notices.

## Signing and notarization

By default the local build remains unsigned (ad-hoc signed on macOS) and prints a clear warning; such a package is not intended for release. For a release, set environment variables before building; never commit secrets or passwords to the repository.

macOS:

- `APPLE_SIGNING_IDENTITY` (or `CSC_NAME`) — Developer ID Application certificate; enables `osxSign` with `hardenedRuntime: true` and `continueOnError: false`.
- `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` — `osxNotarize` notarization. If an identity is set but these three variables are incomplete, the build fails; if none are set, an unsigned local package is built with a warning.

Windows:

- `WINDOWS_CERTIFICATE_FILE`, `WINDOWS_CERTIFICATE_PASSWORD` — certificate file and password for `windowsSign` with `continueOnError: false`; the password is never logged.
- `WINDOWS_TIMESTAMP_SERVER` — optional timestamp server.

If no Windows certificate pair is set, an unsigned package is built with a warning; an incomplete pair fails the build.

Verify signing and notarization on macOS:

```bash
codesign --verify --deep --strict --verbose=2 "dist-desktop/Harness Designer-darwin-arm64/Harness Designer.app"
spctl -a -vv "dist-desktop/Harness Designer-darwin-arm64/Harness Designer.app"
xcrun stapler validate "dist-desktop/Harness Designer-darwin-arm64/Harness Designer.app"
```

Verify signing on Windows:

```bash
signtool verify /pa /v "dist-desktop\Harness Designer-win32-x64\Harness Designer.exe"
```

## Installed application smoke check

```bash
npm run smoke:desktop
```

The `scripts/smoke-desktop.mjs` script locates the installed artifact (`Harness Designer.app/Contents/MacOS/Harness Designer` on macOS arm64 or `Harness Designer.exe` in `dist-desktop/Harness Designer-win32-x64/` on Windows x64; pass a custom path with `-- --exe "path with spaces"`), creates a temporary profile directory, starts the application with `--harness-smoke`, captures stdout/stderr with a 45-second timeout, and requires exit code 0 and the line `HARNESS_SMOKE_OK <platform> <arch> packaged=<bool>`.

In `--harness-smoke` mode the application checks the packaged import of `../shared/drawing-archive.mjs` after `app.whenReady` (pack, unpack and inspect a minimal document with an SVG asset), then runs the normal startup with window, tabs, preload, `harness://` protocol, library service and sample tab without showing the window and exits cleanly. It verifies that the renderer loads from `app.asar` and that the `.hdraw` codec (`fflate`, `@noble/hashes`, `shared`) works in the packaged build. The temporary `user-data-dir` and single-instance lock bypass avoid conflicts with a running application.

Manual smoke scenario for the installed application: launch the installed application, create a drawing and save it as `.hdraw`, close and reopen the file; publish two revisions into the same file; open the first revision read-only; export the drawing to JSON; open a legacy `.json` file; confirm that revisions survive autosave. On Windows, run the same scenario with the installed `Harness Designer.exe`.

## Installing and updating libraries

For user libraries and updates, use the `Harness Designer/Libraries/` subfolder in the operating system's Documents folder. This is separate from the program folder and also works for an installed macOS application. A redirected Documents folder, such as one managed by OneDrive, is supported. You can place a complete `.hdlib` archive there while the editor is running. The editor checks the library and updates the available components or reports a problem.

With the project's dependencies installed, you can also verify and install an archive from the command line. Supply the actual destination directory, for example:

```bash
npm run library:install -- ./my-components.hdlib "/path/to/Documents/Harness Designer/Libraries"
```

The installer validates the archive and writes it as `<library-id>.hdlib`, using the identifier in `library.json` as the file name. If replacement fails, the previous file is preserved. The same installer can be used to prepare the program's library directory during packaging. For details of the file format and independent library builder, see the [component library documentation](COMPONENT_LIBRARY.md).

## Release checklist and rollback

1. Bump the version in `package.json`, review the changes and create the release tag.
2. On a clean tree run: `npm ci`, `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm test`, `npm run test:desktop`, `npm audit --audit-level=high`, `npm run library:build && npm run library:verify`.
3. Build the package on the target OS with signing and notarization variables set: `npm run package:mac` or `npm run package:win`. Make sure no secrets reached the repository or logs.
4. Run `npm run smoke:desktop` on the target OS and perform the manual `.hdraw` and legacy `.json` scenario.
5. Check the artifact: `resources/app.asar` exists, no `.map` files, the fuse list, and signing/notarization with the commands above.
6. Keep the previous signed artifact for a possible rollback.
7. Publish the new artifact.
8. To roll back, reinstall the previous signed artifact. Do not roll back the data format: old `.hdraw` and `.json` files are readable by the new version, and reverting the application does not require converting files.
