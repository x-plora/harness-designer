# Harness Designer

Editor for automotive wiring harness formboard drawings: double-line bundles, connectors, cavity tables,
consistency checks and wire lists.

[![CI](https://github.com/0xDevDav/harness-designer/actions/workflows/ci.yml/badge.svg)](https://github.com/0xDevDav/harness-designer/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

[Italiano](README.it.md) · [Русский](README.ru.md)

Harness Designer is a local Electron application for Windows and macOS. It works without a backend, account or sign-up. Your drawing lives on your computer and is saved as a `.hdraw` file, which keeps the drawing and its approved revisions together. Older `.json` drawings still open, and the current drawing can be exported as JSON.

![The sheet and the schematic side by side, showing a four-cylinder engine harness](docs/images/overview.png)

_The sample drawing that ships with it, in both views: the sheet on the left, the schematic on the right.
It is the engine harness of a 1.4 petrol four-cylinder: battery and main fuse, fuse box, alternator, an ECU
on two connectors, four injectors and four coils, the sensors, two mated pairs and the run through the
bulkhead to the cluster. Twenty-four pin-outs, seventy-odd wires, and not one problem in the check. A wire
picked in one view lights up in the other: here the cabin feed, from the fuse box to the bulkhead, with
every branch it runs through lit along the harness._

## What it does

| Feature                     | Description                                                                                                                                                                |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Formboard drawing**       | Double-line bundles, junction boots, termination symbols, inline labels for fuses, conduit and tape                                                                        |
| **Square or free layout**   | Branches held horizontal and vertical with the corner forming itself, or drawn freehand, with bend points wherever the harness turns                                       |
| **Wires inside the bundle** | Select a branch or a connector and the wires running through it are drawn from the cavity tables, each on its own lane, in its own colour                                  |
| **Wire colours**            | Multi-colour wires marked the way they really are: the first colour is the ground, the rest are bands across it, leaning as if wound round it                              |
| **Schematic view**          | The same harness read as circuits: one box per connector, one line per connection. On its own, or beside the sheet, where what you pick in one view lights up in the other |
| **Cavity tables**           | Pin-outs edited straight on the sheet, tied to their connector                                                                                                             |
| **Housings, terminations**  | Assign components from X-Components or the drawing’s saved definitions. Housing and termination tables show the assigned parts and quantities.                             |
| **Automatic linking**       | Fill in a destination and the matching cavity at the far end fills itself, colour and section included                                                                     |
| **Joints**                  | Two connectors mated: the wire ends there and another begins, so the colour may change and the checks allow it                                                             |
| **Consistency check**       | Mismatched cross-references, missing cavities, one-way links, disagreeing wire properties and missing or unreadable branch lengths                                         |
| **Two-ends rule**           | The optional colour-convention warning is off by default. Turn it on in the Check panel. Wires that share a colour can belong to independent circuits.                     |
| **Wire list**               | Generated from the tables, mirrored pairs collapsed, cut lengths summed, exportable as CSV                                                                                 |
| **Languages**               | English, Italian and Russian; follows the preferred system language until you choose a language manually. The choice is saved. English is the fallback.                    |
| **Command palette**         | `Ctrl+K` for every action and its shortcut                                                                                                                                 |
| **Light and dark**          | The sheet stays light in both, because that is what gets printed                                                                                                           |

The Aptiv 33504115 BLACK connector has 24 contacts and three views (mating face, wire side and top view) in the catalogue, formboard contact table and schematic. The BLACK key pattern is a schematic reconstruction with approximate geometry. Check the exact shape and pin orientation against the actual connector housing.

Right-click a connector and choose **Assign connector type** or **Termination…** to select its components. A detached contact table must be linked to an existing connector or a new linked connector first. The **Delete connector** command lets you remove the connector and its wires, or remove the components while retaining the wires, independent contacts and their route.

Choose **Import CSV…** in the contact table’s context menu or **Import wires** in the command palette to preview imported connections and table data. Use **+ New** in the component picker to add a custom part to the current drawing.

The cavity table shows the selected connector boot, terminals and terminal insulators at the top, beside the connector views when available. It includes part numbers and component drawings where available, contact numbers for individual assignments, and whether heat shrink is assigned to the terminal or wires. The same information is included in SVG and PNG exports and on printed sheets.

## Quick start

Use Node 22.12 or newer to develop and build the application.

```bash
git clone https://github.com/0xDevDav/harness-designer.git
cd harness-designer
npm ci
npm run desktop
```

| Command                  | What it does                                 |
| ------------------------ | -------------------------------------------- |
| `npm run desktop`        | Build and launch the Electron app            |
| `npm run build:renderer` | Build the internal renderer files in `dist/` |
| `npm test`               | Vitest over the core                         |
| `npm run typecheck`      | `tsc --noEmit`                               |
| `npm run lint`           | ESLint                                       |

The TypeScript editor uses Web Awesome Free 3.16 (MIT) for interface components. Vite bundles these components and their resources locally for offline use.

### Desktop application

After installing the dependencies, run `npm run desktop` to build the component library and renderer and open the local Electron app. Each document has its own tab.
The app restores tabs and their recovery data, uses native file dialogs and autosaves to the linked file.
If the file changes on disk, the tab flags the change for review. Use
**Save as…** to choose the `.hdraw` file name for a new copy. When a document from an older format needs a new copy, the
app asks for a folder and creates a `.hdraw` file there under an unused name. Autosave then follows the copy.
The desktop app has native menus, printing and PDF export. On macOS, launch it from the application icon
or Dock after installation.

| Command                | Target or purpose                       |
| ---------------------- | --------------------------------------- |
| `npm run package:win`  | Windows 10/11 x64                       |
| `npm run package:mac`  | macOS on Apple Silicon (arm64)          |
| `npm run test:desktop` | Main process, IPC, file and print tests |

Both packaging commands build `dist-library/x-components.hdlib` automatically. The `library:build`, `library:verify` and `library:install` commands also let you build, verify and install libraries independently of the editor. See the [component library documentation](docs/COMPONENT_LIBRARY.md) and [desktop build instructions](docs/DEPLOY.md).

`npm run package:mac` automatically installs all project dependencies, including development
dependencies, before building the app.

Packages are written to `dist-desktop/`. On Windows, launch
`dist-desktop/Harness Designer-win32-x64/Harness Designer.exe`. The native macOS build creates
`dist-desktop/Harness Designer-darwin-arm64/Harness Designer.app`. Prefer packaging macOS on a Mac.
When building the macOS package on Windows without symlink privileges, the fallback uses Python 3 and
the stock runner to create `dist-desktop/Harness Designer-darwin-arm64.zip`. These local builds are
unsigned. Opening and testing the macOS app requires an actual Mac.

## How it works

**Select and move is always on.** Click to select and drag to move nodes, tables and labels. On the sheet and
schematic, pan by dragging with the middle mouse button, dragging empty space or scrolling with two fingers on a
trackpad in any direction. Use the mouse wheel or a trackpad pinch to zoom at the pointer. The editor recognizes
gestures automatically. Some high-resolution mice and trackpads send indistinguishable scroll events. Panels and
other interface controls scroll normally. Touchscreen gestures also work.

| Action                    | How                                                                                                                                                |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Draw a branch             | Right-click empty space → _Start a branch here_, or press `B`                                                                                      |
| Normalize lengths         | Formboard context menu → _Normalize lengths_. The segment with the shortest specified physical length sets the scale.                              |
| Normalize a segment       | Segment context menu → _Normalize length_. The saved scale is applied to the segment, keeping the endpoint nearest the click along the path fixed. |
| Scale formboard           | Formboard context menu → _Scale formboard…_, then enter a positive factor.                                                                         |
| Edit anything             | Double-click it on the sheet                                                                                                                       |
| Add an inline label       | Right-click a branch → _Add inline label here_                                                                                                     |
| Fill a pin-out            | Double-click a cell, `Tab` to the next one                                                                                                         |
| Pick a wire colour        | Double-click the colour cell: IEC 60757 and DIN 47002 palette                                                                                      |
| Edit a wire connection    | Double-click the wire in the schematic                                                                                                             |
| Change wire cross-section | Right-click the wire in the schematic → _Change cross-section…_                                                                                    |
| Copy and paste            | `Ctrl+C`, then `Ctrl+V` puts an identical one at the pointer                                                                                       |
| Choose several            | `Ctrl+click`, then right-click for what applies to the group                                                                                       |
| Undo                      | `Ctrl+Z`, and every change is one step                                                                                                             |

There is **no sidebar**: properties are edited where they are drawn, and everything else lives in the
right-click menu.

### The destination of a wire

Written either way, both understood:

```
To = "C3.3"                a single column
To = "C3"  +  PIN = "3"    split across two
```

Fill one end in and the other fills itself. If the target cavity already points somewhere else the
conflict is reported and nothing is overwritten: silently losing a link is worse than not creating one.

## Production and revisions

The **Production** section provides manufacturing reports, wire labels and revision management. Approved revisions are stored inside the same `.hdraw` file as the working drawing: publication adds an immutable snapshot and does not create revision folders or save reports; reports are generated on demand. Legacy `.json` files open as working drawings, and **Save JSON** exports the current drawing without revision history. See the [production and revision guide](docs/PRODUCTION.md) for preparation, export and publication, and the [file format description](docs/FILE_FORMAT.md).

## Plugin API

No plugins are included in the application, and loading external plugins is unavailable. The round DIN connector symbol is built into the renderer. Existing drawings with the `round` style use the built-in symbol, and the standard palette recognizes DIN 47002 colour codes.

The extension API remains in the source code. See [PluginAPI reference](docs/PLUGINS.md).

## Packaging

[Desktop build instructions](docs/DEPLOY.md)

## Project structure

```
harness-designer/
├── src/
│   ├── main.ts           # startup: services, context, listeners
│   ├── app/context.ts    # the service contracts, read this first
│   ├── core/             # pure logic, no DOM: this is what the tests cover
│   ├── render/           # SVG drawing
│   ├── ui/               # interface: bar, menus, panels, in-place editing
│   ├── io/               # storage, files, exporters
│   ├── plugins/          # public API and host
│   └── i18n/             # dictionaries
├── tests/                # Vitest over the core
└── docs/                 # architecture, deploy, plugin API
```

Design notes and the reasoning behind the decisions: **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**

## Licence

MIT: see **[LICENSE](LICENSE)**.

To contribute: **[CONTRIBUTING.md](CONTRIBUTING.md)**.

[Changelog](CHANGELOG.md)

## Credits

Interface icons from [Bootstrap Icons](https://icons.getbootstrap.com/) (MIT). The paths are embedded in
the code: nothing is fetched from the network, so it works offline.
