# X-Components library

[Italiano](COMPONENT_LIBRARY.it.md) · [Русский](COMPONENT_LIBRARY.ru.md)

The library in [`libs/x-components/`](../libs/x-components/) holds component descriptions and SVG drawings. The [library manifest](../libs/x-components/library.json) describes the library, and the [schema](../libs/x-components/component.schema.json) defines the component JSON format.

## Component folders

| Folder         | Component types (`type`)                                                                       |
| -------------- | ---------------------------------------------------------------------------------------------- |
| `connectors/`  | `connector` — connector housing                                                                |
| `terminals/`   | `terminal` — terminal or ferrule                                                               |
| `conduits/`    | `conduit` — corrugated conduit                                                                 |
| `tapes/`       | `tape` — harness wrapping tape                                                                 |
| `fittings/`    | `fitting` — T- or Y-fitting                                                                    |
| `protections/` | `boot` — protective boot, `insulator` — terminal insulator, `heat-shrink` — heat-shrink tubing |
| `fuses/`       | `fuse` — fuse                                                                                  |

Conduits and wrapping tapes are both route protection materials. A component belongs in the folder for its type, with one JSON file beside its SVG views.

The library includes two types of heat-shrink tubing, with and without an adhesive lining. Choose the type when assigning heat shrink under **Termination…**. Assignments from earlier drawings with an unspecified type retain that value until the user chooses a specific tube.

## Component description

| Field                    | Contents                                                                                                                      |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `schemaVersion`          | Component format version, currently `1`                                                                                       |
| `id`                     | Unique, permanent identifier used for component references                                                                    |
| `type`                   | Component type from the table above                                                                                           |
| `partNumber`             | Manufacturer’s part number as a string, empty if unknown                                                                      |
| `manufacturer`, `series` | Manufacturer and product series when known                                                                                    |
| `name`                   | Name for library selection in `ru`, `en` and `it`                                                                             |
| `shortName`              | Compact drawing caption in the same three languages                                                                           |
| `description`            | Optional additional information in the same three languages                                                                   |
| `unit`                   | Unit of measure, `piece` or `m`                                                                                               |
| `order`                  | Optional order within the component category                                                                                  |
| `properties`             | Technical characteristics specific to the component type                                                                      |
| `views`                  | Object mapping view roles to SVG file names within the component folder. An empty object indicates that no image is supplied. |

For example, the [DKC 4P904 conduit description](../libs/x-components/conduits/4P904.json) contains the nominal size NW 4.5, the actual inner and outer diameters in millimetres, and two SVG views. The NW size determines compatibility with junction fitting outlets.

For connector housings, `properties.pins` lists contact identifiers and `properties.wireSide`, `properties.latchSide` and optional `properties.topSide` define the projection geometry. Keep the existing `catalogName` for catalogue references. Connector SVG view roles correspond to these projection names. For other types, use the appropriate views in the schema, such as `side`, `top`, `opening`, `end`, `front` or `preview`.

## Adding a component

1. Select the folder and create the component’s JSON file. Assign an identifier that is unique across the library.
2. Enter the part number, full and short names in all three languages, unit and verified technical characteristics. Leave unknown manufacturer data unspecified.
3. Add the available SVG files to the same folder and list them under `views` according to their orientation. Keep outlines and labels as vector elements. See the [connector SVG references](CONNECTOR_SVG_REFERENCE.md) for connector drawing examples.
4. Check the description against the component schema and build the application to include the new component.

## Components in saved drawings

When the application saves a drawing, the `components` array holds the descriptions of the components used in the drawing in the library JSON format. Existing descriptions are preserved. For a known assigned component without a saved description, the application copies its description from the built-in library. Identifiers without a known description remain in the drawing as references. Each description in a drawing is identified by its type and ID, which preserves older custom components with IDs shared by components of other types. Library IDs are unique across all types.

The application also opens drawings with the earlier `connectorTypes` array. The next save writes their connector snapshots in the new `components` array, preserving custom names, part numbers, contact identifiers and projection geometry. If both representations are present, a valid description in `components` takes precedence. If the saved connector description contains custom localized names, the application gives them priority when displaying that connector. Saving updates the component descriptions and preserves wiring, assignments and manually entered catalogue data.

A drawing from an older version may have manually maintained housing and termination tables. The editor moves their component definitions into `components` when opening the drawing and calculates the displayed report rows from assignments. Saved custom parts are available in the component picker, and **+ New** creates a component in the current drawing. The editor retains the old component data even when a drawing lacks a known projection. Removing a housing or termination report from the sheet leaves the component assignments in place.

For the starting list of part numbers and source documentation, see the [initial component nomenclature](HARNESS_COMPONENT_NOMENCLATURE.md).
