# Wire editor layout and resizing

[Italiano](WIRE_EDITOR_LAYOUT_PLAN.it.md) · [Русский](WIRE_EDITOR_LAYOUT_PLAN.ru.md)

## Approved changes

- [x] Align the search and filter controls within each row, including when labels wrap. Keep the existing responsive layout.
- [x] Show the existing colour swatch alongside the text in the wire table, including two-colour wires. Reuse the common colour recognition and swatch renderer.
- [x] Shorten the wire label heading in the three interface dictionaries.
- [x] Make the wire panel resizable in width and height from its bottom-right corner. Keep its size during the current session, bound it to the viewport, and retain dragging, table scrolling, keyboard focus and the existing model operations.

## Implementation and verification

- Update `src/ui/wire-editor.ts`, `src/ui/panel.ts`, the UI styles and the affected keys in `src/i18n/{en,it,ru}.ts`. Enable resizing explicitly for the wire panel.
- [x] Run TypeScript, lint, formatting and the relevant regression tests. Verify the panel in the three languages, both themes, and small and large windows, including resizing, closing and reopening, and one-colour and two-colour wire rows.
- [x] Build and verify the desktop package and create a local commit.
