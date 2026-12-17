# Connector drawings

[Italiano](CONNECTOR_ARTWORK_PLAN.it.md) · [Русский](CONNECTOR_ARTWORK_PLAN.ru.md)

- [x] In `src/render/connector-projections.ts`, replace the simplified outlines of Delphi/Aptiv 15300027 and TE/AMP 282191-1 with the rear and top views from `connectors/`. Use the same renderer for previews, the sheet and the schematic. Keep the proportions and cavity markings from the SVGs.
- [x] Show the drawings in new and previously saved harnesses. Keep the document format, cavity row order and wiring. Embed the artwork in the application and its output.
- [x] Check both types in a new drawing and a saved copy. Run the tests and both builds. Check the standalone application, SVG and PNG exports, and print output.
