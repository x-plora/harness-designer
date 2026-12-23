import { fileURLToPath } from "node:url";
import { readLibrarySource } from "../shared/component-library.mjs";
import { describe, expect, it, vi } from "vitest";
import { Store } from "@/core/store";
import {
  isCableEquipmentInstance,
  placeEquipment,
  equipmentActualLengthMm,
  equipmentConflicts,
  equipmentChoices,
  equipmentComponent,
  EquipmentIntegrityError,
  setEquipmentCableLength,
} from "@/core/equipment";
import { assignTypedConnector, normalizeConnectorTypes, placeTypedConnector } from "@/core/connector-types";
import { copySelection, pasteClipping } from "@/core/clipboard";
import { deleteEntity, findNode, mateConnectors, tableForNode } from "@/core/doc";
import {
  componentSnapshot,
  isCableEquipmentComponent,
  isLibraryComponent,
  setLibraryComponents,
  type LibraryComponent,
} from "@/core/component-library";
import { prepareReleaseSnapshot } from "@/core/production-revision";
import { setWireUnit } from "@/core/wiresize";
import { routeWires } from "@/core/routing";
import { serializeDoc } from "@/io/file";
import type {
  CableEquipmentInstance,
  ConnectorTypeDefinition,
  DocumentComponent,
  HarnessDoc,
} from "@/core/types";
import { t } from "@/i18n";

const name = { en: "Equipment fixture", it: "Equipment fixture", ru: "Equipment fixture" };
const component: DocumentComponent = {
  schemaVersion: 1,
  id: "fixture-equipment",
  type: "equipment",
  partNumber: "EQ-FIXTURE",
  name,
  shortName: name,
  unit: "piece",
  views: {},
  properties: {
    nominalLengthMm: 1000,
    outerDiameterMm: 4,
    conductors: [
      { id: "1", color: "BN", section: 0.25, sectionUnit: "mm2", func: "+V" },
      { id: "2", color: "BU", section: 0.25, sectionUnit: "mm2", func: "0 V" },
    ],
  },
};

function placed() {
  const store = new Store();
  let instance: CableEquipmentInstance | undefined;
  expect(
    store.edit((doc) => {
      instance = placeEquipment(doc, t, component, { x: 10, y: 20 }) as CableEquipmentInstance | undefined;
    }),
  ).toBe(true);
  return { store, instance: instance! };
}

const projection = {
  outlines: [
    [
      { x: 0, y: 0 },
      { x: 100, y: 100 },
    ],
  ],
  contacts: [
    { label: "3", x: 25, y: 25 },
    { label: "4", x: 75, y: 25 },
  ],
};
const connector = normalizeConnectorTypes([
  {
    id: "fixture-connector",
    name: "Fixture connector",
    partNumber: "CON-FIXTURE",
    manufacturer: "",
    series: "",
    pins: ["3", "4"],
    wireSide: projection,
    latchSide: projection,
  },
])[0]!;

const recommendedDefinition: DocumentComponent = {
  ...component,
  properties: {
    ...(component.properties as object),
    connector: { componentId: connector.id, pins: { "1": "4", "2": "3" } },
  },
};
const conflictingConnector = {
  ...connector,
  pins: ["1", "2"],
  wireSide: {
    ...projection,
    contacts: [
      { label: "1", x: 25, y: 25 },
      { label: "2", x: 75, y: 25 },
    ],
  },
  latchSide: {
    ...projection,
    contacts: [
      { label: "1", x: 25, y: 25 },
      { label: "2", x: 75, y: 25 },
    ],
  },
};

function expectRecommendedPlacement(
  store: Store,
  choice: DocumentComponent,
  expectedId: string,
  pins = ["3", "4"],
): void {
  let instance: CableEquipmentInstance | undefined;
  expect(
    store.edit((doc) => {
      instance = placeEquipment(doc, t, choice, { x: 0, y: 0 }) as CableEquipmentInstance | undefined;
    }),
  ).toBe(true);
  expect(instance).toBeDefined();
  const placedComponent = equipmentComponent(store.doc, instance!);
  expect(
    placedComponent && isCableEquipmentComponent(placedComponent)
      ? placedComponent.properties.connector?.componentId
      : undefined,
  ).toBe(expectedId);
  expect(tableForNode(store.doc, instance!.cableEndNodeId)?.connectorTypeId).toBe(expectedId);
  expect(
    store.doc.contacts
      ?.filter(({ nodeId }) => nodeId === instance!.cableEndNodeId)
      .map(({ cavity }) => cavity)
      .sort(),
  ).toEqual(pins);
  expect(equipmentConflicts(store.doc)).toEqual([]);
}

function connectorDescriptor(
  definition: ConnectorTypeDefinition,
): Extract<LibraryComponent, { type: "connector" }> {
  return {
    schemaVersion: 1,
    id: definition.id,
    type: "connector",
    unit: "piece",
    partNumber: definition.partNumber,
    name,
    shortName: name,
    views: {},
    properties: {
      catalogName: definition.name,
      pins: definition.pins,
      wireSide: definition.wireSide,
      latchSide: definition.latchSide,
    },
  };
}

describe("purchased equipment with integrated cable", () => {
  it("creates a routable physical conductor per stable ID and preserves snapshots on reopening", () => {
    const { store, instance } = placed();
    expect(equipmentConflicts(store.doc)).toEqual([]);
    expect(routeWires(store.doc).map(({ path, lengthMm }) => [path, lengthMm])).toEqual([
      [[instance.cableSegmentId], 1000],
      [[instance.cableSegmentId], 1000],
    ]);
    const reopened = new Store();
    reopened.load(JSON.parse(serializeDoc(store.doc)));
    expect(reopened.doc.equipment).toEqual([instance]);
    expect(equipmentConflicts(reopened.doc)).toEqual([]);
    expect(reopened.doc.wires?.map(({ id }) => id).sort()).toEqual(Object.values(instance.wireIds).sort());
  });

  it("allows physical length changes and rejects every invalid edit without persistence or history", () => {
    const { store, instance } = placed();
    const persist = vi.fn();
    store.setPersister(persist);
    expect(
      store.edit((doc) => {
        setEquipmentCableLength(doc, instance.id, 875.25);
      }),
    ).toBe(true);
    expect(equipmentActualLengthMm(store.doc, instance)).toBe(875.25);
    expect(
      store.edit((doc) => {
        doc.segments[0]!.len = "1 m";
      }),
    ).toBe(true);
    const conflict = vi.fn();
    store.on("equipmentConflict", conflict);
    const position = store.historyPosition;
    for (const len of ["1001 mm", "0", "-3", "unknown", "1.001 m"]) {
      expect(
        store.edit((doc) => {
          doc.segments[0]!.len = len;
        }),
      ).toBe(false);
      expect(equipmentActualLengthMm(store.doc, instance)).toBe(1000);
    }
    store.beginLive();
    store.live((doc) => {
      doc.segments[0]!.len = "2000";
    });
    expect(store.endLive()).toBe(false);
    expect(conflict).toHaveBeenCalledTimes(6);
    expect(store.historyPosition).toBe(position);
    expect(persist).toHaveBeenCalledTimes(2);
    expect(store.undo()).toBe(true);
    expect(equipmentActualLengthMm(store.doc, instance)).toBe(875.25);
    expect(store.redo()).toBe(true);
    expect(equipmentActualLengthMm(store.doc, instance)).toBe(1000);
    const invalid = store.snapshot();
    invalid.segments[0]!.len = "2 m";
    store.load(invalid);
    expect(equipmentActualLengthMm(store.doc, instance)).toBe(2000);
    expect(equipmentConflicts(store.doc)).toContainEqual({
      kind: "length",
      equipmentId: instance.id,
      nominalLengthMm: 1000,
    });
  });

  it("assigns end pins and mates while retaining factory wire and contact identities", () => {
    const { store, instance } = placed();
    const name = findNode(store.doc, instance.cableEndNodeId)!.name;
    const original = store.doc.wires?.map(({ id, from, to }) => ({ id, from, to }));
    expect(
      store.edit((doc) => {
        expect(
          assignTypedConnector(
            doc,
            t,
            name,
            connector,
            new Map([
              ["1", "4"],
              ["2", "3"],
            ]),
          ),
        ).toBe(true);
      }),
    ).toBe(true);
    expect(store.doc.wires?.map(({ id, from, to }) => ({ id, from, to }))).toEqual(original);
    expect(tableForNode(store.doc, instance.cableEndNodeId)?.connectorTypeId).toBe(connector.id);
    expect(
      store.doc.contacts
        ?.filter(({ nodeId }) => nodeId === instance.cableEndNodeId)
        .map(({ cavity }) => cavity)
        .sort(),
    ).toEqual(["3", "4"]);
    expect(
      store.edit((doc) => {
        doc.nodes.push({ id: "mate", x: 500, y: 50, kind: "connector", name: "M1", style: "plug", refs: "" });
        expect(mateConnectors(doc, instance.cableEndNodeId, "mate")).toBe(true);
      }),
    ).toBe(true);
    expect(equipmentConflicts(store.doc)).toEqual([]);
    expect(
      store.edit((doc) => {
        doc.wires![0]!.color = "RD";
      }),
    ).toBe(false);
    expect(mateConnectors(store.doc, instance.equipmentNodeId, "mate")).toBe(false);
  });

  it("installs an optional descriptor connector and copies the assigned cable end", () => {
    const store = new Store();
    store.load({ connectorTypes: [connector] });
    const definition = {
      ...component,
      properties: {
        ...(component.properties as object),
        connector: { componentId: connector.id, pins: { "1": "4", "2": "3" } },
      },
    };
    expect(isLibraryComponent(definition)).toBe(true);
    expect(
      isLibraryComponent({
        ...definition,
        properties: {
          ...definition.properties,
          connector: { componentId: connector.id, pins: { "1": "3", "2": "3" } },
        },
      }),
    ).toBe(false);
    expect(
      store.edit((doc) => {
        expect(placeEquipment(doc, t, definition, { x: 0, y: 0 })).toBeDefined();
      }),
    ).toBe(true);
    const instance = store.doc.equipment![0] as CableEquipmentInstance;
    expect(tableForNode(store.doc, instance.cableEndNodeId)?.connectorTypeId).toBe(connector.id);
    expect(equipmentConflicts(store.doc)).toEqual([]);
    const clip = copySelection(store.doc, [{ type: "node", id: instance.equipmentNodeId }]);
    const other = new Store();
    expect(
      other.edit((doc) => {
        pasteClipping(doc, clip, { x: 0, y: 0 }, false);
      }),
    ).toBe(true);
    const pasted = other.doc.equipment![0] as CableEquipmentInstance;
    expect(tableForNode(other.doc, pasted.cableEndNodeId)?.connectorTypeId).toBe(connector.id);
    expect(equipmentConflicts(other.doc)).toEqual([]);
    expect(other.edit((doc) => deleteEntity(doc, "node", pasted.cableEndNodeId))).toBe(true);
    expect(other.doc.equipment).toBeUndefined();
    expect(other.doc.wires).toEqual([]);
    expect(other.doc.nodes).toEqual([]);
  });

  it("copies the recommended housing snapshot under a new ID even after the installed housing was reassigned", () => {
    const source = new Store();
    source.load({ connectorTypes: [connector] });
    expectRecommendedPlacement(source, recommendedDefinition, connector.id);
    const instance = source.doc.equipment![0] as CableEquipmentInstance;
    const endName = findNode(source.doc, instance.cableEndNodeId)!.name;
    const alternative = { ...connector, id: "alternative", partNumber: "OTHER" };
    expect(
      source.edit((doc) => {
        expect(
          assignTypedConnector(
            doc,
            t,
            endName,
            alternative,
            new Map([
              ["3", "3"],
              ["4", "4"],
            ]),
          ),
        ).toBe(true);
      }),
    ).toBe(true);
    const clip = copySelection(source.doc, [{ type: "node", id: instance.equipmentNodeId }]);
    expect(clip.components?.map(({ id }) => id)).toContain(connector.id);
    const dest = new Store();
    dest.load({ connectorTypes: [conflictingConnector] });
    expect(dest.edit((doc) => pasteClipping(doc, clip, { x: 0, y: 0 }, false))).toBe(true);
    const pasted = dest.doc.equipment![0] as CableEquipmentInstance;
    if (!isCableEquipmentInstance(pasted)) throw new Error("Invalid fixture");
    expect(tableForNode(dest.doc, pasted.cableEndNodeId)?.connectorTypeId).toBe(alternative.id);
    const choice = equipmentComponent(dest.doc, pasted)!;
    if (!isCableEquipmentComponent(choice)) throw new Error("Invalid fixture");
    const alias = `${connector.id}~2`;
    expect(choice.properties.connector?.componentId).toBe(alias);
    expect(dest.doc.components?.find(({ id }) => id === alias)).toBeDefined();
    const reopened = new Store();
    reopened.load(JSON.parse(serializeDoc(dest.doc)));
    expectRecommendedPlacement(
      reopened,
      equipmentChoices(reopened.doc).find(({ id }) => id === choice.id)!,
      alias,
    );
  });

  it("resolves the exact current library connector version for a new equipment choice", async () => {
    const { components } = await readLibrarySource(
      fileURLToPath(new URL("../libs/x-components", import.meta.url)),
    );
    const descriptor = connectorDescriptor(connector);
    expect(isLibraryComponent(descriptor)).toBe(true);
    expect(isLibraryComponent(recommendedDefinition)).toBe(true);
    if (!isLibraryComponent(descriptor) || !isLibraryComponent(recommendedDefinition))
      throw new Error("Invalid fixture");
    try {
      setLibraryComponents([
        ...components,
        { descriptor, directory: "connectors", artwork: {} },
        { descriptor: recommendedDefinition, directory: "equipment", artwork: {} },
      ]);
      const store = new Store();
      store.load({ connectorTypes: [conflictingConnector] });
      const choice = equipmentChoices(store.doc).find(({ id }) => id === recommendedDefinition.id)!;
      expect(isCableEquipmentComponent(choice) ? choice.properties.connector?.componentId : undefined).toBe(
        `${connector.id}~2`,
      );
      expectRecommendedPlacement(store, choice, `${connector.id}~2`);
      const rawChoice = componentSnapshot(recommendedDefinition.id)!;
      const another = new Store();
      another.load({ connectorTypes: [conflictingConnector] });
      expectRecommendedPlacement(another, rawChoice, `${connector.id}~2`);
    } finally {
      setLibraryComponents(components);
    }
  });

  it("keeps the recommended connector version across library refresh, and offers the current version separately", async () => {
    const { components } = await readLibrarySource(
      fileURLToPath(new URL("../libs/x-components", import.meta.url)),
    );
    const ordinary = { ...connector, id: "ordinary-connector", partNumber: "ORDINARY" };
    const currentDefinition = {
      ...recommendedDefinition,
      properties: {
        ...(component.properties as object),
        connector: { componentId: connector.id, pins: { "1": "2", "2": "1" } },
      },
    };
    if (!isLibraryComponent(recommendedDefinition) || !isLibraryComponent(currentDefinition))
      throw new Error("Invalid fixture");
    try {
      setLibraryComponents([
        ...components,
        { descriptor: connectorDescriptor(connector), directory: "connectors", artwork: {} },
        { descriptor: connectorDescriptor(ordinary), directory: "connectors", artwork: {} },
        { descriptor: recommendedDefinition, directory: "equipment", artwork: {} },
      ]);
      const store = new Store();
      expectRecommendedPlacement(
        store,
        equipmentChoices(store.doc).find(({ id }) => id === recommendedDefinition.id)!,
        connector.id,
      );
      expect(
        store.edit((doc) => {
          placeTypedConnector(doc, t, ordinary, { x: 0, y: 0 }, { x: 0, y: 0 });
        }),
      ).toBe(true);
      const previous = JSON.parse(serializeDoc(store.doc)) as HarnessDoc;
      const originalInstance = store.doc.equipment![0] as CableEquipmentInstance;
      const oldSuggestion = equipmentComponent(store.doc, originalInstance);
      const oldHousing = store.doc.components?.find(({ id }) => id === connector.id);
      expect(store.edit((doc) => deleteEntity(doc, "node", originalInstance.equipmentNodeId))).toBe(true);
      const withoutInstance = JSON.parse(serializeDoc(store.doc)) as HarnessDoc;

      setLibraryComponents([
        ...components,
        { descriptor: connectorDescriptor(conflictingConnector), directory: "connectors", artwork: {} },
        {
          descriptor: connectorDescriptor({ ...ordinary, partNumber: "ORDINARY-NEW" }),
          directory: "connectors",
          artwork: {},
        },
        { descriptor: currentDefinition, directory: "equipment", artwork: {} },
      ]);
      store.load(previous, { reason: "open" });
      expect(equipmentComponent(store.doc, originalInstance)).toEqual(oldSuggestion);
      expect(store.doc.components?.find(({ id }) => id === connector.id)).toEqual(oldHousing);
      expect(store.doc.components?.find(({ id }) => id === ordinary.id)?.partNumber).toBe("ORDINARY-NEW");
      expect(equipmentConflicts(store.doc)).toEqual([]);
      expectRecommendedPlacement(
        store,
        equipmentChoices(store.doc).find(({ id }) => id === originalInstance.componentId)!,
        connector.id,
      );
      const newChoice = equipmentChoices(store.doc).find(
        ({ sourceComponentId }) => sourceComponentId === recommendedDefinition.id,
      )!;
      expect(isCableEquipmentComponent(newChoice) ? newChoice.properties.connector?.pins : undefined).toEqual(
        { "1": "2", "2": "1" },
      );
      expectRecommendedPlacement(store, newChoice, `${connector.id}~2`, ["1", "2"]);

      store.load(withoutInstance, { reason: "reload" });
      expect(store.doc.equipment).toBeUndefined();
      expect(store.doc.components?.find(({ id }) => id === connector.id)).toEqual(oldHousing);
      expectRecommendedPlacement(
        store,
        equipmentChoices(store.doc).find(({ id }) => id === originalInstance.componentId)!,
        connector.id,
      );
    } finally {
      setLibraryComponents(components);
    }
  });

  it("deletes both schematic positions, supports undo and leaves an approvable revision snapshot", async () => {
    const { store, instance } = placed();
    const body = findNode(store.doc, instance.equipmentNodeId)!;
    const end = findNode(store.doc, instance.cableEndNodeId)!;
    expect(
      store.edit((doc) => {
        doc.schematic = { [body.name]: { x: 999, y: 999 }, [end.name]: { x: 111, y: 111 } };
      }),
    ).toBe(true);
    expect(store.edit((doc) => deleteEntity(doc, "node", instance.equipmentNodeId))).toBe(true);
    expect(store.doc.schematic).toBeUndefined();
    expect(store.undo()).toBe(true);
    expect(store.doc.schematic).toEqual({ [body.name]: { x: 999, y: 999 }, [end.name]: { x: 111, y: 111 } });
    expect(store.redo()).toBe(true);
    expect(store.doc.schematic).toBeUndefined();
    await expect(prepareReleaseSnapshot(store.doc, "B", "Engineer", "en")).resolves.toBeDefined();
  });

  it("rejects malformed equipment ownership data on load without losing the live drawing or wires", () => {
    const { store, instance } = placed();
    const original = store.snapshot();
    const position = store.historyPosition;
    const persist = vi.fn();
    store.setPersister(persist);
    const { id: _removed, ...missingId } = instance;
    expect(_removed).toBe(instance.id);
    for (const equipment of [
      "broken",
      null,
      [missingId],
      [{ ...instance, wireIds: [] }],
      [{ ...instance, wireIds: { "1": null } }],
    ]) {
      expect(() => store.load({ ...original, equipment })).toThrow(EquipmentIntegrityError);
      expect(store.doc).toEqual(original);
      expect(store.historyPosition).toBe(position);
      expect(persist).not.toHaveBeenCalled();
    }
    const dangling = { ...original, equipment: [{ ...instance, cableSegmentId: "missing" }] };
    store.load(dangling);
    expect(store.doc.equipment).toEqual(dangling.equipment);
    expect(equipmentConflicts(store.doc)).toContainEqual({ kind: "ownership", equipmentId: instance.id });
  });

  it("keeps the manufacturer's section when changing the drawing's wire-size unit", () => {
    const { store } = placed();
    expect(
      store.edit((doc) => {
        setWireUnit(doc, "awg");
      }),
    ).toBe(true);
    expect(equipmentConflicts(store.doc)).toEqual([]);
    expect(store.doc.wires?.map(({ section }) => section)).toEqual(["0.25 mm²", "0.25 mm²"]);
    expect(
      store.edit((doc) => {
        setWireUnit(doc, "mm2");
      }),
    ).toBe(true);
    expect(equipmentConflicts(store.doc)).toEqual([]);
  });

  it("copies a complete item with independent physical IDs and deletes it together with its cable", () => {
    const { store, instance } = placed();
    const clip = copySelection(store.doc, [{ type: "node", id: instance.cableEndNodeId }]);
    expect(clip.equipment).toEqual([instance]);
    expect(
      store.edit((doc) => {
        pasteClipping(doc, clip, { x: 500, y: 600 }, false);
      }),
    ).toBe(true);
    const copy = store.doc.equipment![1] as CableEquipmentInstance;
    expect(copy.id).not.toBe(instance.id);
    expect(Object.values(copy.wireIds).every((id) => !Object.values(instance.wireIds).includes(id))).toBe(
      true,
    );
    expect(equipmentConflicts(store.doc)).toEqual([]);
    expect(store.edit((doc) => deleteEntity(doc, "segment", copy.cableSegmentId))).toBe(true);
    expect(store.doc.equipment).toEqual([instance]);
    expect(store.doc.wires).toHaveLength(2);
    expect(equipmentConflicts(store.doc)).toEqual([]);
  });
});
