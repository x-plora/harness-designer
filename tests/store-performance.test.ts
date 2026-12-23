import { describe, expect, it, vi } from "vitest";
import { catalogOf, fieldColumn } from "@/core/catalog";
import {
  assignCatalogueConnector,
  connectorCatalogueChoices,
  connectorTypeChoices,
  placeTypedConnector,
} from "@/core/connector-types";
import { equipmentActualLengthMm, placeEquipment, setEquipmentCableLength } from "@/core/equipment";
import { emptyDoc, findNode, tableColumns } from "@/core/doc";
import { Store } from "@/core/store";
import { updatePhysicalWire } from "@/core/wire-edit";
import { t } from "@/i18n";
import type { CableEquipmentInstance, DocumentComponent, HarnessDoc } from "@/core/types";

const head = ["Cavity", "Termination", "To", "Colour", "Section", "Function", "Notes"];

function wiringFixture(): Store {
  const store = new Store();
  store.load({
    version: 1,
    meta: { title: "Store performance fixture" },
    nodes: [
      { id: "n1", name: "A", kind: "connector", x: 0, y: 0 },
      { id: "n2", name: "B", kind: "connector", x: 100, y: 0 },
    ],
    segments: [{ id: "s1", a: "n1", b: "n2", len: "200 mm" }],
    tables: [
      {
        id: "ta",
        node: "n1",
        x: 10,
        y: 20,
        head,
        rows: [
          ["1", "Faston 6.3", "B.1", "red", "0.5", "feed", ""],
          ["2", "Faston 2.8", "", "blue", "0.5", "spare", ""],
        ],
      },
      {
        id: "tb",
        node: "n2",
        x: 100,
        y: 20,
        head,
        rows: [["1", "Faston 6.3", "A.1", "red", "0.5", "feed", ""]],
      },
    ],
  });
  return store;
}

function catalogFixture(): Store {
  const store = new Store();
  store.load({
    version: 1,
    meta: { title: "Catalog fixture" },
    nodes: [
      { id: "n1", name: "C1", kind: "connector", x: 0, y: 0 },
      { id: "n2", name: "C2", kind: "connector", x: 100, y: 0 },
    ],
    segments: [{ id: "s1", a: "n1", b: "n2", len: "200 mm" }],
    tables: [
      {
        id: "th",
        x: 0,
        y: 0,
        kind: "housings",
        title: "Housings",
        head: ["Name", "#", "PN", "Maker", "Series", "Form", "Desc", "Qty", "Where"],
        rows: [
          ["Multi-pin", "", "", "", "", "", "", "", ""],
          ["DIN", "5", "", "", "", "", "", "", ""],
        ],
      },
      {
        id: "tt",
        x: 0,
        y: 0,
        kind: "terminations",
        title: "Terminations",
        head: ["Type", "PN", "Maker", "Desc", "Qty", "Where"],
        rows: [
          ["Faston 6.3", "", "", "", "", ""],
          ["Faston 2.8", "", "", "", "", ""],
        ],
      },
      {
        id: "c1",
        node: "n1",
        x: 0,
        y: 0,
        kind: "table",
        title: "C1",
        housing: "Multi-pin",
        head,
        rows: [
          ["1", "Faston 6.3", "C2.1", "red", "0.5", "feed", ""],
          ["2", "Faston 6.3", "", "blue", "0.5", "spare", ""],
        ],
      },
      {
        id: "c2",
        node: "n2",
        x: 100,
        y: 0,
        kind: "table",
        title: "C2",
        housing: "DIN",
        head,
        rows: [
          ["1", "Faston 6.3", "C1.1", "red", "0.5", "feed", ""],
          ["2", "Faston 2.8", "", "blue", "0.5", "spare", ""],
        ],
      },
    ],
  });
  return store;
}

const catalogCell = (
  doc: HarnessDoc,
  kind: "housings" | "terminations",
  name: string,
  field: "quantity" | "whereUsed",
): string => {
  const table = catalogOf(doc, kind)!;
  const row = table.rows.find((candidate) => candidate[0] === name)!;
  return row[fieldColumn(kind, field)] ?? "";
};

function namedCells(doc: HarnessDoc): Record<string, string> {
  return {
    faston63: catalogCell(doc, "terminations", "Faston 6.3", "quantity"),
    faston63Where: catalogCell(doc, "terminations", "Faston 6.3", "whereUsed"),
    faston28: catalogCell(doc, "terminations", "Faston 2.8", "quantity"),
    faston28Where: catalogCell(doc, "terminations", "Faston 2.8", "whereUsed"),
    multiPin: catalogCell(doc, "housings", "Multi-pin", "quantity"),
    din: catalogCell(doc, "housings", "DIN", "quantity"),
  };
}

describe("Store performance and equivalence", () => {
  it("keeps wires and tables for geometry edits and avoids full serialization passes", () => {
    const store = wiringFixture();
    const wires = store.doc.wires;
    const tables = store.doc.tables;
    const beforeWires = JSON.stringify(wires);
    const beforeTables = JSON.stringify(tables);
    const spy = vi.spyOn(JSON, "stringify");
    try {
      expect(
        store.edit((doc) => {
          findNode(doc, "n1")!.x = 40;
          doc.segments[0]!.points = [{ x: 10, y: 5 }];
        }),
      ).toBe(true);
      const documentCalls = spy.mock.calls.filter(([value]) => value === store.doc).length;
      const arrayCalls = spy.mock.calls.filter(
        ([value]) => value === store.doc.wires || value === store.doc.tables,
      ).length;
      expect(documentCalls).toBeLessThanOrEqual(2);
      expect(arrayCalls).toBe(0);
    } finally {
      spy.mockRestore();
    }
    expect(store.doc.wires).toBe(wires);
    expect(store.doc.tables).toBe(tables);
    expect(JSON.stringify(store.doc.wires)).toBe(beforeWires);
    expect(JSON.stringify(store.doc.tables)).toBe(beforeTables);
    expect(findNode(store.doc, "n1")?.x).toBe(40);

    expect(store.undo()).toBe(true);
    expect(findNode(store.doc, "n1")?.x).toBe(0);
    expect(store.doc.segments[0]?.points).toBeUndefined();
    expect(store.redo()).toBe(true);
    expect(findNode(store.doc, "n1")?.x).toBe(40);
    expect(JSON.stringify(store.doc.wires)).toBe(beforeWires);
  });

  it("synchronizes wires and catalog counts after contact table edits and preserves undo/redo", () => {
    const store = catalogFixture();
    expect(namedCells(store.doc)).toEqual({
      faston63: "3",
      faston63Where: "C1, C2",
      faston28: "1",
      faston28Where: "C2",
      multiPin: "1",
      din: "1",
    });
    const before = store.snapshot();
    expect(
      store.edit((doc) => {
        const table = doc.tables.find(({ id }) => id === "c1")!;
        table.rows[0]![tableColumns(table).destPin!] = "2";
      }),
    ).toBe(true);
    const contact = store.doc.contacts!.find(({ owner, cavity }) => owner === "C1" && cavity === "1")!;
    const target = store.doc.contacts!.find(({ owner, cavity }) => owner === "C2" && cavity === "2")!;
    expect(store.doc.wires!.some(({ from, to }) => from === contact.id && to === target.id)).toBe(true);

    expect(
      store.edit((doc) => {
        const table = doc.tables.find(({ id }) => id === "c1")!;
        const cols = tableColumns(table);
        const row = new Array<string>(Math.max(table.head?.length ?? 0, 9)).fill("");
        row[cols.cavity!] = "3";
        row[cols.termination!] = "Faston 2.8";
        row[cols.dest!] = "C2";
        row[cols.destPin!] = "1";
        row[cols.color!] = "green";
        row[cols.section!] = "0.5";
        row[cols.func!] = "extra";
        table.rows.push(row);
      }),
    ).toBe(true);
    const added = store.doc.contacts!.find(({ owner, cavity }) => owner === "C1" && cavity === "3")!;
    const otherTarget = store.doc.contacts!.find(({ owner, cavity }) => owner === "C2" && cavity === "1")!;
    expect(store.doc.wires!.some(({ from, to }) => from === added.id && to === otherTarget.id)).toBe(true);
    expect(namedCells(store.doc)).toMatchObject({
      faston28: "2",
      faston28Where: "C1, C2",
    });

    expect(store.undo()).toBe(true);
    expect(namedCells(store.doc).faston28).toBe("1");
    expect(store.undo()).toBe(true);
    expect(store.doc).toEqual(before);
    expect(store.redo()).toBe(true);
    expect(namedCells(store.doc).faston28).toBe("1");
    expect(store.redo()).toBe(true);
    expect(namedCells(store.doc).faston28).toBe("2");
  });

  it("updates catalog quantity and whereUsed after housing assignment edits", () => {
    const store = catalogFixture();
    expect(
      store.edit((doc) => {
        const choice = connectorCatalogueChoices(doc).find((part) => part.name === "Multi-pin")!;
        expect(assignCatalogueConnector(doc, t, "C2", choice, new Map())).toBe(true);
      }),
    ).toBe(true);
    expect(catalogOf(store.doc, "housings")?.rows.map((row) => row[0])).toEqual(["Multi-pin"]);
    expect(catalogCell(store.doc, "housings", "Multi-pin", "quantity")).toBe("2");
    expect(catalogCell(store.doc, "housings", "Multi-pin", "whereUsed")).toBe("C1, C2");
    expect(store.undo()).toBe(true);
    expect(namedCells(store.doc)).toMatchObject({ multiPin: "1", din: "1" });
  });

  it("keeps canonical wire edits projected into the contact table", () => {
    const store = wiringFixture();
    const wire = store.doc.wires!.find(({ from, to }) => {
      const contacts = store.doc.contacts!;
      const owner = (id: string) => contacts.find((contact) => contact.id === id)?.owner;
      return owner(from) === "A" && owner(to) === "B";
    })!;
    expect(
      store.edit((doc) => {
        expect(updatePhysicalWire(doc, wire.id, { color: "green", label: "W7" })).toBe(true);
      }),
    ).toBe(true);
    expect(store.doc.wires!.find(({ id }) => id === wire.id)).toMatchObject({
      color: "green",
      label: "W7",
    });
    const table = store.doc.tables.find(({ id }) => id === "ta")!;
    const cols = tableColumns(table);
    const row = table.rows.find((candidate) => candidate[cols.cavity!] === "1")!;
    expect(row[cols.color!]).toBe("green");
    expect(row[cols.dest!]).toBe("B");
    expect(row[cols.destPin!]).toBe("1");
    expect(store.undo()).toBe(true);
    expect(store.doc.wires!.find(({ id }) => id === wire.id)?.color).not.toBe("green");
    expect(store.redo()).toBe(true);
    expect(store.doc.wires!.find(({ id }) => id === wire.id)?.color).toBe("green");
  });

  it("restores missing canonical wires from the contact tables", () => {
    const store = wiringFixture();
    const beforeWires = JSON.stringify(store.doc.wires);
    expect(
      store.edit((doc) => {
        delete doc.wires;
      }),
    ).toBe(true);
    expect(store.doc.wires).toBeDefined();
    expect(JSON.stringify(store.doc.wires)).toBe(beforeWires);
  });

  it("rolls back equipment conflicts without recording history or persisting", () => {
    const component: DocumentComponent = {
      schemaVersion: 1,
      id: "perf-equipment",
      type: "equipment",
      partNumber: "EQ-PERF",
      name: { en: "Fixture", it: "Fixture", ru: "Fixture" },
      shortName: { en: "Fixture", it: "Fixture", ru: "Fixture" },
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
    const store = new Store();
    let instance: CableEquipmentInstance | undefined;
    expect(
      store.edit((doc) => {
        instance = placeEquipment(doc, t, component, { x: 10, y: 20 }) as CableEquipmentInstance | undefined;
      }),
    ).toBe(true);
    expect(
      store.edit((doc) => {
        setEquipmentCableLength(doc, instance!.id, 875.25);
      }),
    ).toBe(true);
    const before = store.snapshot();
    const conflict = vi.fn();
    const persist = vi.fn();
    store.on("equipmentConflict", conflict);
    store.setPersister(persist);
    expect(
      store.edit((doc) => {
        doc.segments[0]!.len = "1001 mm";
      }),
    ).toBe(false);
    expect(store.doc).toEqual(before);
    expect(equipmentActualLengthMm(store.doc, instance!)).toBe(875.25);
    expect(conflict).toHaveBeenCalledWith({
      kind: "length",
      equipmentId: instance!.id,
      nominalLengthMm: 1000,
    });
    expect(persist).not.toHaveBeenCalled();

    store.beginLive();
    expect(store.liveActive).toBe(true);
    store.live((doc) => {
      doc.segments[0]!.len = "2000";
    });
    expect(store.endLive()).toBe(false);
    expect(store.liveActive).toBe(false);
    expect(store.doc).toEqual(before);
    expect(conflict).toHaveBeenCalledTimes(2);
    expect(persist).not.toHaveBeenCalled();
  });

  it("rolls back connector type conflicts without recording history or persisting", () => {
    const store = new Store();
    store.load(emptyDoc());
    let tableId = "";
    expect(
      store.edit((doc) => {
        const type = connectorTypeChoices(doc).find(({ id }) => id === "delphi-15300027")!;
        tableId = placeTypedConnector(doc, t, type, { x: 0, y: 0 }, { x: 0, y: 0 }).table.id;
      }),
    ).toBe(true);
    const before = store.snapshot();
    const position = store.historyPosition;
    const conflict = vi.fn();
    const persist = vi.fn();
    store.on("connectorTypeConflict", conflict);
    store.setPersister(persist);
    expect(
      store.edit((doc) => {
        doc.tables.find(({ id }) => id === tableId)!.rows[0]![0] = "C";
      }),
    ).toBe(false);
    expect(store.doc).toEqual(before);
    expect(store.historyPosition).toBe(position);
    expect(conflict).toHaveBeenCalledWith({ kind: "pin", name: "C1", part: "15300027", pin: "C" });
    expect(persist).not.toHaveBeenCalled();
  });

  it("exposes liveActive across begin, live, endLive and cancelLive", () => {
    const store = wiringFixture();
    expect(store.liveActive).toBe(false);
    expect(store.endLive()).toBe(false);
    expect(store.liveActive).toBe(false);

    store.beginLive();
    expect(store.liveActive).toBe(true);
    store.live((doc) => {
      findNode(doc, "n1")!.x = 25;
    });
    expect(store.liveActive).toBe(true);
    store.cancelLive();
    expect(store.liveActive).toBe(false);
    expect(findNode(store.doc, "n1")?.x).toBe(0);
    expect(store.canUndo).toBe(false);

    store.beginLive();
    store.live((doc) => {
      findNode(doc, "n1")!.x = 35;
    });
    expect(store.endLive("move")).toBe(true);
    expect(store.liveActive).toBe(false);
    expect(findNode(store.doc, "n1")?.x).toBe(35);
    expect(store.undo()).toBe(true);
    expect(findNode(store.doc, "n1")?.x).toBe(0);
  });
});
