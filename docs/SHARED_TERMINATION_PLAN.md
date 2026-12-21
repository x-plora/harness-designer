# Shared wire terminations

[Italiano](SHARED_TERMINATION_PLAN.it.md) · [Русский](SHARED_TERMINATION_PLAN.ru.md)

## Agreed outcome

- [x] Keep the wire list visible in the termination editor. Selecting a wire opens its termination and checks every member of its group. Selecting another wire opens the corresponding group. When assignments differ, merging uses the active wire's termination after confirmation. Unchecking a group member requires confirmation, separates only that wire and copies the terminal and heat shrink to it. Cancelling preserves the group.
- [x] Allow explicit grouping of wire ends at ring terminals E28 and E32 while retaining Wxx markings. At housed connectors (C2), wires sharing a pin number automatically constitute one physical contact. Individual physical wires remain independent. A housing cavity takes one terminal, so moving a wire between pins uses the existing connection-editing operation.
- [x] Show each wire on its own row in the formboard and schematic tables. Display group members in adjacent rows, retaining housing pin order and vacant pins. Merge the termination cell for a shared terminal and also merge the contact cell for a shared housing pin. Preserve source row identity, wire selection/editing, output and export.
- [x] Save physical groups and common assignments in the document using stable identifiers. Opening old documents must preserve independent assignments with the same part number. Count one physical terminal and one terminal-level heat shrink per group, retaining individual-wire heat shrink mode. A total cross-section outside the terminal range produces a warning and allows grouping, assignment and saving. Production reports reflect the groups and total cross-section warning while retaining existing crimp process approval requirements.
- [x] Keep descriptions and interface strings aligned in English, Italian and Russian. Verify E28 (W01 + W21, W07 separately), E32 (W27 + W28), C2 (two wires on each of 1C and 8C), cancellation, partial separation, conflicting assignments, quantity updates, saving, opening old JSON, Undo/Redo, schematic, export and row navigation. Run focused Vitest checks, full project checks, Electron and Graphify.
- [x] As additionally agreed, assigning a housing to a shared ring terminal requires manually separating its wires first. A remaining single group member can be mapped to a pin through the usual operation. Until the condition is met, the document retains its connections and assignments.

## Addition: production documentation

- [x] Keep one row per wire in crimping and assembly reports. Describe merged cells for all common parameters (contact, terminal, crimp process, seal and other shared data) by physical terminal or shared pin identity. Individual wire data, including stripping length, stays in separate cells.
- [x] Add optional group metadata in `src/core/production-types.ts`, generate it in `production-crimp.ts` and `production-assembly.ts`. Use one merged-cell projection in the preview in `src/ui/production.ts`, accounting for search, and in the PDF HTML in `shared/production-export.mjs`.
- [x] Validate the metadata in the same native exporter and write actual OOXML `mergeCells` in XLSX. Add a “Shared terminal” column to CSV with the group's designation on each member row, such as `E28 · W01 + W21` or `C2 · 1C`. The cell is empty for a single wire. Localize the heading in all languages.
- [x] Verify preview and filtering, PDF HTML, actual XLSX and CSV contents, E28, E32, C2, vacant pins, separate groups with matching part numbers and old reports without group metadata. Run production export regressions and full checks.

## Files and sequence

1. Model and projections in `src/core/types.ts`, `connector-end-protection.ts`, `catalog.ts`, associated document operations and validation. Agree on the contract with other implementers before dependent changes.
2. Physical quantities, production process, electrical continuity and BOM in `src/core/protection-specification.ts` and relevant `production-*.ts` files.
3. Visible list and selection operations in `src/ui/connector-end-protection.ts`, styles and localization. Shared row/cell projection in `src/render/connector-end-protection.ts`, `tables.ts`, `src/core/schematic.ts`, `src/render/schematic.ts` and associated selection/editing entry points.
4. Regression tests, review, fixes, repeated checks, graph update and local commit.

## Verification result

- On an isolated copy of the final changes over `f47f900a`, 1395 Vitest tests and 114 desktop tests passed, as did type checking, ESLint, the renderer build, X-Components v3 build and verification (343 components) and formatting of all task files. One library test also fails on clean `f47f900a` (it expects nine component types; the addition of wires brings the count to ten). Two desktop tests were skipped due to Windows restrictions. The full formatting check reported three existing warnings in untouched files.
- Isolated Chromium covered E28, E32, C2, separation of empty contacts, manual housing assignment, Undo/Redo, schematic, autosave restoration, and production table preview and search. The complete editor UI was checked in Chromium due to an ACL restriction on ordinary Electron startup. Actual PDF printing ran in Electron 45.8.1 with a separate profile.
- Test CSV, XLSX and PDF files were inspected. The test harness crimp report has 48 merged cells and the assembly report has 26. The code graph was updated. The full installable package was not built.
