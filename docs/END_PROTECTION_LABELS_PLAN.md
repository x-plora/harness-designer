# Removing connector end callouts

[Italiano](END_PROTECTION_LABELS_PLAN.it.md) · [Русский](END_PROTECTION_LABELS_PLAN.ru.md)

The user approved this plan. Text callouts at connector ends on the formboard duplicate the information in the contact table.

- [x] Remove text callouts and their leader lines near connector symbols. Retain the node name and note reference, graphic symbols, boot outline, and images and captions in the contact table.
- [x] Update rendering and bounds calculation for the formboard and export in `src/render/connector-end-protection.ts` and `src/render/renderer.ts`, excluding the removed callouts.
- [x] Update rendering tests. Check the formboard, contact table and SVG export, run Vitest, type checking, ESLint, web and standalone builds, and update Graphify.

Verification: 1181 Vitest tests, type checking, ESLint, formatting of changed files and both builds passed in an isolated copy with this task’s changes. Graphify was updated. Chrome 159 in an isolated profile confirmed the absence of callouts, retention of boot outlines and tables, full visibility of E35 [2] in SVG for left and right orientations, stable bounds when assigning heat shrink, and light and dark themes. The review finding on name bounds was fixed and rechecked.
