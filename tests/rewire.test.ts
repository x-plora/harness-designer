import { describe, expect, it } from "vitest";
import { applyBirthDefaults, autoLinkRow } from "@/core/autolink";
import { normalizeDoc } from "@/core/doc";
import { HEAD_H, PIN_H, buildSchematic, targetAt, targetLabel } from "@/core/schematic";
import {
  connectEnds,
  connectViaSplice,
  detailsConflict,
  connectionCount,
  deleteConnector,
  disconnectWire,
  endLabel,
  moveWireEnd,
  parseEnd,
} from "@/core/rewire";
import { routeWires } from "@/core/routing";
import { Store } from "@/core/store";
import type { HarnessDoc } from "@/core/types";
import { syncWiringFromTables } from "@/core/wiring";
import { serializeDoc } from "@/io/file";

const HEAD = ["Cavity", "To", "Function", "Colour", "Section", "Wire type"];
const SPLIT = ["Cavity", "Dest", "PIN", "Function", "Colour", "Section", "Wire type"];

/** Three connectors of three cavities each and a splice, joined by branches. */
const harness = (): HarnessDoc =>
  normalizeDoc({
    nodes: [
      { id: "a", x: 0, y: 0, kind: "connector", name: "A" },
      { id: "b", x: 200, y: 0, kind: "connector", name: "B" },
      { id: "c", x: 400, y: 0, kind: "connector", name: "C" },
      { id: "s", x: 200, y: 100, kind: "connector", name: "S1", style: "splice" },
      { id: "j", x: 200, y: 50, kind: "junction", name: "" },
    ],
    segments: [
      { id: "s1", a: "a", b: "j", len: "300 mm" },
      { id: "s2", a: "j", b: "b", len: "300 mm" },
      { id: "s3", a: "j", b: "c", len: "300 mm" },
      { id: "s4", a: "j", b: "s", len: "100 mm" },
    ],
    tables: [
      {
        id: "ta",
        x: 0,
        y: 0,
        kind: "table",
        node: "a",
        head: HEAD,
        rows: [
          ["1", "B.1", "Power", "Red", "1.5", "GXL"],
          ["2", "", "", "", "", ""],
          ["3", "", "", "", "", ""],
        ],
      },
      {
        id: "tb",
        x: 0,
        y: 0,
        kind: "table",
        node: "b",
        head: HEAD,
        rows: [
          ["1", "A.1", "Power", "Red", "1.5", "GXL"],
          ["2", "", "", "", "", ""],
          ["3", "", "", "", "", ""],
        ],
      },
      {
        id: "tc",
        x: 0,
        y: 0,
        kind: "table",
        node: "c",
        head: HEAD,
        rows: [
          ["1", "", "", "", "", ""],
          ["2", "", "", "", "", ""],
          ["3", "", "", "", "", ""],
        ],
      },
    ],
  });

const rowOf = (doc: HarnessDoc, table: string, cavity: string): string[] =>
  doc.tables.find((t) => t.id === table)?.rows.find((r) => r[0] === cavity) ?? [];

const parallel = (): HarnessDoc => {
  const doc = harness();
  doc.tables[0]!.rows.push(["1", "B.1", "Sense", "Blue", "0.75", "TXL"]);
  doc.tables[1]!.rows.push(["1", "A.1", "Sense", "Blue", "0.75", "TXL"]);
  syncWiringFromTables(doc);
  return doc;
};

describe("parseEnd", () => {
  it("reads a cavity and a bare name", () => {
    expect(parseEnd("C3.2")).toEqual({ connector: "C3", cavity: "2" });
    expect(parseEnd("S1")).toEqual({ connector: "S1" });
    expect(parseEnd("not a name")).toBeNull();
    expect(endLabel({ connector: "C3", cavity: "2" })).toBe("C3.2");
  });
});

describe("connectEnds", () => {
  it("writes the wire at both ends", () => {
    const doc = harness();
    expect(connectEnds(doc, "A.2", "C.1")).toEqual({ ok: true });
    expect(rowOf(doc, "ta", "2")[1]).toBe("C.1");
    expect(rowOf(doc, "tc", "1")[1]).toBe("A.2");
  });

  it("carries the properties the near end already has", () => {
    const doc = harness();
    rowOf(doc, "ta", "2").splice(3, 3, "Blue", "0.75", "TXL");
    connectEnds(doc, "A.2", "C.1");
    expect(rowOf(doc, "tc", "1").slice(3)).toEqual(["Blue", "0.75 mm²", "TXL"]);
  });

  it("is what the schematic draws afterwards", () => {
    const doc = harness();
    connectEnds(doc, "A.2", "C.1");
    const wires = buildSchematic(doc).wires.map((w) => [w.fromLabel, w.toLabel].sort().join(" "));
    expect(wires).toContain("A.2 C.1");
  });

  it("connects a cavity to a splice, which has no table to write", () => {
    const doc = harness();
    expect(connectEnds(doc, "A.2", "S1")).toEqual({ ok: true });
    expect(rowOf(doc, "ta", "2")[1]).toBe("S1");
  });

  it("writes the wire on the cavity end when it is dropped from the splice", () => {
    const doc = harness();
    expect(connectEnds(doc, "S1", "A.2")).toEqual({ ok: true });
    expect(rowOf(doc, "ta", "2")[1]).toBe("S1");
  });

  it("adds a separate row at an occupied destination without copying its wire properties", () => {
    const doc = harness();
    const original = [...rowOf(doc, "tb", "1")];
    expect(connectEnds(doc, "A.2", "B.1")).toEqual({ ok: true });
    expect(rowOf(doc, "tb", "1")).toEqual(original);
    expect(doc.tables[1]!.rows.at(-1)).toEqual(["1", "A.2", "", "", "", ""]);
    expect(rowOf(doc, "ta", "2")).toEqual(["2", "B.1", "", "", "", ""]);
  });

  it.each([
    ["B.2", "C.2"],
    ["C.2", "B.2"],
  ] as const)("adds a new row when connecting %s to %s despite a one-way incoming wire", (from, to) => {
    const doc = harness();
    rowOf(doc, "ta", "3")[1] = "C.2";
    rowOf(doc, "tc", "2")[3] = "Green";
    const prepared = [...rowOf(doc, "tc", "2")];
    expect(detailsConflict(doc, { kind: "new", from }, to)).toBeNull();
    expect(connectEnds(doc, from, to)).toEqual({ ok: true });
    expect(rowOf(doc, "ta", "3")[1]).toBe("C.2");
    expect(rowOf(doc, "tc", "2")).toEqual(prepared);
    expect(doc.tables[2]!.rows.at(-1)).toEqual(["2", "B.2", "", "", "", ""]);
  });

  it("keeps the existing refusal for explicit splicing onto an occupied contact", () => {
    const doc = harness();
    rowOf(doc, "ta", "3")[1] = "C.2";
    const before = JSON.stringify(doc);
    expect(connectViaSplice(doc, { kind: "move", ends: ["A.1", "B.1"], moving: 1 }, "C.2")).toEqual({
      ok: false,
      reason: "occupied",
      other: "A.3",
    });
    expect(JSON.stringify(doc)).toBe(before);
  });

  it("adds an independent wire even to the cavity that already points at it", () => {
    const doc = harness();
    rowOf(doc, "ta", "3")[1] = "C.2";
    expect(connectEnds(doc, "A.3", "C.2")).toEqual({ ok: true });
    expect(doc.tables[0]!.rows.filter((row) => row[0] === "3" && row[1] === "C.2")).toHaveLength(2);
  });

  it("refuses a connector wired to itself", () => {
    const doc = harness();
    expect(connectEnds(doc, "A.2", "A.3")).toEqual({ ok: false, reason: "same-connector" });
  });

  it("refuses two ends with no table between them", () => {
    const doc = harness();
    expect(connectEnds(doc, "S1", "S2")).toEqual({ ok: false, reason: "no-table" });
  });

  it("adds the cavity to a table that lacks it", () => {
    const doc = harness();
    expect(connectEnds(doc, "A.2", "C.9")).toEqual({ ok: true });
    expect(rowOf(doc, "tc", "9")[1]).toBe("A.2");
  });

  it("keeps a one-sided wire and a new parallel wire independent through undo, redo and reopening", () => {
    const doc = harness();
    rowOf(doc, "tb", "1")[1] = "";
    rowOf(doc, "tb", "1")[3] = "Green";
    doc.defaults = { color: "Blue", size: "0.75", type: "TXL" };
    const store = new Store();
    store.load(doc);
    const original = structuredClone(store.doc.wires![0]!);
    const start = store.snapshot();
    let newId: string | undefined;
    expect(
      store.edit((drawing) => {
        const outcome = connectEnds(drawing, "B.1", "A.1");
        expect(outcome.ok).toBe(true);
        if (outcome.ok) newId = outcome.wireId;
      }),
    ).toBe(true);
    expect(newId).toBeTruthy();
    expect(store.doc.wires).toHaveLength(2);
    expect(store.doc.wires!.find(({ id }) => id === original.id)).toEqual(original);
    const added = store.doc.wires!.find(({ id }) => id === newId)!;
    expect(added).toMatchObject({ color: "Blue", section: "0.75 mm²", type: "TXL", func: "" });
    expect(added.sources).toHaveLength(2);
    expect(rowOf(store.doc, "tb", "1")).toEqual(rowOf(start, "tb", "1"));
    expect(rowOf(store.doc, "ta", "1")).toEqual(rowOf(start, "ta", "1"));
    expect(buildSchematic(store.doc).wires.map(({ id }) => id)).toEqual(
      expect.arrayContaining([original.id, newId]),
    );
    const saved = store.snapshot();
    expect(store.undo()).toBe(true);
    expect(store.doc.wires).toEqual(start.wires);
    expect(store.redo()).toBe(true);
    expect(store.doc.wires).toEqual(saved.wires);
    const reopened = normalizeDoc(JSON.parse(serializeDoc(store.doc)));
    expect(reopened.wires).toEqual(saved.wires);
    expect(reopened.tables).toEqual(saved.tables);
  });

  it("creates an identical parallel wire with its own ID and source rows", () => {
    const doc = harness();
    for (const tableId of ["ta", "tb"]) rowOf(doc, tableId, "1")[2] = "";
    doc.defaults = { color: "Red", size: "1.5", type: "GXL" };
    const store = new Store();
    store.load(doc);
    const first = structuredClone(store.doc.wires![0]!);
    let created: string | undefined;
    expect(
      store.edit((drawing) => {
        const result = connectEnds(drawing, "A.1", "B.1");
        if (result.ok) created = result.wireId;
      }),
    ).toBe(true);
    expect(store.doc.wires).toHaveLength(2);
    expect(store.doc.wires!.find(({ id }) => id === first.id)).toEqual(first);
    const second = store.doc.wires!.find(({ id }) => id === created)!;
    expect(second).toMatchObject({
      from: first.from,
      to: first.to,
      color: first.color,
      section: first.section,
      func: first.func,
    });
    expect(second.sources).toEqual([
      { tableId: "ta", row: 3 },
      { tableId: "tb", row: 3 },
    ]);
    expect(second.ambiguous).toBeUndefined();
    const parallelId = second.id;
    // Both rows point to the same contact. Later table edits still have to
    // target the mirror belonging to the selected physical wire.
    expect(
      store.edit((drawing) => {
        drawing.tables[0]!.rows[3]![1] = "Blue";
        drawing.tables[0]!.rows[3]![2] = "0.75";
        expect(autoLinkRow(drawing, "ta", 3).status).toBe("updated");
      }),
    ).toBe(true);
    expect(rowOf(store.doc, "tb", "1").slice(1, 3)).toEqual(["Red", "1.5"]);
    expect(store.doc.tables[1]!.rows[3]!.slice(1, 3)).toEqual(["Blue", "0.75 mm²"]);
    expect(store.doc.wires!.find(({ id }) => id === parallelId)).toMatchObject({
      color: "Blue",
      section: "0.75 mm²",
    });
    expect(store.doc.wires!.find(({ id }) => id === first.id)).toEqual(first);
    expect(
      store.edit((drawing) => {
        drawing.tables[1]!.rows[0]![1] = "Yellow";
        drawing.tables[1]!.rows[0]![2] = "2.5";
        expect(autoLinkRow(drawing, "tb", 0).status).toBe("updated");
      }),
    ).toBe(true);
    expect(rowOf(store.doc, "ta", "1").slice(1, 3)).toEqual(["Yellow", "2.5 mm²"]);
    expect(store.doc.tables[0]!.rows[3]!.slice(1, 3)).toEqual(["Blue", "0.75"]);
    expect(store.doc.wires!.find(({ id }) => id === first.id)).toMatchObject({
      color: "Yellow",
      section: "2.5 mm²",
    });
    expect(store.doc.wires!.find(({ id }) => id === parallelId)).toMatchObject({
      color: "Blue",
      section: "0.75 mm²",
    });
  });

  it("preserves disabled tracking when adding a wire from an occupied source", () => {
    const doc = harness();
    doc.tables[0]!.autoLink = false;
    doc.defaults = { color: "Blue", size: "0.75", type: "TXL" };
    const store = new Store();
    store.load(doc);
    const first = structuredClone(store.doc.wires![0]!);
    expect(
      store.edit((drawing) => {
        expect(connectEnds(drawing, "A.1", "C.1").ok).toBe(true);
      }),
    ).toBe(true);
    expect(store.doc.wires).toHaveLength(2);
    expect(store.doc.wires!.find(({ id }) => id === first.id)).toEqual(first);
    expect(store.doc.wires!.find(({ id }) => id !== first.id)).toMatchObject({
      color: "Blue",
      sources: [{ tableId: "ta", row: 3 }],
    });
    expect(rowOf(store.doc, "tc", "1").slice(5, 7)).toEqual(["", ""]);
  });

  it("does not mistake an inserted mirror row for the old source at that index", () => {
    const doc = harness();
    doc.tables[2]!.rows.shift();
    rowOf(doc, "tc", "2").splice(1, 5, "S1", "Ground", "Black", "2.5", "GXL");
    const store = new Store();
    store.load(doc);
    const other = structuredClone(store.doc.wires!.find(({ color }) => color === "Black")!);
    expect(
      store.edit((drawing) => {
        rowOf(drawing, "ta", "1")[5] = "C";
        expect(autoLinkRow(drawing, "ta", 0)).toMatchObject({ status: "linked", rowCreated: true });
      }),
    ).toBe(true);
    expect(rowOf(store.doc, "tc", "1")).toEqual(["1", "Red", "1.5 mm²", "GXL", "", "A", "1", "Power", ""]);
    expect(rowOf(store.doc, "tc", "2")).toEqual(["2", "Black", "2.5", "GXL", "", "S1", "", "Ground", ""]);
    expect(store.doc.wires!.find(({ id }) => id === other.id)).toMatchObject({
      color: "Black",
      func: "Ground",
    });
  });

  it("protects the first physical wire from autolink and defaults in a new duplicate table row", () => {
    const doc = harness();
    doc.defaults = { color: "Green", size: "0.75", type: "TXL" };
    const store = new Store();
    store.load(doc);
    const original = structuredClone(store.doc.wires![0]!);
    const oldTarget = [...rowOf(store.doc, "tb", "1")];
    expect(
      store.edit((drawing) => {
        drawing.tables[0]!.rows.push(["1", "Blue", "", "", "", "B", "1", "Sense", ""]);
      }),
    ).toBe(true);
    expect(
      store.edit((drawing) => {
        expect(autoLinkRow(drawing, "ta", 3).status).toBe("conflict");
        applyBirthDefaults(drawing, "ta", 3);
      }),
    ).toBe(true);
    expect(rowOf(store.doc, "tb", "1")).toEqual(oldTarget);
    expect(store.doc.tables[0]!.rows[3]!.slice(1, 4)).toEqual(["Blue", "0.75 mm²", "TXL"]);
    expect(store.doc.wires!.find(({ id }) => id === original.id)).toEqual(original);
    expect(store.doc.wires!.find(({ id }) => id !== original.id)).toMatchObject({
      color: "Blue",
      type: "TXL",
    });
  });

  it("applies defaults to the selected parallel mirror instead of the first matching contact row", () => {
    const store = new Store();
    store.load(harness());
    expect(
      store.edit((drawing) => {
        expect(connectEnds(drawing, "A.1", "B.1").ok).toBe(true);
      }),
    ).toBe(true);
    const original = structuredClone(store.doc.wires![0]!);
    expect(
      store.edit((drawing) => {
        drawing.defaults = { color: "Blue", size: "0.75", type: "TXL" };
        applyBirthDefaults(drawing, "ta", 3);
      }),
    ).toBe(true);
    expect(store.doc.tables[0]!.rows[3]!.slice(1, 4)).toEqual(["Blue", "0.75 mm²", "TXL"]);
    expect(store.doc.tables[1]!.rows[3]!.slice(1, 4)).toEqual(["Blue", "0.75 mm²", "TXL"]);
    expect(store.doc.wires!.find(({ id }) => id === original.id)).toEqual(original);
  });
});

describe("moveWireEnd", () => {
  const loadModelOnlyWire = (): Store => {
    const doc = harness();
    syncWiringFromTables(doc);
    delete doc.wires![0]!.sources;
    rowOf(doc, "ta", "1")[1] = "";
    rowOf(doc, "tb", "1")[1] = "";
    const store = new Store();
    store.load(doc);
    return store;
  };

  it("moves a model-only wire to an existing free contact and keeps its ID through undo and redo", () => {
    const store = loadModelOnlyWire();
    const wire = structuredClone(store.doc.wires![0]!);
    const contact = store.doc.contacts!.find((c) => c.owner === "C" && c.cavity === "1")!;
    const before = structuredClone(store.doc.tables);

    expect(
      store.edit((doc) => {
        expect(moveWireEnd(doc, ["A.1", "B.1"], 1, "C.1", undefined, wire.id)).toEqual({ ok: true });
      }),
    ).toBe(true);
    expect(store.doc.wires).toEqual([{ ...wire, to: contact.id }]);
    expect(store.doc.tables).toEqual(before);
    expect(store.undo()).toBe(true);
    expect(store.doc.wires).toEqual([wire]);
    expect(store.redo()).toBe(true);
    expect(store.doc.wires).toEqual([{ ...wire, to: contact.id }]);
  });

  it("can move a model-only wire onto an occupied contact, but rejects an unknown target", () => {
    const { doc } = loadModelOnlyWire();
    const wire = doc.wires![0]!;
    const contact = doc.contacts!.find((c) => c.owner === "C" && c.cavity === "1")!;
    doc.wires!.push({ ...wire, id: "another-wire", to: contact.id });
    const before = structuredClone(doc);

    expect(moveWireEnd(doc, ["A.1", "B.1"], 1, "C.1", undefined, wire.id)).toEqual({ ok: true });
    expect(doc.wires).toEqual([{ ...before.wires![0], to: contact.id }, before.wires![1]]);
    expect(doc.tables).toEqual(before.tables);
    const moved = structuredClone(doc);
    expect(moveWireEnd(doc, ["A.1", "C.1"], 1, "C.99", undefined, wire.id)).toEqual({
      ok: false,
      reason: "no-end",
    });
    expect(doc).toEqual(moved);
  });

  it("moves only the selected parallel wire and carries its own details", () => {
    const doc = parallel();
    const blue = doc.wires!.find((w) => w.color === "Blue")!;
    const red = doc.wires!.find((w) => w.color === "Red")!;
    const before = structuredClone(doc);
    const op = { kind: "move", ends: ["A.1", "B.1"], moving: 1, wireId: blue.id } as const;
    rowOf(doc, "tc", "1")[3] = "Green";
    expect(detailsConflict(doc, op, "C.1")?.differences[0]).toMatchObject({
      start: "Blue",
      target: "Green",
    });

    expect(moveWireEnd(doc, op.ends, op.moving, "C.1", "start", blue.id)).toEqual({ ok: true });
    expect(rowOf(doc, "ta", "1").slice(1, 4)).toEqual(["B.1", "Power", "Red"]);
    expect(rowOf(doc, "tb", "1").slice(1, 4)).toEqual(["A.1", "Power", "Red"]);
    expect(doc.tables[0]!.rows.at(-1)?.slice(1, 4)).toEqual(["C.1", "Sense", "Blue"]);
    expect(doc.tables[1]!.rows.at(-1)?.[1]).toBe("");
    expect(rowOf(doc, "tc", "1").slice(1, 4)).toEqual(["A.1", "Sense", "Blue"]);
    syncWiringFromTables(doc, before);
    expect(doc.wires!.map((w) => w.id)).toEqual(expect.arrayContaining([red.id, blue.id]));
  });

  it("moves into a shared target with an independent row, preserving both its blank and occupied rows", () => {
    const doc = parallel();
    doc.tables[2]!.rows.push(["1", "S1", "Earth", "Black", "1.5", "GXL"]);
    syncWiringFromTables(doc, structuredClone(doc));
    const blue = doc.wires!.find((w) => w.color === "Blue")!;
    const before = structuredClone(doc);
    expect(
      detailsConflict(doc, { kind: "move", ends: ["A.1", "B.1"], moving: 1, wireId: blue.id }, "C.1"),
    ).toBeNull();
    expect(moveWireEnd(doc, ["A.1", "B.1"], 1, "C.1", undefined, blue.id)).toEqual({ ok: true });
    expect(doc.tables[2]!.rows.slice(0, -1)).toEqual(before.tables[2]!.rows);
    expect(doc.tables[2]!.rows.at(-1)?.slice(0, 4)).toEqual(["1", "A.1", "Sense", "Blue"]);
    syncWiringFromTables(doc, before);
    expect(doc.wires!.find(({ id }) => id === blue.id)).toMatchObject({ color: "Blue", func: "Sense" });
  });

  it("keeps the ID when a one-way wire changes its only source row", () => {
    const doc = harness();
    rowOf(doc, "ta", "1")[1] = "S1";
    rowOf(doc, "tb", "1")[3] = "Blue";
    syncWiringFromTables(doc);
    const blue = doc.wires!.find((w) => w.color === "Blue")!;
    const before = structuredClone(doc);

    expect(moveWireEnd(doc, ["B.1", "A.1"], 0, "C.1", undefined, blue.id)).toEqual({ ok: true });
    expect(rowOf(doc, "ta", "1").slice(1, 4)).toEqual(["S1", "Power", "Red"]);
    expect(rowOf(doc, "tb", "1")[1]).toBe("");
    expect(rowOf(doc, "tc", "1").slice(1, 4)).toEqual(["A.1", "", "Blue"]);
    syncWiringFromTables(doc, before);
    expect(doc.wires!.find((w) => w.id === blue.id)).toMatchObject({
      color: "Blue",
      sources: [{ tableId: "tc", row: 0 }],
    });
  });

  it("preserves a one-way wire's canonical fields when moving its source onto a shared contact", () => {
    const doc = harness();
    rowOf(doc, "tb", "1")[1] = "";
    rowOf(doc, "tc", "1").splice(1, 5, "S1", "Ground", "Black", "2.5", "GXL");
    const store = new Store();
    store.load(doc);
    const moved = structuredClone(store.doc.wires!.find(({ color }) => color === "Red")!);
    const other = structuredClone(store.doc.wires!.find(({ color }) => color === "Black")!);
    const target = store.doc.contacts!.find(({ owner, cavity }) => owner === "C" && cavity === "1")!;
    expect(
      store.edit((drawing) => {
        expect(moveWireEnd(drawing, ["A.1", "B.1"], 0, "C.1", undefined, moved.id)).toEqual({ ok: true });
      }),
    ).toBe(true);
    expect(store.doc.wires).toHaveLength(2);
    expect(store.doc.wires!.find(({ id }) => id === other.id)).toEqual(other);
    expect(store.doc.wires!.find(({ id }) => id === moved.id)).toEqual({
      ...moved,
      from: target.id,
      sources: [{ tableId: "tc", row: 3 }],
    });
    expect(rowOf(store.doc, "tc", "1")).toEqual(["1", "Black", "2.5", "GXL", "", "S1", "", "Ground", ""]);
    const addedRow = store.doc.tables[2]!.rows.at(-1)!;
    expect(addedRow.slice(5, 8)).toEqual(["B", "1", "Power"]);
    expect(addedRow[1]).toBe("Red");
  });

  it("moves the far end to another cavity", () => {
    const doc = harness();
    expect(moveWireEnd(doc, ["A.1", "B.1"], 1, "B.2")).toEqual({ ok: true });
    expect(rowOf(doc, "ta", "1")[1]).toBe("B.2");
    expect(rowOf(doc, "tb", "2")[1]).toBe("A.1");
  });

  it("lets the cavity it left go, and takes the wire properties with it", () => {
    const doc = harness();
    moveWireEnd(doc, ["A.1", "B.1"], 1, "B.2");
    expect(rowOf(doc, "tb", "1")).toEqual(["1", "", "Power", "", "", ""]);
    expect(rowOf(doc, "tb", "2")).toEqual(["2", "A.1", "Power", "Red", "1.5 mm²", "GXL"]);
  });

  it("moves the end to a different connector", () => {
    const doc = harness();
    expect(moveWireEnd(doc, ["A.1", "B.1"], 1, "C.3")).toEqual({ ok: true });
    expect(rowOf(doc, "ta", "1")[1]).toBe("C.3");
    expect(rowOf(doc, "tc", "3").slice(1)).toEqual(["A.1", "Power", "Red", "1.5 mm²", "GXL"]);
    expect(rowOf(doc, "tb", "1")[1]).toBe("");
  });

  it("works whichever end is picked up", () => {
    const doc = harness();
    expect(moveWireEnd(doc, ["A.1", "B.1"], 0, "A.3")).toEqual({ ok: true });
    expect(rowOf(doc, "tb", "1")[1]).toBe("A.3");
    expect(rowOf(doc, "ta", "3")[1]).toBe("B.1");
    expect(rowOf(doc, "ta", "1").slice(1)).toEqual(["", "Power", "", "", ""]);
  });

  it("moves an end onto a splice", () => {
    const doc = harness();
    expect(moveWireEnd(doc, ["A.1", "B.1"], 1, "S1")).toEqual({ ok: true });
    expect(rowOf(doc, "ta", "1")[1]).toBe("S1");
    expect(rowOf(doc, "tb", "1")[1]).toBe("");
  });

  it("moves an end off a splice, keeping the wire on the new cavity", () => {
    const doc = harness();
    rowOf(doc, "ta", "2").splice(1, 5, "S1", "", "Green", "1", "GPT");
    expect(moveWireEnd(doc, ["A.2", "S1"], 1, "C.2")).toEqual({ ok: true });
    expect(rowOf(doc, "ta", "2")[1]).toBe("C.2");
    expect(rowOf(doc, "tc", "2")[1]).toBe("A.2");
  });

  it("keeps the wire on the new cavity when the end that stays is a splice", () => {
    const doc = harness();
    rowOf(doc, "tb", "2").splice(1, 5, "S1", "", "Green", "1", "GPT");
    expect(moveWireEnd(doc, ["B.2", "S1"], 0, "C.2")).toEqual({ ok: true });
    expect(rowOf(doc, "tc", "2").slice(1)).toEqual(["S1", "", "Green", "1 mm²", "GPT"]);
    expect(rowOf(doc, "tb", "2").slice(1)).toEqual(["", "", "", "", ""]);
  });

  it("treats a dash as empty on the cavity it lands on, so the colour, size and type arrive", () => {
    const doc = harness();
    rowOf(doc, "tc", "2").splice(3, 3, "-", "–", "-");
    expect(moveWireEnd(doc, ["A.1", "B.1"], 1, "C.2")).toEqual({ ok: true });
    expect(rowOf(doc, "tc", "2").slice(1)).toEqual(["A.1", "Power", "Red", "1.5 mm²", "GXL"]);
    expect(rowOf(doc, "ta", "1").slice(3)).toEqual(["Red", "1.5", "GXL"]);
  });

  it("takes what the cavity it leaves has when the one that stays has dashes", () => {
    const doc = harness();
    rowOf(doc, "ta", "1").splice(3, 3, "-", "-", "-");
    expect(moveWireEnd(doc, ["A.1", "B.1"], 1, "B.2")).toEqual({ ok: true });
    expect(rowOf(doc, "ta", "1").slice(3)).toEqual(["Red", "1.5 mm²", "GXL"]);
    expect(rowOf(doc, "tb", "2").slice(3)).toEqual(["Red", "1.5 mm²", "GXL"]);
  });

  it("puts the properties of a wire on a cavity with dashes when the end that stays is a splice", () => {
    const doc = harness();
    rowOf(doc, "tb", "2").splice(1, 5, "S1", "", "Green", "1", "GPT");
    rowOf(doc, "tc", "2").splice(3, 3, "-", "-", "-");
    expect(moveWireEnd(doc, ["B.2", "S1"], 0, "C.2")).toEqual({ ok: true });
    expect(rowOf(doc, "tc", "2").slice(1)).toEqual(["S1", "", "Green", "1 mm²", "GPT"]);
  });

  it("does not replace a real value on the cavity it lands on with the wire's own", () => {
    const doc = harness();
    rowOf(doc, "tc", "2").splice(3, 2, "Blue", "-");
    expect(moveWireEnd(doc, ["A.1", "B.1"], 1, "C.2")).toEqual({ ok: true });
    expect(rowOf(doc, "tc", "2").slice(3)).toEqual(["Blue", "1.5 mm²", "GXL"]);
  });

  it("moves a wire onto an occupied cavity without modifying the other wire", () => {
    const doc = harness();
    connectEnds(doc, "C.1", "B.3");
    const original = [...rowOf(doc, "tb", "3")];
    expect(moveWireEnd(doc, ["A.1", "B.1"], 1, "B.3")).toEqual({ ok: true });
    expect(rowOf(doc, "tb", "3")).toEqual(original);
    expect(rowOf(doc, "tc", "1")[1]).toBe("B.3");
    expect(doc.tables[1]!.rows.at(-1)?.slice(0, 4)).toEqual(["3", "A.1", "Power", "Red"]);
  });

  it("does nothing when the end is dropped where it was", () => {
    const doc = harness();
    expect(moveWireEnd(doc, ["A.1", "B.1"], 1, "B.1")).toEqual({ ok: false, reason: "unchanged" });
  });

  it("refuses to bring the two ends onto one connector", () => {
    const doc = harness();
    expect(moveWireEnd(doc, ["A.1", "B.1"], 1, "A.2")).toEqual({ ok: false, reason: "same-connector" });
  });

  it("writes the destination in the form the table uses", () => {
    const doc = harness();
    const split = doc.tables.find((t) => t.id === "tb");
    if (split) {
      split.head = SPLIT;
      split.rows = [
        ["1", "A", "1", "Power", "Red", "1.5", "GXL"],
        ["2", "", "", "", "", "", ""],
      ];
    }
    expect(moveWireEnd(doc, ["A.1", "B.1"], 1, "B.2")).toEqual({ ok: true });
    expect(rowOf(doc, "tb", "1").slice(1, 3)).toEqual(["", ""]);
    expect(rowOf(doc, "tb", "2").slice(1, 3)).toEqual(["A", "1"]);
  });

  it("leaves the whole drawing consistent for the check", () => {
    const doc = harness();
    moveWireEnd(doc, ["A.1", "B.1"], 1, "C.3");
    const wires = buildSchematic(doc).wires.map((w) => [w.fromLabel, w.toLabel].sort().join(" "));
    expect(wires).toEqual(["A.1 C.3"]);
  });
});

describe("targetAt", () => {
  const model = buildSchematic(harness());

  it("finds the cavity under a point", () => {
    const box = model.byName.get("A");
    expect(box).toBeDefined();
    const hit = box && targetAt(model, { x: box.x + 20, y: box.y + HEAD_H + PIN_H + 4 });
    expect(hit && targetLabel(hit)).toBe("A.2");
  });

  it("is not the header of a connector, nor the space round it", () => {
    const box = model.byName.get("A");
    expect(box && targetAt(model, { x: box.x + 20, y: box.y + 8 })).toBeNull();
    expect(box && targetAt(model, { x: box.x - 30, y: box.y + 40 })).toBeNull();
  });

  it("takes a splice as a whole, by its bare name", () => {
    const box = model.byName.get("S1");
    const hit = box && targetAt(model, { x: box.x + box.w / 2, y: box.y + box.h / 2 });
    expect(hit && targetLabel(hit)).toBe("S1");
  });
});

describe("disconnectWire", () => {
  it("disconnects only the rows identified by the selected parallel wire", () => {
    const doc = parallel();
    const blue = doc.wires!.find((w) => w.color === "Blue")!;
    expect(disconnectWire(doc, ["A.1", "B.1"], blue.id)).toBe(2);
    expect(rowOf(doc, "ta", "1")[1]).toBe("B.1");
    expect(rowOf(doc, "tb", "1")[1]).toBe("A.1");
    expect(doc.tables[0]!.rows.at(-1)?.slice(1, 4)).toEqual(["", "Sense", "Blue"]);
    expect(doc.tables[1]!.rows.at(-1)?.slice(1, 4)).toEqual(["", "Sense", "Blue"]);
    expect(doc.wires!.some((w) => w.id === blue.id)).toBe(false);
  });

  it("lets go of the wire at both ends and keeps what each cavity says about it", () => {
    const doc = harness();
    expect(disconnectWire(doc, ["A.1", "B.1"])).toBe(2);
    expect(rowOf(doc, "ta", "1")).toEqual(["1", "", "Power", "Red", "1.5", "GXL"]);
    expect(rowOf(doc, "tb", "1")).toEqual(["1", "", "Power", "Red", "1.5", "GXL"]);
  });

  it("is gone from the schematic afterwards", () => {
    const doc = harness();
    disconnectWire(doc, ["A.1", "B.1"]);
    expect(buildSchematic(doc).wires).toHaveLength(0);
  });

  it("clears the one end that has a row when the other is a splice", () => {
    const doc = harness();
    connectEnds(doc, "A.2", "S1");
    expect(disconnectWire(doc, ["A.2", "S1"])).toBe(1);
    expect(rowOf(doc, "ta", "2")[1]).toBe("");
  });

  it("does not clear a cavity that points at something else", () => {
    const doc = harness();
    const before = JSON.stringify(rowOf(doc, "tb", "1"));
    expect(disconnectWire(doc, ["A.1", "C.3"])).toBe(0);
    expect(JSON.stringify(rowOf(doc, "tb", "1"))).toBe(before);
  });

  it("can be put back by connecting the same ends", () => {
    const doc = harness();
    disconnectWire(doc, ["A.1", "B.1"]);
    expect(connectEnds(doc, "A.1", "B.1")).toEqual({ ok: true });
    expect(rowOf(doc, "tb", "1")[1]).toBe("A.1");
  });
});

/** A.2 is a blue 2.5 wire's cavity and C.1 a red 1.5 one's, with nothing between them yet. */
const unlike = (): HarnessDoc => {
  const doc = harness();
  Object.assign(rowOf(doc, "ta", "2"), { 3: "Blue", 4: "2.5" });
  Object.assign(rowOf(doc, "tc", "1"), { 3: "Red", 4: "1.5" });
  return doc;
};

describe("a wire joining cavities that disagree about it", () => {
  const made = { kind: "new", from: "A.2" } as const;

  it("names what they disagree about", () => {
    expect(detailsConflict(unlike(), made, "C.1")).toEqual({
      start: "A.2",
      target: "C.1",
      differences: [
        { label: "Colour", start: "Blue", target: "Red" },
        { label: "Section", start: "2.5 mm²", target: "1.5 mm²" },
      ],
    });
  });

  it("is not a disagreement when one has nothing to say, or the same in other words", () => {
    const doc = unlike();
    expect(detailsConflict(doc, { kind: "new", from: "A.3" }, "C.1")).toBeNull();
    Object.assign(rowOf(doc, "tc", "1"), { 3: "blue", 4: "2,5" });
    expect(detailsConflict(doc, made, "C.1")).toBeNull();
  });

  it("is not a disagreement when one table writes the unit and the other has it in its heading", () => {
    const doc = unlike();
    const tc = doc.tables.find((t) => t.id === "tc")!;
    tc.head = tc.head!.map((h) => (h === "Section" ? "Section (mm²)" : h));
    Object.assign(rowOf(doc, "tc", "1"), { 3: "Blue", 4: "2.5" });
    Object.assign(rowOf(doc, "ta", "2"), { 4: "2.5 mm²" });
    expect(detailsConflict(doc, made, "C.1")).toBeNull();
  });

  it("is asked about a wire that is moved too, with the wire's own details", () => {
    const doc = unlike();
    const move = { kind: "move", ends: ["A.1", "B.1"], moving: 1 } as const;
    expect(detailsConflict(doc, move, "C.1")).toBeNull();
    Object.assign(rowOf(doc, "tc", "1"), { 3: "Green" });
    expect(detailsConflict(doc, move, "C.1")?.differences).toEqual([
      { label: "Colour", start: "Red", target: "Green" },
    ]);
  });

  it("lets a splice that stays take the details of the cavity being left", () => {
    // A.2 -- S1, with its own details; its A.2 end is dropped on C.1, which says something else
    const make = (): HarnessDoc => {
      const doc = unlike();
      Object.assign(rowOf(doc, "ta", "2"), { 1: "S1" });
      return doc;
    };
    // "start" is the splice's side: what the cavity being left says
    const start = make();
    expect(moveWireEnd(start, ["A.2", "S1"], 0, "C.1", "start")).toEqual({ ok: true });
    expect(rowOf(start, "tc", "1")[1]).toBe("S1");
    expect(rowOf(start, "tc", "1").slice(3)).toEqual(["Blue", "2.5 mm²", ""]);
    expect(rowOf(start, "ta", "2")[1]).toBe("");
    const target = make();
    moveWireEnd(target, ["A.2", "S1"], 0, "C.1", "target");
    expect(rowOf(target, "tc", "1").slice(3)).toEqual(["Red", "1.5", ""]);
  });

  it("gives both ends the details of the cavity the wire comes from", () => {
    const doc = unlike();
    expect(connectEnds(doc, "A.2", "C.1", "start")).toEqual({ ok: true });
    expect(rowOf(doc, "ta", "2").slice(3)).toEqual(["Blue", "2.5", ""]);
    expect(rowOf(doc, "tc", "1").slice(3)).toEqual(["Blue", "2.5 mm²", ""]);
  });

  it("gives both ends the details of the cavity it is dropped on", () => {
    const doc = unlike();
    expect(connectEnds(doc, "A.2", "C.1", "target")).toEqual({ ok: true });
    expect(rowOf(doc, "ta", "2").slice(3)).toEqual(["Red", "1.5 mm²", ""]);
    expect(rowOf(doc, "tc", "1").slice(3)).toEqual(["Red", "1.5", ""]);
  });

  it("does the same when an end is moved", () => {
    const doc = unlike();
    Object.assign(rowOf(doc, "tc", "1"), { 3: "Green", 4: "" });
    expect(moveWireEnd(doc, ["A.1", "B.1"], 1, "C.1", "target")).toEqual({ ok: true });
    expect(rowOf(doc, "ta", "1").slice(3)).toEqual(["Green", "1.5 mm²", "GXL"]);
    expect(rowOf(doc, "tc", "1").slice(3)).toEqual(["Green", "1.5 mm²", "GXL"]);
    expect(rowOf(doc, "tb", "1")[1]).toBe("");
  });

  it("writes the size it carries the way the table it lands in writes its sizes", () => {
    const named = (doc: HarnessDoc, id: string): void => {
      const table = doc.tables.find((t) => t.id === id)!;
      table.head = table.head!.map((h) => (h === "Section" ? "Section (mm²)" : h));
    };
    // from a plain Section, where the cell names the unit, to a heading that names it
    const bare = harness();
    named(bare, "tc");
    rowOf(bare, "ta", "1")[4] = "1.5 mm²";
    expect(moveWireEnd(bare, ["A.1", "B.1"], 1, "C.1")).toEqual({ ok: true });
    expect(rowOf(bare, "tc", "1")[4]).toBe("1.5");
    expect(rowOf(bare, "ta", "1")[4]).toBe("1.5 mm²");
    // and back: the bare number under "Section (mm²)" says its unit under a plain Section
    const unit = harness();
    named(unit, "ta");
    expect(moveWireEnd(unit, ["A.1", "B.1"], 1, "C.1")).toEqual({ ok: true });
    expect(rowOf(unit, "tc", "1")[4]).toBe("1.5 mm²");
  });

  it("writes the winning size the way the other cavity's table does", () => {
    const doc = unlike();
    const tc = doc.tables.find((t) => t.id === "tc")!;
    tc.head = tc.head!.map((h) => (h === "Section" ? "Section (mm²)" : h));
    Object.assign(rowOf(doc, "ta", "2"), { 4: "2.5 mm²" });
    expect(connectEnds(doc, "A.2", "C.1", "start")).toEqual({ ok: true });
    expect(rowOf(doc, "tc", "1")[4]).toBe("2.5");
  });

  it("joins them through a new splice that each keeps its own details at", () => {
    const doc = unlike();
    const result = connectViaSplice(doc, made, "C.1");
    expect(result).toEqual({ ok: true, splice: "S2" });
    expect(rowOf(doc, "ta", "2").slice(1)).toEqual(["S2", "", "Blue", "2.5", ""]);
    expect(rowOf(doc, "tc", "1").slice(1)).toEqual(["S2", "", "Red", "1.5", ""]);
    const node = doc.nodes.find((n) => n.name === "S2");
    expect(node).toMatchObject({ kind: "connector", style: "splice" });
    // it is on the way: on the junction between the two connectors, so both wires reach it
    const routed = routeWires(doc).filter((w) => `${w.wire.from} ${w.wire.to}`.includes("S2"));
    expect(routed.length).toBeGreaterThan(0);
    expect(routed.every((w) => !w.unreachable)).toBe(true);
  });

  it("splices only the selected parallel wire", () => {
    const doc = parallel();
    const blue = doc.wires!.find((w) => w.color === "Blue")!;
    const op = { kind: "move", ends: ["A.1", "B.1"], moving: 1, wireId: blue.id } as const;
    expect(connectViaSplice(doc, op, "C.1")).toEqual({ ok: true, splice: "S2" });
    expect(rowOf(doc, "ta", "1").slice(1, 4)).toEqual(["B.1", "Power", "Red"]);
    expect(rowOf(doc, "tb", "1").slice(1, 4)).toEqual(["A.1", "Power", "Red"]);
    expect(doc.tables[0]!.rows.at(-1)?.slice(1, 4)).toEqual(["S2", "Sense", "Blue"]);
    expect(doc.tables[1]!.rows.at(-1)?.[1]).toBe("");
    expect(rowOf(doc, "tc", "1")[1]).toBe("S2");
  });

  it("puts a junction in the first branch when there is none on the way", () => {
    const doc = unlike();
    doc.segments = [{ id: "direct", a: "a", b: "c", len: "500 mm", refs: "" }];
    doc.nodes = doc.nodes.filter((n) => n.id !== "j" && n.id !== "s" && n.id !== "b");
    expect(connectViaSplice(doc, made, "C.1")).toEqual({ ok: true, splice: "S1", split: "500 mm" });
    expect(doc.nodes.filter((n) => n.kind === "junction")).toHaveLength(1);
    expect(doc.segments).toHaveLength(3);
    // the junction is in the middle only on paper: the length is left to be written again
    expect(doc.segments.map((s) => s.len)).toEqual(["", "", ""]);
  });

  it("says nothing of a length when the branch it splits has none", () => {
    const doc = unlike();
    doc.segments = [{ id: "direct", a: "a", b: "c", len: "", refs: "" }];
    doc.nodes = doc.nodes.filter((n) => n.id !== "j" && n.id !== "s" && n.id !== "b");
    expect(connectViaSplice(doc, made, "C.1")).toEqual({ ok: true, splice: "S1" });
  });

  it("refuses when the cavity it is dropped on already has a wire", () => {
    const doc = unlike();
    Object.assign(rowOf(doc, "tc", "1"), { 1: "B.3" });
    expect(connectViaSplice(doc, made, "C.1")).toEqual({ ok: false, reason: "occupied", other: "B.3" });
  });
});

describe("deleteConnector", () => {
  it("counts the wires that touch a connector once each, whichever end says so", () => {
    const doc = harness();
    connectEnds(doc, "B.2", "C.1");
    expect(connectionCount(doc, "B")).toBe(2);
    expect(connectionCount(doc, "A")).toBe(1);
    expect(connectionCount(doc, "S1")).toBe(0);
  });

  it("disconnects the other ends, deletes its table and takes the node off the sheet", () => {
    const doc = harness();
    expect(deleteConnector(doc, "B", "b")).toBe(1);
    expect(doc.tables.map((t) => t.id)).toEqual(["ta", "tc"]);
    expect(doc.nodes.some((n) => n.id === "b")).toBe(false);
    expect(rowOf(doc, "ta", "1")).toEqual(["1", "", "Power", "Red", "1.5", "GXL"]);
  });

  it("leaves nothing in the schematic pointing at it", () => {
    const doc = harness();
    deleteConnector(doc, "B", "b");
    const model = buildSchematic(doc);
    expect(model.wires).toHaveLength(0);
    expect(model.byName.has("B")).toBe(false);
  });

  it("takes a splice out and lets go of the cavities that went to it", () => {
    const doc = harness();
    connectEnds(doc, "A.2", "S1");
    connectEnds(doc, "C.1", "S1");
    expect(deleteConnector(doc, "S1", "s")).toBe(2);
    expect(rowOf(doc, "ta", "2")[1]).toBe("");
    expect(rowOf(doc, "tc", "1")[1]).toBe("");
    expect(doc.nodes.some((n) => n.id === "s")).toBe(false);
  });

  it("forgets where the box was put by hand", () => {
    const doc = harness();
    doc.schematic = { B: { x: 5, y: 5 }, C: { x: 9, y: 9 } };
    deleteConnector(doc, "B", "b");
    expect(doc.schematic).toEqual({ C: { x: 9, y: 9 } });
  });

  it("does not touch a connector whose name only starts the same", () => {
    const doc = harness();
    connectEnds(doc, "A.2", "C.1");
    expect(deleteConnector(doc, "C", "c")).toBe(1);
    expect(rowOf(doc, "ta", "1")[1]).toBe("B.1");
    expect(rowOf(doc, "ta", "2")[1]).toBe("");
  });
});
