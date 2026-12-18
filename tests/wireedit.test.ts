import { describe, expect, it } from "vitest";
import { buildSchematic } from "@/core/schematic";
import { Store } from "@/core/store";
import type { HarnessDoc } from "@/core/types";
import { createPhysicalWire, removePhysicalWire, updatePhysicalWire } from "@/core/wire-edit";
import type { WireFields } from "@/core/wire-edit";
import { applyWireImport, previewWireImport } from "@/core/wire-import";

const head = [
  "Cavity",
  "To",
  "PIN",
  "Wire label",
  "Function",
  "Colour",
  "Section",
  "Wire type",
  "Termination",
  "Notes",
];

function harness(): Store {
  const store = new Store();
  store.load({
    wireUnit: "mm2",
    nodes: [
      { id: "a", name: "A", kind: "connector" },
      { id: "b", name: "B", kind: "connector" },
      { id: "c", name: "C", kind: "connector" },
      { id: "s", name: "S", kind: "connector", style: "splice" },
    ],
    tables: [
      {
        id: "ta",
        node: "a",
        kind: "table",
        head: head.map((name) => (name === "Section" ? "Section (mm²)" : name)),
        rows: [
          ["1", "", "", "", "", "", "", "", "", "source note"],
          ["2", "S", "", "W02", "", "black", "", "", "", "splice note"],
        ],
      },
      {
        id: "tb",
        node: "b",
        kind: "table",
        head,
        rows: [["1", "", "", "", "", "", "", "", "", "target note"]],
      },
      {
        id: "tc",
        node: "c",
        kind: "table",
        head,
        rows: [["1", "", "", "", "", "", "", "", "", "move note"]],
      },
    ],
  });
  return store;
}

const contact = (doc: HarnessDoc, owner: string, cavity = "1"): string =>
  doc.contacts!.find((candidate) => candidate.owner === owner && candidate.cavity === cavity)!.id;

const rows = (doc: HarnessDoc, id: string): string[][] =>
  doc.tables.find((candidate) => candidate.id === id)!.rows;

const fields = (doc: HarnessDoc): WireFields => ({
  from: contact(doc, "A"),
  to: contact(doc, "B"),
  label: "W13",
  color: "red",
  section: "1.5 mm²",
  func: "retour",
  type: "GXL",
  importKey: "material-row-007",
  sourceRoute: " 01 → 07 ",
  fromTermination: "D10",
  toTermination: "Ring",
});

describe("physical wire editing", () => {
  it("edits a legacy schematic wire's section and endpoints without changing its other details", () => {
    const store = new Store();
    store.load({
      wireUnit: "mm2",
      nodes: ["A", "B", "C"].map((name) => ({ id: name, name, kind: "connector" })),
      tables: [
        {
          id: "pin-A",
          node: "A",
          kind: "table",
          head: ["Cavity", "To", "PIN", "Colour", "Section (mm²)", "Function", "Wire type"],
          rows: [["W13", "B", "W13", "red", "1.5", "Power", "GXL"]],
        },
        {
          id: "pin-B",
          node: "B",
          kind: "table",
          head: ["Cavity", "To", "PIN", "Colour", "Section", "Function", "Wire type"],
          rows: [["W13", "A", "W13", "red", "1.5 mm²", "Power", "GXL"]],
        },
        {
          id: "pin-C",
          node: "C",
          kind: "table",
          head: ["Cavity", "To", "PIN", "Colour", "Section", "Function", "Wire type"],
          rows: [["2", "", "", "", "", "", ""]],
        },
      ],
    });
    const id = buildSchematic(store.doc).wires[0]!.id;
    const original = store.snapshot();
    const before = original.wires!.find((wire) => wire.id === id)!;
    expect(before.label).toBe("W13");
    expect(store.edit((doc) => updatePhysicalWire(doc, id, { section: "0,75 mm²" }))).toBe(true);
    expect(store.doc.wires).toEqual([{ ...before, section: "0.75" }]);
    expect(rows(store.doc, "pin-A")[0]?.[2]).toBe("0.75");
    expect(rows(store.doc, "pin-B")[0]?.[2]).toBe("0.75 mm²");
    const resized = store.snapshot();
    const to = contact(store.doc, "C", "2");
    expect(store.edit((doc) => updatePhysicalWire(doc, id, { to }))).toBe(true);
    expect(store.doc.wires).toHaveLength(1);
    expect(store.doc.wires![0]).toMatchObject({
      ...before,
      section: "0.75",
      to,
      sources: [
        { tableId: "pin-A", row: 0 },
        { tableId: "pin-C", row: 0 },
      ],
    });
    expect(rows(store.doc, "pin-A")[0]).toEqual(["W13", "red", "0.75", "GXL", "", "C", "2", "Power", ""]);
    expect(rows(store.doc, "pin-B")[0]?.[0]).toBe("W13");
    expect(rows(store.doc, "pin-B")[0]?.slice(5, 7)).toEqual(["", ""]);
    expect(rows(store.doc, "pin-C")[0]).toEqual(["2", "red", "0.75 mm²", "GXL", "", "A", "W13", "Power", ""]);
    const moved = store.snapshot();
    expect(store.undo()).toBe(true);
    expect(store.doc).toEqual(resized);
    expect(store.undo()).toBe(true);
    expect(store.doc).toEqual(original);
    expect(store.undo()).toBe(false);
    expect(store.redo()).toBe(true);
    expect(store.redo()).toBe(true);
    expect(store.doc).toEqual(moved);
    const reopened = new Store();
    reopened.load(JSON.parse(JSON.stringify(moved)));
    expect(reopened.doc.wires).toEqual(moved.wires);
    expect(reopened.doc.tables).toEqual(moved.tables);
  });

  it("resolves an ambiguous legacy declaration when its endpoints are explicitly changed", () => {
    const store = new Store();
    store.load({
      nodes: ["A", "B", "C"].map((name) => ({ id: name, name, kind: "connector" })),
      tables: [
        { id: "pin-A", node: "A", kind: "table", head, rows: [["1", "B", "1", "W1", "", "red", "0.5"]] },
        { id: "pin-B", node: "B", kind: "table", head, rows: [["1", "A", "1", "W2", "", "blue", "0.5"]] },
        { id: "pin-C", node: "C", kind: "table", head, rows: [["1"]] },
      ],
    });
    const before = store.snapshot();
    const moving = before.wires!.find(({ label }) => label === "W1")!;
    const other = before.wires!.find(({ label }) => label === "W2")!;
    expect(moving.ambiguous).toBe(true);
    const to = contact(store.doc, "C");
    expect(store.edit((doc) => updatePhysicalWire(doc, moving.id, { to }))).toBe(true);
    const wires = store.doc.wires!;
    expect(wires).toHaveLength(2);
    expect(wires.find(({ id }) => id === moving.id)).toMatchObject({
      from: moving.from,
      to,
      label: moving.label,
      color: moving.color,
      section: moving.section,
      sources: [
        { tableId: "pin-A", row: 0 },
        { tableId: "pin-C", row: 0 },
      ],
    });
    expect(wires.find(({ id }) => id === moving.id)?.ambiguous).toBeUndefined();
    expect(wires.find(({ id }) => id === other.id)).toMatchObject({
      from: other.from,
      to: other.to,
      label: other.label,
      color: other.color,
      section: other.section,
      sources: other.sources,
    });
    expect(store.undo()).toBe(true);
    expect(store.doc).toEqual(before);
  });

  it("keeps distinct physical wires when moving an ambiguous wire to an occupied contact", () => {
    const store = new Store();
    store.load({
      nodes: ["A", "B", "C"].map((name) => ({ id: name, name, kind: "connector" })),
      tables: [
        {
          id: "pin-A",
          node: "A",
          kind: "table",
          head,
          rows: Array.from({ length: 2 }, () => ["1", "B", "1", "", "", "red", "0.5"]),
        },
        {
          id: "pin-B",
          node: "B",
          kind: "table",
          head,
          rows: Array.from({ length: 2 }, () => ["1", "A", "1", "", "", "red", "0.5"]),
        },
        { id: "pin-C", node: "C", kind: "table", head, rows: [["1", "A", "1", "", "", "red", "0.5"]] },
      ],
    });
    const before = store.snapshot();
    expect(before.wires).toHaveLength(5);
    const moving = before.wires!.find(({ sources }) => sources?.[0]?.tableId === "pin-A")!;
    expect(moving.ambiguous).toBe(true);
    const to = contact(store.doc, "C");
    expect(store.edit((doc) => updatePhysicalWire(doc, moving.id, { to }))).toBe(true);
    const after = store.doc.wires!;
    expect(after).toHaveLength(5);
    expect(after.find(({ id }) => id === moving.id)).toMatchObject({
      from: moving.from,
      to,
      color: moving.color,
      section: moving.section,
      sources: [
        { tableId: "pin-A", row: 0 },
        { tableId: "pin-C", row: 1 },
      ],
    });
    expect(after.find(({ id }) => id === moving.id)?.ambiguous).toBeUndefined();
    expect(after.filter(({ id }) => id !== moving.id)).toEqual(
      before.wires!.filter(({ id }) => id !== moving.id),
    );
    const reopened = new Store();
    reopened.load(JSON.parse(JSON.stringify(store.doc)));
    expect(reopened.doc.wires).toEqual(after);
  });

  it.each([false, true])(
    "preserves other ambiguous rows when editing and moving one wire (shared destination: %s)",
    (shared) => {
      const store = new Store();
      store.load({
        nodes: ["A", "B", "C"].map((name) => ({ id: name, name, kind: "connector" })),
        tables: [
          {
            id: "pin-A",
            node: "A",
            kind: "table",
            head,
            rows: ["red", "blue"].map((color) => ["1", "B", "1", "", "", color, "0.5"]),
          },
          {
            id: "pin-B",
            node: "B",
            kind: "table",
            head,
            rows: [
              ...Array.from({ length: 2 }, () => ["1", "A", "1", "", "", "red", "0.5"]),
              ...(shared ? ["red", "blue"].map((color) => ["1", "C", "1", "", "", color, "0.5"]) : []),
            ],
          },
          {
            id: "pin-C",
            node: "C",
            kind: "table",
            head,
            rows: shared ? Array.from({ length: 2 }, () => ["1", "B", "1", "", "", "red", "0.5"]) : [["1"]],
          },
        ],
      });
      const count = shared ? 8 : 4;
      expect(store.doc.wires).toHaveLength(count);
      expect(store.doc.wires!.every(({ ambiguous }) => ambiguous)).toBe(true);
      store.edit((doc) => {
        for (const wire of doc.wires!) {
          wire.importKey = `source-${wire.id}`;
          wire.cutSettings = { startMm: 10, endMm: 20, extraMm: 5 };
        }
      });
      const before = store.snapshot();
      const moving = before.wires!.find(({ sources }) => sources?.[0]?.tableId === "pin-B")!;
      const otherWires = before.wires!.filter(({ id }) => id !== moving.id);
      const section = "1.0 mm²";
      expect(store.edit((doc) => updatePhysicalWire(doc, moving.id, { section }))).toBe(true);
      expect(store.doc.wires).toHaveLength(count);
      expect(store.doc.wires!.find(({ id }) => id === moving.id)).toEqual({ ...moving, section });
      expect(store.doc.wires!.filter(({ id }) => id !== moving.id)).toEqual(otherWires);
      const resizedLegacy = store.snapshot();
      const details = {
        section: "1.5 mm²",
        label: "W017",
        color: "yellow",
        func: "Supply",
        type: "GXL",
        fromTermination: "D10",
        toTermination: "D12",
        importKey: "updated",
        sourceRoute: "B → C",
      };
      expect(store.edit((doc) => updatePhysicalWire(doc, moving.id, details))).toBe(true);
      expect(store.doc.wires!.find(({ id }) => id === moving.id)).toEqual({ ...moving, ...details });
      expect(store.doc.wires!.filter(({ id }) => id !== moving.id)).toEqual(otherWires);
      expect(store.undo()).toBe(true);
      expect(store.doc).toEqual(resizedLegacy);
      expect(store.undo()).toBe(true);
      expect(store.doc).toEqual(before);

      const to = contact(store.doc, "C");
      expect(store.edit((doc) => updatePhysicalWire(doc, moving.id, { to }))).toBe(true);
      expect(store.doc.wires).toHaveLength(count);
      expect(store.doc.wires!.find(({ id }) => id === moving.id)).toMatchObject({
        to,
        importKey: moving.importKey,
      });
      expect(store.doc.wires!.filter(({ id }) => id !== moving.id)).toEqual(otherWires);
      const moved = store.snapshot();
      expect(store.edit((doc) => updatePhysicalWire(doc, moving.id, { section }))).toBe(true);
      expect(store.doc.wires!.find(({ id }) => id === moving.id)).toEqual({
        ...moved.wires!.find(({ id }) => id === moving.id),
        section,
      });
      expect(store.doc.wires!.filter(({ id }) => id !== moving.id)).toEqual(otherWires);
      const resized = store.snapshot();
      expect(store.edit((doc) => updatePhysicalWire(doc, moving.id, details))).toBe(true);
      const edited = store.doc.wires!.find(({ id }) => id === moving.id)!;
      expect(edited).toEqual({
        ...resized.wires!.find(({ id }) => id === moving.id),
        ...details,
      });
      expect(edited.sources).toHaveLength(2);
      for (const { tableId, row } of edited.sources!) {
        const cells = rows(store.doc, tableId)[row]!;
        expect(cells.slice(1, 5)).toEqual([
          details.color,
          details.section,
          details.type,
          tableId === "pin-B" ? details.fromTermination : details.toTermination,
        ]);
        expect(cells[7]).toBe(details.func);
        expect(cells[9]).toBe(details.label);
      }
      expect(store.doc.wires!.filter(({ id }) => id !== moving.id)).toEqual(otherWires);
      expect(store.edit((doc) => updatePhysicalWire(doc, moving.id, details))).toBe(false);
      const reopened = new Store();
      reopened.load(JSON.parse(JSON.stringify(store.doc)));
      expect(reopened.doc.wires).toEqual(store.doc.wires);
      expect(reopened.doc.tables).toEqual(store.doc.tables);
      expect(store.undo()).toBe(true);
      expect(store.doc).toEqual(resized);
      expect(store.undo()).toBe(true);
      expect(store.doc).toEqual(moved);
      expect(store.undo()).toBe(true);
      expect(store.doc).toEqual(before);

      // A direct table edit still reconciles declarations under the old rules.
      store.edit((doc) => {
        rows(doc, "pin-B")[0]![5] = "";
        rows(doc, "pin-B")[0]![6] = "";
      });
      expect(store.doc.wires).toHaveLength(count - 2);
    },
  );

  it("keeps explicitly imported labels when pin tables only imply a label, and reimports as same", () => {
    const store = new Store();
    store.load({
      nodes: ["A", "B", "C"].map((name) => ({ id: name, name, kind: "connector" })),
      tables: ["A", "B", "C"].map((name) => ({
        id: "pin-" + name,
        node: name,
        kind: "table",
        head: ["Cavity", "To", "PIN", "Colour", "Section"],
        rows: [["W13", "", "", "", ""]],
      })),
    });
    const entries = [
      ["QA-1", "A.W13", "B.W13", "QA-1", "red", "0.5"],
      ["QA-2", "A.W13", "C.W13", "QA-2", "blue", "0.75"],
    ];
    const columns = { key: 0, from: 1, to: 2, label: 3, color: 4, section: 5 };
    const preview = previewWireImport(store.doc, entries, columns);
    expect(preview.map(({ status }) => status)).toEqual(["add", "add"]);
    expect(
      store.edit((doc) => {
        expect(applyWireImport(doc, preview)).toBe(2);
      }),
    ).toBe(true);

    expect(store.doc.wires?.map(({ label }) => label)).toEqual(["QA-1", "QA-2"]);
    expect(previewWireImport(store.doc, entries, columns).map(({ status }) => status)).toEqual([
      "same",
      "same",
    ]);

    const first = store.doc.wires![0]!;
    store.edit((doc) => {
      expect(updatePhysicalWire(doc, first.id, { label: "QA-3", color: "black" })).toBe(true);
    });
    expect(store.doc.wires!.find(({ id }) => id === first.id)).toMatchObject({
      label: "QA-3",
      color: "black",
    });
    store.edit((doc) => {
      rows(doc, "pin-A")[0]![1] = "green";
    });
    expect(store.doc.wires!.find(({ id }) => id === first.id)).toMatchObject({
      label: "QA-3",
      color: "green",
    });
  });

  it("creates parallel wires with distinct IDs and reuses only free rows", () => {
    const store = harness();
    const count = store.doc.wires!.length;
    let first = "";
    let second = "";
    expect(
      store.edit((doc) => {
        first = createPhysicalWire(doc, fields(doc))!.id;
        second = createPhysicalWire(doc, { ...fields(doc), importKey: "material-row-008" })!.id;
      }),
    ).toBe(true);

    expect(first).not.toBe(second);
    expect(store.doc.wires).toHaveLength(count + 2);
    expect(store.doc.wires!.find((wire) => wire.id === first)?.sourceRoute).toBe(" 01 → 07 ");
    expect(rows(store.doc, "ta")[0]).toEqual([
      "1",
      "red",
      "1.5",
      "GXL",
      "D10",
      "B",
      "1",
      "retour",
      "source note",
      "W13",
    ]);
    expect(rows(store.doc, "tb")[0]).toEqual([
      "1",
      "red",
      "1.5 mm²",
      "GXL",
      "Ring",
      "A",
      "1",
      "retour",
      "target note",
      "W13",
    ]);
    expect(rows(store.doc, "ta").at(-1)?.[0]).toBe("1");
    expect(rows(store.doc, "ta").at(-1)?.slice(5, 7)).toEqual(["B", "1"]);
    expect(rows(store.doc, "tb").at(-1)?.[0]).toBe("1");
    expect(rows(store.doc, "tb").at(-1)?.slice(5, 7)).toEqual(["A", "1"]);
    expect(store.undo()).toBe(true);
    expect(store.doc.wires).toHaveLength(count);
    expect(store.redo()).toBe(true);
    expect(store.doc.wires?.map((wire) => wire.id)).toEqual(expect.arrayContaining([first, second]));
  });

  it("moves only the selected wire, retaining sources, notes, details and metadata on reopen", () => {
    const store = harness();
    let first = "";
    let second = "";
    store.edit((doc) => {
      first = createPhysicalWire(doc, fields(doc))!.id;
      second = createPhysicalWire(doc, {
        ...fields(doc),
        color: "blue",
        label: "W14",
        importKey: "other-row",
      })!.id;
    });
    const before = structuredClone(store.doc.wires!.find((wire) => wire.id === second)!);
    const target = contact(store.doc, "C");
    store.edit((doc) => {
      expect(updatePhysicalWire(doc, first, { to: target, color: "green", toTermination: undefined })).toBe(
        true,
      );
    });
    const changed = store.doc.wires!.find((wire) => wire.id === first)!;
    expect(changed).toMatchObject({
      from: contact(store.doc, "A"),
      to: target,
      color: "green",
      importKey: "material-row-007",
      sourceRoute: " 01 → 07 ",
      fromTermination: "D10",
    });
    expect(changed.toTermination).toBeUndefined();
    expect(store.doc.wires!.find((wire) => wire.id === second)).toEqual(before);
    expect(rows(store.doc, "ta")[0]?.[0]).toBe("1");
    expect(rows(store.doc, "ta")[0]?.slice(5, 7)).toEqual(["C", "1"]);
    expect(rows(store.doc, "tb")[0]?.[0]).toBe("1");
    expect(rows(store.doc, "tb")[0]?.slice(5, 7)).toEqual(["", ""]);
    expect(rows(store.doc, "tb")[0]?.[8]).toBe("target note");
    expect(rows(store.doc, "tb").at(-1)?.[0]).toBe("1");
    expect(rows(store.doc, "tb").at(-1)?.slice(5, 7)).toEqual(["A", "1"]);
    expect(rows(store.doc, "tc")[0]?.slice(1, 5)).toEqual(["green", "1.5 mm²", "GXL", ""]);
    expect(rows(store.doc, "tc")[0]?.[8]).toBe("move note");
    const reopened = new Store();
    reopened.load(JSON.parse(JSON.stringify(store.doc)));
    expect(reopened.doc.wires).toEqual(store.doc.wires);
    expect(reopened.doc.tables).toEqual(store.doc.tables);
  });

  it("operates on bare contacts without inventing cavity rows and rejects invalid self-connections", () => {
    const store = harness();
    const start = store.snapshot();
    const invalid = { ...fields(store.doc), to: contact(store.doc, "A", "2") };
    expect(createPhysicalWire(store.doc, invalid)).toBeUndefined();
    expect(createPhysicalWire(store.doc, { ...invalid, to: "unknown" })).toBeUndefined();
    expect(store.doc).toEqual(start);

    let id = "";
    store.edit((doc) => {
      id = createPhysicalWire(doc, { ...fields(doc), to: contact(doc, "S", "") })!.id;
    });
    expect(store.doc.wires!.find((wire) => wire.id === id)?.sources).toEqual([{ tableId: "ta", row: 0 }]);
    expect(rows(store.doc, "ta")[0]?.[0]).toBe("1");
    expect(rows(store.doc, "ta")[0]?.slice(5, 7)).toEqual(["S", ""]);
    expect(rows(store.doc, "ta")[1]?.[5]).toBe("S");
    expect(
      store.edit((doc) => {
        expect(removePhysicalWire(doc, id)).toBe(true);
      }),
    ).toBe(true);
    expect(rows(store.doc, "ta")[0]?.[0]).toBe("1");
    expect(rows(store.doc, "ta")[0]?.slice(5, 7)).toEqual(["", ""]);
    expect(rows(store.doc, "ta")[0]?.[8]).toBe("source note");
    expect(rows(store.doc, "ta")[1]?.[5]).toBe("S");
    expect(store.doc.wires).toHaveLength(start.wires!.length);
  });

  it("retains import metadata and updates terminal details after a legacy sheet edit", () => {
    const store = harness();
    let id = "";
    store.edit((doc) => {
      id = createPhysicalWire(doc, fields(doc))!.id;
    });
    store.edit((doc) => {
      rows(doc, "tb")[0]![4] = "Blade";
    });
    expect(store.doc.wires!.find((wire) => wire.id === id)).toMatchObject({
      importKey: "material-row-007",
      sourceRoute: " 01 → 07 ",
      fromTermination: "D10",
      toTermination: "Blade",
    });
    expect(rows(store.doc, "tb")[0]?.[4]).toBe("Blade");
  });

  it("keeps the assigned directions and terminal metadata when projection rows are read in reverse order", () => {
    const store = harness();
    const from = contact(store.doc, "B");
    const to = contact(store.doc, "A");
    let id = "";
    store.edit((doc) => {
      id = createPhysicalWire(doc, { ...fields(doc), from, to })!.id;
    });
    expect(store.doc.wires!.find((wire) => wire.id === id)).toMatchObject({
      from,
      to,
      fromTermination: "D10",
      toTermination: "Ring",
    });
    expect(rows(store.doc, "ta")[0]?.[4]).toBe("Ring");
    expect(rows(store.doc, "tb")[0]?.[4]).toBe("D10");
    store.edit((doc) => {
      // Edit before appending a wire in the same import transaction.
      expect(updatePhysicalWire(doc, id, { label: "W99", color: "violet" })).toBe(true);
      expect(createPhysicalWire(doc, { ...fields(doc), from, to, importKey: "later" })).toBeDefined();
    });
    expect(store.doc.wires!.find((wire) => wire.id === id)).toMatchObject({ label: "W99", color: "violet" });
    expect(store.doc.wires!.filter((wire) => wire.from === from && wire.to === to)).toHaveLength(2);
  });
});
