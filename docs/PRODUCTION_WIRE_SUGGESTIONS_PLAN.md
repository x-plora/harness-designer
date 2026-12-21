# Preliminary wire material selection

[Italiano](PRODUCTION_WIRE_SUGGESTIONS_PLAN.it.md) · [Русский](PRODUCTION_WIRE_SUGGESTIONS_PLAN.ru.md)

## Approved scope

- [x] In production settings, find exact cross-section and colour matches for wires without a material, using existing unit and colour rules. Preselect a single match. When there are several matches, move them to the top of the list for the user to choose. Retain manual selection.
- [x] Display the preliminary material in grey. After Assign, show the confirmed assignment in the usual text colour. Assign materials only to checked wires and synchronise their type with the material through the wire model.
- [x] Save changes, including wire types and their projections, on Apply in one Store operation. Support dialog cancellation and Undo. A preliminary selection is not saved automatically.
- [x] Verify matches and list order, missing matches, type changes, partial group selection, application and cancellation, Undo, and the BOM for PVAM wires.

## Files

`src/core/production-bom.ts`, `src/ui/production-settings.ts`, `src/styles/production-settings.css`, focused tests and production documentation in three languages.
