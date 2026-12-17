import { describe, expect, it } from "vitest";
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
      rows(doc, "pin-A")[0]![3] = "green";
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
      "B",
      "1",
      "W13",
      "retour",
      "red",
      "1.5",
      "GXL",
      "D10",
      "source note",
    ]);
    expect(rows(store.doc, "tb")[0]).toEqual([
      "1",
      "A",
      "1",
      "W13",
      "retour",
      "red",
      "1.5 mm²",
      "GXL",
      "Ring",
      "target note",
    ]);
    expect(rows(store.doc, "ta").at(-1)?.slice(0, 3)).toEqual(["1", "B", "1"]);
    expect(rows(store.doc, "tb").at(-1)?.slice(0, 3)).toEqual(["1", "A", "1"]);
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
    expect(rows(store.doc, "ta")[0]?.slice(0, 3)).toEqual(["1", "C", "1"]);
    expect(rows(store.doc, "tb")[0]?.slice(0, 3)).toEqual(["1", "", ""]);
    expect(rows(store.doc, "tb")[0]?.[9]).toBe("target note");
    expect(rows(store.doc, "tb").at(-1)?.slice(0, 3)).toEqual(["1", "A", "1"]);
    expect(rows(store.doc, "tc")[0]?.slice(5)).toEqual(["green", "1.5 mm²", "GXL", "", "move note"]);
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
    expect(rows(store.doc, "ta")[0]?.slice(0, 3)).toEqual(["1", "S", ""]);
    expect(rows(store.doc, "ta")[1]?.[1]).toBe("S");
    expect(
      store.edit((doc) => {
        expect(removePhysicalWire(doc, id)).toBe(true);
      }),
    ).toBe(true);
    expect(rows(store.doc, "ta")[0]?.slice(0, 3)).toEqual(["1", "", ""]);
    expect(rows(store.doc, "ta")[0]?.[9]).toBe("source note");
    expect(rows(store.doc, "ta")[1]?.[1]).toBe("S");
    expect(store.doc.wires).toHaveLength(start.wires!.length);
  });

  it("retains import metadata and updates terminal details after a legacy sheet edit", () => {
    const store = harness();
    let id = "";
    store.edit((doc) => {
      id = createPhysicalWire(doc, fields(doc))!.id;
    });
    store.edit((doc) => {
      rows(doc, "tb")[0]![8] = "Blade";
    });
    expect(store.doc.wires!.find((wire) => wire.id === id)).toMatchObject({
      importKey: "material-row-007",
      sourceRoute: " 01 → 07 ",
      fromTermination: "D10",
      toTermination: "Blade",
    });
    expect(rows(store.doc, "tb")[0]?.[8]).toBe("Blade");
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
    expect(rows(store.doc, "ta")[0]?.[8]).toBe("Ring");
    expect(rows(store.doc, "tb")[0]?.[8]).toBe("D10");
    store.edit((doc) => {
      // Edit before appending a wire in the same import transaction.
      expect(updatePhysicalWire(doc, id, { label: "W99", color: "violet" })).toBe(true);
      expect(createPhysicalWire(doc, { ...fields(doc), from, to, importKey: "later" })).toBeDefined();
    });
    expect(store.doc.wires!.find((wire) => wire.id === id)).toMatchObject({ label: "W99", color: "violet" });
    expect(store.doc.wires!.filter((wire) => wire.from === from && wire.to === to)).toHaveLength(2);
  });
});
