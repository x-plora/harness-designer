import { describe, expect, it } from "vitest";
import { verifyGeometry } from "../shared/component-library.mjs";
import {
  componentById,
  componentName,
  componentShortName,
  componentViewPath,
  isLibraryComponent,
  libraryComponents,
} from "@/core/component-library";
import {
  assignTypedConnector,
  connectorAssignmentPins,
  connectorCatalogueChoices,
  connectorTypeChoices,
  connectorTypeForTable,
  placeCatalogueConnector,
  placeTypedConnector,
} from "@/core/connector-types";
import { addUserComponent, catalogOf, fieldColumn } from "@/core/catalog";
import {
  activeConnectorEndProtection,
  connectorHeatShrinkChoices,
  connectorTerminalChoices,
  setConnectorEndProtection,
} from "@/core/connector-end-protection";
import { catalogTable } from "@/core/factories";
import { copySelection, pasteClipping } from "@/core/clipboard";
import { Store } from "@/core/store";
import { findAll, replaceAt, DEFAULT_FIND_OPTIONS } from "@/core/find";
import { emptyDoc, normalizeDoc, tableColumns, tableForNode } from "@/core/doc";
import type { HarnessDoc } from "@/core/types";
import { serializeDoc } from "@/io/file";
import { t } from "@/i18n";
import { connectorDisplayLabel } from "@/render/connector-projections";

const artwork = import.meta.glob<string>("../libs/x-components/*/*.svg", {
  eager: true,
  import: "default",
  query: "?raw",
});

describe("shared component library verifier", () => {
  it("rejects extra pin and slot keys, duplicate ids and unknown node references", () => {
    const valid = structuredClone(componentById("bp-2-01")!);
    expect(() => verifyGeometry(valid)).not.toThrow();
    const invalid = (
      target: "pins" | "fuseSlots",
      index: number,
      patch: Record<string, unknown>,
    ): unknown => {
      const descriptor = structuredClone(valid) as unknown as Record<string, unknown>;
      const properties = descriptor.properties as Record<string, unknown>;
      const items = [...(properties[target] as Record<string, unknown>[])];
      items[index] = { ...items[index], ...patch };
      properties[target] = items;
      return descriptor;
    };
    expect(() => verifyGeometry(invalid("pins", 0, { extra: true }))).toThrow(/equipment pin/i);
    expect(() => verifyGeometry(invalid("fuseSlots", 0, { extra: true }))).toThrow(/equipment fuse slot/i);
    expect(() => verifyGeometry(invalid("pins", 1, { id: "A1.1" }))).toThrow(/equipment pin/i);
    expect(() => verifyGeometry(invalid("fuseSlots", 1, { id: "F1" }))).toThrow(/equipment fuse slot/i);
    expect(() => verifyGeometry(invalid("pins", 0, { node: "missing" }))).toThrow(/equipment pin/i);
    expect(() => verifyGeometry(invalid("fuseSlots", 0, { from: "missing" }))).toThrow(
      /equipment fuse slot/i,
    );
    expect(() => verifyGeometry(invalid("fuseSlots", 0, { to: "A1" }))).toThrow(/equipment fuse slot/i);
  });
});

describe("X-Components library", () => {
  it("loads localized descriptors and resolves every bundled SVG", () => {
    expect(new Set(libraryComponents.map(({ id }) => id)).size).toBe(libraryComponents.length);
    expect(new Set(libraryComponents.map(({ type }) => type))).toEqual(
      new Set([
        "connector",
        "terminal",
        "conduit",
        "tape",
        "fitting",
        "boot",
        "insulator",
        "fuse",
        "heat-shrink",
        "wire",
        "equipment",
      ]),
    );
    const referenced = new Set<string>();
    for (const component of libraryComponents) {
      for (const locale of ["ru", "en", "it"] as const) {
        expect(component.name[locale].trim()).not.toBe("");
        expect(component.shortName[locale].trim()).not.toBe("");
      }
      for (const role of Object.keys(component.views)) {
        const path = `../libs/x-components/${componentViewPath(component.id, role)}`;
        expect(artwork[path]).toContain("<svg");
        referenced.add(path);
      }
    }
    expect(referenced).toEqual(new Set(Object.keys(artwork)));
    expect(componentById("aptiv-33504115-black")?.partNumber).toBe("33504115");
    expect(componentById("din43650-c-8mm")?.name.ru).toContain("датчика давления");
    expect(componentById("sb202-l")?.name.ru).toContain("электромагнитного клапана");
    expect(componentViewPath("tape", "preview")).toBe("tapes/Automotive_cloth_tape.svg");
    expect(componentViewPath("0600420", "front")).toBe("fuses/UNIVAL_Norma_front.svg");
    expect(componentViewPath("0600460", "side")).toBe("fuses/UNIVAL_Norma_side.svg");
    expect(componentViewPath("heat-shrink-adhesive", "preview")).toBe(
      "protections/Heat_shrink_adhesive_lined_heated.svg",
    );
    expect(componentViewPath("heat-shrink-unlined", "preview")).toBe(
      "protections/Heat_shrink_unlined_heated.svg",
    );
    expect(componentViewPath("НШВИ 1,0-8", "preview")).toBe("terminals/NSHVI.svg");
    expect(componentViewPath("НШВИ 2,5-8", "preview")).toBe("terminals/NSHVI.svg");
    expect(componentName("unlisted", "manual")).toBe("manual");
    expect(componentShortName("unlisted")).toBe("unlisted");
  });

  it("places the five-contact Bosch diode socket with its own artwork and compatibility metadata", () => {
    const doc = emptyDoc();
    const id = "bosch-3334485008-diode";
    const pins = ["30", "85", "86", "87", "87a"];
    const properties = {
      pins,
      diode: true,
      compatibleTerminalIds: ["1/02505-02"],
    };
    const descriptor = componentById(id)!;
    expect(descriptor).toMatchObject({ properties });
    expect(componentViewPath(id, "wireSide")).toBe("connectors/Bosch_3334485008_rear_diode.svg");
    expect(componentViewPath(id, "latchSide")).toBe("connectors/Bosch_3334485008_front_diode.svg");
    expect(componentById("bosch-3334485008")?.properties.compatibleTerminalIds).toEqual(["1/02505-02"]);

    for (const invalid of [
      { compatibleTerminalIds: [] },
      { compatibleTerminalIds: ["1/02505-02", "1/02505-02"] },
      { compatibleTerminalIds: [" "] },
      { compatibleTerminalIdsByPin: { "99": ["G155"] } },
      { compatibleTerminalIdsByPin: { "30": [] } },
      { compatibleTerminalIdsByPin: { "30": "G155" } },
      { thirdView: "side", topSide: undefined },
    ]) {
      expect(
        isLibraryComponent({ ...descriptor, properties: { ...descriptor.properties, ...invalid } }),
      ).toBe(false);
    }
    expect(
      isLibraryComponent({
        ...descriptor,
        properties: { ...descriptor.properties, compatibleTerminalIdsByPin: { "30": ["G155"] } },
      }),
    ).toBe(true);
    expect(
      isLibraryComponent({
        ...descriptor,
        properties: { ...descriptor.properties, terminalSelection: { kind: "male", widthMm: 6.3 } },
      }),
    ).toBe(false);

    const definition = connectorTypeChoices(doc).find((type) => type.id === id)!;
    expect(definition.pins).toEqual(pins);
    expect(definition.wireSide.contacts.map(({ label }) => label)).toEqual(pins);
    expect(definition.latchSide.contacts.map(({ label }) => label)).toEqual(pins);
    expect(definition.latchSide.contacts.find(({ label }) => label === "85")!.x).toBeLessThan(
      definition.latchSide.contacts.find(({ label }) => label === "86")!.x,
    );
    expect(definition.wireSide.contacts.find(({ label }) => label === "85")!.x).toBeGreaterThan(
      definition.wireSide.contacts.find(({ label }) => label === "86")!.x,
    );

    const { table } = placeTypedConnector(doc, t, definition, { x: 0, y: 0 }, { x: 0, y: 0 });
    expect(table.rows.map((row) => row[tableColumns(table).cavity!])).toEqual(pins);
    const saved = JSON.parse(serializeDoc(doc)) as HarnessDoc;
    const savedPart = saved.components?.find((component) => component.id === id);
    expect(savedPart).toMatchObject({ properties });
    for (const role of ["wireSide", "latchSide"]) expect(savedPart?.artwork?.[role]).toContain("<svg");
    const reopened = normalizeDoc(saved);
    expect(reopened.connectorTypes?.find((type) => type.id === id)).toEqual(definition);
  });

  it("makes the five new heat-shrink sizes available for end protection", () => {
    const choices = connectorHeatShrinkChoices(emptyDoc()).map(({ id }) => id);
    for (const [id, adhesiveLined, expandedDiameterMm, recoveredDiameterMm, shrinkRatio, color] of [
      ["heat-shrink-adhesive-black-4-1", true, 4, 1, 4, "black"],
      ["heat-shrink-adhesive-black-6-1p5", true, 6, 1.5, 4, "black"],
      ["heat-shrink-adhesive-black-24-6", true, 24, 6, 4, "black"],
      ["heat-shrink-unlined-green-3-1p5", false, 3, 1.5, 2, "green"],
      ["heat-shrink-unlined-green-4-2", false, 4, 2, 2, "green"],
    ] as const) {
      expect(choices).toContain(id);
      expect(componentById(id)).toMatchObject({
        type: "heat-shrink",
        unit: "piece",
        properties: {
          adhesiveLined,
          expandedDiameterMm,
          recoveredDiameterMm,
          shrinkRatio,
          color,
          orderMultipleM: 1,
        },
      });
      expect(componentViewPath(id, "preview")).toBe(
        adhesiveLined
          ? "protections/Heat_shrink_adhesive_lined_heated.svg"
          : "protections/Heat_shrink_unlined_heated.svg",
      );
    }
  });

  it("converts legacy connector and protection assignments to one saved component section", () => {
    const doc = emptyDoc();
    const definition = connectorTypeChoices(doc).find(({ id }) => id === "delphi-15300027")!;
    const { node, table } = placeTypedConnector(doc, t, definition, { x: 0, y: 0 }, { x: 0, y: 0 });
    const { node: peer } = placeTypedConnector(doc, t, definition, { x: 100, y: 0 }, { x: 100, y: 0 });
    doc.segments.push({
      id: "route",
      a: node.id,
      b: peer.id,
      len: "100 mm",
      refs: "",
      protection: ["tape", "4P904", "custom-layer"],
    });
    node.endProtection = { bootId: "RTI-102M", contacts: [] };
    const original = normalizeDoc(JSON.parse(JSON.stringify(doc)));
    const before = structuredClone(original);
    const saved = JSON.parse(serializeDoc(original)) as HarnessDoc;

    expect(saved.connectorTypes).toBeUndefined();
    expect(saved.components?.map(({ id }) => id).sort()).toEqual(
      ["delphi-15300027", "tape", "4P904", "RTI-102M"].sort(),
    );
    expect(saved.components?.find(({ id }) => id === definition.id)).toMatchObject({
      schemaVersion: 1,
      type: "connector",
      partNumber: definition.partNumber,
      properties: { pins: definition.pins, wireSide: definition.wireSide, latchSide: definition.latchSide },
    });
    expect(saved.tables.find(({ id }) => id === table.id)?.connectorTypeId).toBe(definition.id);
    expect(saved.segments).toEqual(original.segments);
    expect(saved.nodes).toEqual(original.nodes);
    expect(original).toEqual(before);

    const reopened = normalizeDoc(saved);
    expect(reopened.connectorTypes).toEqual(original.connectorTypes);
    expect(reopened.tables).toEqual(original.tables);
    expect(reopened.segments).toEqual(original.segments);
    expect(JSON.parse(serializeDoc(reopened))).toEqual(saved);
  });

  it("preserves a custom stored connector with a built-in ID and different geometry", () => {
    const doc = emptyDoc();
    const definition = structuredClone(connectorTypeChoices(doc)[0]!);
    definition.name = "My connector variant";
    definition.wireSide.contacts[0]!.x = 17;
    placeTypedConnector(doc, t, definition, { x: 0, y: 0 }, { x: 0, y: 0 });
    const saved = JSON.parse(serializeDoc(doc)) as HarnessDoc;
    expect(saved.connectorTypes).toBeUndefined();
    expect(saved.components?.[0]).toMatchObject({ properties: { wireSide: definition.wireSide } });
    expect(normalizeDoc(saved).connectorTypes).toEqual([definition]);
  });

  it("uses valid saved connector names in preference to the bundled labels", () => {
    const doc = emptyDoc();
    const definition = connectorTypeChoices(doc)[0]!;
    const descriptor = structuredClone(componentById(definition.id)!);
    const names = { ru: "My full name", en: "My full name", it: "My full name" };
    const shortNames = { ru: "My label", en: "My label", it: "My label" };
    const components = [
      { ...descriptor, type: "terminal", name: names, shortName: shortNames },
      { ...descriptor, name: names, shortName: shortNames },
    ];
    expect(connectorDisplayLabel(definition, components, "name")).toBe("My full name");
    expect(connectorDisplayLabel(definition, components, "shortName")).toBe("My label");
    expect(connectorDisplayLabel(definition, components.slice(0, 1), "name")).toBe(
      componentName(definition.id),
    );
    expect(connectorDisplayLabel(definition, [{ ...components[1]!, properties: {} }], "name")).toBe(
      componentName(definition.id),
    );
  });

  it("keeps independent legacy connector and terminal IDs and omits unknown optional fields", () => {
    const doc = emptyDoc();
    const definition = structuredClone(connectorTypeChoices(doc)[0]!);
    definition.id = "G155";
    definition.name = "Custom G155 connector";
    definition.manufacturer = "";
    definition.series = "";
    definition.partNumber = "";
    placeTypedConnector(doc, t, definition, { x: 0, y: 0 }, { x: 0, y: 0 });
    doc.nodes.push({
      id: "bare",
      name: "Bare",
      x: 50,
      y: 0,
      kind: "connector",
      style: "pin",
      refs: "",
      endProtection: {
        contacts: [
          {
            contactId: "",
            terminalId: "G155",
            insulatorId: "G155-insulator",
            heatShrink: { mode: "terminal" },
          },
        ],
      },
    });
    const saved = JSON.parse(serializeDoc(doc)) as HarnessDoc;
    expect(
      saved.components
        ?.filter(({ id }) => id === "G155")
        .map(({ type }) => type)
        .sort(),
    ).toEqual(["connector", "terminal"]);
    const connector = saved.components?.find(({ type }) => type === "connector");
    expect(connector).not.toHaveProperty("manufacturer");
    expect(connector).not.toHaveProperty("series");
    expect(saved.components?.map(({ id }) => id)).toContain("G155-insulator");
    expect(saved.components?.map(({ id }) => id)).toContain("heat-shrink");
    const reopened = normalizeDoc(saved);
    expect(reopened.connectorTypes).toEqual([definition]);
    expect(reopened.nodes.find(({ id }) => id === "bare")?.endProtection).toEqual(
      doc.nodes.at(-1)?.endProtection,
    );
    expect((JSON.parse(serializeDoc(reopened)) as HarnessDoc).components).toEqual(saved.components);
  });

  it("moves old user parts, including unused definitions and unknown assignments, into portable components", () => {
    const store = new Store();
    const legacy = {
      ...emptyDoc(),
      nodes: [{ id: "n1", name: "C1", kind: "connector", style: "plug" }],
      tables: [
        {
          id: "h",
          kind: "housings",
          rows: [
            ["Manual", "2", "CUSTOM", "Vendor", "Series", "", "Notes", "0", "", "Extra"],
            ["Spare", "", "SPARE"],
          ],
          symbols: { Manual: "plug" },
        },
        {
          id: "t",
          node: "n1",
          kind: "table",
          title: "C1",
          head: ["Cavity", "Dest", "Termination"],
          housing: "Unlisted housing",
          rows: [
            ["A", "", "Custom clamp"],
            ["B", "", ""],
          ],
        },
      ],
    };
    store.load(normalizeDoc(legacy, true)); // the same two-stage input used by browser autosave startup
    expect(store.doc.componentAssignments).toBe(true);
    expect(store.doc.tables.find(({ id }) => id === "t")?.connectorTypeId).toBeDefined();
    const custom = connectorCatalogueChoices(store.doc).filter((choice) => "legacy" in choice);
    expect(custom.map(({ name }) => name)).toEqual(
      expect.arrayContaining(["Manual", "Spare", "Unlisted housing"]),
    );
    const manual = store.doc.components?.find((part) => part.partNumber === "CUSTOM");
    const original = manual?.properties as { legacyCatalogRow?: string[] } | undefined;
    expect(original?.legacyCatalogRow).toEqual(expect.arrayContaining(["Notes", "Extra"]));
    expect(catalogOf(store.doc, "housings")?.rows.map((row) => row[0])).toEqual(["Unlisted housing"]);
    const node = store.doc.nodes[0]!;
    expect(activeConnectorEndProtection(store.doc, node).contacts).toMatchObject([
      { label: "A", terminal: { name: "Custom clamp" } },
    ]);
    const snapshot = JSON.parse(serializeDoc(store.doc)) as HarnessDoc;
    const reopened = new Store();
    reopened.load(snapshot);
    expect(JSON.parse(serializeDoc(reopened.doc))).toEqual(snapshot);
  });

  it("retains typed connector row labels and custom metadata without creating a spurious conflict", () => {
    const doc = emptyDoc();
    const type = connectorTypeChoices(doc)[0]!;
    const { table } = placeTypedConnector(doc, t, type, { x: 0, y: 0 }, { x: 0, y: 0 });
    const catalog = catalogOf(doc, "housings")!;
    catalog.rows[0]![0] = "Custom alias";
    catalog.rows[0]![fieldColumn("housings", "description")] = "Original user notes";
    catalog.rows[0]!.push("Extra field");
    table.housing = "Custom alias";
    const store = new Store();
    store.load(doc);
    const restored = store.doc.tables.find(({ id }) => id === table.id)!;
    expect(restored.connectorTypeId).toBe(type.id);
    expect(restored.legacyHousingId).toBeUndefined();
    expect(catalogOf(store.doc, "housings")?.rows[0]).toEqual(
      expect.arrayContaining(["Custom alias", "Original user notes", "Extra field"]),
    );
    const saved = store.doc.components?.find(({ id }) => id === type.id)?.properties as
      { legacyCatalogRow?: string[] } | undefined;
    expect(saved?.legacyCatalogRow).toContain("Original user notes");
  });

  it("creates a saved user component, assigns it in one edit, and projects terminal cells/report without duplicate assignment", () => {
    const store = new Store();
    store.load(emptyDoc());
    let nodeId = "";
    expect(
      store.edit((doc) => {
        const part = addUserComponent(
          doc,
          "housings",
          { name: "Manual housing", partNumber: "H-01", cavities: "2" },
          "plug",
        )!;
        expect(addUserComponent(doc, "housings", { name: "manual housing" }, "plug")).toBeUndefined();
        const choice = connectorCatalogueChoices(doc).find(({ id }) => id === part.id)!;
        expect(choice).toMatchObject({ legacy: true, cavities: 2 });
        expect(choice).not.toHaveProperty("wireSide");
        const { node } = placeCatalogueConnector(doc, t, choice, { x: 0, y: 0 }, { x: 0, y: 0 });
        nodeId = node.id;
      }),
    ).toBe(true);
    const contact = store.doc.contacts!.find((entry) => entry.nodeId === nodeId)!;
    expect(contact).toBeDefined();
    expect(
      store.edit((doc) => {
        const part = addUserComponent(
          doc,
          "terminations",
          { name: "Custom contact", partNumber: "T-1" },
          "pin",
        )!;
        expect(connectorTerminalChoices(doc).some(({ id }) => id === part.id)).toBe(true);
        doc.tables.push(catalogTable(t, "terminations", 100, 100));
        expect(
          setConnectorEndProtection(doc, nodeId, {
            contacts: [{ contactId: contact.id, terminalId: part.id }],
          }),
        ).toBe(true);
      }),
    ).toBe(true);
    expect(catalogOf(store.doc, "terminations")?.rows[0]?.[fieldColumn("terminations", "quantity")]).toBe(
      "1",
    );
    const hits = findAll(store.doc, "Custom contact", DEFAULT_FIND_OPTIONS);
    expect(hits.length).toBeGreaterThan(1);
    for (const target of hits)
      expect(replaceAt(store.doc, target, "Custom contact", "Edited", DEFAULT_FIND_OPTIONS)).toBe(false);
    expect(store.undo()).toBe(true);
    expect(connectorTerminalChoices(store.doc).some(({ name }) => name === "Custom contact")).toBe(false);
    expect(store.redo()).toBe(true);
    const reopened = new Store();
    reopened.load(JSON.parse(serializeDoc(store.doc)));
    expect(reopened.doc.contacts?.find(({ id }) => id === contact.id)).toBeDefined();
    expect(catalogOf(reopened.doc, "terminations")?.rows[0]?.[fieldColumn("terminations", "quantity")]).toBe(
      "1",
    );
  });

  it("migrates orphan table terminal declarations on attachment and retains imported unwired contact assignments", () => {
    const store = new Store();
    store.load({
      nodes: [{ id: "n1", kind: "connector", name: "C1", style: "plug" }],
      tables: [
        {
          id: "orphan",
          kind: "table",
          title: "Independent",
          head: ["Cavity", "Dest", "Termination"],
          rows: [["1", "", "Old clamp"]],
        },
      ],
    });
    expect(store.doc.nodes[0]?.endProtection).toBeUndefined();
    const table = store.doc.tables[0]!;
    expect(table.rows[0]?.[tableColumns(table).termination!]).toBe("Old clamp");
    expect(
      store.edit((doc) => {
        const table = doc.tables[0]!;
        table.node = "n1";
        table.title = "C1";
      }),
    ).toBe(true);
    expect(activeConnectorEndProtection(store.doc, store.doc.nodes[0]!).contacts).toMatchObject([
      { label: "1", terminal: { name: "Old clamp" } },
    ]);
    expect(
      store.edit((doc) => {
        const table = doc.tables[0]!;
        const columns = tableColumns(table);
        const row = Array<string>(table.head!.length).fill("");
        row[columns.cavity!] = "2";
        row[columns.termination!] = "CSV contact";
        table.rows.push(row);
      }),
    ).toBe(true);
    expect(activeConnectorEndProtection(store.doc, store.doc.nodes[0]!).contacts).toMatchObject([
      { label: "1", terminal: { name: "Old clamp" } },
      { label: "2", terminal: { name: "CSV contact" } },
    ]);
  });

  it("preserves separate legacy aliases and their metadata when two connectors share a typed snapshot", () => {
    const legacy = emptyDoc();
    const type = connectorTypeChoices(legacy).find(({ id }) => id === "delphi-15300027")!;
    const first = placeTypedConnector(legacy, t, type, { x: 10, y: 20 }, { x: 0, y: 0 });
    const second = placeTypedConnector(legacy, t, type, { x: 80, y: 30 }, { x: 0, y: 0 });
    const catalog = catalogOf(legacy, "housings")!;
    const row = catalog.rows[0]!;
    const description = fieldColumn("housings", "description");
    const firstRow = [...row];
    firstRow[0] = "my alias first";
    firstRow[description] = "first custom description";
    const secondRow = [...row];
    secondRow[0] = "my alias second";
    secondRow[description] = "second custom description";
    catalog.rows = [firstRow, secondRow];
    first.table.housing = firstRow[0];
    second.table.housing = secondRow[0];
    const store = new Store();
    store.load(legacy);
    const a = tableForNode(store.doc, first.node.id)!;
    const b = tableForNode(store.doc, second.node.id)!;
    expect(a.connectorTypeId).toBe(type.id);
    expect(b.connectorTypeId).not.toBe(a.connectorTypeId);
    expect([a.housing, b.housing]).toEqual(["my alias first", "my alias second"]);
    expect([a.legacyHousingId, b.legacyHousingId]).toEqual([undefined, undefined]);
    for (const table of [a, b]) {
      const snapshot = connectorTypeForTable(store.doc, table)!;
      expect(snapshot.pins).toEqual(type.pins);
      expect(snapshot.wireSide).toEqual(type.wireSide);
      expect(snapshot.latchSide).toEqual(type.latchSide);
    }
    expect(
      catalogOf(store.doc, "housings")?.rows.map((entry) => [
        entry[0],
        entry[description],
        entry[fieldColumn("housings", "quantity")],
      ]),
    ).toEqual([
      ["my alias first", "first custom description", "1"],
      ["my alias second", "second custom description", "1"],
    ]);
    const saved = JSON.parse(serializeDoc(store.doc)) as HarnessDoc;
    const reopened = new Store();
    reopened.load(saved);
    expect(JSON.parse(serializeDoc(reopened.doc))).toEqual(saved);
    const descriptors = saved.components?.filter(
      ({ id }) => id === a.connectorTypeId || id === b.connectorTypeId,
    );
    expect(
      descriptors
        ?.map((part) => (part.properties as { legacyCatalogRow: string[] }).legacyCatalogRow[description])
        .sort(),
    ).toEqual(["first custom description", "second custom description"]);
  });

  it("keeps copied terminal assignments with independent contact IDs when the node also has a boot", () => {
    const store = new Store();
    store.load(emptyDoc());
    const type = connectorTypeChoices(store.doc).find(({ id }) => id === "iso1724-7p-plug")!;
    let nodeId = "";
    let tableId = "";
    expect(
      store.edit((doc) => {
        const { node, table } = placeTypedConnector(doc, t, type, { x: 0, y: 0 }, { x: 0, y: 0 });
        nodeId = node.id;
        tableId = table.id;
      }),
    ).toBe(true);
    const contact = store.doc.contacts!.find(
      (candidate) => candidate.nodeId === nodeId && candidate.cavity === "2",
    )!;
    let terminal = "";
    expect(
      store.edit((doc) => {
        const part = addUserComponent(doc, "terminations", { name: "my ring" }, "ring")!;
        terminal = part.id;
        doc.tables.push(catalogTable(t, "terminations", 100, 100));
        expect(
          setConnectorEndProtection(doc, nodeId, {
            bootId: "RTI-102M",
            contacts: [{ contactId: contact.id, terminalId: terminal }],
          }),
        ).toBe(true);
      }),
    ).toBe(true);
    const clipping = copySelection(store.doc, [
      { type: "node", id: nodeId },
      { type: "table", id: tableId },
    ]);
    expect(
      store.edit((doc) => {
        pasteClipping(doc, clipping, { x: 200, y: 200 }, false);
      }),
    ).toBe(true);
    const copied = store.doc.nodes.find(({ id }) => id !== nodeId)!;
    expect(copied.endProtection?.bootId).toBe("RTI-102M");
    const copiedContact = store.doc.contacts!.find(
      (candidate) => candidate.nodeId === copied.id && candidate.cavity === "2",
    )!;
    expect(copiedContact.id).not.toBe(contact.id);
    expect(copied.endProtection?.contacts).toEqual([{ contactId: copiedContact.id, terminalId: terminal }]);
    const table = tableForNode(store.doc, copied.id)!;
    const cols = tableColumns(table);
    expect(table.rows.find((row) => row[cols.cavity!] === "2")?.[cols.termination!]).toBe("my ring");
    expect(catalogOf(store.doc, "terminations")?.rows[0]?.[fieldColumn("terminations", "quantity")]).toBe(
      "2",
    );
    expect(store.undo()).toBe(true);
    expect(store.doc.nodes).toHaveLength(1);
    expect(catalogOf(store.doc, "terminations")?.rows[0]?.[fieldColumn("terminations", "quantity")]).toBe(
      "1",
    );
    expect(store.redo()).toBe(true);
    expect(store.doc.nodes.find(({ id }) => id === copied.id)?.endProtection?.contacts[0]?.contactId).toBe(
      copiedContact.id,
    );
  });

  it("requires a mapping for a protected bare end without wires and preserves the assignment on a new contact", () => {
    const store = new Store();
    store.load({
      nodes: [
        {
          id: "bare",
          name: "C1",
          kind: "connector",
          style: "none",
          endProtection: {
            bootId: "RTI-102M",
            contacts: [
              {
                contactId: "",
                terminalId: "G155",
                insulatorId: "G155-insulator",
                heatShrink: { mode: "terminal" },
              },
            ],
          },
        },
      ],
    });
    expect(store.doc.contacts).toEqual([]);
    expect(connectorAssignmentPins(store.doc, "C1")).toEqual([{ label: "", required: true }]);
    const type = connectorTypeChoices(store.doc).find(({ id }) => id === "iso1724-7p-plug")!;
    expect(assignTypedConnector(store.doc, t, "C1", type, new Map())).toBe(false);
    expect(
      store.edit((doc) => {
        expect(assignTypedConnector(doc, t, "C1", type, new Map([["", "2"]]))).toBe(true);
      }),
    ).toBe(true);
    const mapped = store.doc.contacts!.find(({ cavity }) => cavity === "2")!;
    expect(store.doc.contacts?.filter(({ cavity }) => cavity === "2")).toHaveLength(1);
    expect(store.doc.nodes[0]?.endProtection).toMatchObject({
      bootId: "RTI-102M",
      contacts: [
        {
          contactId: mapped.id,
          terminalId: "G155",
          insulatorId: "G155-insulator",
          heatShrink: { mode: "terminal" },
        },
      ],
    });
    expect(
      activeConnectorEndProtection(store.doc, store.doc.nodes[0]!).contacts.find(
        ({ contactId }) => contactId === mapped.id,
      )?.terminal?.id,
    ).toBe("G155");
    const saved = JSON.parse(serializeDoc(store.doc)) as HarnessDoc;
    const reopened = new Store();
    reopened.load(saved);
    expect(reopened.doc.nodes[0]?.endProtection).toEqual(store.doc.nodes[0]?.endProtection);
    expect(reopened.doc.contacts?.some(({ id }) => id === mapped.id)).toBe(true);
    expect(store.undo()).toBe(true);
    expect(store.doc.nodes[0]?.endProtection?.contacts[0]?.contactId).toBe("");
    expect(store.redo()).toBe(true);
    expect(store.doc.nodes[0]?.endProtection?.contacts[0]?.contactId).toBe(mapped.id);
  });
});
