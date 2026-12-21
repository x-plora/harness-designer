# Contact table sorting

[Italiano](CONTACT_TABLE_SORT_PLAN.it.md) · [Русский](CONTACT_TABLE_SORT_PLAN.ru.md)

The approved change sorts displayed contacts in natural numerical and alphabetical order (1, 2, …, 10; A, B, C; A1, A2, A10, B1). The current physical termination grouping follows the order of the first row occurrences, so a table may display 1, 3, 2, 4 after wire assignment.

- [x] Sort physical contact groups and contacts within groups in the existing table projection. Keep shared terminations together, retain the original order of several wires on one contact and preserve source row identities.
- [x] Apply the projection to all contact tables, including tables without shared terminations and tables containing vacant cavities. Use the same order for display, cell selection and editing, search and export.
- [x] Verify numeric, alphabetical and mixed designations, multiple wires at one contact, empty positions, editing, preservation of electrical assignments and export.

Implementation files: `src/core/termination-table.ts`, `src/render/connector-end-protection.ts`, any necessary consumers of the table projection and focused tests.

## Verification

All 1544 Vitest tests, type checking, lint, formatting of changed files, renderer and native builds and the graph update passed. Electron on macOS verified the C4 table from the user scenario: source rows 1, 3, 2, 4, 1, 2 display in the order 1, 1, 2, 2, 3, 4. Editing a displayed row changed the correct source row. Undo and reopening preserved the original assignments. The lettered table displays A, A1, A2, A10, B. Actual SVG and PDF exports were checked. Independent review found no issues.

Desktop tests: 128 of 129 passed. The failure `missing restored sources retain their capability and protection without being recreated` reproduces at the starting commit `5911113`. The full formatting check reports three pre-existing warnings in files outside the task scope.
