# X-Components inventory template

[Italiano](COMPONENT_INVENTORY.it.md) · [Русский](COMPONENT_INVENTORY.ru.md)

This document is the working template for task C2 of the [optimisation plan](PROJECT_OPTIMIZATION_PLAN.md): collecting the missing X-Components positions from real harnesses and selecting a priority set for pilot operation. No inventory has been collected yet; the tables and rules are ready to fill, and no data or results are invented here. For the library format see the [X-Components library guide](COMPONENT_LIBRARY.md); for adding a position after confirmation see the [component addition guide](COMPONENT_ADDITION.md).

## How to collect data

- **Sources.** Real harness specifications and drawings (`.hdraw` working drawings and approved revisions, legacy `.json` drawings), manufacturer datasheets and passports, part numbers and series from labels, orders and batch documents, and documented serial analogues. Count a position once per physical application in the harness; a series analogue counts only with a note on the source.
- **Who fills and checks.** An engineer or technologist who knows the harness enters each row; a second person checks the source, the duplicates and the confirmed status. Record the author and checker of the list next to the table.
- **Confirmation.** A row is `confirmed` only with a datasheet or passport (document designation, page and check date), a measurement (caliper or gauge with the value and method), a legible photo (of the label or part) or a supplier/manufacturer link with the access date. Mark the method in **Source/confirmation** and keep the original document or photo with the list. If only a photo of the label is available, use `photo needed`; if data is incomplete or contradictory, use `to verify`.
- **What not to include.** Do not include positions already in X-Components with an existing `id` and matching characteristics; check [`libs/x-components/library.json`](../libs/x-components/library.json) and update or correct the existing entry instead. Do not include duplicate rows of one part, non-standard one-off or custom positions without confirmation, non-electrical items, or guessed part numbers, manufacturers and properties. Leave unknown fields empty and set the status instead of inventing values.

Before adding rows, agree the list of real harnesses/drawings used for counting and record its source and date.

## Table template

Columns: **Priority** (`1` = blocks current scenarios or is used in the pilot harnesses; `2` = needed for upcoming harnesses; `3` = rare or optional), **Type** (schema `type`: `connector`, `equipment`, `fuse`, `terminal`, `boot` for a protective cover, `heat-shrink`, `insulator`, `conduit`, `tape`, `fitting`, `wire`, `accessory`; `cover` is not a schema type), **Position/series/part number**, **Manufacturer**, **Where used** (harness / junction or node / revision), **Frequency** (number of applications), **Source/confirmation**, **Status** (`confirmed` / `to verify` / `photo needed`), **Notes**. The rows below are placeholders marked **example — delete**.

| Priority | Type        | Position/series/part number | Manufacturer     | Where used                          | Frequency | Source/confirmation            | Status       | Notes            |
| -------- | ----------- | --------------------------- | ---------------- | ----------------------------------- | --------- | ------------------------------ | ------------ | ---------------- |
| 1        | `connector` | `<series / part number>`    | `<manufacturer>` | `<harness> / <junction> / Rev <id>` | `<count>` | `<datasheet and page>, <date>` | confirmed    | example — delete |
| 2        | `terminal`  | `<series / part number>`    | `<manufacturer>` | `<harness> / <junction> / Rev <id>` | `<count>` | `<photo of label>, <date>`     | photo needed | example — delete |
| 3        | `equipment` | `<series / part number>`    | `<manufacturer>` | `<harness> / <junction> / Rev <id>` | `<count>` | `<supplier link>, <date>`      | to verify    | example — delete |

## Top-20 and top-50 rule

- Only rows with status `confirmed` enter the priority lists; `to verify` and `photo needed` stay in the backlog and are recalculated after confirmation.
- Rank confirmed positions by frequency, that is, the total number of applications across the agreed set of real harnesses. Break ties by the number of distinct harnesses where the position is used, then by priority `1` before `2`, then by type coverage so the set does not miss an entire category used in the harnesses.
- **Top-20:** the 20 highest-ranked confirmed positions. **Top-50:** Top-20 plus the next confirmed positions by the same ranking. If fewer than 50 confirmed positions exist, fill the list with the remaining confirmed positions in rank order and do not add unconfirmed rows.
- Record the ranking in a summary table with the agreed harness set, the date and the compiled by/checked by fields.

| Rank | Position/series/part number | Frequency | Harness count | Priority | Status |
| ---- | --------------------------- | --------- | ------------- | -------- | ------ |
|      |                             |           |               |          |        |

## Next step

For every confirmed position in the Top-20 and Top-50, create a separate task according to the [component addition guide](COMPONENT_ADDITION.md): fill the component passport, choose the type, category folder and unique `id`, add JSON and SVG files, run `library:build` and `library:verify`, check the component in the editor and update the library version and records for a release. Before creating the task, check existing components and variants in the library; update the row notes with the task or change reference and keep the original source with the task. Do not add positions to the library directly from this template.

## Status of this template

The inventory table and ranking table are empty by design and wait to be filled from real harnesses and confirmed sources. Update this document only with actual collected data; until then it remains a template.
