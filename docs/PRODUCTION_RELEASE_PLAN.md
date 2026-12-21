# Harness production documents and revisions

[Italiano](PRODUCTION_RELEASE_PLAN.it.md) · [Русский](PRODUCTION_RELEASE_PLAN.ru.md)

The user approved this plan. Initial `main` is `afec198`; the working tree is clean. Store each revision as a separate complete JSON file in the selected project folder. Product variants are deferred.

## Approved stages

- [x] Extend the production settings model and `.hdlib` catalogues for wire material assignments and additional parts. Preserve exact assignment snapshots, legacy JSON and the physical wire model.
- [x] BOM: account for physical wires by approved cut length, housings, terminals by physical contact, protection, fittings, assembly materials and explicitly added parts. Show consumption and purchasing quantity with order multiples, part number, manufacturer, unit and completeness status.
- [x] Crimp schedule: group by physical contact and show each wire end as a separate row. Enter stripping, tool, die, crimp height/width, permissible wire count and technical source from confirmed data. Approval applies to the exact contact, terminal, wires and parameter combination; edits require rechecking.
- [x] Marking: two labels per physical wire. Configurable label contents, paper and label dimensions, margins and gaps, preview, SVG/PDF in physical units.
- [x] Continuity map: actual electrical nets from contacts, physical wires, splices and mated connectors. Expected connections, isolation checks between independent nets, result and notes fields; identify parallel wires indistinguishable by a common continuity check.
- [x] Connector assembly map: designation, part number, projections and orientation, cavity and pin numbers, all wires, terminals, seals and vacant cavities/plugs, secondary locks, boots and confirmed assembly sequence. A separate map for each housing with saved geometry.
- [x] A unified Production section, technological editing through Store, report previews, PDF, Excel (.xlsx), CSV and label SVG exports. Reports and exports share the same data representation, including draft status and reasons for incompleteness.
- [x] Revisions: a full JSON snapshot in `revisions/Rev-<number>/harness.json` and production files beside it. Stable project ID, link to previous revision, author, date and checksum. Approved files are read-only, with creation of a new working revision, stable-ID comparison and comparison export. Publish the entire release atomically after checking required data and without overwriting approved revisions. Retain the error status and previous files on failure.
- [x] Draft reports are available with incomplete information. Approval requires confirmed cut lengths, assigned materials/part numbers, required protection rates and technological data, crimp and assembly confirmations, correct connections and marking settings. Never fill in missing manufacturer parameters with guesses.
- [x] Documentation and dictionaries in EN, IT and RU. X-Dev review, targeted and full regression tests, type checking, lint, formatting, library verification, both desktop packages and a production workflow with a copy of the real harness and a complete test fixture. Verify legacy JSON, Undo/Redo, saving, reproducibility, revision overwrite prevention, publication errors, real exported formats and label size. Update Graphify and create a local commit.

## Areas affected

`src/core/production-*`, the model in `types.ts`, `doc.ts`, `store.ts`, component snapshots, `.hdlib` and shared validators; `src/ui/production-*`, `src/ui/revisions.ts`, commands, menus, styles, dictionaries; `src/io/production-*`, `vite.production.config.ts`, Electron file/print bridge, structured export and publication modules, tests. Reuse the current CSV, ZIP, printing and file mechanisms.

## Verification results

- PASS — 1,360 Vitest tests, 110 Electron tests (two platform-specific tests skipped on Windows), TypeScript, ESLint, formatting of all changed files, and `git diff --check`.
- PASS — Renderer and trusted production module builds, X-Components v2 library with 52 components, Windows x64 package and verified macOS arm64 ZIP. Native macOS launch was unavailable on the Windows host.
- PASS — The isolated Windows application produced all five reports from the complete synthetic harness and approved A (22 files) and B (25 files). SHA-256 checks, read-only opening, new draft, Undo/Redo, save/reload and comparison export worked. Duplicate revisions, tampered snapshots and attempts to overwrite approved files were rejected. The legacy harness with 30 physical wires supported editing, Undo/Redo, save/reload and draft exports while blocking publication. The local renderer and component library loaded with Chromium network emulation offline.
- PASS — Real CSV, PDF, SVG and XLSX files, including 12 workbooks opened with openpyxl. Draft label sheets display a localized draft mark. SVG dimensions match the configured millimetres. PDF page dimensions are subject to Chromium point rounding (100 × 70 mm measured as 99.82 × 69.85 mm).
- PASS — All confirmed X-Dev review and acceptance findings were resolved and rechecked. The Graphify code graph was updated.
- Publication failures were tested with injected I/O errors. Physical printing and a real disk fault during publication were not exercised.
- The repository-wide Prettier check still reports the unchanged files `.codex/CREW.md`, `.vscode/settings.json` and `docs/SVG_Prompt.md`.
