# Heat-shrink tubing types plan

[Italiano](HEAT_SHRINK_TYPES_PLAN.it.md) · [Русский](HEAT_SHRINK_TYPES_PLAN.ru.md)

The user approved adding adhesive-lined and unlined heat-shrink tubing using the supplied SVGs in `libs/x-components/protections/`.

- [x] Create two library entries with full and short names in three languages and link the SVGs. Retain the generic entry for older assignments with an unspecified type.
- [x] As additionally requested, link the supplied generic `terminals/NSHVI.svg` to both existing ferrule descriptions and show the single image in the preview and formboard table.
- [x] Extend the assignment model (`src/core/types.ts`, `connector-end-protection.ts`, `document-components.ts`) with the selected type ID. Preserve the existing choice of a whole terminal or individual wires, read old drawings and save descriptions in `components`.
- [x] Add type selection and an SVG preview to `src/ui/connector-end-protection.ts`. Display the short name and supplied SVG of the selected tubing on the formboard (`src/render/connector-end-protection.ts`).
- [x] Distinguish the types in the specification and CSV (`src/core/protection-specification.ts`, `src/io/protection-specification.ts`), keeping the quantity calculation by application scope and older unspecified assignments.
- [x] Update translations, library documentation and regression tests for compatibility, selection, saving and quantity calculation. Verify Vitest, the build and the interface, and update graphify.

## Rendering correction, 2026-12-19

- [x] When opening a saved drawing whose heat-shrink description references an SVG without carrying the image itself, restore the referenced view from an available library by component type, role and exact file name when the SVG content is unambiguous. Save the recovered SVG in the component snapshot (`src/core/document-components.ts`).
- [x] Group identical heat-shrink assignments in the formboard table by component identifier and equivalent application scope, including the wire count for wire-level assignments. Show the description, contact list and one SVG per group (`src/render/connector-end-protection.ts`).
- [x] Check the drawing with W05 and W07 on a test copy, including rendering, saving, reopening and export. Add regression checks for grouping and SVG recovery, run the editor checks and update Graphify.

Results. All 1,239 Vitest tests, TypeScript, ESLint, Prettier, review and Windows/macOS packaging passed. In an isolated drawing copy, E12 shows W05 and W07 together with one SVG. The heat-shrink SVG for E29 W20 was also recovered. Saving the copy, reopening without the library, and exporting SVG and PDF were checked in Electron on macOS. The increased E29 table height overlaps the manually positioned symbol; the drawing coordinates are preserved. D5 has a manual designation without a part number or SVG, and the user will select a specific catalogue terminal manually. Graphify was updated.
