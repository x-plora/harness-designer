# Connector drawings

[Italiano](CONNECTOR_ARTWORK_PLAN.it.md) · [Русский](CONNECTOR_ARTWORK_PLAN.ru.md)

- [x] In `src/render/connector-projections.ts`, replace the simplified outlines of Delphi/Aptiv 15300027 and TE/AMP 282191-1 with the rear and top views from `connectors/`. Use the same renderer for previews, the sheet and the schematic. Keep the proportions and cavity markings from the SVGs.
- [x] Show the drawings in new and previously saved harnesses. Keep the document format, cavity row order and wiring. Embed the artwork in the application and its output.
- [x] Check both types in a new drawing and a saved copy. Run the tests and both builds. Check the standalone application, SVG and PNG exports, and print output.

## Extend the catalogue

- [x] Add six types to `src/core/connector-types.json`: Delphi 12162279, the two DC SM 4P housings, DIN 43650-C 8 mm and both SB202-L variants. Keep `1`, `2` and `PE` as contact names on the diode variant. The SVG views show the diode and polarity. Keep the saved format and store simplified outlines and contact coordinates for older builds.
- [x] Pair the 12 supplied SVGs in `src/render/connector-projections.ts` for the catalogue, sheet, schematic and export. Add captions for the terminal and socket views of DIN and SB202-L in `src/i18n/en.ts` and `src/i18n/it.ts`. Update the three versions of the SVG reference.
- [x] Enable the existing dialog body scrolling in `src/ui/connector-types.ts` when adding a connector. Check that the confirmation button stays visible and all eight catalogue entries are reachable at 320 × 480.
- [x] Update `tests/connector-types.test.ts`. Run the tests and both builds. Check all six types in the browser, including reopening a saved drawing, and check export and offline use.
