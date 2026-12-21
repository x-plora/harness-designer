# Multiple wires on one schematic contact

[Italiano](SCHEMATIC_SHARED_CONTACTS_PLAN.it.md) · [Русский](SCHEMATIC_SHARED_CONTACTS_PLAN.ru.md)

This plan records the original implementation in the local branch. Integration into the current Electron and `.hdlib` architecture and its acceptance are recorded in the [reintegration plan](LOCAL_BRANCH_REINTEGRATION_PLAN.md).

## Agreed changes

- [x] Show a separate “+” handle on an occupied contact to drag a new wire.
- [x] Allow creating a new wire and moving the end of an existing wire to an occupied contact.
- [x] Add a separate table row with the same contact number, preserving each wire's colour, cross-section and destination.
- [x] Keep the ability to drag the end of a particular existing wire.

## Implementation and verification

- Reuse the physical wire model and table projections. Update rewiring operations in `src/core/rewire.ts`, row matching in `src/core/autolink.ts` and `src/core/wiring.ts`, the schematic in `src/render/schematic.ts`, drag handling in `src/ui/schematic.ts` and styles in `src/styles/app.css`.
- [x] Check creation and movement of wires on shared contacts, independent wire data and rendering, undo and redo, saving and reopening a document.
- [x] Run targeted and full tests, type checking, ESLint, the build and a local commit.
