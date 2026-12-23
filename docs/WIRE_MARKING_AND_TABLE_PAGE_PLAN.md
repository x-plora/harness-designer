# Wire marking and one-page pinout tables

[Italiano](WIRE_MARKING_AND_TABLE_PAGE_PLAN.it.md) · [Русский](WIRE_MARKING_AND_TABLE_PAGE_PLAN.ru.md)

Approved by the user. Separate circuit entities are not introduced: a wire is named by its own marking, and equal markings are not a group.

## Current behaviour

- A wire marking can be typed only in a legacy table cell. Tables created by the connector catalogue have no marking column (`cavityHeadings`, `src/core/cavity-table.ts:12-22`).
- The marking field is hidden in the properties form opened by a double click on a schematic wire (`src/ui/wire-editor.ts:393,646`).
- The wire context menu offers colour and connection editing but no rename (`src/ui/schematic.ts:556-580`).
- A table grows downwards without a limit, so printing scales it to the page width and pushes it onto a second page.
- A `Circuit` heading is currently read as the function column (`src/core/doc.ts:722`).

## Expected behaviour

- The wire context menu opens the properties form with the caret in the marking field.
- The marking field is always present in the properties form, including the one opened by a double click on the schematic. Editing it changes only this wire.
- The standard cavity-table order gains `marking` right after `cavity`. Editing the cell changes the wire of that row. `Circuit`, `Circuito`, `цепь` and `номер цепи` are read as the marking; `Circuit Function` and `Funzione circuito` stay the function and are checked first.
- Standardization puts the marking column in place and keeps it; legacy headings are recognized.
- A pinout table is laid out in blocks of the full column set until its height fits one printed page. Rows run down a block and continue in the next one, the head repeats above every block, and a shared cavity span is cut at the block edge and repeated at the start of the next block.
- The screen, SVG, PNG and print use one calculator. Cell double click, cell editing, Find marks, report frames and schematic ports work in any block.

## Assumptions

- The page limit follows the current print: A4, 12 mm margins, orientation by table proportion, allowed height `W × 186/273`.
- Wrapping applies to pinout tables only (`isCavityTable`). Housing and termination catalogues are unchanged.

## Files and order

1. `src/ui/schematic.ts`: menu item and the `label` mode of `WireEditorRequest`.
2. `src/ui/wire-editor.ts`: marking field outside the connection-only form, caret focus in `label` mode.
3. `src/core/wiring.ts`: `labelColumn` recognizes `circuit`, `circuito`, `цепь`, `номер цепи`.
4. `src/core/doc.ts`: the two-word function form is checked before a bare `circuit`, which leaves the function.
5. `src/core/cavity-table.ts`: `marking` in `STANDARD_HEAD`, `columnIndices` and `LABEL_KEYS`.
6. `src/render/tables.ts`, `src/core/schematic.ts`: page blocks, layout, size, hit testing, row bounds, ports.
7. `src/i18n/en.ts`, `it.ts`, `ru.ts`: `table.head.marking`, `menu.wireRename`.
8. Tests: `tests/cavity-table.test.ts`, `tests/table-layout.test.ts`, `tests/connector-end-protection-render.test.ts`, plus page-limit, block, `Circuit` import and marking-standardization cases.
9. Documentation: this plan in three languages and `CHANGELOG*.md` under `Unreleased`.

## Verification

- Marking: the menu item focuses the field; an edit changes only this wire and the cell of its row; imported `Circuit` becomes the marking, `Circuit Function` becomes the function; standardization keeps the column.
- Page: zero, exactly the limit, limit plus one and 50 cavities; one block for a short table; cell hit testing in every block; a shared span cut at the edge; screen and export match; a single printed page.
- Regressions: the affected Vitest suites, `npm run typecheck`, `npm run lint`, Prettier over changed files, the build, `graphify update .`.

## Risks

- A wider table shifts its footprint; the table position is kept and the schematic is recalculated.
- A bare `Circuit` heading stops being the function and becomes the marking. This is checked on the user's saved drawing before the renderer changes.

## Results

Implemented as planned. The marking became a standard column right after the cavity, `Circuit`, `Circuito`, `цепь` and `номер цепи` headings are read as it, and a bare or qualified `circuit` heading no longer takes the function. The schematic wire menu opens the properties with the caret in the marking field, the connection form keeps that field, and an edit changes only its own wire. A pinout table is split into blocks of the full column set until it fits one page, the head repeats above every block, a shared cavity continues in the next block and the table height follows its highest block.

X-Dev review found and closed a lost merged-cell length, a table height taken from the shortest block, a block-count overshoot on narrow tables, a wrong form title and missed heading variants. Verification passed: 1762 Vitest tests, 144 desktop tests, type checking, ESLint, Prettier, the renderer build and Graphify. In Electron a 50-cavity table showed two blocks with a repeated head, a cut shared cavity, cell double click and Find in the far block, and a single printed A4 page.
A follow-up review pass fixed what the first round missed: `Circuito` no longer doubles as the destination, an explicit marking column wins over a bare `Circuit` in any order, rows past the block cap stay inside the frame, and the block projection is built once and merged forward instead of being rebuilt per column and rescanned per row.
