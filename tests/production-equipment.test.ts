import { describe, expect, it } from "vitest";
import { deleteEntity, mateConnectors } from "@/core/doc";
import { equipmentActualLengthMm, placeEquipment, setEquipmentCableLength } from "@/core/equipment";
import { setConnectorEndProtection } from "@/core/connector-end-protection";
import { buildProductionReports } from "@/core/production";
import { assemblyTargets, confirmAssembly } from "@/core/production-assembly";
import { assignWireMaterial, buildBomReport } from "@/core/production-bom";
import { buildContinuityReport } from "@/core/production-continuity";
import { confirmCrimp, crimpTargets } from "@/core/production-crimp";
import { buildMarkingReport } from "@/core/production-marking";
import { buildTrustedReleaseReports } from "@/core/production-native";
import { productionReportPayload } from "@/core/production-payload";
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
import type { DocumentComponent, EquipmentInstance, HarnessDoc } from "@/core/types";
import { approveWireCut, getWireCut, getWireCuts } from "@/core/wire-cut";
import { t as translate, type Translate } from "@/i18n";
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

function cableContacts(doc: HarnessDoc, instance: EquipmentInstance, conductorId = "1") {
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

function installSensor(doc: HarnessDoc, at = { x: 700, y: 0 }): EquipmentInstance {
  const instance = placeEquipment(doc, t, sensor, at);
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
    let instance!: EquipmentInstance;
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
});
