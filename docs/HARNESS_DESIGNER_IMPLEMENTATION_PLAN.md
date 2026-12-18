# Harness Designer implementation plan

[Italiano](HARNESS_DESIGNER_IMPLEMENTATION_PLAN.it.md) · [Русский](HARNESS_DESIGNER_IMPLEMENTATION_PLAN.ru.md)

> Internal plan. The standard build copies the entire `docs/` directory into `dist/docs/`. Exclude all language versions of this plan when distributing the build publicly.

## Baseline

The audit used `main` at commit `a0d9b27e117907ac849f3929960c2dd0feaf8023`, application version 1.4.0. The requirements came from the technical handoff and were checked against the source, changelog, and project documentation.

The reference file is `wire-harness.json` from the separate repository. It matches the third drawing revision byte for byte. It contains 44 nodes, 43 segments, and 30 wires in the current wire list. The core finds all 30 routes. All 43 segment lengths are still unknown.

- E20.W13 and E20.W14 trigger two false `crossMismatch` errors. Validation reads the first row for the contact on E1, while the matching back-reference is on a later row. The `wire-ends` rule reports four more errors based on wire colour. [Validation](../src/core/validate.ts)
- The schematic shows two W13 ports and two W14 ports on E1. Changing the colour of E1.W13–E20.W13 updates the row for the other wire, which goes to E26. In a synthetic case, two wires between the same contacts collapse into one wire-list row. [Schematic](../src/core/schematic.ts) · [Colour editing](../src/core/wirecolor.ts) · [Wire list](../src/core/wirelist.ts)
- The editor already supports physical topology, graphical wire editing, linked route highlighting, automatic routing, sums of known lengths, CSV, and a standalone build. The work builds on these features. All document edits go through `Store`. [Architecture](ARCHITECTURE.md) · [Contributing](../CONTRIBUTING.md)

## P0. Wire editing and cut-list preparation

- [x] Correct back-reference validation.
- [x] Correct colour editing on shared contacts.
- [x] Make the wire-ends rule optional.
- [x] Add stable contacts and wires, and migrate legacy documents.
- [x] Add the wire editor and CSV/TSV import.
- [x] Add manual routing and production lengths.

### 1. Fix validation and editing in the current format

1. Look for the back-reference across all rows for the target contact. Compare the properties of the matching wire. Preserve diagnostics for missing references, wrong destinations, and conflicting data.
2. Fix colour editing for shared contacts. Verify that the action changes only the selected physical wire.
3. Make `wire-ends` an optional convention warning. Validate electrical connectivity using contacts and explicit connections.

Main modules include `src/core/validate.ts`, `wireends.ts`, `wirecolor.ts`, `src/ui/report.ts`, the dictionaries, and regression tests. This phase can be accepted independently, without a format migration.

### 2. Add the wire model and migration

1. Store physical wires and electrical contacts in one `HarnessDoc` with stable IDs. Wxx remains a user-defined label and can repeat. One E1 contact can accept multiple wire ends and occupies one housing cavity. Store the label of an unconfirmed contact together with its status.
2. Derive contact tables, the schematic, routes, and the wire list from that model. Represent connectivity through mated connectors and splices explicitly. Bends and branch points describe physical routing.
3. Write migration tests before introducing the new JSON version. Merge mirrored records only when the match is unambiguous. Report ambiguous pairs and preserve their source data for review.
4. Preserve metadata, coordinates, branch geometry, table positions and names, manually placed schematic elements, notes, catalogue properties, custom columns, and original route text.
5. Migrate in memory and protect the linked source file from writes. For Save As, ask the user to select a folder, create a file with an unused name, and link autosave to the new copy. Test Open, Reload, undo after Reload, and reopening the saved copy. [File session](../src/io/filesession.ts) · [Changelog](../CHANGELOG.md)

Main modules include `src/core/types.ts`, `doc.ts`, `store.ts`, `catalog.ts`, `schematic.ts`, `routing.ts`, `wirelist.ts`, `src/io/filesession.ts`, and compatibility tests.

### 3. Add a unified wire editor

1. Add a table with search, filters, keyboard input, and actions to create, delete, and edit wires in bulk. Make adding a second wire to a contact an explicit action.
2. Link wire selection in the table to the sheet and schematic. Show connected wires for a contact and traversing wires for a branch.
3. Update existing editing actions to use `wireId`. Apply each batch with one `Store.edit()` call and one undo step. Add interface strings through `t()` and the existing dictionaries.

Main modules include `src/ui/commands.ts`, `schematic.ts`, `sheet-edit.ts`, `src/app/context.ts`, `src/render/`, and `src/i18n/`.

### 4. Add CSV and TSV import

1. Show column mapping, a preview, and a row-level report. Accept Cyrillic text, multicolour wires, cross-sections with a decimal point or comma, and the original route text.
2. Match wire ends to E nodes and intermediate points to the physical topology. Ask for manual mapping when a label is ambiguous. Store the terminal type and contact label in separate fields.
3. On reimport, identify additions, updates, and conflicts using a stable import key. Apply the confirmed batch in one undo step.

Place the shared importer in `src/core/` and `src/ui/`. Keep the source spreadsheet’s column mapping in the local adapter.

### 5. Add manual routing and production lengths

1. Keep automatic routing. Store manual routes as ordered, directed segments. Check continuity, endpoints, and repeated passes. When a branch is split or removed, update routes that can be reconstructed unambiguously and flag the others for review.
2. Record each segment length with its source and preserve the original text. Calculate cut length using the traversed segments, confirmed allowances, extra stock, and rounding. Store calculated and approved lengths separately.
3. Show missing measurements and keep the cut length unknown while inputs are incomplete. Flag a previously approved length for review when its route changes. Allow a draft cut list when data is incomplete.

Main modules include `src/core/routing.ts`, `length.ts`, `wirelist.ts`, and `src/io/exporters.ts`.

## P0.5. Place specific connector types on the schematic

The [initial harness component nomenclature](HARNESS_COMPONENT_NOMENCLATURE.md) records the selected housings, other components, and drawing references.

Bundle the first two housing definitions, Delphi/Aptiv `15300027` and TE/AMP `282191-1`, as JSON data. Store a copy of each used definition in the drawing so the projections can be restored on another machine and in the standalone build.

- [x] Let users choose a housing from the existing catalogue when adding a connector to the schematic. Show the manufacturer, series, part number, and cavity count when available so similar entries can be distinguished.
- [x] Show both projections of the selected housing in the catalogue before confirming placement. Update the preview when the selection changes. Use the same drawing code for the preview and the schematic.
- [x] Create a connector instance with its own designator. Use the selected housing’s contact positions and numbers to initialise its contact table, and retain the housing assignment when the document is saved and reopened.
- [x] Draw each connector in two schematic views: from the wire-entry side and from above on the latch or key side. Show the latch or key in the top view and label the contact positions with the selected housing’s pin numbers. Use the same numbers in the views and the contact table.
- [x] Keep the contact labels and catalogue details consistent with the assigned housing. Reject edits that introduce a conflict and report existing conflicts from opened drawings while preserving their wiring data.
- [x] Verify placement and wiring for two housing types with different cavity counts. Check both views, latch or key orientation, and pin numbering against the housing data. Check undo and verify that saving and reopening preserve both views, housing assignments, and wiring.

### Assign a type to an existing connector

- [x] Reuse the catalogue and its preview from the connector context menu. Match identical labels automatically and ask the user to map the remaining used contacts. Apply the assignment and all reference changes in one undo step. Keep the connector, wire and contact IDs, and keep wires that share a contact together.
- [x] Draw both projections beneath the title of the standard cavity table on the formboard. Use the same rendering as the preview and schematic, and account for the projections when sizing the table and editing cells.
- [x] Verify assignment for existing connected wires, manual contact mapping, shared contacts, undo and JSON reopening. Check table editing, SVG export and the printed view in the standard and standalone builds.

#### Wire details in Match contacts

- [x] Read the physical wires at each existing contact in `src/core/connector-types.ts`. In `src/ui/connector-types.ts`, show one line per wire with its colour and size in the drawing’s units, including both colours for a striped wire. Keep one pin selector per contact.
- [x] Check the actual W04 and W28 contacts on a copy of the reference harness. Verify that shared contacts and striped wires are easy to tell apart, the dialog remains usable at a short viewport height, and the standard and standalone builds pass.

## P1. Harness protection

- **Protection for routes, branch points and connector exits.**
  - Assign catalogue protection to a physical route between two branch points, between a branch point and a connector, or directly between two connectors. Allow multiple layers of protection, such as electrical tape over corrugated conduit.
  - Select the type of conduit tee at each branch point. Match the tee outlets to the connected routes automatically when the match is unambiguous. When checking for errors, verify that the outlets match the routes and their conduit diameters.
  - Select the specific terminals from the catalogue for a connector without a housing. Allow a rubber boot on the whole connector or on an individual terminal. Boots and heat-shrink tubing can be used together. For a terminal with several wires, let the user assign heat-shrink tubing to the whole terminal or to individual wires. Terminal SVGs are in [`terminals/`](../libs/x-components/terminals/) and protective part SVGs are in [`protections/`](../libs/x-components/protections/).
  - When splitting a route, offer to keep the protection on both parts or only on the chosen part. When joining routes with different protection, offer to keep either set of protection, define a new set or leave the routes separate.
  - Show the assigned protection on the assembly drawing. Include terminal and protective part counts in the bill of materials. Calculate conduit length from the route length plus an allowance, and tape consumption from the rate per metre of route.

### Route protection layers

- [x] Follow the physical route between connectors or junctions, through bends and intermediate nodes with two connected segments. Assign layers in order from the inside out. Offer DKC `4P904`, `4P907`, `4P910` and electrical tape in the route context menu.
- [x] Save the layers in JSON, apply changes in one undo step and display the material names on the formboard.
- [x] Use a copy of the reference harness to check a route with bends, two layers, undo, and JSON reopening. Run the standard and standalone builds.

### Editing protected routes

- [x] Choose which parts keep their layers when splitting a protected route. Preserve the layers on both parts during internal splits.
- [x] When merging routes with different layers, choose an existing set or build a new set before committing the change. Cancelling leaves the routes separate.

### Branch fittings

- [x] Assign a catalogue fitting at a branch node and display it on the formboard. Match its outlets to connected routes when the choice is unique. Check outlet references and conduit diameters.

### Terminals and connector protection

- [x] Assign catalogue terminals to contacts on housingless ends. Show boots on the connector or a contact. Allow heat shrink on the entire terminal or on selected physical wires at that terminal.

### Protection quantities

- [x] Count terminals and individual protection products, calculate conduit from route length and allowance, and calculate tape from route length and a consumption rate. Flag missing lengths or input quantities in the material list.

Open **File → Protection materials (CSV)** and enter the conduit allowance in millimetres per continuous piece and tape consumption in metres per metre of route. The drawing stores these values for future exports. The manufacturing quantities use the physical lengths entered on the sheet. The CSV identifies missing lengths or rates and marks estimates and unconfirmed lengths.

## P1.5. Electron desktop application

Distribution policy updated on 2026-12-19: only local Electron builds for Windows x64 and macOS arm64 are supported. The following completed implementation stages and acceptance results describe the original scope. [Electron-only build plan](ELECTRON_ONLY_BUILD_PLAN.md)

- **Platforms.** Prepare local builds for macOS 27 on Apple Silicon and Windows 10 and 11 on x64.
- **Shared codebase.** Use the existing document model, editor and SVG rendering in Electron. Keep the JSON drawing format and the existing web and standalone builds.
- **Tabs.** Open multiple drawings in one window, with one drawing per tab. Edits and saves apply to the selected drawing. Restore open drawings after restarting the app. When the same file is opened again, switch to its existing tab.
- **Settings.** Store editor settings in a profile dedicated to the desktop app.
- **Files.** Connect the system open and save dialogs through the existing `FileApi`. Preserve autosave, external change detection and protection of the original file after migration. Pass file operations to the main process through a limited interface. Keep third-party plugins isolated from that interface if they are supported.
- **Interface.** Use Electron’s native menus for the main application menu and the context menus on the sheet and schematic. Replace the floating toolbar with a docked HTML/CSS toolbar below the title bar, styled for the operating system. Reuse the editor’s commands, shortcuts and availability rules.
- **Acceptance.** Open the reference harness and a second drawing in separate tabs in the local build while offline. Edit and save the reference harness, check the second drawing and reopen the saved file in the app and the web editor. Check tab restoration after restarting the app, switching to the existing tab when opening the same file again, export and printing to PDF.

Defer the decision on third-party plugin support.

P1.5 implementation order:

- [x] Electron shell, shared editor startup and dedicated profile.
- [x] Native file operations, autosave and protection of migrated documents.
- [x] Tabs, switching to an open file and session restoration.
- [x] Native menus and docked toolbar.
- [x] Windows x64 and macOS arm64 builds, offline and file compatibility checks.

The file layer writes to a temporary file and checks the content revision before atomically replacing an existing destination. An external process can change the file during the short interval between the final check and the operating system replacement. A migrated drawing is saved under a unique name with an exclusive existence check.

The `npm run package:win` and `npm run package:mac` commands create local packages in `dist-desktop/`. The packaged app launched on Windows 10 Pro 22H2 x64. An isolated package copy with network access blocked was used to verify two linked drawings, external changes, migration, restoration of four tabs and opening the saved JSON in the web and standalone builds. Automated tests selected system dialog paths and context menu items through test adapters. Electron generated a vector A4 PDF, and SVG and CSV exports were checked.

The macOS arm64 archive was built on Windows with Electron's Unix permissions and symbolic links preserved. Launching on macOS 27 and Windows 11, manual native dialog selection and physical printer output still require checks in the corresponding environments.

## Automatic language detection and Russian interface

- [x] Use the browser or desktop system's ordered language preferences at startup, with English as the fallback. Preserve the user's explicit language choice across sessions and desktop tabs (`src/i18n/index.ts`, `src/main.ts`, `src/app/desktop.ts`, Electron main and preload).
- [x] Add a complete Russian dictionary for the editor, menus, dialogs and built-in plugins, including their descriptions and app-owned native labels (`src/i18n/`, `src/ui/`, `src/plugins/`, `public/plugins/`, `electron/`).
- [x] Support Russian wire colour names and table headings in editing, validation, import and unit conversion. Preserve compatibility with existing Italian and English drawings (`src/core/`).
- [x] Check dictionary coverage and substitutions, language selection and document compatibility in automated tests. Verify the browser and Windows desktop interface, and rebuild the web, standalone and desktop packages.

Verification passed with 947 Vitest tests and 37 native Electron tests. Chrome verified automatic selection, English fallback, preference persistence, Russian tables and two-colour wires in both the web and standalone builds. On Windows 10, the packaged Electron editor selected Russian from the system preferences and retained manual choices across two tabs and restarts. The macOS arm64 ZIP was rebuilt and verified during packaging. Its native launch still requires macOS.

## P1.6. Move the interface to Web Awesome Free

Use TypeScript, Web Awesome Free (`@awesome.me/webawesome`), Vite and Electron. The free component library is MIT-licensed. Keep the existing `Store`, document format, SVG renderers, command registry, plugin API, file sessions and localization dictionaries as the foundation. Use the existing searchable catalogue lists and HTML/SVG tables, since the Web Awesome Combobox and Data Grid are Pro components. [Component catalogue and installation](https://webawesome.com/docs/) · [Licence](https://github.com/shoelace-style/webawesome)

### Implementation order

- [x] **P1.6.1. Integration.** Establish the current test and build baseline. Pin a compatible free Web Awesome release in `package.json` and the lockfile. Import only the required components, theme and local assets. Configure the web and single-file builds and third-party licence notices (`src/main.ts`, `src/styles/`, `vite*.config.ts`, packaging if necessary). Verify a pilot dialog in the web, standalone and Electron builds with external network access blocked.
- [x] **P1.6.2. Shared dialog and form components.** Adapt `src/ui/dialogs.ts` to `wa-dialog` and use `wa-button`, `wa-input`, `wa-select`, `wa-checkbox` and other free controls where appropriate. Preserve the existing promise-based confirmation and cancellation contract. Set consistent spacing and focus behaviour. Resolve the clipped search outline and overlapping fitting preview. Verify Tab, Enter, Escape, disabled confirmation, focus restoration and small windows. Account for Web Components' Shadow DOM in keyboard and focus handling.
- [x] **P1.6.3. Catalogues and protection.** Migrate `connector-types.ts`, `catalog.ts`, `junction-fittings.ts`, `connector-end-protection.ts` and `route-protection.ts`. Keep searchable lists, both connector projections and part previews, pin mapping, wire colours and sections, branch outlet assignment and existing validation. Use the free input and select components around the existing selection logic. Keep preview blocks clear of controls and focus outlines.
- [x] **P1.6.4. Panels and feedback.** Update `panel.ts`, `report.ts`, `defaults.ts`, `find.ts`, `pluginsPanel.ts`, `guide.ts`, `toast.ts`, `tooltip.ts` and associated controls. Preserve movable panels, plugin content, report navigation and live language and theme changes. Adapt the specialized wire colour picker while preserving ordered two-colour wires.
- [x] **P1.6.5. Tables and import.** Modernize the forms and controls in `wire-editor.ts`, `wire-import.ts`, `wire-routing.ts` and `protection-specification.ts`. Retain the existing HTML data tables and the SVG tables on the drawing. Verify editing, sorting where available, import preview, units, validation, undo/redo and CSV export.
- [x] **P1.6.6. Navigation and commands.** Migrate the shared toolbar, web menus and command palette (`topbar.ts`, `menu.ts`, `palette.ts`, `keyboard.ts`) to free components where appropriate. Reuse the command registry and retain the desktop system menus, context menus and tab session behaviour through the existing Electron bridge.
- [x] **P1.6.7. Cleanup and acceptance.** After the migrated workflows pass, remove obsolete UI styles and duplicated handlers. Check the bundle size, editor responsiveness, focus handling and the existing print and export paths. Update the three language versions of the architecture documentation.

### Acceptance for each step

- Check the existing and new regression tests, TypeScript, ESLint, formatting and three language versions of the UI, including both themes and small viewport sizes. Test keyboard interaction with Web Awesome controls and ensure drawing shortcuts do not fire while typing or selecting options.
- Use a copy of the reference harness from `C:\GIT\bt-wire-harness`. Verify document contents, connector and wire links, undo/redo, opening, saving and reopening drawings. Preserve print and export output.
- Build the web, standalone, Windows x64 and macOS arm64 targets. Specifically verify local assets, component registration and styles in the single HTML file under `file://`, the web build under a subpath and the packaged `harness://app/` editor without external requests or a weaker content security policy. Record actual native launch coverage and any platform checks still pending.
- Complete a separate local Git commit after each step's implementation and verification.

### P1.6 acceptance results (2026-12-18)

- 981 editor tests and 37 Electron tests passed, together with TypeScript, ESLint and formatting checks for the changed files. The repository-wide formatter still reports four pre-existing files with formatting issues.
- Verified the three languages, both themes, narrow windows and keyboard focus across the migration. Used copies of the reference harness (37 nodes, 36 segments, 61 tables and 30 wires) for editing, undo/redo, save/reopen and legacy document migration. The original drawing was preserved.
- Chrome verified the web build under a subpath and the standalone HTML offline under `file://`. Serving the standalone HTML over HTTP produced one local request and no service worker registration. The actual Windows x64 package was launched and exercised independently. SVG, PNG and CSV downloads, print document generation, and Electron save, PDF generation and reopening after restart passed. Print invocation and native file selection were intercepted in isolated test runs. Physical printing and a native macOS launch remain unverified. The macOS arm64 ZIP passed archive verification.
- Final web bundles are 1,046,851 bytes of JavaScript and 85,350 bytes of CSS. The single HTML file is 1,164,236 bytes, up from 755,682 bytes before the migration (+54.1%). Local assets and licence notices are included. Vite retains its 700 kB chunk-size warning. Reference drawing loading in the Windows test took approximately 287 ms in a single observed run.

## Production documentation

- **Materials and release.** Extend the existing catalogues and add branch protection details, a bill of materials, a crimp schedule, marking, and a continuity map. Count each physical contact once and each attached wire separately. Use `PluginAPI` for specialised reports and formats where it provides the required features. [Plugin API](PLUGINS.md)

Release of production documentation requires the actual pin assignments, confirmation that double crimps are permitted, allowance rules, catalogue data, and print requirements.

## P2. Revisions and variants

Add document comparison by stable ID, approved snapshots, product variants, and automatic report export. Copying and comparing revisions is enough for the first release.

## Later stages

- **Assembly board.** Add a local photo underlay, calibration against a planar reference, separate drawing coordinates and physical dimensions, and a dimensioned 1:1 template. Treat measurements estimated from a photo as provisional until confirmed. Verify the 1:1 scale of the printed template.

## Verification and acceptance

- **Reference harness.** E1 has one W13 contact and one W14 contact, each with two physical wires. W13 and W14 are electrically separate, and W12 is preserved. Editing or removing one wire leaves the other connections intact. Save and reopen preserve all 44 nodes, 43 segments, 30 wires, their IDs, and the custom layout.
- **Core regressions.** Test parallel wires with identical endpoints, a genuinely broken back-reference, mated connector contacts, reimport, undo/redo, and rebuilding a manual route. A cut-length test with 600 mm of segments and 50 mm of allowances should return 650 mm. With a missing measurement, the result stays unknown. The 43 blank reference lengths stay unknown until measured.
- **Electron.** Open a copy of the reference JSON, find W13, edit the intended wire, highlight its route, check the shared E1 contact, save a copy, and reopen it. Run the scenario in the Electron package with the network disabled. Shared CI uses synthetic tests. The reference file is used locally from the separate repository. [Packaging](DEPLOY.md)
- **Checks after each phase.** Run `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm test`, `npm run test:desktop` and `npm run build:renderer`. For packaging checks, use `npm run package:win` and `npm run package:mac`. Install dependencies as specified in the current CI configuration. [CI](../.github/workflows/ci.yml)

The audit ran core functions directly in Node.js. The full CI suite and Electron scenarios are part of implementation acceptance.
