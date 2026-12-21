# X-Components library

[Italiano](COMPONENT_LIBRARY.it.md) · [Русский](COMPONENT_LIBRARY.ru.md)

The source directory [`libs/x-components/`](../libs/x-components/) holds component descriptions and SVG drawings. The [library manifest](../libs/x-components/library.json) describes the library, and the [schema](../libs/x-components/component.schema.json) defines the component JSON format. Libraries are distributed as ZIP archives with the `.hdlib` extension. They can be built, installed and updated independently of the editor.

## Library file

The archive contains `library.json` and the category folders with their component JSON files and SVG views. The manifest contains the following fields.

- `schemaVersion` — library format version, currently `1`.
- `version` — positive integer identifying the library release. Increase it when publishing an update.
- `id` — permanent library identifier used as the archive's file name on installation. Use 1–128 ASCII letters, digits, dots, underscores or hyphens, beginning with a letter or digit. Choose a valid Windows file name.
- `name` — library name.
- `categories` — list of category folder names.

To create your own library, use the same structure with your own library identifier, name and component descriptions. Assign component identifiers that are unique across libraries.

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

Connector housing descriptions may also specify compatible terminals in `properties`.

- `compatibleTerminalIds` is a list of compatible terminal component IDs for the entire housing.
- `compatibleTerminalIdsByPin` maps contact identifiers from `pins` (cavity designations) to lists of compatible terminal component IDs. A list for a specific contact takes precedence over the housing-wide list.

Use verified compatibility data. In **Termination…**, the editor restricts new terminal assignments to the terminals specified by the applicable list. If no list applies, the editor uses the earlier `terminalSelection` rule when present in a saved component description. If neither a list nor the earlier rule applies, any terminal can be selected. When changing the connector housing, the editor retains existing incompatible terminal assignments and reports them in the drawing checks.

## Adding a component

1. Select the folder and create the component’s JSON file. Assign an identifier that is unique across the library.
2. Enter the part number, full and short names in all three languages, unit and verified technical characteristics. Leave unknown manufacturer data unspecified.
3. Add the available SVG files to the same folder and list them under `views` according to their orientation. Keep outlines and labels as vector elements. Use standalone SVG with local references and presentation attributes. Scripts, external resources and document type declarations are rejected. See the [connector SVG references](CONNECTOR_SVG_REFERENCE.md) for connector drawing examples.
4. Build and verify the library using the commands below.

## Building and verifying libraries

Launching or packaging the desktop application builds X-Components automatically. To build or update the library alone, install the project’s Node.js dependencies as described in the [build instructions](DEPLOY.md). From the project root, build and verify X-Components.

```bash
npm run library:build
npm run library:verify
```

The builder creates `dist-library/x-components.hdlib`. To build a third-party library and verify its archive, specify the source folder and output path.

```bash
npm run library:build -- ./my-components ./my-components.hdlib
npm run library:verify -- ./my-components.hdlib
```

The verifier also accepts a source directory. It uses the project’s component schema when checking any library. It checks JSON definitions, component identifiers, geometry, SVG references and safety, and archive integrity. Use the resulting `.hdlib` file to install the library according to the [installation instructions](DEPLOY.md#installing-and-updating-libraries).

## Using several libraries

The editor loads the available standard and user libraries together. When it finds the same library identifier in multiple files, the newer valid release takes precedence. If the versions match but their contents differ, replacing the standard release with the user release requires confirmation. Replacing components that share an identifier across different libraries also requires confirmation. The dialog identifies the conflicting libraries, versions and components. The program remembers the decision for those specific file contents and asks again if they change.

The editor detects library additions, updates and removals while running. If an update is invalid, the previous working version remains available in memory. Removed libraries stop supplying catalogue components for new assignments. If the editor starts without available libraries, a warning appears and you can still open and use drawings with their saved components.

## Components in saved drawings

When you assign a component, its description and SVG views are copied into the drawing. The `components` array holds those descriptions and the SVG contents in `artwork`, keyed by view role. Existing assignments use their saved data, so a library update or removal does not change the drawing's components. If a library component changes, the current library version and the version already saved in the drawing can coexist. Each version receives a distinct local identifier when needed, with `sourceComponentId` identifying the original component. The component picker indicates which version you are choosing.

For assigned components in older drawings, the editor fills missing data from corresponding available library components while preserving saved descriptions and geometry. If the component is unavailable, the editor retains the existing data and references and uses simplified graphics where SVG views are missing. Drawing descriptions are identified by their type and ID, which preserves older custom components with IDs shared by components of other types. Library component IDs are unique across all types.

The application also opens drawings with the earlier `connectorTypes` array. The next save writes their connector snapshots in the new `components` array, preserving custom names, part numbers, contact identifiers and projection geometry. If both representations are present, a valid description in `components` takes precedence. If the saved connector description contains custom localized names, the application gives them priority when displaying that connector. Saving updates the component descriptions and preserves wiring, assignments and manually entered catalogue data.

A drawing from an older version may have manually maintained housing and termination tables. The editor moves their component definitions into `components` when opening the drawing and calculates the displayed report rows from assignments. Saved custom parts are available in the component picker, and **+ New** creates a component in the current drawing. The editor retains the old component data even when a drawing lacks a known projection. Removing a housing or termination report from the sheet leaves the component assignments in place.

For the starting list of part numbers and source documentation, see the [initial component nomenclature](HARNESS_COMPONENT_NOMENCLATURE.md).
