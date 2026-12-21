# PVAM wire import

[Italiano](PVAM_WIRES_IMPORT_PLAN.it.md) · [Русский](PVAM_WIRES_IMPORT_PLAN.ru.md)

## Approved scope

Add 291 single-conductor PVAM wires from the [Snabcable catalogue](https://snabcable.ru/car/pvam-pvame-pvamde/pvam/) to X-Components. Catalogue data was checked on 21 December 2026. Two-conductor products are outside the import scope.

## Files and steps

- [x] Create a separate JSON descriptor in `libs/x-components/wires/` for every cross-section and colour combination. Preserve colour order, names in three languages, unit `m` and type `wire`.
- [x] Use the catalogue designation as the purchasing part number and record the manufacturers listed by the supplier, supplier name «Снабкабель» and product-category link. Record the technical specification, conductor material and flexibility class, insulation material, maximum outer diameter in mm, mass in g/m, operating temperature range, rated voltage and test voltage. State in the description that the catalogue does not identify the manufacturer of each product.
- [x] Add the `wires` category to `libs/x-components/library.json` and increment the library version.
- [x] Build and verify the X-Components archive. Check the record count, uniqueness, cross-section characteristics and colours against the catalogue. Verify material selection and BOM generation for PVAM.
