# Uniform connector projection layout

[Italiano](CONNECTOR_PROJECTION_LAYOUT_PLAN.it.md) · [Русский](CONNECTOR_PROJECTION_LAYOUT_PLAN.ru.md)

A connector with `topSide` currently has special enlarged panels in a vertical column. The user approved the common per-image limit and a horizontal row for all projections. Each panel is 114 × 108 drawing units with a 98 × 92 SVG viewport. Two panels occupy 256 × 145 units; three occupy 382 × 145 units.

- [x] In `src/core/schematic.ts` and `src/render/connector-projections.ts`, calculate the row footprint and pane positions from the same dimensions, with two or three views according to the connector definition.
- [x] Preserve the view order and captions, SVG aspect ratio, existing contact data and shared usage in the catalogue, formboard tables and schematic. Let existing table and schematic geometry use the resulting footprint, including end-protection layouts.
- [x] Update the affected projection and table geometry tests. Verify both two- and three-view connectors, pointer hit tests, schematic port positions and rendered views. Run applicable tests and builds, and update the code graph.

## Results

Verified the two-view Delphi 12162279 and three-view Aptiv 33504115 in the web and standalone catalogue, formboard and schematic. The rendered panel positions are x=8, 134 and 260, y=0, with 114 × 108 panels and 98 × 92 SVG viewports. A custom normalized outline also fits the same viewport, with a centered 92 × 92 drawing. Cell hit tests, schematic port positions and end-protection layouts passed. All 1122 editor tests, including the added custom-outline test, and all 37 desktop tests with a canonical `TMPDIR` passed. Web, standalone and macOS arm64 builds, type checking, ESLint, formatting of changed files and code graph update passed.

During [local branch reintegration](LOCAL_BRANCH_REINTEGRATION_PLAN.md), the approved 114 × 108 panels and horizontal layout were retained; the catalogue preview reserves space for three views and centers two views within it.
