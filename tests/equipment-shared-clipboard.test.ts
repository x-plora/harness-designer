import { describe, expect, it } from "vitest";
import { copySelection, pasteClipping } from "@/core/clipboard";
import { assignTypedConnector, normalizeConnectorTypes } from "@/core/connector-types";
import { cell, findNode, mateConnectors, resolveDest, tableColumns, tableForNode } from "@/core/doc";
import { storeComponentSnapshot } from "@/core/document-components";
import {
  attachEquipmentCable,
  equipmentActualLengthMm,
  equipmentConflicts,
  placeEquipment,
  setEquipmentCableLength,
} from "@/core/equipment";
import { Store } from "@/core/store";
import type { CableEquipmentInstance, DocumentComponent, HarnessDoc, Selection } from "@/core/types";
import { t } from "@/i18n";
import { serializeDoc } from "@/io/file";

const name = { en: "Sensor", it: "Sensor", ru: "Sensor" };
const sensor: DocumentComponent = {
  schemaVersion: 1,
  id: "shared-clipboard-sensor",
  type: "equipment",
  partNumber: "SENSOR",
  name,
  shortName: name,
  unit: "piece",
  views: {},
  properties: {
    nominalLengthMm: 1000,
    outerDiameterMm: 4,
    conductors: [
      { id: "1", color: "BN", section: 0.25, sectionUnit: "mm2", func: "+V" },
      { id: "2", color: "BU", section: 0.25, sectionUnit: "mm2", func: "GND" },
      { id: "3", color: "BK", section: 0.25, sectionUnit: "mm2", func: "Signal" },
    ],
  },
};

const pins = ["1", "2", "3", "4"];
const projection = {
  outlines: [
    [
      { x: 0, y: 0 },
      { x: 100, y: 100 },
    ],
  ],
  contacts: pins.map((label, index) => ({ label, x: (index + 1) * 20, y: 50 })),
};
const connector = normalizeConnectorTypes([
  {
    id: "shared-clipboard-housing",
    name: "Common connector",
    partNumber: "HOUSING",
    manufacturer: "",
    series: "",
    pins,
    wireSide: projection,
    latchSide: projection,
  },
])[0]!;

function fixture() {
  const store = new Store();
  expect(
    store.edit((doc) => {
      const first = placeEquipment(doc, t, sensor, { x: 10, y: 20 }) as CableEquipmentInstance;
      const second = placeEquipment(doc, t, sensor, { x: 10, y: 200 }) as CableEquipmentInstance;
      first.displayName = "Left sensor";
      second.displayName = "Right sensor";
      expect(setEquipmentCableLength(doc, first.id, 600)).toBe(true);
      expect(setEquipmentCableLength(doc, second.id, 850)).toBe(true);
      expect(
        assignTypedConnector(
          doc,
          t,
          findNode(doc, first.cableEndNodeId)!.name,
          connector,
          new Map([
            ["1", "1"],
            ["2", "2"],
            ["3", "3"],
          ]),
        ),
      ).toBe(true);
    }),
  ).toBe(true);
  expect(
    store.edit((doc) => {
      const [first, second] = doc.equipment! as CableEquipmentInstance[];
      expect(
        attachEquipmentCable(doc, second!.id, first!.cableEndNodeId, { "1": "1", "2": "2", "3": "4" }),
      ).toBe(true);
      doc.nodes.push(
        { id: "mate", x: 400, y: 50, kind: "connector", name: "C10", style: "plug", refs: "" },
        { id: "remote", x: 600, y: 50, kind: "connector", name: "C11", style: "plug", refs: "" },
      );
      doc.segments.push({ id: "harness", a: "mate", b: "remote", len: "700 mm", refs: "" });
      expect(mateConnectors(doc, first!.cableEndNodeId, "mate")).toBe(true);
    }),
  ).toBe(true);
  const [first, second] = store.doc.equipment! as CableEquipmentInstance[];
  expect(equipmentConflicts(store.doc)).toEqual([]);
  return { store, first: first!, second: second! };
}

function cableContact(doc: HarnessDoc, instance: CableEquipmentInstance, conductor: string) {
  const wire = doc.wires!.find(({ id }) => id === instance.wireIds[conductor])!;
  return doc.contacts!.find(({ id }) => id === wire.to)!;
}

const sel = (type: Selection["type"], id: string): Selection => ({ type, id });

describe("copy and paste of equipment sharing its connector", () => {
  it.each(["connector", "table", "devices", "cables"] as const)(
    "copies the whole shared end when selecting %s",
    (mode) => {
      const { store, first, second } = fixture();
      const end = first.cableEndNodeId;
      const selection =
        mode === "connector"
          ? [sel("node", end)]
          : mode === "table"
            ? [sel("table", tableForNode(store.doc, end)!.id)]
            : mode === "devices"
              ? [sel("node", first.equipmentNodeId), sel("node", second.equipmentNodeId)]
              : [sel("segment", first.cableSegmentId), sel("segment", second.cableSegmentId)];
      const clip = copySelection(store.doc, selection);
      expect(clip.equipment).toHaveLength(2);
      expect(clip.nodes).toHaveLength(3);
      expect(clip.segments).toHaveLength(2);
      expect(clip.wires).toHaveLength(6);
      expect(clip.contacts).toHaveLength(10);
      const before = serializeDoc(store.doc);
      expect(store.edit((doc) => pasteClipping(doc, clip, { x: 500, y: 600 }, false))).toBe(true);
      expect(equipmentConflicts(store.doc)).toEqual([]);
      const [copy1, copy2] = store.doc.equipment!.slice(2) as CableEquipmentInstance[];
      expect(copy1!.cableEndNodeId).toBe(copy2!.cableEndNodeId);
      expect(copy1!.cableEndNodeId).not.toBe(end);
      expect(findNode(store.doc, copy1!.equipmentNodeId)!.name).toBe("S3");
      expect(findNode(store.doc, copy2!.equipmentNodeId)!.name).toBe("S4");
      expect(copy1!.displayName).toBe(first.displayName);
      expect(copy2!.displayName).toBe(second.displayName);
      expect(equipmentActualLengthMm(store.doc, copy1!)).toBe(600);
      expect(equipmentActualLengthMm(store.doc, copy2!)).toBe(850);
      expect(tableForNode(store.doc, copy1!.cableEndNodeId)?.connectorTypeId).toBe(connector.id);
      expect(findNode(store.doc, copy1!.cableEndNodeId)?.mate).toBeUndefined();
      expect(findNode(store.doc, end)?.mate).toBe("mate");
      expect(cableContact(store.doc, copy1!, "1").id).toBe(cableContact(store.doc, copy2!, "1").id);
      expect(cableContact(store.doc, copy1!, "2").id).toBe(cableContact(store.doc, copy2!, "2").id);
      expect(cableContact(store.doc, copy1!, "3").cavity).toBe("3");
      expect(cableContact(store.doc, copy2!, "3").cavity).toBe("4");
      expect(cableContact(store.doc, copy1!, "1").id).not.toBe(cableContact(store.doc, first, "1").id);
      expect(store.doc.wires).toHaveLength(12);
      const after = serializeDoc(store.doc);
      expect(store.undo()).toBe(true);
      expect(serializeDoc(store.doc)).toBe(before);
      expect(store.redo()).toBe(true);
      expect(serializeDoc(store.doc)).toBe(after);
      const reopened = new Store();
      reopened.load(JSON.parse(after));
      expect(equipmentConflicts(reopened.doc)).toEqual([]);
      expect(reopened.doc.equipment).toEqual(store.doc.equipment);
    },
  );

  it.each(["device", "table", "cable"] as const)("copies only one sensor from its %s selection", (mode) => {
    const { store, first, second } = fixture();
    const end = second.cableEndNodeId;
    const selection =
      mode === "device"
        ? sel("node", second.equipmentNodeId)
        : mode === "table"
          ? sel("table", tableForNode(store.doc, second.equipmentNodeId)!.id)
          : sel("segment", second.cableSegmentId);
    const before = serializeDoc(store.doc);
    const clip = copySelection(store.doc, [selection]);
    expect(serializeDoc(store.doc)).toBe(before);
    expect(clip.equipment).toEqual([second]);
    expect(clip.nodes).toHaveLength(2);
    expect(clip.segments.map(({ id }) => id)).toEqual([second.cableSegmentId]);
    expect(clip.wires?.map(({ id }) => id).sort()).toEqual(Object.values(second.wireIds).sort());
    expect(clip.contacts).toHaveLength(6);
    expect(store.edit((doc) => pasteClipping(doc, clip, { x: 500, y: 600 }, false))).toBe(true);
    expect(equipmentConflicts(store.doc)).toEqual([]);
    const copy = store.doc.equipment![2] as CableEquipmentInstance;
    expect(copy.cableEndNodeId).not.toBe(end);
    expect(copy.displayName).toBe(second.displayName);
    expect(equipmentActualLengthMm(store.doc, copy)).toBe(850);
    expect(store.doc.wires).toHaveLength(9);
    expect(cableContact(store.doc, copy, "3").cavity).toBe("4");
    const table = tableForNode(store.doc, copy.cableEndNodeId)!;
    expect(table.connectorTypeId).toBe(connector.id);
    expect(table.rows).toHaveLength(4);
    const cols = tableColumns(table);
    expect(table.rows.map((row) => cell(row, cols.cavity)).sort()).toEqual(pins);
    expect(table.rows.find((row) => cell(row, cols.cavity) === "3")?.[cols.dest!]).toBe("");
    const destinationNames = table.rows.flatMap((row) => resolveDest(row, cols)?.connector ?? []);
    expect(destinationNames).toEqual(Array(3).fill(findNode(store.doc, copy.equipmentNodeId)!.name));
    expect(destinationNames).not.toContain(findNode(store.doc, first.equipmentNodeId)!.name);
    expect(findNode(store.doc, end)?.mate).toBe("mate");
  });

  it("remaps the mate when explicitly copied together with the common end", () => {
    const { store, first } = fixture();
    const clip = copySelection(store.doc, [sel("node", first.cableEndNodeId), sel("node", "mate")]);
    expect(clip.segments).toHaveLength(2);
    const dest = new Store();
    expect(dest.edit((doc) => pasteClipping(doc, clip, { x: 0, y: 0 }, false))).toBe(true);
    const end = findNode(dest.doc, (dest.doc.equipment![0] as CableEquipmentInstance).cableEndNodeId)!;
    expect(end.mate).toBeDefined();
    expect(findNode(dest.doc, end.mate!)?.mate).toBe(end.id);
    expect(equipmentConflicts(dest.doc)).toEqual([]);
  });

  it("preserves numbered part assignments on the partial copy's common connector", () => {
    const { store, first, second } = fixture();
    const end = first.cableEndNodeId;
    expect(
      store.edit((doc) => {
        const terminalId = storeComponentSnapshot(doc, {
          schemaVersion: 1,
          id: "shared-clipboard-terminal",
          type: "terminal",
          partNumber: "TERMINAL",
          name,
          shortName: name,
          unit: "piece",
          views: {},
          properties: { kind: "female" },
        });
        findNode(doc, end)!.endProtection = {
          contacts: ["1", "3"].map((conductor) => ({
            contactId: cableContact(doc, first, conductor).id,
            terminalId,
          })),
        };
      }),
    ).toBe(true);
    const clip = copySelection(store.doc, [sel("node", second.equipmentNodeId)]);
    const dest = new Store();
    expect(dest.edit((doc) => pasteClipping(doc, clip, { x: 0, y: 0 }, false))).toBe(true);
    const copy = dest.doc.equipment![0] as CableEquipmentInstance;
    const copiedEnd = findNode(dest.doc, copy.cableEndNodeId)!;
    const assignments = copiedEnd.endProtection!.contacts.map(({ contactId, terminalId }) => ({
      cavity: dest.doc.contacts!.find(({ id }) => id === contactId)!.cavity,
      terminalId,
    }));
    expect(assignments).toEqual([
      { cavity: "1", terminalId: "shared-clipboard-terminal" },
      { cavity: "3", terminalId: "shared-clipboard-terminal" },
    ]);
    expect(equipmentConflicts(dest.doc)).toEqual([]);
  });

  it("allocates a free S designation when pasting legacy equipment into a drawing", () => {
    const { store, first } = fixture();
    const clip = copySelection(store.doc, [sel("node", first.equipmentNodeId)]);
    const legacy = clip.nodes.find(({ id }) => id === first.equipmentNodeId)!;
    legacy.name = "C30";
    const table = clip.tables.find(({ node }) => node === legacy.id)!;
    table.title = legacy.name;
    const dest = new Store();
    dest.load({
      nodes: [{ id: "existing", kind: "connector", style: "splice", name: "S1" }],
      tables: [{ id: "reserved", kind: "table", title: "S2", head: ["cavity", "dest"], rows: [["1", ""]] }],
    });
    expect(dest.edit((doc) => pasteClipping(doc, clip, { x: 0, y: 0 }, false))).toBe(true);
    const instance = dest.doc.equipment![0] as CableEquipmentInstance;
    expect(findNode(dest.doc, instance.equipmentNodeId)?.name).toBe("S3");
    expect(tableForNode(dest.doc, instance.equipmentNodeId)?.title).toBe("S3");
    expect(equipmentConflicts(dest.doc)).toEqual([]);
  });
});
