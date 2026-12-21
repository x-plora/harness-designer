# Heat-shrink tubing assortment plan

[Italiano](HEAT_SHRINK_ASSORTMENT_PLAN.it.md) · [Русский](HEAT_SHRINK_ASSORTMENT_PLAN.ru.md)

This plan records the original implementation in the local branch. Integration into the current Electron and `.hdlib` architecture and its acceptance are recorded in the [reintegration plan](LOCAL_BRANCH_REINTEGRATION_PLAN.md).

The approved addition contains five X-Components products. Each has an order multiple of 1 m.

- [x] Create five JSON descriptors in `libs/x-components/protections/`: black adhesive-lined 4:1 tubing in 4/1, 6/1.5 and 24/6 mm, and green unlined 2:1 tubing in 3/1.5 and 4/2 mm. Include localized names, diameters, ratio, color and `orderMultipleM: 1`. Retain the existing unit for connector end protection.
- [x] Reference the existing preview SVG corresponding to each type.
- [x] Verify catalogue loading, preview and protection specification.
