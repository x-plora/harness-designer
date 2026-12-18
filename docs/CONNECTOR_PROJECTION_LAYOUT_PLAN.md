# Connector projection layout normalization plan

[Italiano](CONNECTOR_PROJECTION_LAYOUT_PLAN.it.md) · [Русский](CONNECTOR_PROJECTION_LAYOUT_PLAN.ru.md)

The user approved a common 180 × 140 view panel for all connectors. Currently the standard connectors have two small horizontal views and Aptiv has three large vertical views, causing the catalogue dialog, formboard tables and schematic boxes to differ in size.

- [x] In `src/core/schematic.ts`, define common sizes, padding and the horizontal footprint of two or three views at equal height.
- [x] In `src/render/connector-projections.ts`, apply the same panel geometry to every view, preserving SVG proportions, view captions and the short connector name. Use the same footprint calculation for formboard tables and schematic boxes.
- [x] In `src/ui/connector-types.ts` and `src/styles/webawesome.css`, reserve a constant preview area for all connector types, center two or three views and widen the catalogue to accommodate three panels. Keep the catalogue height constant when switching the selected connector and adapt its width to the screen.
- [x] Check table and schematic geometry, contact cells, protection placement, catalogue type switching and rendering on both views. Update regression tests, verify Vitest, the build and browser behavior, and update graphify.
