# Shared contact label alignment on the schematic

[Italiano](SCHEMATIC_CONTACT_LABEL_ALIGNMENT_PLAN.it.md) · [Русский](SCHEMATIC_CONTACT_LABEL_ALIGNMENT_PLAN.ru.md)

- [x] Align the labels of shared and single contacts against the same left edge within the connector block on the schematic. Keep a shared cell's label vertically centred. Allow for connection handles so the text stays inside the cell and does not overlap the controls.
- [x] Check C2 with shared pins 1C and 8C and unused single pins, as well as W13/W14 in a wire-labelled table. Verify text coordinates, cell dividers and connection handle positions. Check actual SVG and relevant automated tests, update the graph and create a local commit.

Files: `src/render/schematic.ts` and the schematic rendering regression test.

Verification was completed on an isolated copy of `e9da8c1`. Four C2 and W13/W14 configurations were checked in Chromium, including external and internal left handles. Label horizontal coordinates match within each block, shared labels are vertically centred, and wires and handles are present. 1457 Vitest tests, 124 desktop tests (two skipped on Windows), TypeScript, ESLint, the renderer build, the build and verification of the 343-component library, and Prettier for all task files passed. The full Prettier check reported only three pre-existing warnings. The graph was updated.
