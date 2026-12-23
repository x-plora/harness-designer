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
| `equipment/`   | `equipment` — electrical equipment with a factory cable                                        |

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

## Electrical equipment

Use `type: "equipment"` and `unit: "piece"` for electrical equipment. The category folder is `equipment/`. A custom component can also be created without an SVG. Equipment with a factory cable and equipment with direct wire connections are supported.

### Factory cable

The `body` SVG view represents the equipment body.

Specify the following fields in `properties`.

- `nominalLengthMm` — positive factory cable length in millimetres.
- `outerDiameterMm` — positive cable outer diameter in millimetres.
- `conductors` — non-empty array of cable conductors. The number of conductors is the number of entries in this array. Each entry contains an alphanumeric `id` unique within the cable, `color`, numeric `section`, `sectionUnit` (`mm2` or `awg`) and `func` (function). Use a positive cross-section in mm² or an integer AWG size from −3 to 40.
- `connector` — optional cable-end connector definition. Its `componentId` references the connector housing in the library. Its `pins` object maps conductor IDs to housing cavity designations. Each conductor must map to a distinct existing cavity.

When placing equipment on a drawing, its cable and conductors are created together. The actual cable length is specific to the placed instance and can be edited. It must be greater than zero and at most the factory length. The drawing and route calculations use this actual length. A connector can also be assigned in the drawing and mated with a harness connector.

New devices receive designations S1, S2 and so on. Each device also has its own editable name, displayed on the installation sheet, schematic and connector assembly card.

Use **Combine cables in one connector** to select the connector to keep and assign each incoming conductor to one of its cavities. Several conductors can share a cavity. Each cable retains its own actual length, and the retained connector keeps its existing mating connection. You can detach individual cables or delete an individual device while retaining the shared connector for the other devices.

The bill of materials counts each device with its factory cable as one purchased item. A shared connector housing and its terminals are counted by the physical connector and its occupied cavities. The factory conductors are excluded from the wire-cutting list. The connector assembly card and its export show the connected devices with their designations, names, SVG drawings, actual cable lengths, conductor colours and cavity numbers, alongside the connector projections and termination table.

### Direct wire connections

For equipment whose pins receive individual harness wires, set `connection: "direct"` in `properties`. The `body` SVG view represents the connection side, and the optional `front` view represents the service side.

Specify the following fields in `properties`.

- `nodes` — non-empty list of unique internal electrical node designations.
- `pins` — non-empty array of physical pins. Each pin has a unique `id` (for example `A1.1`), non-negative `x` and `y` coordinates in the SVG coordinate system of the `body` or `front` view, and `node`, a designation from `nodes`.
- `fuseSlots` — array of fuse slots. Each slot has a unique `id`, `x` and `y` coordinates, and `from` and `to` nodes from `nodes` that the slot connects when a fuse is installed. An empty slot stays open; use an empty array for equipment without fuses.
- `fuseStyle` — optional fuse style (`properties.style` in a fuse description) allowed in the slots.
- `designationPrefix` — optional prefix for automatic designations, for example `FB`. When omitted, `S` is used.

Placement creates a node with a designation using the prefix, a hidden table with one pin row per physical position and contacts for terminal and heat-shrink assignments. Wires connect on the schematic by pin address, for example `FB1.A1.1`. A fuse is chosen by clicking a slot on the sheet: the front view shows installed coloured fuses, and the schematic shows commutation through them. The bill of materials counts one equipment item and the installed fuses; internal buses are not separate items.

For a fuse, specify `ratedCurrentA` — the rating in amperes, optional `style`, and optional `color` — the housing colour shown on the drawing and in the selection dialog.

## Adding a component

See the [component addition guide](COMPONENT_ADDITION.md) for the component passport, SVG rules, templates and complete pipeline.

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

When you assign a component, its description and SVG views are copied into the drawing. The `components` array holds those descriptions and the SVG contents in `artwork`, keyed by view role. An update to the library while a drawing is open leaves its existing component descriptions in use until the drawing is opened again or reloaded. If a library component changes, the current library version and the version already saved in the drawing can coexist. Each version receives a distinct local identifier when needed, with `sourceComponentId` identifying the original component. The component picker indicates which version you are choosing.

When you open a drawing, use **Reload** or restore an unmodified tab from its file, the editor updates saved connector housing descriptions from the current library. It matches the original component identifier (`sourceComponentId` when present, otherwise `id`) and type, and updates properties, part numbers, projections, SVG views, pinouts and compatibility rules. Local identifiers, references, wiring and assignments are retained. If the pinout has changed, the existing contacts and report tables are retained and the drawing checks report the conflict. If the housing is unavailable in the library, the editor uses its saved description.

Saved equipment retains the associated version of its recommended connector and the conductor-to-cavity mapping when the library is updated. Equipment selected from the current library version uses its current connector recommendation.

The editor also fills in missing SVG views of saved individual terminals from the library when their identity and characteristics match. Existing views and other saved properties are retained. X-Components version 5 adds side and top SVG views for 23 terminals. For other assigned components in older drawings, missing data can be filled from corresponding available library components while preserving saved descriptions and geometry. Where SVG views remain unavailable, the editor uses simplified graphics. Drawing descriptions are identified by their type and ID, which preserves older custom components with IDs shared by components of other types. Library component IDs are unique across all types.

These updates take place in memory. The file receives the updated descriptions when you use **Save** or when autosave follows an edit. Approved read-only revisions retain their original component descriptions.

The application also opens drawings with the earlier `connectorTypes` array. The next save writes their connector snapshots in the new `components` array. If both representations are present, a valid description in `components` takes precedence. The editor retains custom names, part numbers, contact identifiers and projection geometry for housings without a matching library component and uses saved custom localized names when displaying those connectors. Wiring, assignments and manually entered catalogue data are preserved.

A drawing from an older version may have manually maintained housing and termination tables. The editor moves their component definitions into `components` when opening the drawing and calculates the displayed report rows from assignments. Saved custom parts are available in the component picker, and **+ New** creates a component in the current drawing. The editor retains the old component data even when a drawing lacks a known projection. Removing a housing or termination report from the sheet leaves the component assignments in place.

For the starting list of part numbers and source documentation, see the [initial component nomenclature](HARNESS_COMPONENT_NOMENCLATURE.md).
