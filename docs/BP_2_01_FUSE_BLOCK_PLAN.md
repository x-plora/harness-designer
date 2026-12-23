# BP-2-01 fuse block implementation plan

[Italiano](BP_2_01_FUSE_BLOCK_PLAN.it.md) · [Русский](BP_2_01_FUSE_BLOCK_PLAN.ru.md)

The plan was approved on 22 December 2026 and implemented on 23 December 2026. Clarification of 23 December 2026: the front view is oriented F1–F6 left to right, and the schematic shows only slot commutation.

## 1. Equipment model

The existing `equipment` type represents devices with a factory cable. Extend it to support equipment with direct wire connections, reusing the existing contact, wire and termination models.

- [x] Describe the BP-2-01 (3722.285) using the [supplied description](BP-2-01_SVG/BP-2-01_README.md) and SVG views.
- [x] Define 19 physical terminals with individual termination assignments and 8 internal electrical nodes. A1.1 and A1.2 are connected. A2–A6 share a busbar. Each pair B1.1/B1.2, …, B6.1/B6.2 forms a separate node.
- [x] Define 6 fuse slots F1–F6. F1 connects nodes A1 and B1 through a fuse. F2–F6 connect the common A2–A6 busbar to the corresponding B2–B6 nodes. An empty slot is an open circuit.
- [x] Record the physical terminal and slot coordinates on the SVG views. Extend the existing contact address parser to support labels with a dot, such as `A1.1`.

## 2. Component library

- [x] Add a JSON descriptor for the BP-2-01 under `libs/x-components/equipment/` and reference `BP-2-01_connector_side.svg` and `BP-2-01_fuse_side.svg`.
- [x] Move the 13 supplied ATO fuse SVGs from `libs/x-components/equipment/` to `libs/x-components/fuses/` and create catalogue entries for their ratings from 1 to 40 A.
- [x] Increase the X-Components version from 7 to 8.

## 3. Editor representation

![Supplied BP-2-01 views](BP-2-01_SVG/BP-2-01_preview.png)

- [x] Place the block using **Insert electrical equipment** with automatic FB1, FB2 and subsequent designations.
- [x] Connect schematic wires to the physical terminals of the rear view. Assign terminals and heat-shrink tubing through the existing termination dialog.
- [x] Draw coloured fuses over the front view of the open housing at the slot coordinates. Place slots F1–F6 left to right, matching the terminals on the rear view.
- [x] Display connections through installed fuses in slots F1–F6 without listing internal busbars.

## 4. Fuse management

- [x] Open the ATO fuse library selection by clicking a slot. Support empty slots.
- [x] Display the selected fuse's position, colour and current rating. Update the SVG views, schematic and bill of materials when replacing a fuse.
- [x] Store independent slot assignments for each fuse block instance. The ratings in the supplied example are illustrative. The user selects the actual fuses.

## 5. Bill of materials and saving

- [x] Include one BP-2-01 instance, installed fuses by rating, assigned terminals and heat-shrink tubing for connected wires in the bill of materials. Internal busbars are part of the block.
- [x] Support saving, reopening, copying, deleting and undo/redo using the existing component snapshot mechanism.

## 6. Affected modules

| Area                | Files and directories                                                                                                 |
| ------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Catalogue           | `libs/x-components/`, `shared/component-library.mjs`                                                                  |
| Model               | `src/core/types.ts`, `src/core/equipment.ts`, `src/core/component-library.ts`                                         |
| Contacts and saving | `src/core/doc.ts`, `src/core/connector-end-protection.ts`, `src/core/clipboard.ts`, `src/core/document-components.ts` |
| Interface           | `src/ui/equipment.ts`, `src/ui/schematic.ts`, `src/ui/contextmenu.ts`                                                 |
| Rendering           | `src/render/equipment.ts`, `src/render/schematic.ts`, `src/render/renderer.ts`                                        |
| Bill of materials   | `src/core/production-bom.ts`, `src/core/production-assembly.ts`                                                       |
| Localisation        | `src/i18n/en.ts`, `src/i18n/it.ts`, `src/i18n/ru.ts`                                                                  |
| Verification        | `tests/`, `electron/`                                                                                                 |

## 7. Verification

- [x] Check connections to all 19 physical terminals, dotted contact addresses, the F1–F6 slot order and internal connections.
- [x] Check independent assignment and clearing of all six slots, current ratings, colours and bill of materials recalculation.
- [x] Check saving, reopening, copying, deleting, undo/redo and compatibility with existing drawings.
- [x] Run the full regression suite, type checking, linting, editor build, library build and verification, Electron interface checks and the project graph update.
