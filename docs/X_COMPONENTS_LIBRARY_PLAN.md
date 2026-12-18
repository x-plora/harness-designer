# X-Components library migration plan

[Italiano](X_COMPONENTS_LIBRARY_PLAN.it.md) · [Русский](X_COMPONENTS_LIBRARY_PLAN.ru.md)

The user approved this plan. Connector, terminal and protection definitions are spread across the application modules. The user has moved the SVGs to `libs/x-components`. The library will supply the component data for selection, rendering and specifications.

- [x] Organize the SVGs in `connectors/`, `terminals/`, `conduits/`, `tapes/`, `fittings/`, `protections/` and `fuses/` under `libs/x-components`. Link the tape SVG supplied by the user.
- [x] Create `library.json`, `component.schema.json` and one JSON definition per component, covering the existing catalogue and initial nomenclature. Supply names and short names in all three languages, part numbers, units, confirmed properties and SVG references.
- [x] Move connector geometry while preserving identifiers and original contact coordinates. Retain the ability to open existing drawings and custom components.
- [x] As additionally approved, write old and new drawings with a single `components` section of used component definitions on Save, Save As and disk autosave. Convert legacy `connectorTypes` snapshots while preserving geometry, identifiers and user data. Preserve part references, wiring and assignments. Read both old and new files.
- [x] Create `src/core/component-library.ts` and use this source in `connector-types.ts`, `connector-end-protection.ts`, `protection.ts`, `junction-fittings.ts` and related specification procedures.
- [x] Load SVGs from the library in `src/render/`. In `src/ui/`, display the full name and right-aligned part number on the same row. Use short names on drawings and part numbers in specifications.
- [x] Document the format and update references in English, Italian and Russian.
- [x] Check JSON and SVG completeness, component selection and assignment, opening existing drawings, Vitest, the standard and standalone builds. Update graphify.
