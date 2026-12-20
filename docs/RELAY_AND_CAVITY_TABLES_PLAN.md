# Relay socket, terminal assignments and cavity tables

[Italiano](RELAY_AND_CAVITY_TABLES_PLAN.it.md) · [Русский](RELAY_AND_CAVITY_TABLES_PLAN.ru.md)

This plan records the original implementation in the local branch. Integration into the current Electron and `.hdlib` architecture and its acceptance are recorded in the [reintegration plan](LOCAL_BRANCH_REINTEGRATION_PLAN.md).

- [x] Add relay socket Ф57.830.065 with five 6.3 mm female contacts, OKP code 45 7373 9078 and the three supplied SVG views. Use the pin labels in the supplied front and rear views (30, 85, 86, 87, 87a).
- [x] Standardize new and existing cavity tables on opening a drawing. Use the order cavity, colour, section, wire type, termination, destination, destination pin, function and notes. Store stable heading identifiers and translate their display. Preserve existing wire data, section units, and additional user columns. Split existing combined destinations when identifiable.
- [x] Allow the relay socket to select female 6.3 mm terminals from the component library, as applicable. Preserve the existing assignment rule for other housings.
- [x] On terminal selection, populate the contact's termination cells and corresponding wire ends with the terminal designation. Add or reuse the drawing's termination catalogue entry, retaining the manufacturer's part number in that catalogue. Synchronize selection changes and removals in a single undoable edit.
- [x] Include explicitly declared legacy contacts such as W05 and W07 in the assignment dialog, even when their physical pin numbering is still unconfirmed. Keep inferred contacts without a declared row out of that selection.
- [x] Display the selected insulator and heat-shrink alongside the terminal designation in the table. Apply wire-specific heat-shrink only to the appropriate wire row. Retain the component IDs separately for the protection specification.
- [x] Group identical protection cards in the assembly table by component and application scope, listing all applicable contacts on one card. Keep different application scopes distinguishable.
- [x] Label the corresponding connector views Wire side and Device side in all three languages. Label the relay's side projection accordingly.
- [x] Check catalogue insertion, legacy table conversion and data preservation, language switching, terminal/protection assignment, save/reopen, undo/redo and production builds. Update the knowledge graph.
