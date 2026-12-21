# Electrical equipment sharing a connector

[Italiano](EQUIPMENT_SHARED_CONNECTOR_PLAN.it.md) · [Русский](EQUIPMENT_SHARED_CONNECTOR_PLAN.ru.md)

Each equipment instance currently has its own cable end and a connector designation for its body. The approved change distinguishes equipment designations from physical connectors, supports connecting several factory cables to one housing and shows them in the assembly map.

- [x] Assign available S1, S2 and subsequent designations to new equipment. On opening an editable drawing, rename former automatically assigned C designations of equipment while preserving physical connectors, contacts, assignments, electrical references and manual layout. Persist through ordinary drawing saving. Approved revisions retain their original data.
- [x] Add an editable equipment instance name, separate from the designation and part number. Show the name on the formboard, schematic and assembly map.
- [x] Hide equipment's internal contact tables on the formboard and in its export. Use their data for the schematic, calculations and electrical connections.
- [x] Allow equipment cable ends to be combined into one physical connector by explicitly selecting the retained connector and mapping conductors to its contacts. Several conductors may share a contact. Preserve independent cable lengths, factory conductors and the target connector's existing mating connection. Allow an individual cable to be disconnected and equipment to be deleted while retaining the shared connector for the remaining equipment.
- [x] In the BOM, count each sensor with its cable separately and the shared housing and terminals by their physical contacts. Preserve continuity and crimp checks, and exclude factory conductors from the cut list.
- [x] In the graphical part of the connector assembly map and its export, show all connected equipment, designations, names, SVGs, actual cable lengths, conductor colours and contact numbers. Preserve the connector projections and termination table.
- [x] Verify the S1/S2 example connected to C4: contact 1 supplies both, contact 2 is common ground, contact 3 is S1's signal and contact 4 is S2's signal. Verify creation, saving, reopening, copying, deletion, disconnection, undo/redo, the assembly map and BOM.

Affected areas include `src/core/` (equipment, topology, contacts, normalization, copying and production reports), `src/ui/`, `src/render/`, translations and tests.

## Verification

All 1539 Vitest tests, type checking, lint, formatting of changed files, renderer and native builds, X-Components v7 verification and the graph update passed. Electron on macOS with an isolated profile was used to verify migration from C3/C5 to S1/S2, hiding internal tables, entering equipment names, combining two cables in a DC SM 4P (panel), mapping six conductors to four contacts, mating with the counterpart, BOM, continuity, factory conductor exclusion from the cut list, saving, reopening, disconnection, deletion and undo. The final build produced a C4 assembly map with two sensor images, names, 600/800 mm cable lengths and coloured wires. The map was checked in the editor and an actual PDF. In the final build, a manually assigned C99 designation also survived saving and reopening. New instances, copying and the count of four assigned terminals were verified by automated tests. The separate Electron user scenario used a migrated drawing, so creating two devices from scratch, copying via the UI, assigning terminals to the actual DC SM housing, formboard export and physical printing were not separately verified.

Two defects found during verification were fixed. Migration runs once and manually assigned designations survive reopening. The assembly map displays saved geometry for a connector whose part number is missing, reports the missing part number and keeps approval blocked. All review findings are closed.

Desktop tests: 128 of 129 passed. The failure `missing restored sources retain their capability and protection without being recreated` reproduces at the starting commit `7645300` using Node.js 26.13.1. The full formatting check reports the existing warnings in `.codex/CREW.md`, `.vscode/settings.json` and `docs/SVG_Prompt.md`.
