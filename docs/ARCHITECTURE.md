# Architecture

[Italiano](ARCHITECTURE.it.md) · [Русский](ARCHITECTURE.ru.md)

This guide is for contributors working on the code. The [README](../README.md) describes the editor's features. This guide explains how the editor is built and why.

The project uses **strict** TypeScript with `noUncheckedIndexedAccess`, `noUnusedLocals`, `noUnusedParameters` and `noImplicitOverride`. The shared TypeScript editor uses **Web Awesome Free 3.16 (MIT)** for interface components. Vite bundles the library and its local resources. The desktop distribution bundles the Electron runtime. Imports starting with `@/` resolve to `src/`, and editor text goes through `t("key")`.

---

## 1. Overview

Dependencies between layers point downwards.

```
  ui/  ─────────────┐          plugins/  (user extensions)
  (toolbar, panels,│              │
   menus, keyboard)│              ▼
        │           └────────►  app/context.ts   ← service contracts
        ▼                          ▲
  render/  (SVG from the document) │
        │                          │
        ▼                          │
  core/  (document, store, rules, geometry, serialization) ──── i18n/
        ▲
        │
  io/   (localStorage, files, exports)

  production/  (production payload and native release build) ──► core/, render/
```

- **`core/`** contains the data, pure functions and `Store`. It can be tested without a browser because it is independent of the DOM. It does not import `render/`, `io/`, `ui/`, `app/`, `plugins/` or `production/`; an ESLint `no-restricted-imports` rule enforces this boundary for `src/core/**/*.ts`, including relative imports.
- **`render/`** reads the document and produces SVG. The document is read-only to the renderer.
- **`ui/`** handles user events and translates them into calls to `Store`.
- **`io/`** handles `localStorage`, files, the system clipboard and printing.
- **`production/`** is the service layer for production export and the trusted Electron release build. It may use `core/` and `render/`, with an XML DOM instead of the browser DOM.
- **`app/context.ts`** defines the **interfaces** for services such as dialogs, messages, commands, plugins and drawing. The interfaces let modules work together without importing each other.

### Desktop host

The Electron main process (`electron/main.mjs`) owns the native window, tab views, file dialogs and menus. Each drawing uses its own instance of the same Vite editor in a sandboxed `WebContentsView`. The local `harness://app/` protocol serves the packaged `dist/` files. The preload exposes the narrow `DesktopBridge` contract in `src/app/desktop.ts`; the shared editor uses it only in the desktop environment.

- `electron/library-service.mjs` discovers `.hdlib` archives in the program and user Documents directories, reads validated data in the main process and sends catalogue updates to the editor tabs through `DesktopBridge`. The builder, installer and loader share the checks in `shared/component-library.mjs`.
- `electron/files.mjs` grants file and folder tokens to the requesting view. Actual paths, archive inspection and revision checks stay in the main process. It validates `.hdraw`/legacy JSON contents, protects approved drawings from writes, performs atomic archive updates and grants read-only revision capabilities to revision tabs. `src/io/desktop-files.ts` adapts these capabilities to the same `DiskFile` and `FileSession` used by the renderer.
- `electron/tabs-state.mjs` stores the tab order, selection, bound file revisions and the revision selector of read-only revision tabs in `desktop-tabs.json` under the application's profile. `electron/production.mjs` reads revision snapshots from the linked `.hdraw`, validates them and publishes a new revision into the same archive. `src/app/desktop-session.ts` maintains a recovery snapshot and file checkpoint under each tab's `harness.doc.desktop.ID` key. A dirty recovery with an external file change pauses autosave.
- `electron/menus.mjs` receives menu descriptors and returns selected action IDs. The shared `CommandRegistry` and renderer callbacks execute those actions. The desktop toolbar uses the same controls with styles scoped to `data-desktop`.
- `electron/popup-windows.mjs` manages child windows and system message boxes for each editor tab. `src/ui/popup-host.ts` mounts forms and panels into the trusted `harness://app/popup.html` document. Their callbacks use the owning tab's Store. The main process controls modality, visibility when switching tabs, window bounds and cleanup. Each child registers its own Web Awesome components and receives the owning editor's theme and language.
- `electron/print.mjs` prints inline SVG in an isolated session and sends PDF bytes to a destination chosen in a system dialog. The print template is shared in `shared/print-document.mjs`.

The persistent desktop session shares language and theme settings between editors. The application ships without plugins and loading external plugins is disabled. The host and PluginAPI remain in the codebase.

---

## 2. Module map

### `src/core/` model and logic independent of the DOM

| File                          | Contents                                                                                                                                                                                                                             |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `types.ts`                    | The data model, including `HarnessDoc`, `HNode`, `Segment`, `Inline`, `Table`, `DocMeta`, `Selection`, `Issue`, `WireRow` and `DOC_VERSION`                                                                                          |
| `ids.ts`                      | `uid(prefix)` generates unique identifiers. `seedIds(n)` starts beyond the highest identifier found in an opened document                                                                                                            |
| `geometry.ts`                 | Grid spacing, `clamp`/`snapTo`, distances, points along segments, parametric projection, angles that keep text readable and union of bounding boxes                                                                                  |
| `colors.ts`                   | Converts Italian, English and Russian colour names and `#hex` values into wire colour swatches, including bands for two-colour wires. Plugins can register new names                                                                 |
| `doc.ts`                      | Document construction, **normalisation** and queries. Creates nodes and branches, splits branches, propagates renames to tables, recognises columns and cavity tables, and handles deletions and their effects                       |
| `catalog.ts`                  | Migration of older component entries, lookup of saved and loaded library components, and derived housing and termination reports. `syncCatalogs` updates quantities, usage and connector symbols after edits                         |
| `component-library.ts`        | Holds the current library entries and SVG views and updates the derived catalogue indexes.                                                                                                                                           |
| `document-components.ts`      | Preserves component descriptions and SVG snapshots in drawings, with distinct local identifiers for different saved versions.                                                                                                        |
| `connector-types.ts`          | Selection and assignment of connector housings, contact mapping and component removal                                                                                                                                                |
| `connector-end-protection.ts` | Terminal, boot, insulator and heat-shrink assignments by contact                                                                                                                                                                     |
| `wire-edit.ts`                | Operations on physical wires by ID, including property updates and deletion                                                                                                                                                          |
| `wire-import.ts`              | Preview and application of wire imports, including contact table data                                                                                                                                                                |
| `store.ts`                    | The `Store` handles edits, undo and redo history, selection, the view, the active tool and events                                                                                                                                    |
| `validate.ts`                 | Consistency rules in a registry that plugins can extend                                                                                                                                                                              |
| `wirelist.ts`                 | Builds the wire list from cavity tables, counting mirrored pairs once, and reads and exports CSV                                                                                                                                     |
| `factories.ts`                | Templates for cavity, notes and revision tables and the title block, with headings in the active language                                                                                                                            |
| `sample.ts`                   | The sample document loaded on first startup                                                                                                                                                                                          |
| `schematic.ts`                | Derives the schematic from the document. It creates a box per connector with its cavities and a wire per wire-list row, arranges boxes in columns to reduce crossings, routes each wire orthogonally and maps entities between views |
| `serialization.ts`            | Builds the saved document object and produces the pretty and compact JSON forms used by files, revisions and recovery copies                                                                                                         |

### `src/render/` converts the document to SVG

| File            | Contents                                                                                                                                                    |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `svg.ts`        | Helpers for creating elements in the SVG namespace and for drawing, measuring and truncating text                                                           |
| `connectors.ts` | Registry of termination symbols (`plug`, `round`, `ring`, `faston`, `pin`, `splice`, `none`), extensible by plugins                                         |
| `tables.ts`     | Renders tables and the title block, calculating column widths                                                                                               |
| `boot.ts`       | The junction boot symbol                                                                                                                                    |
| `renderer.ts`   | Renders `#world`, updates the viewport and wire preview during navigation, manages bounding boxes, finds nearby nodes and produces SVG for export and print |
| `schematic.ts`  | Draws schematic boxes, coloured wires and highlights. It maintains its own viewport so the two views can move independently when shown side by side         |

### `src/ui/` handles the interface

The shared UI uses TypeScript and web components. The document model, Store, SVG rendering, plugin API and native Electron menus retain their existing module boundaries. Searchable lists and editing tables use the editor’s own HTML and SVG. Interface components and icons load from the local build.

| File                  | Contents                                                                                                                              |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `interaction.ts`      | Selection, dragging, panning, zooming and branch drawing on the sheet. **Pointer Events** also support touch and pen input            |
| `schematic.ts`        | Pointer interaction in the schematic, including box and wire selection, box dragging, panning and zooming                             |
| `menu.ts`             | Context menu on `wa-popup` with entries, separators, headings and keyboard navigation                                                 |
| `contextmenu.ts`      | Chooses which menu entries to show for a right-click target, including plugin entries                                                 |
| `commands.ts`         | Command registry and built-in commands. Each action is defined here and shared by the toolbar, command palette and keyboard shortcuts |
| `keyboard.ts`         | Global shortcuts. Matches events against the shortcuts declared by commands                                                           |
| `palette.ts`          | The `Ctrl+K` searchable command list based on native HTML and shared form controls                                                    |
| `topbar.ts`           | Web Awesome toolbar buttons, menu entry points, language and undo and redo state                                                      |
| `viewmode.ts`         | Tracks whether the sheet, the schematic or both are shown. The choice is saved, like the theme and language                           |
| `sheet-edit.ts`       | Opens the editor for an element on the sheet and runs automatic linking when a cavity row changes                                     |
| `report.ts`           | Consistency report in a floating panel. Each entry takes you to the element it refers to                                              |
| `catalog.ts`          | Shared catalogue search, placement and removal of component reports, and selection of an existing cavity table                        |
| `connector-delete.ts` | Shared connector removal dialog for the formboard and schematic                                                                       |
| `wire-actions.ts`     | Shared confirmation and deletion of selected wires                                                                                    |
| `wire-import.ts`      | Import preview and column mapping                                                                                                     |
| `webawesome.ts`       | Registers the used Web Awesome components, styles, translations and offline icons at the browser entry point                          |
| `form-controls.ts`    | Shared factories and value helpers for buttons, inputs, textareas, selects and checkboxes                                             |
| `focus.ts`            | Keyboard and focus helpers for native HTML elements and shadow DOM                                                                    |
| `tooltip.ts`          | Shared `wa-tooltip` anchored via `data-tip`, including shadow DOM and the modal top layer                                             |
| `dialogs.ts`          | Async confirmations, forms and alerts using system windows on desktop and `wa-dialog` in the browser                                  |
| `panel.ts`            | Non-modal panels, using child windows on desktop and floating HTML panels in the browser                                              |
| `popup-host.ts`       | Desktop child document loading, focus, lifecycle, theme and language synchronization                                                  |
| `toast.ts`            | Queued Web Awesome notifications in a live region that follows the active window                                                      |
| `pluginsPanel.ts`     | Retained plugin management panel, currently inaccessible from the application interface                                               |

`src/ui/navigation.ts` normalizes wheel deltas and explicit pinch gestures, automatically classifies input
sequences and routes them to the independent sheet and schematic cameras. In Electron, the classifier uses DOM event data and heuristics. For ambiguous input, vertical scrolling selects zoom
and horizontal scrolling selects pan. Electron 45.8.1 provides no reliable physical device identifier or extended
wheel metadata through its incoming event callbacks. High-resolution mice (including Magic Mouse) and trackpads
can generate indistinguishable events, so overlapping sequences of that kind cannot be classified separately.

### `src/io/` handles files and browser services

| File           | Contents                                                                                                                   |
| -------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `storage.ts`   | `localStorage` access with `try/catch`, distinguishing unavailable storage from a full quota                               |
| `file.ts`      | Reads and writes `.hdraw` archives and legacy `.json` drawings, exports JSON and derives the filename from the title block |
| `tabs.ts`      | Listens for `storage` events to detect the same drawing in another tab                                                     |
| `exporters.ts` | Built-in exporters for SVG, PNG rendered from SVG at 2× scale, wire-list CSV and print                                     |

### `src/production/` builds production payloads and trusted releases

| File                    | Contents                                                                                                                                |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `production-payload.ts` | Builds the deterministic production report payload, drawing connector graphics through `render/` with an XML DOM                        |
| `production-native.ts`  | Rebuilds release reports from verified revision snapshots for the Electron main process, bundled as `dist-native/production-native.mjs` |

### `src/plugins/` manages extensions

| File      | Contents                                                                                                               |
| --------- | ---------------------------------------------------------------------------------------------------------------------- |
| `api.ts`  | Public contract for plugin authors (`HarnessPlugin`, `PluginAPI`)                                                      |
| `host.ts` | Loads, activates and deactivates plugins. Every contribution is **revocable** and every call is wrapped in `try/catch` |

### `src/i18n/` manages languages

| File       | Contents                                                                                                          |
| ---------- | ----------------------------------------------------------------------------------------------------------------- |
| `index.ts` | `t()` with `{name}` interpolation, persistence and notifications for the active language, and plugin dictionaries |
| `it.ts`    | Italian dictionary, where all keys are first defined                                                              |
| `en.ts`    | English dictionary                                                                                                |
| `ru.ts`    | Russian dictionary                                                                                                |

### Other files

| File                 | Contents                                                                                                                                                                          |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/main.ts`        | Startup. Creates the store, renderer and services, assembles `AppContext`, connects events and loads the document                                                                 |
| `src/app/context.ts` | Service interfaces. **Read this first** before adding a feature                                                                                                                   |
| `src/app/version.ts` | Application version                                                                                                                                                               |
| `src/styles/app.css` | The single stylesheet. Its header lists the classes that UI modules rely on                                                                                                       |
| `index.html`         | DOM structure with `#topbar`, `#svg` containing `#world`, `#overlay` for in-place editing, `#panels`, `#hint`, `#zoomLabel`, `#toasts` and two hidden `input[type=file]` elements |

---

## 3. How an edit flows through the application

Every document edit follows this path.

```
user action
      │  (click, key, panel field)
      ▼
store.edit(doc => { … })            ← the entry point for edits
      │  1. Capture the document as JSON
      │  2. Apply the mutation
      │  3. Restore invariants with normalizeConnectors(doc)
      │  4. Return false here if nothing changed
      │  5. Push the previous state onto the undo stack
      │  6. Call the persister to autosave to localStorage
      ▼
emit("doc")
      │
      ├──► drawViews()     → schedule a redraw for the visible views
      └──► topbar         → refresh toolbar state
```

- **`edit()` is atomic.** Each edit that changes the document adds one undo step. An unchanged document produces no history entry.
- **Continuous edits**, such as dragging a node or typing in a field, go through `beginLive()`, as many `live(…)` calls as needed, and `endLive()`. The display redraws during the drag. The history gets one undo step at the end. `cancelLive()` restores the initial state, for example when the user presses `Esc`.
- **Redraws are deferred.** `requestRedraw()` coalesces requests into a single redraw on the next `requestAnimationFrame`. Even a hundred pointer events per second produce at most one redraw per frame. Use `redrawNow()` when the result is needed immediately, for example to measure or export it.
- **Selection goes through `store.select`.** It emits both `selection` and `doc`, and the drawing redraws with the new highlight.
- **Undo and redo** swap complete snapshots. A selection pointing to an element removed by the swap is cleared.
- **Replacing the document** when opening a file or choosing _New_ or _Sample_ uses `store.load(input)`. This calls `normalizeDoc` and clears history by default.

---

## 4. Data model and invariants

The entire drawing state is a single serialisable object, `HarnessDoc`. It is the logical document stored in `.hdraw` archives and `.json` files, the contents of the autosave and the unit of undo. **Keep it serialisable with `JSON.stringify`** using plain objects, arrays and primitive values. `Map`, `Set`, functions, circular references and classes are excluded.

Inside `.hdraw`, the saved document and approved revision snapshots are JSON entries in the archive. Shared SVG artwork is stored once in `assets/<sha256>.svg` and referenced from `components[].artwork[role]` as `asset:sha256:<hex>`, then hydrated back to SVG strings before the model sees the drawing. `shared/drawing-archive.mjs` implements packing, validation, asset deduplication and revision appending; see [the file format description](FILE_FORMAT.md) for the container layout, limits and compatibility rules.

```ts
doc = {
  version,                    // documents without the field are still accepted
  meta,                       // title block with title, description, part number, revision, company, author and date
  nodes:    [{ id, x, y, kind: "junction"|"connector", name, style, refs }],
  segments: [{ id, a, b, len, refs }],     // a and b are node IDs
  inlines:  [{ id, seg, t, text, color }], // t is the position along the segment
  tables:   [{ id, x, y, kind: "table"|"title", title?, head?, rows, node? }],
}
```

`normalizeDoc()` enforces these invariants on open, and `normalizeConnectors()` restores them after each edit.

1. **Identifiers are unique** within each collection. Duplicates are discarded.
2. **References resolve.** A segment needs both of its nodes to exist. An inline label needs its segment, and `table.node` can only point to an existing node.
3. **Segments connect distinct nodes.** Each pair of nodes can have at most one segment between them.
4. **Connectors are allowed only at branch ends.** A node with `kind: "connector"` can have at most one branch. Drawing a branch through a termination turns it back into a junction. This is why a splice in the middle of a bundle gets its own short branch.
5. **Rows are rectangular.** Every row has as many cells as the header.
6. **There is at most one title block.** Only one table can have `kind: "title"`.
7. **An inline label's `t`** stays in `[0.05, 0.95]` to keep it clear of the nodes.

With these guarantees enforced at the entry point, the renderer and other modules can assume that references such as a segment's endpoints resolve.

Several conventions are implemented by functions outside the type definitions. The **To** column contains `NAME.cavity` values such as `C13.4`, used for validation and the wire list. The `refs` fields contain note references such as `[1, 5]`. The `len` field and table cells are **free text**, so users can write lengths such as `12 ft` or `30 cm`.

### Backwards compatibility

`normalizeDoc()` accepts any object, including `.json` files produced by the former single-file version. Keep existing fields and their names when extending the model. Give each new field a sensible default for older files that lack it. This keeps older `.json` and `.hdraw` files readable and lets older copies of the editor open newer files. New saves use `.hdraw`; legacy `.json` stays readable and exportable.

---

## 5. Design decisions

### Redraws and viewport updates

Changes to drawing content or presentation trigger a full redraw from the document. Panning and zooming reuse the rendered SVG elements and update the viewport transform. On the formboard, the selected wire preview keeps the routes, lane order and trail geometry between full redraws. Camera updates reuse strand paths and visible colour marks, applying the visible-area and minimum-size rules to attach, detach or update paths as needed. Each view retains its own camera.

Hover, the temporary line of a branch and highlights received from the schematic update only the formboard overlay. The schematic draws the temporary wire-drag preview in a separate layer above the other drawing layers. The renderers combine deferred viewport and interactive-layer updates within a frame. A pending full redraw takes precedence over both. The Store identifies camera notifications independently of the edit reason supplied by its callers. Changes to plugin connector symbols and colour names request a redraw, with colour changes also invalidating the cached schematic model. Export and print continue to use a synchronous full redraw to generate the standalone SVG.

### Snapshot-based undo

History stores JSON strings of the whole document. This uses more memory than reversible commands and saves each editing action from having to define and maintain its own inverse. A function can support undo by going through `store.edit`.

History is limited to 120 steps and 24 MB total. The oldest states are discarded when a limit is exceeded. Snapshot equality also detects unchanged edits, for which `edit()` returns `false`.

### Hit-testing with `data-ent` / `data-id`

Every clickable SVG element has `data-ent` (`node`, `segment`, `inline`, `table`) and `data-id` attributes. The pointer handler uses `ev.target.closest("[data-ent]")` to identify the target.

**The browser handles the geometry.** Hit targets follow the SVG, so the editor can use the shapes it already draws without computing distances or maintaining spatial indexes. Thin branches have wider invisible hit areas underneath so they are easy to tap.

### A single entry point for edits

All edits go through the `Store`. Calling `edit()` manages undo history, autosave, invariants and redraws. Direct mutations to `doc` bypass these steps and can leave the display stale.

### Commands define actions once

The toolbar, palette, keyboard shortcuts and plugins register or invoke commands. Each command declares an i18n title key, a shortcut, an enabled condition and an action. A new command becomes searchable with `Ctrl+K` and can declare a shortcut without changes to the other entry points.

Check modifiers when matching shortcuts. Testing only `key === "f"` would trigger _Zoom to fit_ on `Ctrl+F` and intercept browser search.

### User-facing text goes through `t()`

Each user-facing string has a translation key. The language can change at runtime, a test reports missing dictionary keys and plugins can add a language without changing the app. Define new keys in all three built-in dictionaries. On first use, the application uses the system’s ordered language preferences. A saved manual choice takes precedence. English is the fallback for unsupported languages and missing strings.

### Revocable plugin contributions

Each registration function for commands, rules, exporters, symbols, menu entries and plugin panel sections returns a function that **undoes** the registration. The host collects these functions and calls them all when a plugin is deactivated, removing the extension without reloading. Plugin code runs in the renderer context and shares its permissions. The host isolates **errors** by wrapping loading, activation and each contribution call in `try/catch`.

### Renderer build and desktop packaging

Vite bundles Web Awesome components and their local resources into `dist/`. The project documentation in `docs/` stays in the source tree, and the renderer retains its built-in help. The `THIRD_PARTY_NOTICES.md` file contains dependency licences and notices for Font Awesome Free system SVG icons (CC BY 4.0). The `base: "./"` setting keeps asset URLs relative to the renderer entry point served by `harness://app/`. Desktop packages include the pinned Electron runtime and are built locally using `scripts/package-desktop.mjs`. The `desktop`, `package:win` and `package:mac` commands invoke the independent library builder before building the renderer. The builder supplies `dist-library/x-components.hdlib`, which is installed outside the renderer payload. `build:renderer` works independently of the library. The [build instructions](DEPLOY.md) describe the package layout and library installation.

---

## 6. Where to make changes

| To add                                       | Change                                                                                                       |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| An action with a shortcut and palette search | A command in `ui/commands.ts` and a `cmd.*` key in `i18n/it.ts`, `en.ts` and `ru.ts`                         |
| A context-menu entry                         | `ui/contextmenu.ts` or `menu.contribute` from a plugin                                                       |
| A consistency check                          | A `ValidationRule` in `core/validate.ts` or `validation.addRule` from a plugin                               |
| An export format                             | An `Exporter` in `io/exporters.ts` or `exporters.register` from a plugin                                     |
| A termination symbol                         | `render/connectors.ts` or `symbols.registerConnector` from a plugin                                          |
| A way to edit something on the sheet         | `ui/sheet-edit.ts` to choose an editor and `ui/inline-edit.ts` for the field                                 |
| A field in the data model                    | `core/types.ts` and the default in `core/doc.ts` (`normalizeDoc`), then its drawing and editing on the sheet |
| A language                                   | A new dictionary in `src/i18n/` or `i18n.add` from a plugin                                                  |
| A style                                      | `src/styles/app.css`, reusing the classes listed in its header                                               |
