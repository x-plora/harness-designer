import { describe, expect, it } from "vitest";
import { DOMParser } from "@xmldom/xmldom";
import { assertSafeComponentSvg } from "../shared/component-svg.mjs";
import { deleteEntity, findNode, mateConnectors } from "@/core/doc";
import {
  attachEquipmentCable,
  detachEquipmentCable,
  equipmentActualLengthMm,
  placeEquipment,
  setEquipmentCableLength,
} from "@/core/equipment";
import { assignTypedConnector } from "@/core/connector-types";
import { setConnectorEndProtection } from "@/core/connector-end-protection";
import { storeComponentSnapshot, documentConnectorTypes } from "@/core/document-components";
import { registerColorName } from "@/core/colors";
import { buildProductionReports } from "@/core/production";
import { assemblyTargets, confirmAssembly } from "@/core/production-assembly";
import { assignWireMaterial, buildBomReport } from "@/core/production-bom";
import { buildContinuityReport } from "@/core/production-continuity";
import { confirmCrimp, crimpTargets } from "@/core/production-crimp";
import { buildMarkingReport } from "@/core/production-marking";
import { buildTrustedReleaseReports } from "@/production/production-native";
import { productionReportPayload } from "@/production/production-payload";
import {
  buildRevisionComparison,
  draftFromRevision,
  loadRevisionSnapshot,
  prepareReleaseSnapshot,
} from "@/core/production-revision";
import { DEFAULT_LABEL_SETTINGS } from "@/core/production-settings";
import type { ProductionCell } from "@/core/production-types";
import { routeWires, wireRowsWithLength } from "@/core/routing";
import { Store } from "@/core/store";
import type { CableEquipmentInstance, DocumentComponent, HarnessDoc } from "@/core/types";
import { approveWireCut, getWireCut, getWireCuts } from "@/core/wire-cut";
import { t as translate, type Translate } from "@/i18n";
import { productionReportPayload as rendererPayload } from "@/io/production-export";
import { setDrawingTheme } from "@/render/palette";
import { completeProductionHarness } from "./fixtures/production-harness";

const t: Translate = (key) => key.split(".").at(-1)!;
const name = { en: "Test sensor", it: "Test sensor", ru: "Test sensor" };
const sensor: DocumentComponent = {
  schemaVersion: 1,
  id: "test-sensor",
  type: "equipment",
  partNumber: "TEST-SENSOR",
  manufacturer: "Synthetic fixture",
  name,
  shortName: name,
  unit: "piece",
  properties: {
    nominalLengthMm: 1000,
    outerDiameterMm: 4,
    conductors: [
      { id: "1", color: "BN", section: 0.5, sectionUnit: "mm2", func: "Signal" },
      { id: "2", color: "BU", section: 0.5, sectionUnit: "mm2", func: "Return" },
    ],
    connector: { componentId: "test-housing", pins: { "1": "1", "2": "2" } },
  },
  views: {},
};

function cableContacts(doc: HarnessDoc, instance: CableEquipmentInstance, conductorId = "1") {
  const wire = doc.wires?.find(({ id }) => id === instance.wireIds[conductorId]);
  if (!wire) throw new Error(`Missing factory conductor ${conductorId}`);
  const end = doc.contacts?.find(
    ({ id, nodeId }) => nodeId === instance.cableEndNodeId && (id === wire.from || id === wire.to),
  );
  const body = doc.contacts?.find(
    ({ id, nodeId }) => nodeId === instance.equipmentNodeId && (id === wire.from || id === wire.to),
  );
  if (!end || !body) throw new Error(`Missing factory conductor contacts ${conductorId}`);
  return { wire, end, body };
}

function installSensor(doc: HarnessDoc, at = { x: 700, y: 0 }): CableEquipmentInstance {
  const instance = placeEquipment(doc, t, sensor, at) as CableEquipmentInstance | undefined;
  expect(instance).toBeDefined();
  expect(
    setConnectorEndProtection(doc, instance!.cableEndNodeId, {
      contacts: Object.keys(instance!.wireIds).map((id) => ({
        contactId: cableContacts(doc, instance!, id).end.id,
        terminalId: "test-terminal",
      })),
    }),
  ).toBe(true);
  return instance!;
}

function bomQuantities(doc: HarnessDoc): Record<string, ProductionCell> {
  const table = buildBomReport(doc, t).tables[0]!;
  const id = table.columns.findIndex(({ id }) => id === "componentId");
  const consumption = table.columns.findIndex(({ id }) => id === "consumption");
  return Object.fromEntries(table.rows.map((row) => [String(row[id]), row[consumption]!] as const));
}

const sharedSensor: DocumentComponent = {
  ...sensor,
  id: "shared-sensor",
  partNumber: "TEST-SHARED-SENSOR",
  properties: {
    nominalLengthMm: 1000,
    outerDiameterMm: 4,
    conductors: [
      { id: "1", color: "BN", section: 0.25, sectionUnit: "mm2", func: "+V" },
      { id: "2", color: "BK", section: 0.25, sectionUnit: "mm2", func: "OUT" },
      { id: "3", color: "BU", section: 0.25, sectionUnit: "mm2", func: "0 V" },
    ],
  },
  views: { body: "body.svg" },
  artwork: {
    body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 30"><rect id="sensor-body" width="100" height="30" fill="#777"/></svg>',
  },
};

function installSharedHousing(doc: HarnessDoc, instance: CableEquipmentInstance) {
  const housing = structuredClone(doc.components!.find(({ id }) => id === "test-housing")!);
  const pins = ["1", "2", "3", "4"];
  const face = {
    outlines: [
      [
        { x: 0, y: 0 },
        { x: 100, y: 100 },
      ],
    ],
    contacts: pins.map((label, index) => ({ label, x: 20 * (index + 1), y: 50 })),
  };
  housing.id = "shared-housing";
  housing.partNumber = "TEST-SHARED-HOUSING";
  housing.properties = { catalogName: "Shared housing", pins, wireSide: face, latchSide: face };
  storeComponentSnapshot(doc, housing);
  doc.connectorTypes = documentConnectorTypes(doc.components!, undefined);
  const definition = doc.connectorTypes.find(({ id }) => id === housing.id)!;
  expect(
    assignTypedConnector(
      doc,
      t,
      findNode(doc, instance.cableEndNodeId)!.name,
      definition,
      new Map([
        ["1", "1"],
        ["2", "4"],
        ["3", "2"],
      ]),
    ),
  ).toBe(true);
}

function prepareSharedEnd(doc: HarnessDoc, nodeId: string): void {
  const target = assemblyTargets(doc).find((target) => target.nodeId === nodeId)!;
  setConnectorEndProtection(doc, nodeId, {
    contacts: target.cavities
      .filter(({ occupied }) => occupied)
      .map(({ contactIds }) => ({ contactId: contactIds[0]!, terminalId: "test-terminal" })),
  });
  for (const crimp of crimpTargets(doc).filter((entry) => entry.nodeId === nodeId)) {
    doc.production!.crimps![crimp.contactId] = {
      ...doc.production!.crimps!["c2.1"],
      maxWires: 2,
      stripMm: Object.fromEntries(crimp.wires.map(({ id }) => [id, 3])),
    };
    expect(confirmCrimp(doc, crimp.contactId)).toBe(true);
  }
  doc.production!.assemblies![nodeId] = {
    ...doc.production!.assemblies!.c2!,
    cavities: Object.fromEntries(
      target.cavities.map(({ pin, occupied }) => [
        pin,
        occupied ? { seal: { mode: "none" } } : { vacant: { mode: "open" } },
      ]),
    ),
  };
  expect(confirmAssembly(doc, nodeId)).toBe(true);
}

describe("production reports for equipment with a factory cable", () => {
  it("counts each equipment instance once and the installed cable end separately", () => {
    const doc = completeProductionHarness();
    const existing = bomQuantities(doc);
    const first = installSensor(doc);
    installSensor(doc, { x: 700, y: 200 });
    const quantities = bomQuantities(doc);
    expect(quantities).toEqual({
      ...existing,
      "test-sensor": 2,
      "test-housing": 4,
      "test-terminal": 6,
    });
    const { wire } = cableContacts(doc, first);
    const material = doc.production!.wireMaterials!.w1!;
    expect(assignWireMaterial(doc, [wire.id], material)).toBe(false);
    expect(assignWireMaterial(doc, ["w1", wire.id], material)).toBe(false);
    expect(doc.production!.wireMaterials).toEqual({ w1: material });

    expect([...getWireCuts(doc).keys()]).toEqual(["w1"]);
    const route = () => routeWires(doc).find(({ wire: row }) => row.id === wire.id)!;
    expect(getWireCut(doc, route())).toMatchObject({
      routeLengthMm: 1000,
      cutLengthMm: null,
      canApprove: false,
      status: "factory",
    });
    expect(approveWireCut(doc, wire.id)).toBe(false);
    expect(setEquipmentCableLength(doc, first.id, 650)).toBe(true);
    expect(equipmentActualLengthMm(doc, first)).toBe(650);
    expect(wireRowsWithLength(doc).find(({ id }) => id === wire.id)?.lengthMm).toBe(650);
    expect(getWireCut(doc, route()).routeLengthMm).toBe(650);
    expect(bomQuantities(doc)).toEqual(quantities);
    const issues = buildProductionReports(doc, t, "en").issues;
    for (const code of ["missingCutSettings", "bomUnknownCut", "bomUnapprovedCut", "bomMissingPart"]) {
      expect(issues.some((issue) => issue.code === code)).toBe(false);
    }
  });

  it("joins the conductor to the harness and requires production work only at its installed end", async () => {
    const store = new Store();
    store.load(completeProductionHarness());
    let instance!: CableEquipmentInstance;
    store.edit((doc) => {
      instance = installSensor(doc);
      expect(mateConnectors(doc, instance.cableEndNodeId, "c2")).toBe(true);
      const { wire, end, body } = cableContacts(doc, instance);
      expect(crimpTargets(doc).some(({ contactId }) => contactId === body.id)).toBe(false);
      expect(crimpTargets(doc).find(({ contactId }) => contactId === end.id)?.wires[0]?.id).toBe(wire.id);
      expect(assemblyTargets(doc).some(({ nodeId }) => nodeId === instance.equipmentNodeId)).toBe(false);
      expect(
        assemblyTargets(doc).find(({ nodeId }) => nodeId === instance.cableEndNodeId)?.cavities[0],
      ).toMatchObject({ pin: "1", occupied: true, contactIds: [end.id] });
      for (const id of Object.keys(instance.wireIds)) {
        const { wire, end } = cableContacts(doc, instance, id);
        doc.production!.crimps![end.id] = {
          ...doc.production!.crimps!["c2.1"],
          stripMm: { [wire.id]: 3 },
        };
        expect(confirmCrimp(doc, end.id)).toBe(true);
      }
      doc.production!.assemblies![instance.cableEndNodeId] = structuredClone(doc.production!.assemblies!.c2!);
      doc.production!.assemblies![instance.cableEndNodeId]!.cavities!["2"] = {
        seal: { mode: "part", componentId: "test-seal" },
      };
      expect(confirmAssembly(doc, instance.cableEndNodeId)).toBe(true);
      // The mating operation also changes the existing connector's assembly approval basis.
      expect(confirmAssembly(doc, "c2")).toBe(true);
      doc.production!.labels = {
        ...DEFAULT_LABEL_SETTINGS,
        widthMm: 180,
        heightMm: 30,
        fields: ["id", "from", "to"],
      };
    });
    const doc = store.snapshot();
    const { wire, end, body } = cableContacts(doc, instance);
    const continuity = buildContinuityReport(doc, t);
    expect(continuity.issues).toEqual([]);
    const membership = continuity.tables.find(({ id }) => id === "continuityNets")!;
    const netOf = (id: string) => membership.rows.find((row) => row[2] === id)?.[0];
    expect(netOf(body.id)).toBeDefined();
    expect(netOf(end.id)).toBe(netOf(body.id));
    expect(netOf("c1.1")).toBe(netOf(body.id));
    expect(netOf("c2.1")).toBe(netOf(body.id));
    const second = cableContacts(doc, instance, "2");
    expect(netOf(second.body.id)).toBe(netOf(second.end.id));
    expect(netOf(second.end.id)).not.toBe(netOf(body.id));
    const marking = buildMarkingReport(doc, t);
    const markingTable = marking.tables[0]!;
    const idColumn = markingTable.columns.findIndex(({ id }) => id === "id");
    const endColumn = markingTable.columns.findIndex(({ id }) => id === "end");
    const rows = markingTable.rows.filter((row) => row[idColumn] === wire.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]![endColumn]).toBe(wire.from === end.id ? "fromEnd" : "toEnd");

    const reports = buildProductionReports(doc, t, "en");
    expect(reports.issues.filter(({ blocking }) => blocking)).toEqual([]);
    const release = await prepareReleaseSnapshot(doc, "A", "QA", "en");
    const loaded = loadRevisionSnapshot(JSON.parse(release.text));
    expect(buildProductionReports(loaded, t, "en").reports).toEqual(reports.reports);
    expect(buildTrustedReleaseReports(release.text, undefined, "en")).toEqual(
      productionReportPayload(loaded, translate, "en"),
    );
    const equipmentGraphic = productionReportPayload(loaded, translate, "en")
      .reports.find(({ id }) => id === "assembly")!
      .tables.find(({ id }) => id === instance.cableEndNodeId)!.graphicSvg;
    expect(equipmentGraphic).toContain("Test sensor");
    expect(equipmentGraphic).toContain("TEST-SENSOR");
    const next = draftFromRevision(loaded, "B");
    expect(setEquipmentCableLength(next, instance.id, 700)).toBe(true);
    const comparison = buildRevisionComparison(loaded, next, t).tables[0]!.rows;
    expect(comparison).toContainEqual(
      expect.arrayContaining(["segment", instance.cableSegmentId, "len", "changed"]),
    );
    expect(buildRevisionComparison(doc, completeProductionHarness(), t).tables[0]!.rows).toContainEqual(
      expect.arrayContaining(["equipment", instance.id, "", "removed"]),
    );

    store.load(next);
    expect(store.edit((working) => deleteEntity(working, "node", instance.equipmentNodeId))).toBe(true);
    expect(store.doc.equipment).toBeUndefined();
    expect(bomQuantities(store.doc)["test-sensor"]).toBeUndefined();
    // Keep stale production settings diagnosable, as for deleted ordinary connectors.
    const remaining = buildProductionReports(store.doc, t, "en").issues;
    expect(remaining).toContainEqual(
      expect.objectContaining({ code: "crimpMissingContact", ref: end.id, blocking: true }),
    );
    expect(remaining).toContainEqual(
      expect.objectContaining({
        code: "assemblyMissingConnector",
        ref: instance.cableEndNodeId,
        blocking: true,
      }),
    );
  });

  it("counts a common four-pin connector and renders both independent factory cables in the approved assembly", async () => {
    const store = new Store();
    store.load(completeProductionHarness());
    let first!: CableEquipmentInstance;
    let second!: CableEquipmentInstance;
    expect(
      store.edit((doc) => {
        first = placeEquipment(doc, t, sharedSensor, { x: 700, y: 0 }) as CableEquipmentInstance;
        second = placeEquipment(doc, t, sharedSensor, { x: 700, y: 200 }) as CableEquipmentInstance;
        first.displayName = "Left sensor";
        second.displayName = "Right sensor";
        expect(setEquipmentCableLength(doc, first.id, 650)).toBe(true);
        expect(setEquipmentCableLength(doc, second.id, 800)).toBe(true);
        installSharedHousing(doc, second);
        expect(mateConnectors(doc, second.cableEndNodeId, "c2")).toBe(true);
        expect(confirmAssembly(doc, "c2")).toBe(true);
        prepareSharedEnd(doc, second.cableEndNodeId);
        doc.production!.labels = {
          ...DEFAULT_LABEL_SETTINGS,
          widthMm: 180,
          heightMm: 30,
          fields: ["id", "from", "to"],
        };
      }),
    ).toBe(true);
    const connectorId = second.cableEndNodeId;
    expect(findNode(store.doc, connectorId)?.name).toBe("C4");
    const occupied = crimpTargets(store.doc).filter(({ nodeId }) => nodeId === connectorId);
    expect(occupied).toHaveLength(3);
    expect(occupied.every(({ confirmed }) => confirmed)).toBe(true);
    expect(
      store.edit((doc) => {
        expect(attachEquipmentCable(doc, first.id, connectorId, { "1": "1", "2": "3", "3": "2" })).toBe(true);
      }),
    ).toBe(true);
    first = store.doc.equipment!.find(({ id }) => id === first.id) as CableEquipmentInstance;
    second = store.doc.equipment!.find(({ id }) => id === second.id) as CableEquipmentInstance;
    expect(first.cableEndNodeId).toBe(connectorId);
    const commonPower = cableContacts(store.doc, first, "1").end.id;
    const commonGround = cableContacts(store.doc, first, "3").end.id;
    expect(cableContacts(store.doc, second, "1").end.id).toBe(commonPower);
    expect(cableContacts(store.doc, second, "3").end.id).toBe(commonGround);
    const powerCrimp = crimpTargets(store.doc).find(({ contactId }) => contactId === commonPower);
    expect(powerCrimp?.confirmed).toBe(false);
    expect(powerCrimp?.wires.map(({ id }) => id).sort()).toEqual(
      [first.wireIds["1"], second.wireIds["1"]].sort(),
    );
    expect(assemblyTargets(store.doc).find(({ nodeId }) => nodeId === connectorId)?.confirmed).toBe(false);
    expect(store.edit((doc) => prepareSharedEnd(doc, connectorId))).toBe(true);

    const doc = store.snapshot();
    const quantities = bomQuantities(doc);
    expect(quantities["shared-sensor"]).toBe(2);
    expect(quantities["shared-housing"]).toBe(1);
    expect(quantities["test-terminal"]).toBe(6);
    expect([...getWireCuts(doc).keys()]).toEqual(["w1"]);
    for (const instance of [first, second]) {
      const expected = instance.id === first.id ? 650 : 800;
      for (const id of Object.values(instance.wireIds))
        expect(wireRowsWithLength(doc).find((row) => row.id === id)?.lengthMm).toBe(expected);
    }

    const continuity = buildContinuityReport(doc, t);
    expect(continuity.issues).toEqual([]);
    const membership = continuity.tables.find(({ id }) => id === "continuityNets")!;
    const netOf = (id: string) => membership.rows.find((row) => row[2] === id)?.[0];
    expect(netOf(commonPower)).toBe(netOf("c1.1"));
    expect(netOf(cableContacts(doc, first, "1").body.id)).toBe(
      netOf(cableContacts(doc, second, "1").body.id),
    );
    expect(netOf(cableContacts(doc, first, "3").body.id)).toBe(
      netOf(cableContacts(doc, second, "3").body.id),
    );
    expect(
      new Set([
        netOf(commonPower),
        netOf(commonGround),
        netOf(cableContacts(doc, first, "2").body.id),
        netOf(cableContacts(doc, second, "2").body.id),
      ]).size,
    ).toBe(4);
    const reports = buildProductionReports(doc, t, "en");
    expect(reports.issues.filter(({ blocking }) => blocking)).toEqual([]);
    const crimpTable = reports.reports.find(({ id }) => id === "crimp")!.tables[0]!;
    expect(crimpTable.rows).toHaveLength(8);
    expect(crimpTable.sharedTerminalGroups?.map(({ rowCount }) => rowCount)).toEqual([2, 2]);
    const payload = productionReportPayload(doc, translate, "en");
    const table = payload.reports
      .find(({ id }) => id === "assembly")!
      .tables.find(({ id }) => id === connectorId)!;
    expect(table.rows).toHaveLength(6);
    expect(table.sharedTerminalGroups?.map(({ rowCount }) => rowCount)).toEqual([2, 2]);
    const graphic = table.graphicSvg!;
    assertSafeComponentSvg(graphic);
    const xml = new DOMParser().parseFromString(graphic, "image/svg+xml");
    const content = xml.documentElement!.textContent;
    for (const label of [
      "S1 · Left sensor",
      "S2 · Right sensor",
      "TEST-SHARED-SENSOR",
      "650",
      "800",
      "BN · C4.1",
      "BU · C4.2",
      "BK · C4.3",
      "BK · C4.4",
    ])
      expect(content).toContain(label);
    expect(
      Array.from(xml.getElementsByTagName("rect")).filter((rect) =>
        rect.getAttribute("id")?.endsWith("-sensor-body"),
      ),
    ).toHaveLength(2);
    expect(graphic).toContain("#7a4b22");
    expect(graphic).toContain("#1d4fd7");
    expect(graphic).toContain("#111111");
    registerColorName("BN", "#ff00ff");
    try {
      setDrawingTheme("dark");
      expect(rendererPayload(doc, translate, "en")).toEqual(payload);
    } finally {
      registerColorName("BN", "#7a4b22");
      setDrawingTheme("light");
    }

    const release = await prepareReleaseSnapshot(doc, "A", "QA", "en");
    const loaded = loadRevisionSnapshot(JSON.parse(release.text));
    expect(buildTrustedReleaseReports(release.text, undefined, "en")).toEqual(
      productionReportPayload(loaded, translate, "en"),
    );
    const releasedAssembly = productionReportPayload(loaded, translate, "en").reports.find(
      ({ id }) => id === "assembly",
    )!;
    expect(releasedAssembly.tables.find(({ id }) => id === connectorId)?.graphicSvg).toBe(graphic);

    // Generic component catalogues can supply exact geometry before their
    // manufacturer and article have been verified against the physical part.
    const generic = structuredClone(doc);
    const genericHousing = generic.components!.find(({ id }) => id === "shared-housing")!;
    genericHousing.partNumber = "";
    delete genericHousing.manufacturer;
    generic.connectorTypes = documentConnectorTypes(generic.components!, undefined);
    expect(confirmAssembly(generic, connectorId)).toBe(false);
    const genericPayload = productionReportPayload(generic, translate, "en");
    const genericAssembly = genericPayload.reports.find(({ id }) => id === "assembly")!;
    expect(genericAssembly.issues).toContainEqual(
      expect.objectContaining({ code: "bomMissingPartNumber", ref: "C4", blocking: true }),
    );
    expect(
      genericAssembly.issues.some(({ code }) => code === "assemblyGeometry" || code === "assemblyCavity"),
    ).toBe(false);
    expect(genericPayload.reports.find(({ id }) => id === "bom")!.issues.map(({ code }) => code)).toEqual(
      expect.arrayContaining(["bomMissingPartNumber", "bomMissingManufacturer"]),
    );
    const genericTable = genericAssembly.tables.find(({ id }) => id === connectorId)!;
    expect(genericTable.rows).toHaveLength(6);
    expect(genericTable.sharedTerminalGroups?.map(({ rowCount }) => rowCount)).toEqual([2, 2]);
    const genericGraphic = genericTable.graphicSvg!;
    assertSafeComponentSvg(genericGraphic);
    const genericXml = new DOMParser().parseFromString(genericGraphic, "image/svg+xml");
    for (const label of [
      "S1 · Left sensor",
      "S2 · Right sensor",
      "650",
      "800",
      "BN · C4.1",
      "BU · C4.2",
      "BK · C4.3",
      "BK · C4.4",
    ])
      expect(genericXml.documentElement!.textContent).toContain(label);
    expect(
      Array.from(genericXml.getElementsByTagName("rect")).filter((rect) =>
        rect.getAttribute("id")?.endsWith("-sensor-body"),
      ),
    ).toHaveLength(2);
    // An inconsistent adapter still cannot be used to produce an assembly graphic.
    generic.connectorTypes.find(({ id }) => id === genericHousing.id)!.pins = ["1", "2", "3"];
    const inconsistent = productionReportPayload(generic, translate, "en").reports.find(
      ({ id }) => id === "assembly",
    )!;
    expect(inconsistent.issues.some(({ code }) => code === "assemblyGeometry")).toBe(true);
    expect(inconsistent.tables.find(({ id }) => id === connectorId)?.graphicSvg).toBeUndefined();

    store.load(draftFromRevision(loaded, "B"));
    const commonGraphic = () =>
      productionReportPayload(store.doc, translate, "en")
        .reports.find(({ id }) => id === "assembly")!
        .tables.find(({ id }) => id === connectorId)?.graphicSvg;
    expect(
      store.edit((working) => {
        expect(detachEquipmentCable(working, t, first.id)).toBe(true);
      }),
    ).toBe(true);
    expect(bomQuantities(store.doc)["shared-sensor"]).toBe(2);
    expect(bomQuantities(store.doc)["shared-housing"]).toBe(1);
    expect(commonGraphic()).toContain("Right sensor");
    expect(commonGraphic()).not.toContain("Left sensor");
    expect(assemblyTargets(store.doc).find(({ nodeId }) => nodeId === connectorId)?.confirmed).toBe(false);
    expect(store.undo()).toBe(true);
    expect(commonGraphic()).toBe(graphic);
    expect(store.edit((working) => deleteEntity(working, "node", first.equipmentNodeId))).toBe(true);
    expect(bomQuantities(store.doc)["shared-sensor"]).toBe(1);
    expect(bomQuantities(store.doc)["shared-housing"]).toBe(1);
    expect(findNode(store.doc, connectorId)?.mate).toBe("c2");
    expect(commonGraphic()).toContain("Right sensor");
    expect(commonGraphic()).not.toContain("Left sensor");
    expect([...getWireCuts(store.doc).keys()]).toEqual(["w1"]);
  });
});
