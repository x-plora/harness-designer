import { describe, expect, it } from "vitest";
import { cloneDoc, normalizeDoc, renameNode } from "@/core/doc";
import { Store } from "@/core/store";
import type { HarnessDoc, Table } from "@/core/types";
import { buildWireList } from "@/core/wirelist";
import { labelColumn, syncWiringFromTables } from "@/core/wiring";

const head = ["Cavity", "Dest", "Function", "Color", "Section (mm²)", "Wire type", "Notes"];

describe("wire marking column", () => {
  it("prefers an explicit label heading over Circuit in either order", () => {
    expect(labelColumn(["Cavity", "Circuit", "Wire label", "Dest"])).toBe(2);
    expect(labelColumn(["Cavity", "Wire label", "Circuit", "Dest"])).toBe(1);
    expect(labelColumn(["Cavity", "цепь", "маркировка", "Dest"])).toBe(2);
    expect(labelColumn(["Cavity", "маркировка", "цепь", "Dest"])).toBe(1);
  });

  it("takes the wire marking from the explicit column, not from a single Circuit", () => {
    const explicit = {
      id: "ta",
      title: "E1",
      node: "n-E1",
      kind: "table" as const,
      x: 0,
      y: 0,
      head: ["Cavity", "Circuit", "Wire label", "Dest"],
      rows: [["1", "Power", "W01", "E2.1"]],
    };
    const doc = normalizeDoc({
      version: 1,
      nodes: [
        { id: "n-E1", name: "E1", kind: "connector", x: 0, y: 0 },
        { id: "n-E2", name: "E2", kind: "connector", x: 100, y: 0 },
      ],
      tables: [explicit, table("E2", [["1", "", "", "", "", "", ""]])],
    });
    syncWiringFromTables(doc);
    const wire = doc.wires?.find(({ label }) => label === "W01");
    expect(wire?.label).toBe("W01");
    expect(doc.wires?.some(({ label }) => label === "Power")).toBe(false);
  });
});

function table(owner: string, rows: string[][]): Table {
  return { id: `t-${owner}`, title: owner, node: `n-${owner}`, kind: "table", x: 0, y: 0, head, rows };
}

function fixture(tables: Table[]): HarnessDoc {
  return normalizeDoc({
    version: 1,
    nodes: tables.map((t, i) => ({ id: t.node, name: t.title, kind: "connector", x: i * 100, y: 0 })),
    tables,
    schematic: { E1: { x: 133, y: 45 } },
  });
}

function sharedContact(): HarnessDoc {
  return fixture([
    table("E1", [
      ["W13", "E26.W13", "Sensor", "YE/LBU", "0.5", "GXL", "First route note"],
      ["W13", "E20.W13", "Sensor", "WH", "0.5", "", "Second route note"],
    ]),
    table("E26", [["W13", "E1.W13", "Sensor", "YE/LBU", "0.5"]]),
    table("E20", [["W13", "E1.W13", "Sensor", "WH", "0.5"]]),
  ]);
}

describe("legacy wiring migration", () => {
  it("keeps a Russian wire marking and matches Russian and standard colour names across tables", () => {
    const a = table("A", [["1", "B.1", "Сигнал", "бело-жёлтый", "0,5", "GXL", "Первое", "W9"]]);
    a.head = [
      "Контакт",
      "Куда",
      "Функция",
      "Цвет",
      "Сечение (мм²)",
      "Тип провода",
      "Примечания",
      "Маркировка провода",
    ];
    const b = table("B", [["1", "A.1", "Сигнал", "WS/GE", "0.5", "GXL", "Second", "W9"]]);
    b.head = [...head, "Маркировка"];
    const doc = fixture([a, b]);
    syncWiringFromTables(doc);
    expect(doc.wires).toHaveLength(1);
    expect(doc.wires?.[0]).toMatchObject({
      label: "W9",
      color: "бело-жёлтый",
      sources: [
        { tableId: "t-A", row: 0 },
        { tableId: "t-B", row: 0 },
      ],
    });
    expect(buildWireList(doc)).toHaveLength(1);
  });

  it("keeps the original rows and layout and makes one shared contact for two physical wires", () => {
    const doc = sharedContact();
    expect(doc.wires).toBeUndefined();
    const tables = structuredClone(doc.tables);
    syncWiringFromTables(doc);

    expect(doc.version).toBe(2);
    expect(doc.tables).toEqual(tables);
    expect(doc.schematic).toEqual({ E1: { x: 133, y: 45 } });
    expect(doc.contacts).toHaveLength(3);
    const shared = doc.contacts?.find((contact) => contact.owner === "E1");
    expect(shared).toMatchObject({ cavity: "W13", unconfirmed: true, tableId: "t-E1", nodeId: "n-E1" });
    expect(doc.wires).toHaveLength(2);
    expect(doc.wires?.map((wire) => wire.from)).toEqual([shared?.id, shared?.id]);
    expect(new Set(doc.wires?.map((wire) => wire.id)).size).toBe(2);
    expect(doc.wires?.[0]).toMatchObject({ label: "W13", type: "GXL" });
    expect(buildWireList(doc).map(({ from, to, label }) => ({ from, to, label }))).toEqual([
      { from: "E1.W13", to: "E26.W13", label: "W13" },
      { from: "E1.W13", to: "E20.W13", label: "W13" },
    ]);
  });

  it("pairs parallel mirror rows when their properties identify each physical wire", () => {
    const doc = fixture([
      table("A", [
        ["1", "B.1", "Signal", "red", "0.5"],
        ["1", "B.1", "Ground", "black", "1.5"],
      ]),
      table("B", [
        ["1", "A.1", "Ground", "BK", "1.5"],
        ["1", "A.1", "Signal", "RD", "0.5"],
      ]),
    ]);
    syncWiringFromTables(doc);
    expect(doc.contacts).toHaveLength(2);
    expect(doc.wires).toHaveLength(2);
    expect(doc.wires?.map((wire) => wire.ambiguous)).toEqual([undefined, undefined]);
    expect(doc.wires?.map((wire) => wire.sources)).toEqual([
      [
        { tableId: "t-A", row: 0 },
        { tableId: "t-B", row: 1 },
      ],
      [
        { tableId: "t-A", row: 1 },
        { tableId: "t-B", row: 0 },
      ],
    ]);
    expect(buildWireList(doc).map((wire) => wire.color)).toEqual(["red", "black"]);
  });

  it("retains each ambiguous row with its original source instead of guessing its mirror", () => {
    const doc = fixture([
      table("A", [
        ["1", "B.1", "", "red", "0.5", "", "first"],
        ["1", "B.1", "", "red", "0.5", "", "second"],
      ]),
      table("B", [
        ["1", "A.1", "", "red", "0.5", "", "third"],
        ["1", "A.1", "", "red", "0.5", "", "fourth"],
      ]),
    ]);
    syncWiringFromTables(doc);
    expect(doc.wires).toHaveLength(4);
    expect(doc.wires?.map((wire) => wire.ambiguous)).toEqual([true, true, true, true]);
    const notes = doc.wires?.flatMap((wire) =>
      wire.sources?.map((source) => doc.tables.find((t) => t.id === source.tableId)?.rows[source.row]?.[6]),
    );
    expect(notes).toEqual(["first", "second", "third", "fourth"]);
  });

  it("does not collapse opposite declarations with different explicit wire labels", () => {
    const a = table("A", [["1", "B.1", "", "red", "0.5", "", "first", "W1"]]);
    const b = table("B", [["1", "A.1", "", "blue", "1.5", "", "second", "W2"]]);
    a.head = [...head, "Wire label"];
    b.head = a.head;
    const doc = fixture([a, b]);
    syncWiringFromTables(doc);
    expect(doc.wires?.map(({ label, ambiguous }) => [label, ambiguous])).toEqual([
      ["W1", true],
      ["W2", true],
    ]);
  });

  it("preserves destination annotations and a provisional missing cavity", () => {
    const doc = fixture([
      table("A", [
        ["1", "S1 → W1", "Tap", "red", "0.5"],
        ["2", "B.9", "Aux", "blue", "1.5"],
      ]),
      table("S1", []),
      table("B", []),
    ]);
    syncWiringFromTables(doc);
    expect(buildWireList(doc).map((wire) => wire.to)).toEqual(["S1 → W1", "B.9"]);
    expect(doc.contacts?.find((contact) => contact.owner === "B")).toMatchObject({
      cavity: "9",
      unconfirmed: true,
    });
  });
});

describe("canonical wiring identity", () => {
  it("preserves canonical fields and sources on reopen even when table cells disagree", () => {
    const doc = sharedContact();
    syncWiringFromTables(doc);
    doc.wires![0]!.color = "canonical";
    doc.tables[0]!.rows[0]![3] = "older table colour";
    const reopened = normalizeDoc(JSON.parse(JSON.stringify(doc)));
    expect(reopened.contacts).toEqual(doc.contacts);
    expect(reopened.wires).toEqual(doc.wires);
    expect(buildWireList(reopened)[0]?.color).toBe("canonical");
    expect(reopened.tables[0]?.rows[0]?.[3]).toBe("canonical");
    expect(reopened.tables[0]?.rows[0]?.[6]).toBe("First route note");
  });

  it("preserves differences between unchanged mirror rows and their authored units on reopen", () => {
    const a = table("A", [["1", "B.1", "Source", "red", "0,5", "GXL", "source note"]]);
    const b = table("B", [["1", "A.1", "Target", "blue", "20", "TXL", "target note"]]);
    b.head = head.map((name) => (name.startsWith("Section") ? "Section (AWG)" : name));
    const doc = fixture([a, b]);
    syncWiringFromTables(doc);
    const reopened = normalizeDoc(JSON.parse(JSON.stringify(doc)));
    expect(reopened.tables).toEqual(doc.tables);
    expect(reopened.wires).toEqual(doc.wires);
  });

  it("projects a changed canonical endpoint before edits through the contact tables", () => {
    const doc = fixture([
      table("A", [["1", "B.1", "", "red", "0.5", "", "source note"]]),
      table("B", [["1", "A.1", "", "red", "0.5", "", "old target note"]]),
      table("C", [["1", "", "", "", "", "", "new target note"]]),
    ]);
    syncWiringFromTables(doc);
    const old = doc.wires![0]!;
    const newTarget = doc.contacts?.find((contact) => contact.owner === "C");
    old.to = newTarget!.id;
    const store = new Store();
    store.load(JSON.parse(JSON.stringify(doc)));
    expect(store.doc.tables[0]?.rows[0]?.slice(6, 8)).toEqual(["C", "1"]);
    expect(store.doc.tables[1]?.rows[0]?.slice(6, 8)).toEqual(["", ""]);
    expect(store.doc.tables[1]?.rows[0]?.[9]).toBe("old target note");
    store.edit((edited) => {
      edited.tables[0]!.rows[0]![9] = "edited source note";
    });
    expect(store.doc.wires?.[0]).toMatchObject({ id: old.id, to: newTarget?.id });
    expect(buildWireList(store.doc).map((wire) => wire.to)).toEqual(["C.1"]);
  });

  it("retains confirmed parallel mirrors with identical wiring fields after a row edit and reorder", () => {
    const doc = fixture([
      table("A", [
        ["1", "B.1", "", "red", "0.5", "", "A first"],
        ["1", "B.1", "", "blue", "0.5", "", "A second"],
      ]),
      table("B", [
        ["1", "A.1", "", "red", "0.5", "", "B first"],
        ["1", "A.1", "", "blue", "0.5", "", "B second"],
      ]),
    ]);
    syncWiringFromTables(doc);
    const ids = doc.wires!.map((wire) => wire.id);
    doc.wires![1]!.color = "red";
    const reopened = normalizeDoc(JSON.parse(JSON.stringify(doc)));
    const previous = cloneDoc(reopened);
    reopened.tables[0]!.rows.reverse();
    reopened.tables[0]!.rows[0]![6] = "A second edited";
    syncWiringFromTables(reopened, previous);

    expect(reopened.wires?.map((wire) => wire.id)).toEqual([ids[1], ids[0]]);
    expect(reopened.wires?.map((wire) => wire.ambiguous)).toEqual([undefined, undefined]);
    expect(reopened.wires?.[0]?.sources).toEqual([
      { tableId: "t-A", row: 0 },
      { tableId: "t-B", row: 1 },
    ]);
  });

  it("keeps contact and wire IDs through renaming, colour edits and row reordering", () => {
    const doc = sharedContact();
    syncWiringFromTables(doc);
    const previous = cloneDoc(doc);
    renameNode(doc, doc.nodes[0]!, "E2");
    doc.tables[0]!.rows.reverse();
    doc.tables[0]!.rows[0]![3] = "Blue";
    doc.tables[2]!.rows[0]![3] = "Blue";
    syncWiringFromTables(doc, previous);

    const id = previous.contacts?.find((contact) => contact.owner === "E1")?.id;
    expect(doc.contacts?.find((contact) => contact.owner === "E2")?.id).toBe(id);
    expect(buildWireList(doc).find((wire) => wire.to === "E20.W13")).toMatchObject({
      from: "E2.W13",
      color: "Blue",
      id: previous.wires?.[1]?.id,
    });
    expect(buildWireList(doc).find((wire) => wire.to === "E26.W13")?.id).toBe(previous.wires?.[0]?.id);
    expect(doc.wires?.[0]?.sources).toEqual([
      { tableId: "t-E1", row: 0 },
      { tableId: "t-E20", row: 0 },
    ]);
  });

  it("keeps canonical wires without legacy sources when a table is edited", () => {
    const doc = sharedContact();
    syncWiringFromTables(doc);
    const existing = doc.wires![0]!;
    const extra = { ...existing, id: "canonical-only", color: "Blue" };
    delete extra.sources;
    doc.wires!.push(extra);
    const previous = cloneDoc(doc);
    doc.tables[0]!.rows[1]![3] = "red";
    syncWiringFromTables(doc, previous);
    expect(doc.wires?.find((wire) => wire.id === "canonical-only")).toMatchObject(extra);
  });

  it("uses previous table values for identity without overwriting canonical fields on a reorder", () => {
    const doc = fixture([
      table("A", [
        ["1", "B.1", "signal", "red"],
        ["1", "B.1", "ground", "black"],
      ]),
      table("B", [
        ["1", "A.1", "signal", "red"],
        ["1", "A.1", "ground", "black"],
      ]),
    ]);
    syncWiringFromTables(doc);
    const signal = doc.wires![0]!;
    const ground = doc.wires![1]!;
    signal.color = "canonical signal";
    signal.label = "keep";
    ground.color = "canonical ground";
    const previous = cloneDoc(doc);
    doc.tables[0]!.rows.reverse();
    doc.tables[1]!.rows.reverse();
    doc.tables[0]!.rows[0]![2] = "ground edited";
    doc.tables[1]!.rows[0]![2] = "ground edited";
    syncWiringFromTables(doc, previous);
    expect(doc.wires?.find((wire) => wire.id === signal.id)).toMatchObject({
      label: "keep",
      color: "canonical signal",
    });
    expect(doc.wires?.find((wire) => wire.id === ground.id)).toMatchObject({
      func: "ground edited",
      color: "canonical ground",
    });
  });

  it("normalizes contact aliases to one position while retaining the two wires", () => {
    const doc = sharedContact();
    syncWiringFromTables(doc);
    const shared = doc.contacts!.find((contact) => contact.owner === "E1")!;
    doc.contacts!.push({ ...shared, id: "duplicate", unconfirmed: true });
    doc.wires![1]!.from = "duplicate";
    const reopened = normalizeDoc(doc);
    expect(reopened.contacts).toHaveLength(3);
    expect(reopened.wires?.map((wire) => wire.from)).toEqual([shared.id, shared.id]);
    expect(reopened.wires?.map((wire) => wire.id)).toEqual(doc.wires?.map((wire) => wire.id));
  });

  it("removes a deleted spare position in a document without wires", () => {
    const doc = fixture([
      table("A", [
        ["1", ""],
        ["2", ""],
      ]),
    ]);
    syncWiringFromTables(doc);
    const previous = cloneDoc(doc);
    doc.tables[0]!.rows.pop();
    syncWiringFromTables(doc, previous);
    expect(doc.contacts?.map((contact) => contact.cavity)).toEqual(["1"]);
  });
});
