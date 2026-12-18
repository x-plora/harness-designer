# Security

[Italiano](SECURITY.it.md) · [Русский](SECURITY.ru.md)

## What this application is

Harness Designer runs locally in Electron without a backend, account, database or telemetry. Drawings remain on your computer. Recovery data is stored in the application's local profile, and linked drawings are autosaved to their `.json` files. The application does not upload drawings to a server.

## Plugin permissions

The application ships without plugins and loading external plugins is disabled. The extension API remains in the source code. When the plugin host loads trusted code, it runs in the editor's renderer context with access to the drawing, local storage and the constrained desktop bridge exposed by preload. The host catches errors during plugin execution.

The Electron renderer runs in a sandbox. The main process controls file access through tokens granted to individual views.

## Files you open

Any `.json` you open passes through `normalizeDoc` before anything else touches
it. It rebuilds the document field by field, drops dangling references,
duplicate ids and self-loops, and clamps values into range. A malformed or
hand-edited file can make the drawing wrong, but it cannot put the application
into an unrecoverable state, and there is no code path that evaluates it.

## Reporting a problem

Open an issue on GitHub. If you would rather not discuss it in the open, say so
in the issue without the details and a private channel will be arranged.

Please include the application version, operating system, steps to reproduce and observed result.
