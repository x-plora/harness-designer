# Next Harness Designer improvements

[Italiano](HARNESS_DESIGNER_NEXT_TASKS_PLAN.it.md) · [Русский](HARNESS_DESIGNER_NEXT_TASKS_PLAN.ru.md)

Approved on 18 December 2026. Implementation began at the user's request on 18 December 2026.

For steps 2 and 3, keep automatic bends in automatic mode, even if an automatic corner disappears at a small scale.

## Implementation order

1. [x] **Edit wires in the electrical schematic.** Add Change wire section and Edit connection to a wire's context menu. Double-clicking a wire opens the From and To connection fields. Reuse the wire editor, contact validation and table updates through `updatePhysicalWire` (`src/ui/schematic.ts`, `src/ui/wire-editor.ts`, `src/core/wire-edit.ts`). Preserve the wire label, colour and other characteristics when reassigning contacts.
2. [ ] **Normalize lengths on the formboard.** Add a Normalize lengths context menu command. Automatically derive a common geometric scale from the ratio of the reference segment's drawn length to its specified physical length. Use the eligible segment with the shortest specified physical length (`len`) as the reference and preserve its geometry. Use actual polylines, including bends, and the existing length unit parser. Preserve directions and bend shapes, geometry of segments without readable lengths and `len` values. Preserve the geometry of incompatible loops and report them. Move linked tables with their connectors while retaining table, symbol and text sizes. Keep other tables in their positions. Verify single-step undo.
3. [ ] **Scale the formboard.** Add a dialog for a positive scaling factor, for example `0.5`, `1.5` or `2`. Scale the coordinates of route nodes and bends and translate linked tables by their connectors' displacement while keeping their sizes. Leave other tables in place. Preserve physical lengths, labels, connections and positions of markers along segments. Reuse the geometric logic from step 2, the existing menus and Store transactions. Verify single-step undo.
4. [ ] **Aptiv 33504115 BLACK connector.** Add a type with 24 contacts, rows A, B and C, positions 1–8. Use the supplied `connectors/Aptiv_33504115_BLACK_front.svg`, `connectors/Aptiv_33504115_BLACK_rear.svg` and `connectors/Aptiv_33504115_BLACK_top.svg`. Display all three projections in the catalogue, formboard table and electrical schematic. Adapt the layout for readable contact markings. Extend the model with an optional third projection while retaining support for existing types (`src/core/connector-types.json`, `src/core/connector-types.ts`, `src/core/types.ts`, `src/core/schematic.ts`, `src/render/connector-projections.ts`, `src/render/tables.ts`, `src/render/schematic.ts`, `src/ui/connector-types.ts`). Retain the source SVG's qualification that the drawing is a schematic reconstruction and orientation requires checking against the actual housing.
5. [ ] **End protection in contact tables.** At the top of the table beside the connector projections, show the selected protective boot, terminals and insulators with available SVG artwork and part numbers. Identify the contacts for contact-specific protection. Show the heat-shrink assignment. Reuse the current catalogues and `activeConnectorEndProtection`, calculate the header block dimensions automatically, and support SVG, PNG and print output (`src/render/connector-end-protection.ts`, `src/render/tables.ts`, `src/render/renderer.ts`).

## Acceptance for each step

- Exercise the affected workflows on a copy of the reference harness from `C:\GIT\bt-wire-harness`, including data integrity, undo/redo, the UI and applicable export formats.
- Run regression tests, type checking, ESLint, formatting checks for changed files, and the web, standalone and Electron builds.
- Update the relevant EN, IT and RU documentation and dictionaries where necessary. Create a separate local commit after verification of each step.
