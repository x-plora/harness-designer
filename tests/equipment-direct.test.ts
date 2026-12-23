import { describe, expect, it } from "vitest";
import { Store } from "@/core/store";
import { copySelection, pasteClipping } from "@/core/clipboard";
import {
  componentById,
  componentSnapshot,
  documentComponentLabel,
  isCableEquipmentComponent,
  isDirectEquipmentComponent,
  isLibraryComponent,
  libraryComponents,
} from "@/core/component-library";
import { normalizeConnectorTypes, placeTypedConnector } from "@/core/connector-types";
import { connectorEndTargets, setConnectorEndProtection } from "@/core/connector-end-protection";
import { deleteEntity, findNode, resolveDest, tableColumns, tableForNode, writeDest } from "@/core/doc";
import { parseEnd } from "@/core/rewire";
import { connectEnds } from "@/core/rewire";
import {
  equipmentComponent,
  equipmentConflicts,
  equipmentDesignationPrefix,
  equipmentFuseChoices,
  equipmentSlots,
  fuseColor,
  fuseRating,
  isDirectEquipmentInstance,
  isEquipmentBodyTable,
  nextEquipmentName,
  normalizeEquipment,
  placeEquipment,
  setEquipmentFuse,
  EquipmentIntegrityError,
} from "@/core/equipment";
import { buildBomReport } from "@/core/production-bom";
import { buildCrimpReport, crimpTargets } from "@/core/production-crimp";
import { buildProtectionSpecification } from "@/core/protection-specification";
import { assemblyTargets } from "@/core/production-assembly";
import {
  buildSchematic,
  EQUIPMENT_INTERNAL_MIN_W,
  EQUIPMENT_INTERNAL_ROW,
  equipmentInternalPanelHeight,
  HEAD_H,
  PIN_H,
  portOffset,
} from "@/core/schematic";
import { serializeDoc } from "@/io/file";
import type { DirectEquipmentInstance, HarnessDoc, Selection } from "@/core/types";
import { t } from "@/i18n";

const block = () => componentSnapshot("bp-2-01")!;

function placeBlock(store: Store, at = { x: 400, y: 100 }): DirectEquipmentInstance {
  let instance: DirectEquipmentInstance | undefined;
  expect(
    store.edit((doc) => {
      const placed = placeEquipment(doc, t, block(), at);
      expect(placed && isDirectEquipmentInstance(placed)).toBe(true);
      if (placed && isDirectEquipmentInstance(placed)) instance = placed;
    }),
  ).toBe(true);
  return instance!;
}

function bomRows(doc: HarnessDoc): Record<string, unknown>[] {
  const report = buildBomReport(doc, t);
  const table = report.tables[0]!;
  return table.rows.map((row) =>
    Object.fromEntries(table.columns.map((column, index) => [column.id, row[index]])),
  );
}

function llmEndProtection(doc: HarnessDoc, nodeId: string, cavity: string) {
  const contact = doc.contacts?.find(({ nodeId: owner, cavity: pin }) => owner === nodeId && pin === cavity);
  if (!contact) throw new Error(`Missing contact ${cavity}`);
  const terminal = libraryComponents.find(({ type }) => type === "terminal")!;
  const shrink = libraryComponents.find(
    ({ type, properties }) =>
      type === "heat-shrink" && typeof (properties as Record<string, unknown>).adhesiveLined === "boolean",
  )!;
  expect(
    setConnectorEndProtection(doc, nodeId, {
      contacts: [
        {
          contactId: contact.id,
          terminalId: terminal.id,
          heatShrink: { mode: "terminal", productId: shrink.id },
        },
      ],
    }),
  ).toBe(true);
  return { contact, terminal, shrink };
}

describe("BP-2-01 direct fuse block descriptor", () => {
  it("describes 19 pins, 6 fuse slots and their adjacency", () => {
    const descriptor = componentById("bp-2-01")!;
    expect(isLibraryComponent(descriptor)).toBe(true);
    expect(isDirectEquipmentComponent(descriptor)).toBe(true);
    expect(isCableEquipmentComponent(descriptor)).toBe(false);
    if (!isDirectEquipmentComponent(descriptor)) throw new Error("Invalid fixture");
    expect(descriptor.partNumber).toBe("3722.285");
    expect(descriptor.properties.designationPrefix).toBe("FB");
    expect(descriptor.properties.fuseStyle).toBe("ato");
    expect(descriptor.properties.nodes).toEqual(["A1", "A2", "B1", "B2", "B3", "B4", "B5", "B6"]);
    expect(descriptor.properties.pins).toHaveLength(19);
    expect(descriptor.properties.fuseSlots).toHaveLength(6);
    expect(descriptor.properties.pins.find(({ id }) => id === "A1.1")).toEqual({
      id: "A1.1",
      x: 102,
      y: 75,
      node: "A1",
    });
    expect(descriptor.properties.fuseSlots.map(({ id, from, to }) => [id, from, to])).toEqual([
      ["F1", "A1", "B1"],
      ["F2", "A2", "B2"],
      ["F3", "A2", "B3"],
      ["F4", "A2", "B4"],
      ["F5", "A2", "B5"],
      ["F6", "A2", "B6"],
    ]);
    expect(descriptor.properties.fuseSlots.map(({ id, x, y }) => [id, x, y])).toEqual([
      ["F1", 102, 28],
      ["F2", 178, 28],
      ["F3", 254, 28],
      ["F4", 330, 28],
      ["F5", 406, 28],
      ["F6", 482, 28],
    ]);
    expect(descriptor.properties.fuseSlots.map(({ x }) => x)).toEqual(
      [...descriptor.properties.fuseSlots.map(({ x }) => x)].sort((a, b) => a - b),
    );
    const ato = libraryComponents.filter(
      ({ type, properties }) => type === "fuse" && (properties as Record<string, unknown>).style === "ato",
    );
    expect(ato).toHaveLength(13);
    expect(ato.map(({ id }) => id)).toEqual([
      "ato-1a",
      "ato-2a",
      "ato-3a",
      "ato-4a",
      "ato-5a",
      "ato-7-5a",
      "ato-10a",
      "ato-15a",
      "ato-20a",
      "ato-25a",
      "ato-30a",
      "ato-35a",
      "ato-40a",
    ]);
    const orders = ato.map(({ order }) => order ?? 0);
    expect(orders).toEqual([...orders].sort((a, b) => a - b));
    const forty = componentById("ato-40a")!;
    expect(isLibraryComponent(forty) && forty.type === "fuse" ? forty.properties.color : undefined).toBe(
      "#eb9145",
    );
    expect(componentById("ato-10a")?.name.ru).toBe("Предохранитель ножевой ATO, 10 А");
    expect(componentById("ato-7-5a")?.shortName).toEqual({
      ru: "Пред. 7,5 А",
      en: "Fuse 7.5 A",
      it: "Fus. 7,5 A",
    });
  });

  it("rejects invalid direct descriptors in the runtime verifier", () => {
    const valid = block() as Record<string, unknown>;
    const properties = valid.properties as Record<string, unknown>;
    const candidate = (patch: Record<string, unknown>) => ({
      ...valid,
      id: "invalid-direct",
      properties: { ...properties, ...patch },
    });
    expect(isLibraryComponent(candidate({}))).toBe(true);
    expect(
      isLibraryComponent(
        candidate({ pins: [...(properties.pins as unknown[]), (properties.pins as unknown[])[0]] }),
      ),
    ).toBe(false);
    expect(isLibraryComponent(candidate({ pins: [{ id: "A1.1", x: -1, y: 0, node: "A1" }] }))).toBe(false);
    expect(isLibraryComponent(candidate({ pins: [{ id: "A1.1", x: 0, y: 0, node: "missing" }] }))).toBe(
      false,
    );
    expect(
      isLibraryComponent(candidate({ pins: [{ id: "A1.1", x: 0, y: 0, node: "A1", extra: true }] })),
    ).toBe(false);
    expect(
      isLibraryComponent(
        candidate({
          fuseSlots: [{ id: "F1", x: 0, y: 0, from: "A1", to: "B1", extra: true }],
        }),
      ),
    ).toBe(false);
    expect(
      isLibraryComponent(candidate({ fuseSlots: [{ id: "F1", x: 0, y: 0, from: "A1", to: "A1" }] })),
    ).toBe(false);
    expect(
      isLibraryComponent(candidate({ fuseSlots: [{ id: "F1", x: 0, y: 0, from: "A1", to: "missing" }] })),
    ).toBe(false);
    expect(isLibraryComponent(candidate({ designationPrefix: " " }))).toBe(false);
    expect(isLibraryComponent(candidate({ fuseStyle: "" }))).toBe(false);
    expect(isLibraryComponent(candidate({ fuseSlots: "F1" }))).toBe(false);
    expect(isLibraryComponent({ ...valid, properties: { nominalLengthMm: 1000 } })).toBe(false);
  });
});

describe("BP-2-01 direct equipment instance", () => {
  it("places blocks with FB designations, hidden cavity tables, contacts and no factory cable", () => {
    const store = new Store();
    const first = placeBlock(store);
    const second = placeBlock(store, { x: 800, y: 200 });
    expect(store.doc.equipment).toEqual([first, second]);
    expect(store.doc.equipmentDesignationsMigrated).toBe(true);
    expect(store.doc.segments).toEqual([]);
    expect(store.doc.wires ?? []).toEqual([]);
    const firstNode = findNode(store.doc, first.equipmentNodeId)!;
    const secondNode = findNode(store.doc, second.equipmentNodeId)!;
    expect([firstNode.name, secondNode.name]).toEqual(["FB1", "FB2"]);
    expect(firstNode.kind).toBe("connector");
    expect(firstNode.style).toBe("none");
    expect(nextEquipmentName(store.doc, "FB")).toBe("FB3");
    expect(nextEquipmentName(store.doc)).toBe("S1");
    expect(equipmentDesignationPrefix(block())).toBe("FB");
    expect(equipmentDesignationPrefix(componentSnapshot("lj18a3-8-z-by"))).toBe("S");
    const table = tableForNode(store.doc, first.equipmentNodeId)!;
    expect(isEquipmentBodyTable(store.doc, table.id)).toBe(true);
    expect(table.rows.map((row) => row[0])).toEqual(
      (block().properties as { pins: { id: string }[] }).pins.map(({ id }) => id),
    );
    const contacts = store.doc.contacts?.filter(({ nodeId }) => nodeId === first.equipmentNodeId) ?? [];
    expect(contacts).toHaveLength(19);
    expect(contacts.map(({ cavity }) => cavity)).toEqual(
      (block().properties as { pins: { id: string }[] }).pins.map(({ id }) => id),
    );
    expect(contacts.every(({ owner, tableId }) => owner === "FB1" && tableId === table.id)).toBe(true);
    expect(equipmentConflicts(store.doc)).toEqual([]);
    expect(equipmentComponent(store.doc, first)?.id).toBe(block().id);
  });

  it("stores fuse choices per instance, replaces and clears slots, and rejects invalid slots or styles", () => {
    const store = new Store();
    const first = placeBlock(store);
    const second = placeBlock(store, { x: 800, y: 200 });
    expect(equipmentSlots(store.doc, first)).toHaveLength(6);
    expect(equipmentSlots(store.doc, first).every(({ fuse }) => fuse === undefined)).toBe(true);
    expect(equipmentSlots(store.doc, first).map(({ id, x, y }) => [id, x, y])).toEqual([
      ["F1", 102, 28],
      ["F2", 178, 28],
      ["F3", 254, 28],
      ["F4", 330, 28],
      ["F5", 406, 28],
      ["F6", 482, 28],
    ]);
    expect(equipmentFuseChoices(store.doc, first).map(({ id }) => id)).toHaveLength(13);
    expect(
      equipmentFuseChoices(store.doc, first).map(
        ({ properties }) => (properties as Record<string, number>).ratedCurrentA,
      ),
    ).toEqual([1, 2, 3, 4, 5, 7.5, 10, 15, 20, 25, 30, 35, 40]);
    expect(
      store.edit((doc) => {
        expect(setEquipmentFuse(doc, first.id, "F1", "ato-10a")).toBe(true);
        expect(setEquipmentFuse(doc, first.id, "F2", "ato-20a")).toBe(true);
        expect(setEquipmentFuse(doc, second.id, "F1", "ato-15a")).toBe(true);
      }),
    ).toBe(true);
    const slots1 = equipmentSlots(store.doc, first);
    const slots2 = equipmentSlots(store.doc, second);
    expect(slots1.find(({ id }) => id === "F1")?.fuse).toMatchObject({
      id: "ato-10a",
      properties: { ratedCurrentA: 10, style: "ato", color: "#dc5151" },
    });
    expect(slots1.find(({ id }) => id === "F1")?.fuse?.artwork?.top).toContain("<svg");
    expect(slots1.find(({ id }) => id === "F2")?.fuse?.properties.ratedCurrentA).toBe(20);
    expect(slots1.find(({ id }) => id === "F3")?.fuse).toBeUndefined();
    expect(slots2.find(({ id }) => id === "F1")?.fuse?.properties.ratedCurrentA).toBe(15);
    expect(slots2.find(({ id }) => id === "F2")?.fuse).toBeUndefined();
    expect(fuseRating(slots1.find(({ id }) => id === "F1")?.fuse)).toBe(10);
    expect(fuseColor(slots1.find(({ id }) => id === "F1")?.fuse)).toBe("#dc5151");
    const snapshotId = equipmentSlots(store.doc, first).find(({ id }) => id === "F1")!.fuseComponentId!;
    expect(store.doc.components?.find(({ id }) => id === snapshotId)?.type).toBe("fuse");

    const before = JSON.stringify(store.snapshot());
    expect(
      store.edit((doc) => {
        expect(setEquipmentFuse(doc, first.id, "F1", "ato-5a")).toBe(true);
      }),
    ).toBe(true);
    expect(
      equipmentSlots(store.doc, first).find(({ id }) => id === "F1")?.fuse?.properties.ratedCurrentA,
    ).toBe(5);
    expect(
      store.edit((doc) => {
        expect(setEquipmentFuse(doc, first.id, "F2", null)).toBe(true);
        expect(setEquipmentFuse(doc, first.id, "F2", null)).toBe(false);
        expect(setEquipmentFuse(doc, first.id, "F99", "ato-10a")).toBe(false);
        expect(setEquipmentFuse(doc, first.id, "F1", "0600420")).toBe(false);
        expect(setEquipmentFuse(doc, "missing", "F1", "ato-10a")).toBe(false);
      }),
    ).toBe(true);
    expect(equipmentSlots(store.doc, first).find(({ id }) => id === "F2")?.fuse).toBeUndefined();
    expect(store.undo()).toBe(true);
    expect(store.undo()).toBe(true);
    expect(JSON.parse(JSON.stringify(store.snapshot()))).toEqual(JSON.parse(before));
    expect(store.redo()).toBe(true);
  });

  it("assigns terminals and terminal-level heat shrink through existing end protection", () => {
    const store = new Store();
    const instance = placeBlock(store);
    const node = findNode(store.doc, instance.equipmentNodeId)!;
    let terminalId = "";
    let shrinkId = "";
    let contactId = "";
    expect(
      store.edit((doc) => {
        const { contact, terminal, shrink } = llmEndProtection(doc, node.id, "A1.1");
        terminalId = terminal.id;
        shrinkId = shrink.id;
        contactId = contact.id;
      }),
    ).toBe(true);
    const targets = connectorEndTargets(store.doc, node.id);
    expect(targets.find(({ contactId: id }) => id === contactId)?.assignment).toMatchObject({
      terminalId,
      heatShrink: { mode: "terminal", productId: shrinkId },
    });
    expect(store.doc.contacts?.filter(({ nodeId }) => nodeId === instance.equipmentNodeId)).toHaveLength(19);
    const specification = buildProtectionSpecification(store.doc);
    expect(
      specification.find(({ kind, productId }) => kind === "terminal" && productId === terminalId),
    ).toBeDefined();
    expect(
      specification.find(
        ({ kind, heatShrinkProductId }) => kind === "heat-shrink" && heatShrinkProductId === shrinkId,
      ),
    ).toBeDefined();
  });

  it("connects a harness wire to FB1.A1.1 through rewire with dotted addresses", () => {
    expect(parseEnd("FB1.A1.1")).toEqual({ connector: "FB1", cavity: "A1.1" });
    expect(parseEnd("C3.3")).toEqual({ connector: "C3", cavity: "3" });
    expect(parseEnd("FB1..A1")).toBeNull();
    expect(parseEnd("FB1.A1.")).toBeNull();
    const projection = {
      outlines: [
        [
          { x: 0, y: 0 },
          { x: 100, y: 100 },
        ],
      ],
      contacts: [
        { label: "1", x: 25, y: 25 },
        { label: "2", x: 75, y: 25 },
      ],
    };
    const definition = normalizeConnectorTypes([
      {
        id: "direct-other",
        name: "Other connector",
        partNumber: "OTHER",
        manufacturer: "",
        series: "",
        pins: ["1", "2"],
        wireSide: projection,
        latchSide: projection,
      },
    ])[0]!;
    const store = new Store();
    let otherName = "";
    let otherId = "";
    const instance = placeBlock(store);
    expect(
      store.edit((doc) => {
        const placed = placeTypedConnector(doc, t, definition, { x: 100, y: 400 }, { x: 0, y: 0 });
        otherName = placed.node.name;
        otherId = placed.node.id;
      }),
    ).toBe(true);
    expect(
      store.edit((doc) => {
        expect(connectEnds(doc, `${otherName}.1`, "FB1.A1.1")).toEqual({ ok: true });
      }),
    ).toBe(true);
    const otherTable = tableForNode(store.doc, otherId)!;
    const otherRow = otherTable.rows.find((row) => row[0] === "1")!;
    expect(resolveDest(otherRow, tableColumns(otherTable))).toEqual({ connector: "FB1", cavity: "A1.1" });
    expect(store.doc.wires).toHaveLength(1);
    const wire = store.doc.wires![0]!;
    const contacts = new Map((store.doc.contacts ?? []).map((contact) => [contact.id, contact]));
    expect([contacts.get(wire.from)?.cavity, contacts.get(wire.to)?.cavity].sort()).toEqual(["1", "A1.1"]);
    const blockTable = tableForNode(store.doc, instance.equipmentNodeId)!;
    const blockRow = blockTable.rows.find((row) => row[0] === "A1.1")!;
    expect(resolveDest(blockRow, tableColumns(blockTable))?.connector).toBe(otherName);
    const cols = tableColumns(blockTable);
    writeDest(blockRow, cols, { connector: "FB1", cavity: "A1.1" });
    expect(resolveDest(blockRow, cols)).toEqual({ connector: "FB1", cavity: "A1.1" });
    expect(equipmentConflicts(store.doc)).toEqual([]);
  });

  it("round-trips through serialize/load and undo/redo with fuse snapshots", () => {
    const store = new Store();
    const instance = placeBlock(store);
    expect(
      store.edit((doc) => {
        expect(setEquipmentFuse(doc, instance.id, "F1", "ato-10a")).toBe(true);
        expect(setEquipmentFuse(doc, instance.id, "F3", "ato-30a")).toBe(true);
      }),
    ).toBe(true);
    const snapshot = serializeDoc(store.doc);
    const reopened = new Store();
    reopened.load(JSON.parse(snapshot));
    expect(reopened.doc.equipment).toEqual(store.doc.equipment);
    expect(equipmentConflicts(reopened.doc)).toEqual([]);
    const slots = equipmentSlots(reopened.doc, reopened.doc.equipment![0]!);
    expect(slots.find(({ id }) => id === "F1")?.fuse?.artwork?.top).toContain("<svg");
    expect(slots.find(({ id }) => id === "F3")?.fuse?.properties.ratedCurrentA).toBe(30);
    expect(JSON.parse(serializeDoc(reopened.doc))).toEqual(JSON.parse(snapshot));
    expect(store.undo()).toBe(true);
    expect(equipmentSlots(store.doc, store.doc.equipment![0]!).every(({ fuse }) => !fuse)).toBe(true);
    expect(store.redo()).toBe(true);
    expect(
      equipmentSlots(store.doc, store.doc.equipment![0]!).find(({ id }) => id === "F1")?.fuse,
    ).toBeDefined();
  });

  it("copies and pastes the instance, hidden table, pin contacts and fuse snapshots", () => {
    const store = new Store();
    const first = placeBlock(store);
    expect(
      store.edit((doc) => {
        expect(setEquipmentFuse(doc, first.id, "F1", "ato-10a")).toBe(true);
      }),
    ).toBe(true);
    const selection: Selection[] = [{ type: "node", id: first.equipmentNodeId }];
    const clip = copySelection(store.doc, selection);
    expect(clip.equipment).toHaveLength(1);
    expect(clip.nodes).toHaveLength(1);
    expect(clip.tables).toHaveLength(1);
    expect(clip.contacts).toHaveLength(19);
    expect(clip.segments).toEqual([]);
    expect(clip.wires ?? []).toEqual([]);
    expect(clip.components?.map(({ type }) => type).sort()).toEqual(["equipment", "fuse"]);
    expect(clip.components?.some(({ type }) => type === "fuse")).toBe(true);
    expect(
      store.edit((doc) => {
        expect(pasteClipping(doc, clip, { x: 900, y: 300 }, false).length).toBeGreaterThan(0);
      }),
    ).toBe(true);
    expect(store.doc.equipment).toHaveLength(2);
    const second = store.doc.equipment![1]!;
    expect(isDirectEquipmentInstance(second)).toBe(true);
    if (!isDirectEquipmentInstance(second)) throw new Error("Invalid fixture");
    expect(findNode(store.doc, second.equipmentNodeId)?.name).toBe("FB2");
    expect(tableForNode(store.doc, second.equipmentNodeId)?.rows).toHaveLength(19);
    expect(store.doc.contacts?.filter(({ nodeId }) => nodeId === second.equipmentNodeId)).toHaveLength(19);
    expect(
      equipmentSlots(store.doc, second).find(({ id }) => id === "F1")?.fuse?.properties.ratedCurrentA,
    ).toBe(10);
    expect(equipmentConflicts(store.doc)).toEqual([]);
    expect(
      store.edit((doc) => {
        expect(setEquipmentFuse(doc, second.id, "F1", "ato-20a")).toBe(true);
      }),
    ).toBe(true);
    expect(
      equipmentSlots(store.doc, first).find(({ id }) => id === "F1")?.fuse?.properties.ratedCurrentA,
    ).toBe(10);
    const fresh = new Store();
    expect(
      fresh.edit((doc) => {
        pasteClipping(doc, clip, { x: 0, y: 0 }, false);
      }),
    ).toBe(true);
    expect(findNode(fresh.doc, fresh.doc.equipment![0]!.equipmentNodeId)?.name).toBe("FB1");
    expect(equipmentConflicts(fresh.doc)).toEqual([]);
  });

  it("deletes the complete direct block with node, table, contacts, protection, branches and wires", () => {
    const store = new Store();
    const instance = placeBlock(store);
    const node = findNode(store.doc, instance.equipmentNodeId)!;
    const table = tableForNode(store.doc, node.id)!;
    let otherId = "";
    expect(
      store.edit((doc) => {
        llmEndProtection(doc, node.id, "A1.1");
        const other: HarnessDoc["nodes"][number] = {
          id: "n-other",
          kind: "connector",
          name: "C1",
          style: "plug",
          refs: "",
          x: 100,
          y: 100,
        };
        doc.nodes.push(other);
        otherId = other.id;
        doc.segments.push({ id: "s-branch", a: node.id, b: other.id, len: "100 mm", refs: "" });
        doc.segments.push({ id: "s-tail", a: other.id, b: node.id, len: "50 mm", refs: "" });
        doc.inlines.push({ id: "i-label", seg: "s-branch", t: 0.5, text: "X", color: "#000" });
      }),
    ).toBe(true);
    expect(store.doc.segments).toHaveLength(2);
    expect(store.doc.inlines).toHaveLength(1);
    expect(store.edit((doc) => deleteEntity(doc, "node", node.id))).toBe(true);
    expect(store.doc.equipment).toBeUndefined();
    expect(findNode(store.doc, node.id)).toBeUndefined();
    expect(tableForNode(store.doc, node.id)).toBeUndefined();
    expect(store.doc.tables.some(({ id }) => id === table.id)).toBe(false);
    expect(store.doc.contacts?.filter(({ nodeId }) => nodeId === node.id)).toEqual([]);
    expect(store.doc.segments).toEqual([]);
    expect(store.doc.inlines).toEqual([]);
    expect(findNode(store.doc, otherId)?.endProtection).toBeUndefined();
    expect(store.doc.equipmentDesignationsMigrated).toBe(true);
    expect(equipmentConflicts(store.doc)).toEqual([]);
  });

  it("reports ownership conflicts and protects direct membership edits", () => {
    const store = new Store();
    const instance = placeBlock(store);
    const doc = store.doc;
    const direct = doc.equipment![0] as DirectEquipmentInstance;
    expect(isDirectEquipmentInstance(direct)).toBe(true);
    // Unknown slot key is an ownership conflict; a missing fuse snapshot is not.
    direct.fuseSlots.F99 = "ato-10a";
    expect(equipmentConflicts(doc)).toContainEqual({ kind: "ownership", equipmentId: instance.id });
    delete direct.fuseSlots.F99;
    direct.fuseSlots.F1 = "missing-fuse";
    expect(equipmentConflicts(doc)).toEqual([]);
    direct.fuseSlots.F1 = "ato-10a";
    const table = tableForNode(doc, instance.equipmentNodeId)!;
    const row = table.rows.pop();
    expect(equipmentConflicts(doc)).toContainEqual({ kind: "ownership", equipmentId: instance.id });
    table.rows.push(row!);
    const contact = doc.contacts!.find(
      ({ nodeId, cavity }) => nodeId === instance.equipmentNodeId && cavity === "A2",
    )!;
    doc.contacts = doc.contacts!.filter(({ id }) => id !== contact.id);
    expect(equipmentConflicts(doc)).toContainEqual({ kind: "ownership", equipmentId: instance.id });
    doc.contacts.push(contact);
    expect(equipmentConflicts(doc)).toEqual([]);

    const clean = new Store();
    const placed = placeBlock(clean);
    expect(
      clean.edit((doc) => {
        doc.equipment = doc.equipment!.filter(({ id }) => id !== placed.id);
      }),
    ).toBe(false);
    expect(
      clean.edit((doc) => {
        expect(setEquipmentFuse(doc, placed.id, "F1", "ato-10a")).toBe(true);
      }),
    ).toBe(true);
    expect(equipmentConflicts(clean.doc)).toEqual([]);
    expect(
      clean.edit((doc) => {
        (doc.equipment![0] as DirectEquipmentInstance).fuseSlots.F99 = "ato-10a";
      }),
    ).toBe(false);
  });

  it("builds BOM, terminals, crimp and schematic internal data without factory buses", () => {
    const store = new Store();
    const instance = placeBlock(store);
    const node = findNode(store.doc, instance.equipmentNodeId)!;
    let terminalId = "";
    let shrinkId = "";
    expect(
      store.edit((doc) => {
        expect(setEquipmentFuse(doc, instance.id, "F1", "ato-10a")).toBe(true);
        expect(setEquipmentFuse(doc, instance.id, "F2", "ato-10a")).toBe(true);
        expect(setEquipmentFuse(doc, instance.id, "F3", "ato-20a")).toBe(true);
        const { terminal, shrink } = llmEndProtection(doc, node.id, "A1.1");
        terminalId = terminal.id;
        shrinkId = shrink.id;
        doc.nodes.push({
          id: "n-other",
          kind: "connector",
          name: "C9",
          style: "plug",
          refs: "",
          x: 100,
          y: 100,
        });
        doc.tables.push({
          id: "t-other",
          x: 0,
          y: 0,
          kind: "table",
          title: "C9",
          node: "n-other",
          head: ["Cavity", "Dest", "PIN", "Color", "Section", "Type", "Func"],
          rows: [["1", "", "", "", "", "", ""]],
        });
      }),
    ).toBe(true);
    expect(
      store.edit((doc) => {
        expect(connectEnds(doc, "C9.1", "FB1.A1.1").ok).toBe(true);
      }),
    ).toBe(true);
    const rows = bomRows(store.doc);
    const byId = new Map(rows.map((row) => [String(row.componentId), row]));
    const equipmentId = equipmentComponent(store.doc, instance)!.id;
    expect(byId.get(equipmentId)?.consumption).toBe(1);
    const snapshots = equipmentSlots(store.doc, instance);
    const fuse10 = snapshots.find(({ id }) => id === "F1")!.fuseComponentId!;
    const fuse20 = snapshots.find(({ id }) => id === "F3")!.fuseComponentId!;
    expect(byId.get(fuse10)?.consumption).toBe(2);
    expect(byId.get(fuse20)?.consumption).toBe(1);
    expect(byId.get(terminalId)?.consumption).toBe(1);
    expect(byId.get(shrinkId)?.consumption).toBe(1);
    expect(
      rows
        .map((row) => String(row.componentId))
        .filter(Boolean)
        .sort(),
    ).toEqual([equipmentId, fuse10, fuse20, terminalId, shrinkId].sort());
    expect(
      buildBomReport(store.doc, t).issues.some(
        ({ code, ref }) => code === "bomMissingManufacturer" && ref === "FB1.F1",
      ),
    ).toBe(true);
    expect(buildProtectionSpecification(store.doc).some(({ productId }) => productId === terminalId)).toBe(
      true,
    );
    expect(crimpTargets(store.doc).some(({ nodeId }) => nodeId === node.id)).toBe(true);
    expect(buildCrimpReport(store.doc, t).tables[0]!.rows.length).toBeGreaterThan(0);
    expect(assemblyTargets(store.doc).some(({ nodeId }) => nodeId === node.id)).toBe(false);

    const schematic = buildSchematic(store.doc, t);
    const box = schematic.byName.get(node.name)!;
    expect(box.equipmentArtworkHeight).toBe(72);
    expect(box.equipmentInternal).not.toHaveProperty("buses");
    expect(Object.keys(box.equipmentInternal!)).toEqual(["slots"]);
    expect(box.equipmentInternal?.slots.map(({ id }) => id)).toEqual(["F1", "F2", "F3", "F4", "F5", "F6"]);
    expect(box.equipmentInternal?.slots.map(({ from, to }) => [from, to])).toEqual([
      ["A1", "B1"],
      ["A2", "B2"],
      ["A2", "B3"],
      ["A2", "B4"],
      ["A2", "B5"],
      ["A2", "B6"],
    ]);
    const fuseSlot = box.equipmentInternal!.slots[0]!;
    expect(fuseSlot.from).toBe("A1");
    expect(fuseSlot.to).toBe("B1");
    const blockInstance = store.doc.equipment![0]!;
    if (!isDirectEquipmentInstance(blockInstance)) throw new Error("Invalid fixture");
    expect(fuseSlot.fuse).toEqual({
      label: documentComponentLabel(store.doc.components, blockInstance.fuseSlots.F1!, "fuse", "shortName"),
      color: "#dc5151",
      ratedCurrentA: 10,
    });
    expect(box.equipmentInternal?.slots[3]?.fuse).toBeUndefined();
    expect(EQUIPMENT_INTERNAL_ROW).toBeGreaterThan(0);
    expect(EQUIPMENT_INTERNAL_MIN_W).toBeGreaterThan(0);
    expect(box.w).toBeGreaterThanOrEqual(EQUIPMENT_INTERNAL_MIN_W);
    expect(equipmentInternalPanelHeight(box.equipmentInternal!)).toBe(6 * EQUIPMENT_INTERNAL_ROW);
    expect(box.h).toBeGreaterThan(72 + 19 * 18);
    expect(box.terminationWidth).toBeGreaterThan(0);
    expect(portOffset(box, 0)).toBe(HEAD_H + 72 + 6 * EQUIPMENT_INTERNAL_ROW + PIN_H + PIN_H / 2);
    expect(portOffset(box, 1) - portOffset(box, 0)).toBe(PIN_H);
  });

  it("resolves library fuses when snapshots are missing and keeps incompatible styles visible", () => {
    const store = new Store();
    const instance = placeBlock(store);
    expect(
      store.edit((doc) => {
        expect(setEquipmentFuse(doc, instance.id, "F1", "ato-10a")).toBe(true);
      }),
    ).toBe(true);
    const direct = store.doc.equipment![0] as DirectEquipmentInstance;
    expect(direct.fuseSlots.F1).toBe("ato-10a");
    store.doc.components = store.doc.components?.filter(({ type }) => type !== "fuse");
    expect(store.doc.components?.some(({ type }) => type === "fuse")).toBe(false);
    delete store.doc.componentAssignments;
    direct.fuseSlots.F2 = "missing-fuse";
    direct.fuseSlots.F3 = "0600420";

    const slots = equipmentSlots(store.doc, instance);
    expect(slots.find(({ id }) => id === "F1")?.fuse?.properties).toMatchObject({
      ratedCurrentA: 10,
      style: "ato",
    });
    expect(slots.find(({ id }) => id === "F2")?.fuse).toBeUndefined();
    expect(slots.find(({ id }) => id === "F3")?.fuse?.properties).toMatchObject({
      ratedCurrentA: 7.5,
      style: "blade",
    });
    expect(equipmentConflicts(store.doc)).toEqual([]);

    const report = buildBomReport(store.doc, t);
    const table = report.tables[0]!;
    const byId = new Map(
      table.rows.map((row) => [
        String(row[table.columns.findIndex(({ id }) => id === "componentId")]),
        Object.fromEntries(table.columns.map((column, index) => [column.id, row[index]])),
      ]),
    );
    expect(byId.get("ato-10a")).toMatchObject({ consumption: 1, partNumber: "ATO-10" });
    expect(byId.get("0600420")).toMatchObject({ consumption: 1, partNumber: "0600420" });
    expect(byId.get("missing-fuse")).toMatchObject({ consumption: 1 });
    expect(report.issues.some(({ code, ref }) => code === "bomUnknownPart" && ref === "FB1.F1")).toBe(false);
    expect(report.issues.some(({ code, ref }) => code === "bomUnknownPart" && ref === "FB1.F3")).toBe(false);
    expect(report.issues.some(({ code, ref }) => code === "bomUnknownPart" && ref === "FB1.F2")).toBe(true);

    const schematic = buildSchematic(store.doc, t);
    const box = schematic.byName.get(findNode(store.doc, instance.equipmentNodeId)!.name)!;
    expect(box.equipmentInternal?.slots.find(({ id }) => id === "F1")?.fuse).toMatchObject({
      label: "ATO-10",
      color: "#dc5151",
      ratedCurrentA: 10,
    });
    expect(box.equipmentInternal?.slots.find(({ id }) => id === "F2")?.fuse).toBeUndefined();
    expect(box.equipmentInternal?.slots.find(({ id }) => id === "F3")?.fuse).toMatchObject({
      label: "0600420",
      ratedCurrentA: 7.5,
    });
  });

  it("normalizes cable records unchanged and rejects malformed direct records", () => {
    const cable = {
      id: "e1",
      componentId: "c1",
      equipmentNodeId: "n1",
      cableEndNodeId: "n2",
      cableSegmentId: "s1",
      wireIds: { "1": "w1" },
    };
    expect(normalizeEquipment([cable])).toEqual([cable]);
    const direct = {
      id: "e2",
      componentId: "bp-2-01",
      equipmentNodeId: "n3",
      connection: "direct",
      fuseSlots: { F1: "ato-10a" },
    };
    expect(normalizeEquipment([direct])).toEqual([direct]);
    expect(() => normalizeEquipment([{ ...direct, cableEndNodeId: "n4" }])).toThrow(EquipmentIntegrityError);
    expect(() => normalizeEquipment([{ ...direct, fuseSlots: { F1: " " } }])).toThrow(
      EquipmentIntegrityError,
    );
    expect(() => normalizeEquipment([{ ...direct, fuseSlots: [] }])).toThrow(EquipmentIntegrityError);
    expect(() => normalizeEquipment([{ ...cable, fuseSlots: {} }])).toThrow(EquipmentIntegrityError);
    expect(() => normalizeEquipment([{ ...cable, connection: "cable" }])).toThrow(EquipmentIntegrityError);
  });
});
