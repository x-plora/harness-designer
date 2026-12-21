# Removing redundant shared-contact rows

[Italiano](SHARED_CONTACT_ROW_CLEANUP_PLAN.it.md) · [Русский](SHARED_CONTACT_ROW_CLEANUP_PLAN.ru.md)

## Agreed outcome

- [x] When disconnecting or moving a wire, remove a redundant empty row at a shared contact immediately, within the same action. Retain one row for an unoccupied pin.
- [x] When connecting to an occupied contact, reuse an existing free row when its data and the other wires remain safe. Add a row when necessary.
- [x] When opening an editable drawing, remove accumulated empty duplicate contact rows and preserve user data. Open approved revisions with their checksums using the existing read-only mode.
- [x] When removing rows, update source-row references of all other wires. Preserve connections, wire markings, cross-sections, colours, termination assignments, notes and other populated data. The formboard and schematic update together with the model.
- [x] Verify on a drawing copy repeated moves of a second wire between pins, disconnection and reconnection, vacant contacts, opening a document containing redundant rows, saving, Undo/Redo, and the formboard and schematic. Run targeted and applicable full project checks, update the graph and create a local commit.

## Files

`src/core/rewire.ts`, `wire-edit.ts`, `cavity-table.ts`, `store.ts`, `doc.ts` (load cleanup order), `catalog.ts` (recognizing assignment projections and preserving historical values), `tests/rewire.test.ts` and `tests/schematic.test.ts`.

## Verification result

- An isolated copy of `076fc3ff` with the fix passed 1426 Vitest tests, 114 desktop tests (two skipped due to Windows restrictions), type checking, ESLint, the renderer build, X-Components v3 library build and verification (343 components) and formatting of all task files. The full formatting check retains three pre-existing warnings in untouched files.
- Ten actual wire-end drags in C2 were performed in Chromium, including the split formboard and schematic view. Row counts at the shared contact change from two to one and back. The five wire IDs and properties are retained, source-row references are correct, and Undo/Redo and reopening work.
- Opening the affected test copy reduces nine C2 rows to six. Cases with a populated note or differing historical termination retain seven rows, the respective values and connections. Reopening is stable, including when a historical row is the only one at a vacant pin.
- The code graph was updated. Ordinary startup of isolated Electron did not succeed; the UI was verified with trusted input events in isolated Chromium.
