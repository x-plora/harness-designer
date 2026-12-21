# Connector assembly map table

[Italiano](ASSEMBLY_CARD_COLUMNS_PLAN.it.md) · [Русский](ASSEMBLY_CARD_COLUMNS_PLAN.ru.md)

The approved change simplifies the connector assembly map, fills the housing field and adds coloured conductor markings.

- [x] Remove four columns from the assembly map: cavity state, contact ID, wire ID and destination. Preserve the corresponding model values and existing checks.
- [x] Show the saved housing name and its part number when available in the housing column. If the name already contains the part number, display it once. Continue reporting missing procurement details.
- [x] In the colour column, show a colour sample above the textual code, separated by a line break. Preserve all constituent bands in their order for multicolour wires. Reuse the existing colour recognition rules. Leave an unknown code as text.
- [x] Use the same base columns and colour information in the editor and exported assembly map. PDF and Excel show the colour sample above the text. CSV retains the textual colour code and the existing additional shared terminal column for grouping. Other reports retain their columns. Approval and saved revision integrity are preserved.
- [x] Verify a real DC SM housing with no part number, a housing with a part number, single-colour and composite colour codes, several wires sharing a contact, preview and actual PDF, Excel and CSV exports.
- [x] Under the additional approved requirement, remove the white rectangular background beneath equipment body SVGs on the formboard, schematic and assembly map. Preserve the original SVGs and colours.

Affected areas: `src/core/production-assembly.ts`, the production data contract, `src/ui/production.ts`, report styling, `shared/production-export.mjs` and focused tests.

## Verification

All 1562 Vitest tests, type checking, lint, formatting of changed files, renderer and native builds and the graph update passed. Electron on macOS verified the 14 base assembly map columns, shared contacts, the DC SM housing with no part number, Delphi 15300027 without a duplicate number, single- and dual-colour samples above the code, unknown colour as text, and the absence of the white rectangular background beneath the equipment SVG. The other reports retained their columns. Actual PDF output was visually checked, and the exported XLSX and CSV files were inspected as XML and text. The XLSX contains coloured rich text runs, line breaks and cell formatting. The Excel application and physical printing were not separately verified. Review findings are closed.

Desktop tests: 130 of 131 passed. The failure `missing restored sources retain their capability and protection without being recreated` reproduces at the starting commit `60297b9`. The full formatting check reports three pre-existing warnings outside the changed files.
