# Harness Designer

Editor for automotive wiring harness formboard drawings: double-line bundles, connectors, cavity tables,
consistency checks and wire lists.

[![CI](https://github.com/0xDevDav/harness-designer/actions/workflows/ci.yml/badge.svg)](https://github.com/0xDevDav/harness-designer/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

**[Live demo](https://0xdevdav.github.io/harness-designer/)** · [Italiano](README.it.md) · [Русский](README.ru.md)

A static web app and a local desktop app. Both work without a backend, account or sign-up. Your drawing
lives on your own computer and is archived as a `.json` file you own.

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
| **Languages**               | English, Italian and Russian; follows the preferred system or browser language until you choose a language manually. The choice is saved. English is the fallback.         |
| **Plugins**                 | Commands, validation rules, exporters, connector symbols and colour names, without recompiling                                                                             |
| **Command palette**         | `Ctrl+K` for every action and its shortcut                                                                                                                                 |
| **Light and dark**          | The sheet stays light in both, because that is what gets printed                                                                                                           |
| **Touch ready**             | Pinch, drag and an offcanvas menu on tablets and phones                                                                                                                    |
| **Single file**             | One HTML file that opens on a double click, with no server at all                                                                                                          |

The Aptiv 33504115 BLACK connector has 24 contacts and three views (mating face, wire side and top view) in the catalogue, formboard contact table and schematic. The BLACK key pattern is a schematic reconstruction with approximate geometry. Check the exact shape and pin orientation against the actual connector housing.

Right-click a connector and choose **Assign connector type** or **Termination…** to select its components. A detached contact table must be linked to an existing connector or a new linked connector first. The **Delete connector** command lets you remove the connector and its wires, or remove the components while retaining the wires, independent contacts and their route.

Choose **Import CSV…** in the contact table’s context menu or **Import wires** in the command palette to preview imported connections and table data. Use **+ New** in the component picker to add a custom part to the current drawing.

The cavity table shows the selected connector boot, terminals and terminal insulators at the top, beside the connector views when available. It includes part numbers and component drawings where available, contact numbers for individual assignments, and whether heat shrink is assigned to the terminal or wires. The same information is included in SVG and PNG exports and on printed sheets.

## Quick start

Use Node 22.12 or newer to develop and build the application.

```bash
git clone https://github.com/0xDevDav/harness-designer.git
cd harness-designer
npm install
npm run dev        # http://localhost:5173
```

| Command                    | What it does                                    |
| -------------------------- | ----------------------------------------------- |
| `npm run dev`              | Development server with hot reload              |
| `npm run build`            | Type check, then the static site in `dist/`     |
| `npm run build:standalone` | One self-contained `dist-standalone/index.html` |
| `npm test`                 | Vitest over the core                            |
| `npm run typecheck`        | `tsc --noEmit`                                  |
| `npm run lint`             | ESLint                                          |

The TypeScript editor uses Web Awesome Free 3.16 (MIT) for interface components. Vite bundles the
components and their resources locally, so the web build can be deployed over FTP and the standalone
HTML file works offline.

### Desktop application

After `npm install`, run `npm run desktop` to open the local Electron app. Each document has its own tab.
The app restores tabs and their recovery data, uses native file dialogs and autosaves to the linked file.
If the file changes on disk, the tab flags the change for review. When saving a migrated document, use
**Save as…** to select a folder and create a copy under an unused name. Autosave then follows the copy.
The desktop app has native menus, printing and PDF export. On macOS, launch it from the application icon
or Dock after installation.

| Command                | Target or purpose                       |
| ---------------------- | --------------------------------------- |
| `npm run package:win`  | Windows 10/11 x64                       |
| `npm run package:mac`  | macOS on Apple Silicon (arm64)          |
| `npm run test:desktop` | Main process, IPC, file and print tests |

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

## Plugins

The desktop app currently supports bundled plugins only. External plugin support is available in the
web and standalone builds.

A plugin is an ES module exporting an object with `activate(api)`. No build step: write it, install it, it
runs.

```js
export default {
  id: "acme.example",
  name: "Example",
  version: "1.0.0",
  activate(api) {
    api.i18n.add("en", { "plugin.acme.example.hello": "Say hello" });
    api.commands.register({
      id: "acme.example.hello",
      titleKey: "plugin.acme.example.hello",
      run: () => api.ui.toast("Hello!"),
    });
  },
};
```

The bundled example in `public/plugins/` adds a round connector symbol and DIN 47002 colour codes.

> **Note.** Plugins run with the same permissions as the page. External ones are only imported over
> `https:`. See [SECURITY.md](SECURITY.md).

Full API: **[docs/PLUGINS.md](docs/PLUGINS.md)**

Community plugins, and a template to start from: **[harness-designer-plugins](https://github.com/0xDevDav/harness-designer-plugins)**

## Deploy

Upload the contents of `dist/` to any web host. `base: "./"` means it works from the domain root or from a
subfolder, with no configuration.

For the single-file build, `dist-standalone/index.html` is the whole program: hand it over on a USB stick
and it opens with a double click.

Step by step: **[docs/DEPLOY.md](docs/DEPLOY.md)**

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
├── public/plugins/       # example plugins, loaded at runtime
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
the code: nothing is fetched from the network, so it works offline and as a single file.
