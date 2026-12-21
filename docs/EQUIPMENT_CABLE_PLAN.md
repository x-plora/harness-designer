# Electrical equipment with an integral cable

[Italiano](EQUIPMENT_CABLE_PLAN.it.md) · [Русский](EQUIPMENT_CABLE_PLAN.ru.md)

The editor currently supports connectors, physical wires and mated connector pairs. The approved change allows purchased electrical equipment, such as an inductive sensor, to be placed on a drawing with its factory cable and connected to the harness.

- [x] Add an electrical equipment library type with a part number, SVG, nominal cable length and outside diameter, conductor count, colour, cross-section and function of each conductor. Support a connector at the cable end and the conductor-to-contact mapping.
- [x] Create the cable and conductors when placing an instance. The actual length is editable per instance, displayed on the drawing and included in route calculations. The length must be positive and must not exceed the factory length. Reject an edit exceeding that limit.
- [x] Allow the connector to be assigned and the conductors to be mapped to its contacts. Reuse the existing connector mating mechanism to connect it to the harness.
- [x] Count equipment with its factory cable as one purchased BOM item. Count the fitted connector and terminals separately. Exclude factory conductors from the cut list.
- [x] Verify sensor connection, electrical continuity, cable length and its limit, BOM contents, saving, reopening and compatibility of existing drawings.
- [x] Under the additional approved requirement, report a numeric length without a unit (such as `600`) on any segment as a validation error that blocks production release. Lengths with supported units (`600 mm`, `0.6 m`) are valid. Keep the existing check for empty and unreadable values. Preserve the original length values and existing length calculations for older drawings.
- [x] When the library is updated, retain the saved equipment's referenced version of its recommended connector and conductor-to-contact mapping. Offer the new version through a new library selection.

Affected areas include the library in `libs/x-components/`, the model in `src/core/`, the interface in `src/ui/`, rendering in `src/render/`, production reports, translations and tests.

The LJ18A3-8-Z/BY sensor was added to the library using the user's specifications. Its factory cable is 1000 mm long, with an outside diameter of 4 mm and three 0.25 mm² conductors: brown (+V), black (OUT) and blue (0 V). The connector is assigned on the drawing. The manufacturer is unknown. The supplied SVG is preserved as the complete side view. Separate body artwork lets the editor draw the cable route on the formboard.

## Verification

All 1518 Vitest tests, type checking, lint, formatting of changed files, the X-Components v7 build and verification (369 components), both renderer builds and the graph update passed. Electron on macOS was used to verify sensor insertion, cable length limits and editing, undo/redo, contact mapping, mating, continuity, BOM, cut list, unit validation, saving and reopening, user-defined equipment and actual SVG/PDF exports. The final renderer was reopened with the test drawing. Checks used an isolated profile and test files. All three independent review findings were fixed and rechecked. Restarting the final renderer with malformed recovery data unlocked the interface and preserved the original entry byte for byte. A cold restart with artificially injected recovery data was not confirmed.

Desktop tests: 128 of 129 passed. The failure `missing restored sources retain their capability and protection without being recreated` reproduces at the starting commit `ef02930` on the same Node.js 26.13.1 version. The full formatting check also reports three pre-existing warnings in `.codex/CREW.md`, `.vscode/settings.json` and `docs/SVG_Prompt.md`. These files were outside the scope of this task.
