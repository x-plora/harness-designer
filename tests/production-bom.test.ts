import { afterEach, describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import { readLibrarySource } from "../shared/component-library.mjs";
import {
  componentSnapshot,
  isLibraryComponent,
  setLibraryComponents,
  type LibraryComponent,
} from "@/core/component-library";
import { connectorTypeChoices, placeTypedConnector } from "@/core/connector-types";
import { documentComponentChoices, storeComponentSnapshot } from "@/core/document-components";
import { emptyDoc } from "@/core/doc";
import {
  assignWireMaterial,
  buildBomReport,
  createProductionComponent,
  extraMaterialUnit,
  heatShrinkTargets,
} from "@/core/production-bom";
import { productionSettings } from "@/core/production-settings";
import { approveWireCut } from "@/core/wire-cut";
import { Store } from "@/core/store";
import type { HarnessDoc, PhysicalWire } from "@/core/types";
import { serializeDoc } from "@/io/file";
import { t } from "@/i18n";
import {
  mergeConnectorEndGroups,
  setConnectorEndProtection,
  splitConnectorEndGroup,
} from "@/core/connector-end-protection";
import { buildProtectionSpecification } from "@/core/protection-specification";
import { sharedTerminationHarness } from "./fixtures/production-harness";

const { components: original } = await readLibrarySource(
  fileURLToPath(new URL("../libs/x-components/", import.meta.url)),
);
afterEach(() => setLibraryComponents(original));

const wireMaterial = {
  type: "wire" as const,
  name: "Fixture wire",
  partNumber: "W",
  manufacturer: "Fixture maker",
  orderMultiple: 1,
  properties: { wireType: "TXL", color: "red", section: 0.5, sectionUnit: "mm2" as const },
};
function wire(id: string, from: string, to: string): PhysicalWire {
  return {
    id,
    from,
    to,
    label: id,
    color: "RD",
    section: "0,5",
    type: "txl",
    func: "",
    cutSettings: { startMm: 15, endMm: 25, extraMm: 10 },
  };
}

function harness(): HarnessDoc {
  return {
    ...emptyDoc(),
    componentAssignments: true,
    nodes: [
      { id: "a", kind: "connector", name: "A", style: "ring", refs: "", x: 0, y: 0 },
      { id: "b", kind: "connector", name: "B", style: "ring", refs: "", x: 600, y: 0 },
    ],
    segments: [{ id: "s", a: "a", b: "b", len: "600 mm", lengthSource: "measured", refs: "" }],
    contacts: [
      { id: "ca", owner: "A", cavity: "", nodeId: "a" },
      { id: "cb", owner: "B", cavity: "", nodeId: "b" },
    ],
    wires: [wire("w1", "ca", "cb"), wire("w2", "ca", "cb")],
  };
}

function row(doc: HarnessDoc, id: string) {
  const table = buildBomReport(doc, t).tables[0]!;
  const entry = table.rows.find((row) => row[0] === id);
  expect(entry).toBeDefined();
  return Object.fromEntries(table.columns.map(({ id }, index) => [id, entry![index]]));
}

describe("production BOM", () => {
  it("counts E28 and E32 by explicit physical groups, preserving independent legacy assignments and shrink lengths", () => {
    const store = new Store();
    store.load(sharedTerminationHarness());
    const quantities = () =>
      Object.fromEntries(
        buildProtectionSpecification(store.doc).map(({ productId, quantity }) => [productId, quantity]),
      );
    expect(quantities()).toMatchObject({
      "4573738526": 3,
      "heat-shrink-adhesive-black-4-1:terminal": 3,
      "4573738527": 2,
      "heat-shrink-adhesive-black-6-1p5:terminal": 2,
      "c2-terminal": 2,
    });
    store.edit((doc) => {
      doc.production = {
        heatShrinkLengths: Object.fromEntries(
          heatShrinkTargets(doc).map((target, index) => [target.key, { terminalMm: (index + 1) * 10 }]),
        ),
      };
      for (const [nodeId, a, b] of [
        ["E28", "W01", "W21"],
        ["E32", "W27", "W28"],
      ] as const) {
        const node = doc.nodes.find(({ id }) => id === nodeId)!;
        const grouping = mergeConnectorEndGroups(
          doc,
          nodeId,
          node.endProtection!,
          `${nodeId}.${a}`,
          `${nodeId}.${b}`,
        )!;
        expect(grouping).not.toBeNull();
        expect(setConnectorEndProtection(doc, nodeId, grouping)).toBe(true);
      }
    });
    expect(quantities()).toMatchObject({
      "4573738526": 2,
      "heat-shrink-adhesive-black-4-1:terminal": 2,
      "4573738527": 1,
      "heat-shrink-adhesive-black-6-1p5:terminal": 1,
      "c2-terminal": 2,
    });
    expect(row(store.doc, "4573738526")).toMatchObject({ consumption: 2 });
    expect(row(store.doc, "4573738527")).toMatchObject({ consumption: 1 });
    expect(row(store.doc, "c2-terminal")).toMatchObject({ consumption: 2 });
    const lengths = () =>
      Object.values(store.doc.production?.heatShrinkLengths ?? {})
        .map(({ terminalMm }) => terminalMm)
        .sort();
    expect(lengths()).toEqual([10, 30, 40]);
    expect(row(store.doc, "heat-shrink-adhesive-black-4-1")).toMatchObject({ consumption: 0.04 });
    expect(row(store.doc, "heat-shrink-adhesive-black-6-1p5")).toMatchObject({ consumption: 0.04 });
    expect(buildBomReport(store.doc, t).issues.some(({ code }) => code === "bomStaleAssignment")).toBe(false);

    const serialized = serializeDoc(store.doc);
    store.load(JSON.parse(serialized));
    expect(JSON.parse(serializeDoc(store.doc))).toEqual(JSON.parse(serialized));
    const groupId = store.doc.nodes.find(({ id }) => id === "E28")!.endProtection!.groups![0]!.id;
    store.edit((doc) => {
      const node = doc.nodes.find(({ id }) => id === "E28")!;
      const split = splitConnectorEndGroup(doc, node.id, node.endProtection!, groupId, "W21")!;
      expect(split).not.toBeNull();
      expect(setConnectorEndProtection(doc, node.id, split)).toBe(true);
    });
    expect(quantities()).toMatchObject({ "4573738526": 3, "heat-shrink-adhesive-black-4-1:terminal": 3 });
    expect(lengths()).toEqual([10, 10, 30, 40]);
    expect(row(store.doc, "heat-shrink-adhesive-black-4-1")).toMatchObject({ consumption: 0.05 });
    expect(store.undo()).toBe(true);
    expect(JSON.parse(serializeDoc(store.doc))).toEqual(JSON.parse(serialized));
    expect(store.redo()).toBe(true);
    expect(quantities()["4573738526"]).toBe(3);
  });

  it("preserves individual wire shrink pieces and cut lengths through merge and split", () => {
    const doc = sharedTerminationHarness();
    const node = doc.nodes.find(({ id }) => id === "E28")!;
    for (const assignment of node.endProtection!.contacts) {
      assignment.heatShrink = {
        mode: "wires",
        productId: assignment.heatShrink!.productId,
        wireIds: [assignment.contactId.split(".")[1]!],
      };
    }
    doc.production = {
      heatShrinkLengths: Object.fromEntries(
        heatShrinkTargets(doc)
          .filter(({ nodeId }) => nodeId === "E28")
          .map((target, index) => [target.key, { wires: { [target.wireIds[0]!]: (index + 1) * 10 } }]),
      ),
    };
    const merge = mergeConnectorEndGroups(doc, node.id, node.endProtection!, "E28.W01", "E28.W21")!;
    expect(setConnectorEndProtection(doc, node.id, merge)).toBe(true);
    const group = merge.groups![0]!;
    const groupKey = JSON.stringify([node.id, group.id]);
    expect(doc.production.heatShrinkLengths![groupKey]).toEqual({ wires: { W01: 10, W21: 20 } });
    expect(row(doc, "heat-shrink-adhesive-black-4-1")).toMatchObject({ consumption: 0.06 });
    const count = () =>
      buildProtectionSpecification(doc).find(
        ({ productId }) => productId === "heat-shrink-adhesive-black-4-1:wire",
      )?.quantity;
    expect(count()).toBe(3);
    const split = splitConnectorEndGroup(doc, node.id, node.endProtection!, group.id, "W21")!;
    expect(setConnectorEndProtection(doc, node.id, split)).toBe(true);
    expect(doc.production.heatShrinkLengths![groupKey]).toEqual({ wires: { W01: 10 } });
    expect(doc.production.heatShrinkLengths![JSON.stringify([node.id, "E28.W21"])]).toEqual({
      wires: { W21: 20 },
    });
    expect(count()).toBe(3);
    expect(row(doc, "heat-shrink-adhesive-black-4-1")).toMatchObject({ consumption: 0.06 });
  });

  it("counts each parallel wire once using approved cuts, then rounds the grouped purchase quantity", () => {
    const doc = harness();
    const id = createProductionComponent(doc, wireMaterial)!;
    expect(assignWireMaterial(doc, ["w1", "w2"], id)).toBe(true);
    expect(assignWireMaterial(doc, ["w1", "missing"], null)).toBe(false);
    expect(approveWireCut(doc, "w1")).toBe(true);
    expect(approveWireCut(doc, "w2")).toBe(true);
    expect(row(doc, id)).toMatchObject({
      consumption: 1.3,
      knownQuantity: 1.3,
      orderMultiple: 1,
      purchaseQuantity: 2,
    });
    expect(buildBomReport(doc, t).issues.some(({ code }) => code === "bomUnapprovedCut")).toBe(false);

    doc.wires![1]!.cutSettings!.extraMm += 100;
    expect(row(doc, id)).toMatchObject({ consumption: 1.4, purchaseQuantity: 2 });
    expect(buildBomReport(doc, t).issues).toContainEqual(
      expect.objectContaining({ code: "bomUnapprovedCut", blocking: true }),
    );
    doc.wires![1]!.color = "black";
    expect(row(doc, id)).toMatchObject({ purchaseQuantity: null });
    expect(buildBomReport(doc, t).issues).toContainEqual(
      expect.objectContaining({ code: "bomWireMismatch", blocking: true }),
    );
    doc.segments[0]!.len = "";
    expect(row(doc, id)).toMatchObject({ consumption: null, knownQuantity: 0, purchaseQuantity: null });
  });

  it("retains separate library revisions, captures extra parts on edit, and reopens without the catalog", () => {
    const descriptor: LibraryComponent = {
      schemaVersion: 1,
      id: "fixture-wire",
      type: "wire",
      name: { en: "Wire", it: "Filo", ru: "Провод" },
      shortName: { en: "Wire", it: "Filo", ru: "Провод" },
      partNumber: "W",
      manufacturer: "Fixture maker",
      unit: "m",
      properties: { ...wireMaterial.properties, orderMultiple: 1 },
      views: {},
    };
    setLibraryComponents([...original, { descriptor, directory: "wires", artwork: {} }]);
    const store = new Store();
    store.load(harness());
    expect(
      store.edit((doc) => {
        expect(assignWireMaterial(doc, ["w1"], descriptor.id)).toBe(true);
      }),
    ).toBe(true);
    const current = { ...descriptor, properties: { ...descriptor.properties, orderMultiple: 2 } };
    setLibraryComponents([...original, { descriptor: current, directory: "wires", artwork: {} }]);
    const choice = documentComponentChoices(store.doc, "wire").find(({ id }) => id === "fixture-wire~2")!;
    expect(choice).toBeDefined();
    expect(
      store.edit((doc) => {
        expect(assignWireMaterial(doc, ["w2"], choice.id)).toBe(true);
        productionSettings(doc).extraMaterials = [
          { id: "extra", componentId: "4P904", componentType: "conduit", quantity: 0.4 },
        ];
        expect(approveWireCut(doc, "w1")).toBe(true);
        expect(approveWireCut(doc, "w2")).toBe(true);
      }),
    ).toBe(true);
    expect(row(store.doc, descriptor.id)).toMatchObject({ consumption: 0.65, purchaseQuantity: 1 });
    expect(row(store.doc, choice.id)).toMatchObject({ consumption: 0.65, purchaseQuantity: 2 });
    expect(row(store.doc, "4P904")).toMatchObject({ consumption: 0.4, purchaseQuantity: 100 });
    const saved = serializeDoc(store.doc);
    expect(store.undo()).toBe(true);
    expect(store.redo()).toBe(true);
    expect(serializeDoc(store.doc)).toBe(saved);
    setLibraryComponents([]);
    store.load(JSON.parse(saved));
    expect(JSON.parse(serializeDoc(store.doc))).toEqual(JSON.parse(saved));
    expect(row(store.doc, descriptor.id)).toMatchObject({ consumption: 0.65, purchaseQuantity: 1 });
  });

  it("does not replace a missing production snapshot with a newly installed material", () => {
    const descriptor: LibraryComponent = {
      schemaVersion: 1,
      id: "fixture-wire",
      type: "wire",
      name: { en: "Wire", it: "Filo", ru: "Провод" },
      shortName: { en: "Wire", it: "Filo", ru: "Провод" },
      partNumber: "W",
      manufacturer: "Fixture maker",
      unit: "m",
      properties: wireMaterial.properties,
      views: {},
    };
    setLibraryComponents([...original, { descriptor, directory: "wires", artwork: {} }]);
    const doc = harness();
    doc.production = { wireMaterials: { w1: descriptor.id } };
    const store = new Store();
    store.load(doc);
    expect(store.doc.components?.some(({ id }) => id === descriptor.id)).not.toBe(true);
    expect(buildBomReport(store.doc, t).issues).toContainEqual(
      expect.objectContaining({ code: "bomUnknownPart", blocking: true }),
    );
  });

  it("counts contacts, protection and explicit shrink cut lengths without double-counting wire ends", () => {
    const doc = harness();
    const terminal = { ...componentSnapshot("4573738526")!, manufacturer: "Fixture maker" };
    const heatShrink = {
      ...componentSnapshot("heat-shrink-adhesive-black-4-1")!,
      manufacturer: "Fixture maker",
      partNumber: "HS",
    };
    storeComponentSnapshot(doc, terminal);
    const hsId = storeComponentSnapshot(doc, heatShrink);
    storeComponentSnapshot(doc, componentSnapshot("4P904")!);
    doc.nodes[0]!.endProtection = {
      contacts: [
        {
          contactId: "",
          terminalId: terminal.id,
          heatShrink: { mode: "wires", wireIds: ["w1", "w2"], productId: hsId },
        },
      ],
    };
    doc.nodes[1]!.endProtection = {
      contacts: [
        { contactId: "", terminalId: terminal.id, heatShrink: { mode: "terminal", productId: hsId } },
      ],
    };
    doc.segments[0]!.protection = ["4P904"];
    doc.protectionSpecification = { conduitAllowanceMm: 20 };
    const targets = heatShrinkTargets(doc);
    expect(targets.map(({ key, wireIds }) => [key, wireIds])).toEqual([
      [JSON.stringify(["a", ""]), ["w1", "w2"]],
      [JSON.stringify(["b", ""]), []],
    ]);
    doc.production = {
      heatShrinkLengths: { [targets[0]!.key]: { wires: { w1: 20 } }, [targets[1]!.key]: { terminalMm: 30 } },
    };
    expect(row(doc, terminal.id)).toMatchObject({ consumption: 2, purchaseQuantity: 10 });
    expect(row(doc, "4P904")).toMatchObject({ consumption: 0.62, purchaseQuantity: 100 });
    expect(row(doc, hsId)).toMatchObject({ consumption: null, knownQuantity: 0.05, purchaseQuantity: null });
    expect(buildBomReport(doc, t).issues).toContainEqual(
      expect.objectContaining({ code: "bomHeatShrinkLength", blocking: true }),
    );
    doc.production.heatShrinkLengths![targets[0]!.key]!.wires!.w2 = 20;
    expect(row(doc, hsId)).toMatchObject({ consumption: 0.07, orderMultiple: 1, purchaseQuantity: 1 });
    expect(extraMaterialUnit(heatShrink)).toBe("m");
    doc.production.extraMaterials = [
      { id: "extra-shrink", componentId: hsId, componentType: "heat-shrink", quantity: 0.96 },
    ];
    expect(row(doc, hsId)).toMatchObject({ consumption: 1.03, orderMultiple: 1, purchaseQuantity: 2 });
    const report = buildBomReport(doc, t);
    expect(report.tables[0]!.rows.filter((entry) => entry[0] === hsId)).toHaveLength(1);
    expect(
      report.issues.some(({ code }) => code === "bomInvalidMultiple" || code === "bomInvalidQuantity"),
    ).toBe(false);
  });

  it.each([
    ["heat-shrink-adhesive", false, 2],
    ["heat-shrink-adhesive-black-4-1", true, 0.05],
  ] as const)(
    "excludes terminal shrink on an empty typed cavity but preserves occupied and splice ends (%s)",
    (id, requiresLength, consumption) => {
      const doc = emptyDoc();
      const type = connectorTypeChoices(doc).find((item) => item.id === "delphi-15300027")!;
      const { node: a } = placeTypedConnector(doc, t, type, { x: 0, y: 0 }, { x: 0, y: 0 });
      doc.componentAssignments = true;
      doc.nodes.push({ id: "b", kind: "connector", name: "Splice", style: "splice", x: 600, y: 0, refs: "" });
      doc.contacts = [
        { id: "ca", nodeId: a.id, owner: a.name, cavity: "A" },
        { id: "vacant", nodeId: a.id, owner: a.name, cavity: "B" },
        { id: "cb", nodeId: "b", owner: "Splice", cavity: "" },
      ];
      doc.wires = [wire("w1", "ca", "cb")];
      const part = { ...componentSnapshot(id)!, manufacturer: "Fixture maker", partNumber: "HS" };
      storeComponentSnapshot(doc, part);
      const protection = { mode: "terminal" as const, productId: id };
      a.endProtection = {
        contacts: [
          { contactId: "ca", heatShrink: protection },
          { contactId: "vacant", heatShrink: protection },
        ],
      };
      doc.nodes[1]!.endProtection = { contacts: [{ contactId: "", heatShrink: protection }] };
      const targets = heatShrinkTargets(doc);
      expect(
        targets.map(({ contactId, applicable, requiresLength }) => [contactId, applicable, requiresLength]),
      ).toEqual([
        ["ca", true, requiresLength],
        ["vacant", false, requiresLength],
        ["", true, requiresLength],
      ]);
      if (requiresLength)
        doc.production = {
          heatShrinkLengths: {
            [targets[0]!.key]: { terminalMm: 20 },
            [targets[1]!.key]: { terminalMm: 500 },
            [targets[2]!.key]: { terminalMm: 30 },
          },
        };
      expect(row(doc, id)).toMatchObject({ consumption });
      expect(buildBomReport(doc, t).issues).toContainEqual(
        expect.objectContaining({
          code: "bomProtection.staleAssignment",
          blocking: true,
          target: { type: "node", id: a.id },
        }),
      );
    },
  );

  it("counts connector housings per node and accessories only for their applicable saved pins", () => {
    const doc = emptyDoc();
    const type = connectorTypeChoices(doc).find(({ id }) => id === "delphi-15300027")!;
    const { node: a } = placeTypedConnector(doc, t, type, { x: 0, y: 0 }, { x: 0, y: 0 });
    const { node: b } = placeTypedConnector(doc, t, type, { x: 600, y: 0 }, { x: 600, y: 0 });
    doc.componentAssignments = true;
    doc.contacts = [
      { id: "ca", nodeId: a.id, owner: a.name, cavity: "A" },
      { id: "cb", nodeId: b.id, owner: b.name, cavity: "A" },
    ];
    doc.wires = [wire("w1", "ca", "cb")];
    const accessory = (role: "seal" | "plug" | "secondary-lock") =>
      createProductionComponent(doc, {
        type: "accessory",
        name: role,
        partNumber: role,
        manufacturer: "Fixture maker",
        unit: "piece",
        properties: { role },
        orderMultiple: 5,
      })!;
    const seal = accessory("seal");
    const plug = accessory("plug");
    const lock = accessory("secondary-lock");
    doc.production = {
      assemblies: {
        [a.id]: {
          cavities: {
            A: { seal: { mode: "part", componentId: seal } },
            B: { vacant: { mode: "plug", componentId: plug } },
          },
          secondaryLock: { mode: "part", componentId: lock },
        },
        [b.id]: {
          cavities: {
            A: { vacant: { mode: "plug", componentId: plug } },
            B: { vacant: { mode: "plug", componentId: plug } },
          },
        },
      },
      extraMaterials: [{ id: "spare-plug", componentId: plug, componentType: "accessory", quantity: 1 }],
    };
    expect(row(doc, type.id)).toMatchObject({ consumption: 2 });
    expect(row(doc, seal)).toMatchObject({ consumption: 1, purchaseQuantity: 5 });
    expect(row(doc, plug)).toMatchObject({ consumption: 3, purchaseQuantity: 5 });
    expect(row(doc, lock)).toMatchObject({ consumption: 1 });
    expect(buildBomReport(doc, t).issues).toContainEqual(
      expect.objectContaining({ code: "bomStaleAssignment", blocking: true }),
    );
  });

  it("validates wire sections and accessory order multiples, including zero/negative American gauges", () => {
    const doc = emptyDoc();
    const awg = createProductionComponent(doc, {
      ...wireMaterial,
      properties: { ...wireMaterial.properties, sectionUnit: "awg", section: -3 },
    });
    expect(awg).toBeDefined();
    expect(isLibraryComponent(doc.components![0])).toBe(true);
    expect(
      createProductionComponent(doc, {
        ...wireMaterial,
        properties: { ...wireMaterial.properties, section: 0 },
      }),
    ).toBeUndefined();
    expect(
      createProductionComponent(doc, {
        type: "accessory",
        name: "Part",
        partNumber: "P",
        manufacturer: "M",
        unit: "piece",
        properties: { role: "other" },
        orderMultiple: 1.2,
      }),
    ).toBeUndefined();
  });

  it("recognizes a legacy bare plug and an explicitly documented non-terminal connection", () => {
    const doc = harness();
    doc.nodes[0]!.style = "plug";
    doc.nodes[1]!.style = "none";
    const terminal = { ...componentSnapshot("4573738526")!, manufacturer: "Fixture maker" };
    storeComponentSnapshot(doc, terminal);
    doc.nodes[0]!.endProtection = { contacts: [{ contactId: "", terminalId: terminal.id }] };
    doc.production = { crimps: { cb: { method: "other", description: "Fixture test", source: "Fixture" } } };
    const codes = buildBomReport(doc, t).issues.map(({ code }) => code);
    expect(codes).not.toContain("bomMissingHousing");
    expect(codes).not.toContain("bomMissingTerminal");
    expect(row(doc, terminal.id)).toMatchObject({ consumption: 1 });
  });
});
