# Plan to consolidate legacy features

[Italiano](LEGACY_FUNCTIONS_CLEANUP_PLAN.it.md) · [Русский](LEGACY_FUNCTIONS_CLEANUP_PLAN.ru.md)

The user approved this plan. Older tables and component assignment commands overlap with the X-Components library, and some wire operations are implemented separately for the formboard and schematic. Consolidate these operations while preserving existing drawing data.

- [x] **Connectors.** Remove Housing from node and table menus. Use one catalogue of X-Components and components saved in the drawing for inserting and assigning types, including converting a terminal node into a connector. Preserve contact mapping when replacing a connector. As additionally approved, link an independent cavity table to an existing or new connector node before assigning components.
- [x] **Terminations.** Remove the old Termination command and separate manual assignment. Rename Connector end protection to Termination. Use unified selection and counting of terminals for contacts with and without housings, boots, insulators and heat shrink.
- [x] **Catalogues and saving.** Derive housing and termination tables from assigned components. Migrate custom housings and terminals into `components`, preserving known properties, contact assignments and original data. As additionally approved, allow custom housings and terminals to be created for the current drawing through the common catalogue. Support reopening old and new files and retain existing table positions. Preserve unknown components without fabricating geometry.
- [x] **Symbols.** Select the symbol from the assigned component. Retain the free end.
- [x] **Protection and lengths.** Rename Covering / references to References to notes. Remove the `metraggi` plugin and its registration, and move the missing and unreadable length check into general validation using the existing unit parser.
- [x] **Import.** Route electrical connection imports from cavity tables through the common wire import and preview. As additionally approved, preserve and import rows without connected wires and custom columns in legacy CSV together with the wires.
- [x] **Wires.** Reuse the common wire colour and deletion operations by ID, including table updates.
- [x] **Connector deletion.** Use a common command in the schematic and formboard, including keyboard access. After confirmation, either delete the connector together with its contacts, wires, table and adjacent branches, or remove the connector while preserving wires, independent contacts, their data and the route with free ends. Each action is a single undo step.
- [x] **Verification.** Check legacy document migration, saving and reopening, component assignments, avoiding double counting, wire import and editing, both deletion options and undo/redo. Run Vitest, type checking and lint, the web and standalone builds, applicable browser scenarios and update Graphify.

Main modules: `src/core/catalog.ts`, `connector-types.ts`, `connector-end-protection.ts`, `document-components.ts`, `doc.ts`, `wire-edit.ts`, `rewire.ts`, `validate.ts`, `wire-import.ts`, related UI and rendering modules, dictionaries and plugin registration.

## Verification results

- Vitest: 1174 tests before integrating the parallel task and 1179 in 69 files after integration. Type checking, ESLint, formatting of changed files and `git diff --check` passed. The web and standalone builds completed, and Graphify was updated.
- Confirmed review findings on migration, copying assignments, CSV, free ends, relinking and wire operations were fixed and rechecked.
- Native Electron tests: 36 of 37. The missing-source recovery test (`electron/files.test.mjs`, “missing restored sources retain their capability and protection without being recreated”) fails with `stale` on the original `main` branch too. The full Prettier check reports three pre-existing files outside this task (`.vscode/settings.json`, `AGENTS.md`, `docs/SVG_Prompt.md`).
- Chrome 159 in an isolated profile: verified legacy drawing migration, component assignment and creation, menus in both views, CSV import with custom cells, unconnected contacts and parallel wires, shared wire colour and deletion, both connector deletion options and undo/redo, naming a free end, three languages, and built-in length validation. Downloading JSON, reopening it and restoring autosave were checked. The native file picker was unavailable in this browser scenario.
- Standalone: Chrome 159 opened `file://` with HTTP(S) blocked. Migration, the catalogue, built-in length validation and JSON download were verified.
- After integrating the interactive SVG layer update, rechecked legacy drawing loading, connector detachment and undo, switching views, selection, the wire menu and schematic wire editing. No JavaScript errors were detected.
