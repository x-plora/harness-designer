# Uniform connector projection layout

[Italiano](CONNECTOR_PROJECTION_LAYOUT_PLAN.it.md) · [Русский](CONNECTOR_PROJECTION_LAYOUT_PLAN.ru.md)

A connector with `topSide` currently has special enlarged panels in a vertical column. The user approved the common per-image limit and a horizontal row for all projections. Each panel is 114 × 108 drawing units with a 98 × 92 SVG viewport. Two panels occupy 256 × 145 units; three occupy 382 × 145 units.

- [x] In `src/core/schematic.ts` and `src/render/connector-projections.ts`, calculate the row footprint and pane positions from the same dimensions, with two or three views according to the connector definition.
- [x] Preserve the view order and captions, SVG aspect ratio, existing contact data and shared usage in the catalogue, formboard tables and schematic. Let existing table and schematic geometry use the resulting footprint, including end-protection layouts.
- [x] Update the affected projection and table geometry tests. Verify both two- and three-view connectors, pointer hit tests, schematic port positions and rendered views. Run applicable tests and builds, and update the code graph.

## Results

Verified the two-view Delphi 12162279 and three-view Aptiv 33504115 in the web and standalone catalogue, formboard and schematic. The rendered panel positions are x=8, 134 and 260, y=0, with 114 × 108 panels and 98 × 92 SVG viewports. A custom normalized outline also fits the same viewport, with a centered 92 × 92 drawing. Cell hit tests, schematic port positions and end-protection layouts passed. All 1122 editor tests, including the added custom-outline test, and all 37 desktop tests with a canonical `TMPDIR` passed. Web, standalone and macOS arm64 builds, type checking, ESLint, formatting of changed files and code graph update passed.

During [local branch reintegration](LOCAL_BRANCH_REINTEGRATION_PLAN.md), the approved 114 × 108 panels and horizontal layout were retained; the catalogue preview reserves space for three views and centers two views within it.

## Adaptive termination card layout, 2026-12-22

Approved by the user. The header of a wide table, such as E34 with a TE/AMP 282191-1 housing, currently stacks the boot and terminal cards despite sufficient space beside the connector views.

- [x] Measure termination cards by their content in `src/render/connector-end-protection.ts`. Arrange them left to right beside the connector views using the available table width. Wrap the remaining cards into subsequent rows, retain the connector projection block, and preserve the existing minimum table width requirement. Keep artwork dimensions, text size, grouping and quantities.
- [x] Use the resulting positions and height for the common geometry in `src/render/tables.ts`, including drawing, table size, row bounds, and cell hit testing. Centre the header within the table width.
- [x] Update `tests/connector-end-protection-render.test.ts` and `tests/table-layout.test.ts`. Verify narrow, wide and wrapped arrangements, artwork and bounds, shared row geometry, and rendering/export in an isolated editor. Run X-Dev review, automated checks and Graphify update.

Results. X-Dev review, 1502 Vitest tests, 129 desktop tests, TypeScript, ESLint, Prettier for changed files, renderer build and `git diff --check` passed. Graphify was updated. In an isolated Electron 45.8.1 macOS arm64 copy of the user's drawing, E34 retained a width of 954.754 drawing units while its height decreased from 322 to 230. The boot and terminal cards share the same row, and connector views remain 114 × 108. Artwork frames remain 112 × 70 and the inner SVGs 104 × 62. Quantities, contact labels and column widths were preserved. The three body rows moved up by 92 units. The exported SVG matched the display and the drawing's checksum remained unchanged. Native file selection for the test was supplied by a test handler. The macOS package was built, its local ad-hoc signature verified, and the previous package backed up before launching the updated application.
