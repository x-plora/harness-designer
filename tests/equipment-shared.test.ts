import { describe, expect, it, vi } from "vitest";
import { componentSnapshot } from "@/core/component-library";
import { copySelection, pasteClipping } from "@/core/clipboard";
import { assignTypedConnector, normalizeConnectorTypes, placeTypedConnector } from "@/core/connector-types";
import {
  branchDirection,
  deleteEntity,
  findNode,
  findSegment,
  isTerminalNode,
  mateConnectors,
  renameNode,
  segmentPath,
  tableForNode,
  unmateConnector,
} from "@/core/doc";
import {
  attachEquipmentCable,
  detachEquipmentCable,
  equipmentActualLengthMm,
  equipmentAtConnector,
  equipmentCableSourceHasParts,
  equipmentConflicts,
  isEquipmentBodyTable,
  placeEquipment,
  setEquipmentCableLength,
  setEquipmentName,
} from "@/core/equipment";
import { prepareReleaseSnapshot } from "@/core/production-revision";
import { routeWires } from "@/core/routing";
import { Store } from "@/core/store";
import type { CableEquipmentInstance, HarnessDoc } from "@/core/types";
import { validateDoc } from "@/core/validate";
import { t } from "@/i18n";
import { serializeDoc } from "@/io/file";

const equipment = () => componentSnapshot("lj18a3-8-z-by")!;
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
    id: "shared-housing",
    name: "Fixture housing",
    manufacturer: "",
    series: "",
    partNumber: "SHARED",
    pins,
    wireSide: projection,
    latchSide: projection,
  },
])[0]!;
const firstPins = { "1": "1", "2": "3", "3": "2" };
const secondPins = { "1": "1", "2": "4", "3": "2" };

function fixture() {
  const store = new Store();
  let first: CableEquipmentInstance | undefined;
  let second: CableEquipmentInstance | undefined;
  expect(
    store.edit((doc) => {
      first = placeEquipment(doc, t, equipment(), { x: 0, y: 0 }) as CableEquipmentInstance;
      second = placeEquipment(doc, t, equipment(), { x: 0, y: 300 }) as CableEquipmentInstance;
      expect(first && second).toBeTruthy();
      const target = findNode(doc, first.cableEndNodeId)!;
      expect(assignTypedConnector(doc, t, target.name, connector, new Map(Object.entries(firstPins)))).toBe(
        true,
      );
      expect(setEquipmentCableLength(doc, first.id, 800)).toBe(true);
      expect(setEquipmentCableLength(doc, second.id, 600)).toBe(true);
      expect(setEquipmentName(doc, first.id, "  Front sensor  ")).toBe(true);
      expect(setEquipmentName(doc, second.id, "Rear sensor")).toBe(true);
      renameNode(doc, target, "C4");
    }),
  ).toBe(true);
  return { store, first: first!, second: second! };
}

function contactFor(doc: HarnessDoc, instance: CableEquipmentInstance, conductor: string) {
  const wire = doc.wires?.find(({ id }) => id === instance.wireIds[conductor]);
  return doc.contacts!.find(({ id }) => id === wire?.to)!;
}

function join(store: Store, first: CableEquipmentInstance, second: CableEquipmentInstance): void {
  expect(
    store.edit((doc) => {
      expect(attachEquipmentCable(doc, second.id, first.cableEndNodeId, secondPins)).toBe(true);
    }),
  ).toBe(true);
}

describe("equipment sharing a physical connector", () => {
  it("maps two independent cables onto one four-pin contact set, preserves the mate and lengths, round-trips and releases", async () => {
    const { store, first, second } = fixture();
    expect(findNode(store.doc, first.equipmentNodeId)?.name).toBe("S1");
    expect(findNode(store.doc, second.equipmentNodeId)?.name).toBe("S2");
    expect(first.displayName).toBe("Front sensor");
    expect(isEquipmentBodyTable(store.doc, tableForNode(store.doc, first.equipmentNodeId)!.id)).toBe(true);
    expect(isEquipmentBodyTable(store.doc, tableForNode(store.doc, first.cableEndNodeId)!.id)).toBe(false);
    const sourceId = second.cableEndNodeId;
    const targetId = first.cableEndNodeId;
    let mateId = "";
    expect(
      store.edit((doc) => {
        mateId = placeTypedConnector(doc, t, connector, { x: 600, y: 0 }, { x: 600, y: 0 }).node.id;
        expect(mateConnectors(doc, targetId, mateId)).toBe(true);
      }),
    ).toBe(true);
    const oldWireIds = store.doc.wires?.map(({ id }) => id).sort();
    join(store, first, second);
    expect(findNode(store.doc, sourceId)).toBeUndefined();
    expect(equipmentAtConnector(store.doc, targetId)).toHaveLength(2);
    expect(isTerminalNode(store.doc, targetId)).toBe(true);
    expect(findNode(store.doc, targetId)).toMatchObject({ name: "C4", kind: "connector", mate: mateId });
    expect(findNode(store.doc, mateId)?.mate).toBe(targetId);
    expect(store.doc.wires?.map(({ id }) => id).sort()).toEqual(oldWireIds);
    const [a, b] = store.doc.equipment! as CableEquipmentInstance[];
    expect(a && b).toBeTruthy();
    expect(contactFor(store.doc, a!, "1").id).toBe(contactFor(store.doc, b!, "1").id);
    expect(contactFor(store.doc, a!, "3").id).toBe(contactFor(store.doc, b!, "3").id);
    expect([contactFor(store.doc, a!, "2").cavity, contactFor(store.doc, b!, "2").cavity]).toEqual([
      "3",
      "4",
    ]);
    expect(equipmentConflicts(store.doc)).toEqual([]);
    expect(validateDoc(store.doc, t).filter(({ severity }) => severity === "error")).toEqual([]);
    for (const instance of [a!, b!]) {
      const wires = routeWires(store.doc).filter(({ wire }) =>
        Object.values(instance.wireIds).includes(wire.id!),
      );
      expect(wires.map(({ path }) => path)).toEqual(Array(3).fill([instance.cableSegmentId]));
      expect(wires.map(({ lengthMm }) => lengthMm)).toEqual(
        Array(3).fill(equipmentActualLengthMm(store.doc, instance)),
      );
    }
    const saved = serializeDoc(store.doc);
    const reopened = new Store();
    reopened.load(JSON.parse(saved), { reason: "open" });
    expect(reopened.doc.equipment).toEqual(store.doc.equipment);
    expect(findNode(reopened.doc, targetId)).toMatchObject({ kind: "connector", mate: mateId });
    expect(equipmentConflicts(reopened.doc)).toEqual([]);
    const released = await prepareReleaseSnapshot(store.doc, "B", "Engineer", "en");
    reopened.load(released.doc);
    expect(reopened.readOnly).toBe(true);
    expect(findNode(reopened.doc, targetId)).toMatchObject({ kind: "connector", mate: mateId });
  });

  it("detaches only one cable, with its own separate contact IDs, and removes only the selected equipment", () => {
    const { store, first, second } = fixture();
    const targetId = first.cableEndNodeId;
    join(store, first, second);
    const shared = store.snapshot();
    const firstWires = store.doc
      .wires!.filter(({ id }) => Object.values(first.wireIds).includes(id))
      .map(({ id, from, to }) => ({ id, from, to }));
    expect(
      store.edit((doc) => {
        expect(detachEquipmentCable(doc, t, second.id)).toBe(true);
      }),
    ).toBe(true);
    const detached = store.doc.equipment!.find(({ id }) => id === second.id) as CableEquipmentInstance;
    expect(detached.cableEndNodeId).not.toBe(targetId);
    expect(tableForNode(store.doc, detached.cableEndNodeId)?.connectorTypeId).toBeUndefined();
    expect(detached.wireIds).toEqual(second.wireIds);
    expect(equipmentActualLengthMm(store.doc, detached)).toBe(600);
    expect(equipmentConflicts(store.doc)).toEqual([]);
    expect(validateDoc(store.doc, t).filter(({ severity }) => severity === "error")).toEqual([]);
    expect(store.undo()).toBe(true);
    expect(store.doc).toEqual(shared);
    expect(store.redo()).toBe(true);
    expect(store.undo()).toBe(true);
    expect(store.edit((doc) => deleteEntity(doc, "node", second.equipmentNodeId))).toBe(true);
    expect(store.doc.equipment?.map(({ id }) => id)).toEqual([first.id]);
    expect(findNode(store.doc, targetId)?.name).toBe("C4");
    expect(store.doc.wires?.map(({ id, from, to }) => ({ id, from, to }))).toEqual(firstWires);
    expect(equipmentConflicts(store.doc)).toEqual([]);
    expect(validateDoc(store.doc, t).filter(({ severity }) => severity === "error")).toEqual([]);
  });

  it("requires explicit discard of an assigned former connector and rejects a still mated singleton", () => {
    const { store, first, second } = fixture();
    expect(
      store.edit((doc) => {
        const node = findNode(doc, second.cableEndNodeId)!;
        expect(assignTypedConnector(doc, t, node.name, connector, new Map(Object.entries(firstPins)))).toBe(
          true,
        );
        const mate = placeTypedConnector(doc, t, connector, { x: 600, y: 0 }, { x: 600, y: 0 }).node;
        expect(mateConnectors(doc, node.id, mate.id)).toBe(true);
      }),
    ).toBe(true);
    expect(equipmentCableSourceHasParts(store.doc, second.id)).toBe(true);
    const original = store.snapshot();
    expect(
      store.edit((doc) => {
        expect(
          attachEquipmentCable(doc, second.id, first.cableEndNodeId, secondPins, {
            discardSourceConnector: true,
          }),
        ).toBe(false);
      }),
    ).toBe(false);
    expect(store.doc).toEqual(original);
    expect(
      store.edit((doc) => {
        unmateConnector(doc, second.cableEndNodeId);
      }),
    ).toBe(true);
    expect(
      store.edit((doc) => {
        expect(attachEquipmentCable(doc, second.id, first.cableEndNodeId, secondPins)).toBe(false);
      }),
    ).toBe(false);
    expect(
      store.edit((doc) => {
        expect(
          attachEquipmentCable(doc, second.id, first.cableEndNodeId, secondPins, {
            discardSourceConnector: true,
          }),
        ).toBe(true);
      }),
    ).toBe(true);
    expect(equipmentConflicts(store.doc)).toEqual([]);
  });

  it("rejects unauthorized membership edits and keeps the original connector approach", () => {
    const { store, first, second } = fixture();
    const persist = vi.fn();
    store.setPersister(persist);
    const snapshot = store.snapshot();
    expect(
      store.edit((doc) => {
        (doc.equipment![1] as CableEquipmentInstance).cableEndNodeId = first.cableEndNodeId;
      }),
    ).toBe(false);
    expect(store.doc).toEqual(snapshot);
    expect(persist).not.toHaveBeenCalled();
    expect(
      store.edit((doc) => {
        const body = findNode(doc, second.equipmentNodeId)!;
        body.x = 700;
        body.y = 0;
        const segment = findSegment(doc, second.cableSegmentId)!;
        segment.points = [{ x: 600, y: 0 }];
      }),
    ).toBe(true);
    const target = findNode(store.doc, first.cableEndNodeId)!;
    const path = segmentPath(store.doc, findSegment(store.doc, first.cableSegmentId)!);
    join(store, first, second);
    expect(segmentPath(store.doc, findSegment(store.doc, first.cableSegmentId)!)).toEqual(path);
    const segment = findSegment(store.doc, second.cableSegmentId)!;
    expect(segment.points).toContainEqual({ x: 600, y: 0 });
    expect(branchDirection(store.doc, segment, target.id)).toEqual(
      branchDirection(store.doc, findSegment(store.doc, first.cableSegmentId)!, target.id),
    );
    expect(equipmentActualLengthMm(store.doc, second)).toBe(600);
  });

  it("migrates only editable historical body designations and preserves IDs, references and schematic positions", async () => {
    const { store, first, second } = fixture();
    const body = findNode(store.doc, first.equipmentNodeId)!;
    expect(
      store.edit((doc) => {
        renameNode(doc, findNode(doc, body.id)!, "C20");
        renameNode(doc, findNode(doc, second.equipmentNodeId)!, "C21");
        doc.schematic = { C20: { x: 999, y: 888 } };
        doc.nodes.push({
          id: "reserved",
          x: 0,
          y: 0,
          kind: "connector",
          style: "splice",
          name: "S1",
          refs: "",
        });
      }),
    ).toBe(true);
    const original = store.snapshot();
    // Simulate the pre-migration drawing format, which had no migration marker.
    delete original.equipmentDesignationsMigrated;
    const reopened = new Store();
    reopened.load(JSON.parse(serializeDoc(original)), { reason: "open" });
    expect(reopened.doc.equipmentDesignationsMigrated).toBe(true);
    expect(findNode(reopened.doc, body.id)?.name).toBe("S2");
    expect(findNode(reopened.doc, second.equipmentNodeId)?.name).toBe("S3");
    expect(findNode(reopened.doc, first.cableEndNodeId)?.name).toBe("C4");
    expect(reopened.doc.equipment).toEqual(original.equipment);
    expect(reopened.doc.schematic?.S2).toEqual({ x: 999, y: 888 });
    expect(reopened.doc.schematic?.C20).toBeUndefined();
    expect(
      reopened.doc.contacts?.filter(({ nodeId }) => nodeId === body.id).every(({ owner }) => owner === "S2"),
    ).toBe(true);
    expect(equipmentConflicts(reopened.doc)).toEqual([]);
    expect(validateDoc(reopened.doc, t).filter(({ severity }) => severity === "error")).toEqual([]);
    expect(reopened.edit((doc) => renameNode(doc, findNode(doc, body.id)!, "C99"))).toBe(true);
    reopened.load(JSON.parse(serializeDoc(reopened.doc)), { reason: "open" });
    expect(findNode(reopened.doc, body.id)?.name).toBe("C99");
    expect(reopened.doc.schematic?.C99).toEqual({ x: 999, y: 888 });
    const approved = await prepareReleaseSnapshot(original, "B", "Engineer", "en");
    reopened.load(approved.doc);
    expect(reopened.readOnly).toBe(true);
    expect(findNode(reopened.doc, body.id)?.name).toBe("C20");
    expect(reopened.doc.schematic?.C20).toEqual({ x: 999, y: 888 });
    expect(reopened.doc.equipmentDesignationsMigrated).toBeUndefined();
  });

  it("keeps user-selected C-designations on newly placed and pasted equipment after reopening", () => {
    const { store, first } = fixture();
    expect(store.doc.equipmentDesignationsMigrated).toBe(true);
    expect(store.edit((doc) => renameNode(doc, findNode(doc, first.equipmentNodeId)!, "C99"))).toBe(true);
    store.load(JSON.parse(serializeDoc(store.doc)), { reason: "open" });
    expect(findNode(store.doc, first.equipmentNodeId)?.name).toBe("C99");
    expect(equipmentConflicts(store.doc)).toEqual([]);
    const clip = copySelection(store.doc, [{ type: "node", id: first.equipmentNodeId }]);
    const dest = new Store();
    expect(dest.edit((doc) => pasteClipping(doc, clip, { x: 0, y: 0 }, false))).toBe(true);
    expect(dest.doc.equipmentDesignationsMigrated).toBe(true);
    const copy = dest.doc.equipment![0] as CableEquipmentInstance;
    expect(findNode(dest.doc, copy.equipmentNodeId)?.name).toBe("S1");
    expect(copy.displayName).toBe(first.displayName);
    expect(dest.edit((doc) => renameNode(doc, findNode(doc, copy.equipmentNodeId)!, "C77"))).toBe(true);
    dest.load(JSON.parse(serializeDoc(dest.doc)), { reason: "open" });
    expect(findNode(dest.doc, copy.equipmentNodeId)?.name).toBe("C77");
    expect(equipmentConflicts(dest.doc)).toEqual([]);
  });
});
