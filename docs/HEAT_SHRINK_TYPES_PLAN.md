# Heat-shrink tubing types plan

[Italiano](HEAT_SHRINK_TYPES_PLAN.it.md) · [Русский](HEAT_SHRINK_TYPES_PLAN.ru.md)

The user approved adding adhesive-lined and unlined heat-shrink tubing using the supplied SVGs in `libs/x-components/protections/`.

- [x] Create two library entries with full and short names in three languages and link the SVGs. Retain the generic entry for older assignments with an unspecified type.
- [x] As additionally requested, link the supplied generic `terminals/NSHVI.svg` to both existing ferrule descriptions and show the single image in the preview and formboard table.
- [x] Extend the assignment model (`src/core/types.ts`, `connector-end-protection.ts`, `document-components.ts`) with the selected type ID. Preserve the existing choice of a whole terminal or individual wires, read old drawings and save descriptions in `components`.
- [x] Add type selection and an SVG preview to `src/ui/connector-end-protection.ts`. Display the short name and supplied SVG of the selected tubing on the formboard (`src/render/connector-end-protection.ts`).
- [x] Distinguish the types in the specification and CSV (`src/core/protection-specification.ts`, `src/io/protection-specification.ts`), keeping the quantity calculation by application scope and older unspecified assignments.
- [x] Update translations, library documentation and regression tests for compatibility, selection, saving and quantity calculation. Verify Vitest, the build and the interface, and update graphify.
