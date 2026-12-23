# Adding a component to X-Components

[Italiano](COMPONENT_ADDITION.it.md) · [Русский](COMPONENT_ADDITION.ru.md)

This guide defines the standard and pipeline for adding a component to X-Components: the component passport, SVG requirements, JSON templates and automatic checks. The JSON structure is defined by [`component.schema.json`](../libs/x-components/component.schema.json). Semantic equipment rules live in [`shared/component-rules.mjs`](../shared/component-rules.mjs) (task T6) and are shared by [`shared/component-library.mjs`](../shared/component-library.mjs) and [`src/core/component-library.ts`](../src/core/component-library.ts). For the library format, installation and drawing snapshots, see the [X-Components library](COMPONENT_LIBRARY.md). To collect missing positions and priorities first, use the [X-Components inventory template](COMPONENT_INVENTORY.md).

## When to add a component

- **Use an existing component** when the type, properties, geometry, visuals and applicability match the physical part. Correct an existing entry only for a verified correction or a missing view, and keep its identifier stable.
- **Add a new component** with a new permanent `id` when the physical part is not in the library and must be selectable on a drawing or counted in the bill of materials (BOM).
- **Add a new variant as a separate component** when the change affects selection, geometry, colour, rating, application or compatibility. Examples are a relay socket with and without a diode, ATO fuses of different ratings, heat-shrink with and without adhesive, or a terminal of another width. Give the variant its own `id`, keep the family recognizable in `name`, `series` and `order`, and expect variants to coexist in one drawing and BOM.
- **Use a snapshot inside a drawing** when a part exists only in that drawing or is created manually with **+ New**. Assigning a library component copies its description and SVG views into the drawing's `components` array. A snapshot is not a library entry and does not replace adding or updating a library component. Old approved revisions keep their saved descriptions.

## Type and category

One JSON file and its SVG views belong to the category folder for the component type:

| Type (`type`)                       | X-Components category folder |
| ----------------------------------- | ---------------------------- |
| `connector`                         | `connectors/`                |
| `terminal`                          | `terminals/`                 |
| `conduit`                           | `conduits/`                  |
| `tape`                              | `tapes/`                     |
| `fitting`                           | `fittings/`                  |
| `boot`, `insulator`, `heat-shrink`  | `protections/`               |
| `fuse`                              | `fuses/`                     |
| `wire`                              | `wires/`                     |
| `equipment`                         | `equipment/`                 |
| `accessory` (schema only; see note) | no standard folder           |

The schema also supports `accessory` (`seal`, `plug`, `secondary-lock`, `other`). The standard X-Components manifest has no accessories folder; add a category to the library manifest only as part of an approved library change. There is no `cover` type: a protective cover uses `type: "boot"`.

## Component passport

Fill in the passport before writing JSON. Its fields that have no schema fields (source, verification date and external notes) are recorded in the approved plan, the nomenclature or reference table, or the review description. Do not add unknown keys to the JSON: the root schema has `additionalProperties: false`.

| Passport item           | What to record                                                                                                                                                                                                                  |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Source and check date   | Manufacturer catalogue, drawing or supplier page, document designation and the date the data was checked. State what was verified, for example pin order or colour.                                                             |
| Part number             | Exact manufacturer `partNumber`. Use an empty string only when the part number is unknown; never invent one.                                                                                                                    |
| Manufacturer and series | Verified `manufacturer` and `series`. Omit each field when unknown; when present, it must not be empty or whitespace.                                                                                                           |
| Type, category and unit | `type` from the schema, the matching category folder, and `unit`: `piece` or `m`. `conduit`, `tape` and `wire` use `m`; most other types use `piece`.                                                                           |
| Names                   | Full `name` and short drawing caption `shortName`, both in `ru`, `en` and `it`. Optionally add `description` in the same three languages.                                                                                       |
| Properties              | Verified type-specific values in `properties`. Check them against the schema and the shared semantic rules before building.                                                                                                     |
| Applicability           | Compatibility and use: connector-to-terminal lists, `terminalSelection` only for saved legacy descriptions, equipment connector mapping, allowed fuse style, terminal wire range, fitting outlet sizes, insulator `terminalId`. |
| Notes                   | Orientation, pin order, colour meaning, dimensions and source links. Put concise user-facing notes into `description`; keep the full source record with the task.                                                               |

Localized texts require all three languages (`ru`, `en`, `it`) and every value must contain a non-space character. Use the terms from the [glossary](GLOSSARY.md).

## SVG requirements

SVG files are optional, but when present they must satisfy the passive SVG subset enforced by [`shared/component-svg.mjs`](../shared/component-svg.mjs) and the library verifier.

### Files and views

- Put each SVG in the same category folder as its JSON. The `views` object maps a view role to a file name in that folder; a role matches `^[a-z][A-Za-z0-9]*$`, and a file name cannot contain `/` or `\` and must end in `.svg`.
- An empty `views: {}` is valid when no artwork is supplied. Every listed view file must exist in the component folder.
- Each file must be at most 8 MiB (`MAX_FILE_SIZE` and the SVG source limit are 8 MiB). A library source or archive is limited to 128 MiB and 20,000 entries. An SVG can contain at most 100,000 elements and 64 levels of nesting, including reference expansion.
- Keep outlines and labels as vector elements. `viewBox` is allowed and is recommended so the artwork scales predictably; the sanitizer does not require it. The declared geometric coordinates must match the coordinate system of the view used by the editor.

### Safe SVG subset

- The XML root must be `<svg xmlns="http://www.w3.org/2000/svg">` (SVG namespace). Document type declarations and `DOCTYPE` or `ENTITY` declarations are rejected. Only an optional XML declaration, comments and whitespace may appear outside the root.
- Allowed elements: `svg`, `g`, `defs`, `symbol`, `use`, `title`, `desc`, `metadata`, `path`, `rect`, `circle`, `ellipse`, `line`, `polyline`, `polygon`, `text`, `tspan`, `linearGradient`, `radialGradient`, `stop`, `pattern`, `clipPath`, `mask` and `marker`. Other elements, including `script`, `foreignObject`, a `<style>` element, `image` and animation elements, are rejected.
- Attributes must be in the allowlist. Event attributes (`on*`) and unknown attributes or namespaces are rejected. `xml:space` and `xml:lang` are allowed; XML namespace declarations are allowed.
- A `style` attribute may contain only allowed presentation declarations from the same allowlist used for presentation attributes. CSS escapes, `@`, comments (`/*`) and `<` or `>` are rejected. Local `url(#id)` references are allowed only on paint/reference properties such as `fill`, `stroke`, `clip-path`, `mask` and markers. CSS functions are restricted (`rgb`, `rgba`, `hsl`, `hsla`, `hwb`, `lab`, `lch`, `oklab`, `oklch`, `color`, `color-mix`, `calc`, `min`, `max`, `clamp`).
- `href` and `xlink:href` are accepted only on `use`, `linearGradient`, `radialGradient` and `pattern`, and only with a local `#id` target. External URLs are rejected, and declaring both `href` and `xlink:href` is rejected.
- Element `id` values must match `^[A-Za-z_][A-Za-z0-9_.:-]*$`, be unique within the SVG, and every reference must resolve to an id in the same SVG. Cyclic or excessively deep reference chains are rejected.

### View roles and geometry by type

- **Connector (`connector`).** `properties.wireSide` and `properties.latchSide` are required projections, and `properties.topSide` is optional. The SVG role names `wireSide`, `latchSide` and `topSide` correspond to these projections; `thirdView: "side"` requires `topSide`. Each projection has `outlines` (an array of point arrays, each with at least two points) and `contacts`. Point and contact coordinates use the 0–100 square (`coordinate` is 0 to 100). `wireSide` and `latchSide` must list every pin from `pins` exactly once; `topSide` may omit pins, but each label must be unique and belong to `pins`. Pin labels must match the artwork, projections and cavity table. Use `compatibleTerminalIds` and `compatibleTerminalIdsByPin` only with verified compatibility data.
- **Equipment (`equipment`).** For a factory cable, the `body` view shows the equipment body, as in [`lj18a3-8-z-by.json`](../libs/x-components/equipment/lj18a3-8-z-by.json). For direct wire connections, `body` shows the connection side and optional `front` shows the service side, as in [`bp-2-01.json`](../libs/x-components/equipment/bp-2-01.json). Direct `pins` and `fuseSlots` use non-negative `x` and `y` values in the SVG coordinate system of the `body` or `front` view (they are not limited to 0–100); align pins with the connections and fuse slots with the slots shown on the `front` view. `nodes` lists internal nodes; every pin and slot must reference declared nodes, and a slot's `from` and `to` must be different.
- **Fuse (`fuse`).** `properties.ratedCurrentA` is a positive rating in amperes. `style` matches the `fuseStyle` of equipment slots and the `style` in the fuse family; `color` is a CSS colour such as `#dc5151`, shown on the drawing and in the selection dialog. Keep the colour in `properties` consistent with the SVG. View roles such as `top`, `front` or `side` follow the supplied artwork.
- **Terminal (`terminal`).** `properties.kind` is `male`, `female`, `ring` or `ferrule`. Record verified width, diameter, retaining tab, insulation and wire cross-section range. The usual views are `side` and `top`; `opening`, `end` or `preview` are also valid roles where appropriate.
- **Protective cover (`type: "boot"`).** Use `boot` for a protective cover; there is no `cover` type. Typical views are `side`, `opening` and `wire`. Allowed properties include `alternateDesignation`, `compatibleSeries`, `contactCount` and `flexibleTail`.

## Addition pipeline

1. **Choose the type, category and identifier.** Pick the folder from the table, then assign a permanent `id` unique across the whole library and all types. Do not use leading or trailing whitespace. Prefer lowercase kebab-case identifiers such as `te-282191-1`; keep the file name a safe path segment. Existing ids such as `1/02497-06` are preserved, while their file name is `1-02497-06.json`.
2. **Fill in the passport and copy a template.** Start from the matching file in [`docs/component-templates/`](component-templates/) and replace every placeholder (`example-*` id, names, part number and views). The templates are skeletons, not ready library positions: they are outside `libs/x-components/`, so `library:build`, `library:verify` and the library tests do not index them.
3. **Add SVG files.** Put each drawing in the same category folder, update `views` to the actual file names, or keep `views: {}` when there is no artwork. For connector projections, equipment pins and slots, and fuse artwork, check that the coordinates and colours match the SVG.
4. **Build and verify automatically.**

   ```bash
   npm run library:build
   npm run library:verify
   npm run library:verify -- libs/x-components
   npm test -- tests/component-library.test.ts tests/component-rules.test.ts
   ```

   `library:build` reads only `libs/x-components/`, checks manifest and categories, entry paths and size limits, validates every JSON descriptor against the schema, applies the shared T6 rules through `verifyGeometry` and `equipmentPropertiesProblem`, checks unique component ids, validates every SVG with the safe SVG sanitizer, checks that every view exists, and checks cross-references (equipment `connector.componentId` and mapped pins, and insulator `terminalId`). It builds a temporary archive, re-verifies it with the same verifier, compares its digest with the source, then atomically writes `dist-library/x-components.hdlib`. `library:verify` checks that archive by default and checks the source directory when given one; it prints the manifest name, version and component count. The count must increase by the expected number of added components. The two Vitest files check the bundled library descriptors and artwork resolution, and the shared equipment rules and their use by the verifier and runtime.

5. **Check the component in the editor.** Open the editor with the rebuilt library and inspect the formboard, schematic, catalogue and BOM:
   - the catalogue shows the full name, short caption and preview, and the drawing uses the expected SVG;
   - a connector shows both projections, matching pin labels, cavity table and terminal compatibility in **Termination…**;
   - equipment with a factory cable offers its conductors, actual length and optional connector; direct equipment shows pin addresses such as `FB1.A1.1`, accepts fuse selection in slots, shows installed fuse colours on the front view and commutation on the schematic, and counts one equipment item plus installed fuses in the BOM;
   - a fuse shows the expected rating, style and colour; a terminal and a protective cover appear in the relevant selection dialogs and end-protection lists;
   - saving, reopening and **Reload** keep the component snapshot and recognize the updated library.
6. **Update the library release and records.** For a library release, increment the integer `version` in [`libs/x-components/library.json`](../libs/x-components/library.json), rebuild and verify so `dist-library/x-components.hdlib` carries the new version, and update the source references, nomenclature/reference documentation and `CHANGELOG` in all three languages as applicable. Do not bump the version for documentation, templates or unrelated changes.
7. **Review and commit.** Review the diff for the JSON, SVG, version and documentation together, ensure no placeholder values remain, and commit only after the required checks pass and the change is approved.

## Ready-to-submit checklist

- [ ] Existing component, new component and new variant were chosen deliberately; the identifier is new, permanent and unique across all types.
- [ ] The passport records the source, document designation and check date; part number, manufacturer, series and properties are verified and unknown data is not invented.
- [ ] `type`, category folder and `unit` are correct; `name`, `shortName` and optional `description` are filled in `ru`, `en` and `it`.
- [ ] No unknown root keys or extra pin/slot/contact keys are present; equipment does not mix cable and direct fields.
- [ ] SVG files are in the same category folder, listed in `views`, under 8 MiB and within the safe SVG subset; no script, `foreignObject`, external references or document type declarations remain.
- [ ] Connector contacts match `pins` in the 0–100 projections; equipment nodes, pins and slots reference declared nodes and match the view coordinates; fuse rating, style and colour are consistent.
- [ ] `npm run library:build` and both `npm run library:verify` forms pass; the component count changed as expected and `dist-library/x-components.hdlib` was rebuilt.
- [ ] `npm test -- tests/component-library.test.ts tests/component-rules.test.ts` passes.
- [ ] The component is checked in the editor on the formboard, schematic, catalogue and BOM, including save, reopen and reload.
- [ ] The X-Components version is incremented for a library release, and documentation, sources and changelog are updated in all three languages.
- [ ] The diff is reviewed and contains no template placeholder or unrelated change.

## Common errors and verifier messages

| Message or symptom                                                                                                                                                                                       | Likely cause and fix                                                                                                                                                                                                   |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Invalid component descriptor: <file>: ...`                                                                                                                                                              | JSON Schema violation: missing required field, unknown root key, wrong `unit` or `type`, empty localized text or invalid `views`. Read the Ajv path and message, then fix the descriptor.                              |
| `Invalid component identifier or order: <id>`                                                                                                                                                            | Leading/trailing whitespace in `id` or an unsafe `order`. Trim the id and use a non-negative safe integer for `order`.                                                                                                 |
| `Duplicate library component: <id>`                                                                                                                                                                      | Another JSON in any category already uses the id. Choose a new permanent id; ids are unique across all types.                                                                                                          |
| `Invalid connector contacts: <id> (wireSide\|latchSide\|topSide)`                                                                                                                                        | A projection repeats or misses a pin, or `topSide` names a label not in `pins`. Make `wireSide` and `latchSide` cover every pin once; keep `topSide` labels unique and in `pins`.                                      |
| `Invalid connector pin labels: <id>` or `Invalid terminal compatibility ...: <id>`                                                                                                                       | A pin or compatible terminal identifier contains surrounding whitespace, or `compatibleTerminalIdsByPin` uses an unknown pin. Use trimmed ids and pins declared in `pins`.                                             |
| `Mixed equipment properties: <id>`                                                                                                                                                                       | Direct equipment (`connection` or `fuseSlots`) was mixed with cable fields (`nominalLengthMm`, `outerDiameterMm`, `conductors` or `connector`). Remove the fields of the other form.                                   |
| `Invalid equipment nodes: <id>` or `Invalid equipment node: <id>`                                                                                                                                        | `nodes` is not a non-empty array, or contains an empty or duplicate node. Use a non-empty unique list.                                                                                                                 |
| `Invalid equipment pin: <id>` or `Invalid equipment fuse slot: <id>`                                                                                                                                     | A pin/slot has an extra key, duplicate id, empty id, negative or non-finite coordinate, unknown node, or a slot with `from` equal to `to`. Fix the entry and its node references.                                      |
| `Invalid equipment designation or fuse style: <id>`                                                                                                                                                      | `designationPrefix` or `fuseStyle` is empty or whitespace. Omit the optional field or provide a non-empty value.                                                                                                       |
| `Invalid equipment cable dimensions: <id>`, `Invalid equipment conductors: <id>`, `Invalid equipment conductor: <id>` or `Duplicate equipment conductor ID: <id>`                                        | Cable length/diameter is not positive, conductors are empty, a conductor id is not alphanumeric or is duplicated, a colour is empty, a section is invalid for `mm2`/`awg`, or `func` is not a string.                  |
| `Invalid equipment connector: <id>`, `Invalid equipment connector mapping: <id>` or `Invalid equipment connector reference: <id>`                                                                        | The connector object is malformed, its `pins` keys do not cover every conductor id once with trimmed unique cavity labels, or `componentId` is not a connector in the library / a mapped pin is missing.               |
| `Missing or invalid SVG view: <file>: <view>`                                                                                                                                                            | A view role points to a missing file, to a path with `/` or `\`, to a non-`.svg` name, or the file is in the wrong category folder. Put the file in the same folder and correct `views`.                               |
| `Invalid SVG: <file>: <message>`                                                                                                                                                                         | The SVG exceeds 8 MiB, contains `DOCTYPE`/`ENTITY`, is malformed XML, uses an unsupported element/attribute/style/href, has duplicate or invalid ids, or references an unknown/cyclic/non-local id. Fix the SVG.       |
| `Invalid library manifest`, `Unknown library category`, `Invalid library path`, `Unexpected library entry`, `Unexpected root library file`, `Duplicate library path` or `Library contains no components` | The library structure or manifest is wrong: category not declared, unsupported entry, file in the root other than `library.json`/`component.schema.json`, path collision, or no descriptors. Fix the folder structure. |
| `Invalid conduit diameters: <id>` or `Invalid terminal wire section range: <id>`                                                                                                                         | Shared geometry rule failed: inner diameter must be smaller than outer diameter, and terminal minimum section must not exceed maximum section.                                                                         |
| Missing translations or a component not appearing                                                                                                                                                        | Every localized value needs `ru`, `en` and `it`; missing values fail schema validation and the runtime check. Check that the JSON is in the type's category folder and that `views` is present.                        |
| Component looks misplaced or has the wrong colour/style despite a successful verify                                                                                                                      | The verifier checks ranges, references and safety, not a pixel comparison of SVG and coordinates, nor CSS colour syntax or fuse-style matching. Align geometry, SVG labels and colours manually in the editor preview. |

## JSON templates

The files in [`docs/component-templates/`](component-templates/) are minimal starting points. They are not library entries and are not packed into `.hdlib`; copy one to the category folder and replace all example data.

| Template                                                             | Type and purpose                                                                                                                                                            |
| -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`connector.json`](component-templates/connector.json)               | `connector`: `pins`, 0–100 `wireSide` and `latchSide` projections with contacts, `views` for the two roles, plus optional metadata such as `gender`, `pitchMm` and `color`. |
| [`equipment-cable.json`](component-templates/equipment-cable.json)   | `equipment` with a factory cable: `nominalLengthMm`, `outerDiameterMm` and `conductors`; add the optional `connector` block only when the referenced connector exists.      |
| [`equipment-direct.json`](component-templates/equipment-direct.json) | `equipment` with `connection: "direct"`: `nodes`, `pins` with `node`, `fuseSlots` with `from`/`to`, `designationPrefix`, `fuseStyle`, and `body`/`front` views.             |
| [`fuse.json`](component-templates/fuse.json)                         | `fuse`: `ratedCurrentA`, `style` and `color` with a `top` view.                                                                                                             |
| [`terminal.json`](component-templates/terminal.json)                 | `terminal`: `kind`, dimensions, wire section range and `side`/`top` views.                                                                                                  |
| [`cover.json`](component-templates/cover.json)                       | Protective cover with `type: "boot"`, cover properties and `side`/`opening` views; `cover` is the document name, not a schema type.                                         |

For equipment with a factory cable, the optional connector block maps each conductor id to a distinct cavity label of an existing connector component:

```json
"connector": {
  "componentId": "example-connector-2p",
  "pins": { "1": "1", "2": "2" }
}
```

Every conductor must have one entry in `pins`, the referenced component must have `type: "connector"`, and each mapped label must exist in that connector's `properties.pins`. Without a verified connector, omit the block.
