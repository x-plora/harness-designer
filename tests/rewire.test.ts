import { describe, expect, it } from "vitest";
import { applyBirthDefaults, autoLinkRow } from "@/core/autolink";
import { componentTerminalName } from "@/core/catalog";
import { connectorEndProtectionProblems, setConnectorEndProtection } from "@/core/connector-end-protection";
import { connectorTypeChoices, placeTypedConnector } from "@/core/connector-types";
import { cell, emptyDoc, normalizeDoc, resolveDest, tableColumns } from "@/core/doc";
import { HEAD_H, PIN_H, buildSchematic, targetAt, targetLabel } from "@/core/schematic";
import {
  canConnectEnds,
  canMoveWireEnd,
  connectEnds,
  connectViaSplice,
  detailsConflict,
  connectionCount,
  deleteConnector,
  detachConnector,
  disconnectWire,
  endLabel,
  linkCavityTable,
  moveWireEnd,
  parseEnd,
} from "@/core/rewire";
import { routeWires } from "@/core/routing";
import { Store } from "@/core/store";
import { connectorEndRowBindings, projectTerminationTable } from "@/core/termination-table";
import type { HarnessDoc, Table } from "@/core/types";
import { updatePhysicalWire } from "@/core/wire-edit";
import { syncWiringFromTables } from "@/core/wiring";
import { validateDoc } from "@/core/validate";
import { serializeDoc } from "@/io/file";
import { t } from "@/i18n";
import { sharedTerminationHarness } from "./fixtures/production-harness";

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

const JUMPER_HEAD = ["Cavity", "To", "PIN", "Colour", "Section", "Wire type"];

/** A Bosch relay with its five-cavity table, plus two plain connectors A and B. */
const relay = (): Store => {
  const store = new Store();
  store.load({
    ...emptyDoc(),
    nodes: [
      { id: "a", name: "A", kind: "connector", style: "plug", x: 400, y: 0 },
      { id: "b", name: "B", kind: "connector", style: "plug", x: 600, y: 0 },
    ],
    tables: [
      { id: "ta", node: "a", kind: "table", head: JUMPER_HEAD, rows: [["1"], ["2"]] },
      { id: "tb", node: "b", kind: "table", head: JUMPER_HEAD, rows: [["1"]] },
    ],
  });
  store.edit((doc) => {
    const type = connectorTypeChoices(doc).find(({ id }) => id === "bosch-3334485008")!;
    placeTypedConnector(doc, t, type, { x: 0, y: 0 }, { x: 100, y: 0 });
  });
  return store;
};

const relayTable = (store: Store): Table =>
  store.doc.tables.find(({ connectorTypeId }) => connectorTypeId === "bosch-3334485008")!;
const pinIndex = (table: Table, pin: string): number => table.rows.findIndex((row) => row[0] === pin);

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

  it("allows another cavity of one connector but refuses the very same contact", () => {
    const doc = harness();
    expect(connectEnds(doc, "A.2", "A.3")).toEqual({ ok: true });
    expect(rowOf(doc, "ta", "2")[1]).toBe("A.3");
    expect(rowOf(doc, "ta", "3")[1]).toBe("A.2");
    expect(connectEnds(doc, "A.9", "A.9")).toEqual({ ok: false, reason: "same-connector" });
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
        drawing.tables[0]!.rows[3]![2] = "Blue";
        drawing.tables[0]!.rows[3]![3] = "0.75";
        expect(autoLinkRow(drawing, "ta", 3).status).toBe("updated");
      }),
    ).toBe(true);
    expect(rowOf(store.doc, "tb", "1").slice(2, 4)).toEqual(["Red", "1.5"]);
    expect(store.doc.tables[1]!.rows[3]!.slice(2, 4)).toEqual(["Blue", "0.75 mm²"]);
    expect(store.doc.wires!.find(({ id }) => id === parallelId)).toMatchObject({
      color: "Blue",
      section: "0.75 mm²",
    });
    expect(store.doc.wires!.find(({ id }) => id === first.id)).toEqual(first);
    expect(
      store.edit((drawing) => {
        drawing.tables[1]!.rows[0]![2] = "Yellow";
        drawing.tables[1]!.rows[0]![3] = "2.5";
        expect(autoLinkRow(drawing, "tb", 0).status).toBe("updated");
      }),
    ).toBe(true);
    expect(rowOf(store.doc, "ta", "1").slice(2, 4)).toEqual(["Yellow", "2.5 mm²"]);
    expect(store.doc.tables[0]!.rows[3]!.slice(2, 4)).toEqual(["Blue", "0.75"]);
    expect(store.doc.wires!.find(({ id }) => id === first.id)).toMatchObject({
      color: "Yellow",
      section: "2.5 mm²",
    });
    expect(store.doc.wires!.find(({ id }) => id === parallelId)).toMatchObject({
      color: "Blue",
      section: "0.75 mm²",
    });
  });

  it("keeps a new one-sided wire separate from unresolved legacy declarations", () => {
    const doc = harness();
    for (const [table, marking] of [
      [doc.tables[0]!, "W1"],
      [doc.tables[1]!, "W2"],
    ] as const) {
      table.head = [...HEAD, "Wire label"];
      table.rows[0]!.push(marking);
    }
    doc.defaults = { color: "Red", size: "1.5", type: "GXL" };
    doc.tables[0]!.autoLink = false;
    const store = new Store();
    store.load(doc);
    const before = store.snapshot();
    expect(before.wires).toHaveLength(2);
    expect(before.wires!.every(({ ambiguous }) => ambiguous)).toBe(true);
    let id: string | undefined;
    expect(
      store.edit((drawing) => {
        const outcome = connectEnds(drawing, "A.1", "B.1");
        if (outcome.ok) id = outcome.wireId;
      }),
    ).toBe(true);
    expect(id).toBeTruthy();
    expect(store.doc.wires).toHaveLength(3);
    for (const original of before.wires!) {
      expect(store.doc.wires!.find((candidate) => candidate.id === original.id)).toEqual(original);
    }
    expect(store.doc.wires!.find((candidate) => candidate.id === id)?.sources).toEqual([
      { tableId: "ta", row: 3 },
    ]);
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
        rowOf(drawing, "ta", "1").splice(6, 2, "C", "1");
        expect(autoLinkRow(drawing, "ta", 0)).toMatchObject({ status: "linked", rowCreated: true });
      }),
    ).toBe(true);
    expect(rowOf(store.doc, "tc", "1")).toEqual([
      "1",
      "",
      "Red",
      "1.5 mm²",
      "GXL",
      "",
      "A",
      "1",
      "Power",
      "",
    ]);
    expect(rowOf(store.doc, "tc", "2")).toEqual(["2", "", "Black", "2.5", "GXL", "", "S1", "", "Ground", ""]);
    expect(store.doc.wires!.find(({ id }) => id === other.id)).toMatchObject({
      color: "Black",
      func: "Ground",
    });
  });

  it("keeps mirror identities when linking inserts a row before shared contacts in the same edit", () => {
    const store = new Store();
    store.load(parallel());
    const red = store.doc.wires!.find(({ color }) => color === "Red")!;
    const blue = structuredClone(store.doc.wires!.find(({ color }) => color === "Blue")!);
    expect(
      store.edit((drawing) => {
        drawing.tables[2]!.rows[0]!.splice(6, 2, "A", "0");
        expect(autoLinkRow(drawing, "tc", 0)).toMatchObject({ status: "linked", rowCreated: true });
        drawing.tables[0]!.rows[1]![2] = "Green";
        expect(autoLinkRow(drawing, "ta", 1).status).toBe("updated");
      }),
    ).toBe(true);
    expect(store.doc.tables[1]!.rows[0]![2]).toBe("Green");
    expect(store.doc.tables[1]!.rows[3]![2]).toBe("Blue");
    expect(store.doc.wires!.find(({ id }) => id === red.id)).toMatchObject({ color: "Green" });
    expect(store.doc.wires!.find(({ id }) => id === blue.id)).toEqual({
      ...blue,
      sources: [
        { tableId: "ta", row: 4 },
        { tableId: "tb", row: 3 },
      ],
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
        drawing.tables[0]!.rows.push(["1", "", "Blue", "", "", "", "B", "1", "Sense", ""]);
      }),
    ).toBe(true);
    expect(
      store.edit((drawing) => {
        expect(autoLinkRow(drawing, "ta", 3).status).toBe("conflict");
        applyBirthDefaults(drawing, "ta", 3);
      }),
    ).toBe(true);
    expect(rowOf(store.doc, "tb", "1")).toEqual(oldTarget);
    expect(store.doc.tables[0]!.rows[3]!.slice(2, 5)).toEqual(["Blue", "0.75 mm²", "TXL"]);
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
    expect(store.doc.tables[0]!.rows[3]!.slice(2, 5)).toEqual(["Blue", "0.75 mm²", "TXL"]);
    expect(store.doc.tables[1]!.rows[3]!.slice(2, 5)).toEqual(["Blue", "0.75 mm²", "TXL"]);
    expect(store.doc.wires!.find(({ id }) => id === original.id)).toEqual(original);
  });
});

function sourcedSharedPins(): HarnessDoc {
  const input = sharedTerminationHarness();
  for (const table of input.tables) table.head?.push("Wire");
  for (const wire of input.wires!) {
    wire.sources = [wire.from, wire.to].flatMap((id) => {
      const contact = input.contacts!.find((candidate) => candidate.id === id)!;
      const table = input.tables.find(({ id }) => id === contact.tableId);
      const peer = input.contacts!.find(({ id }) => id === (contact.id === wire.from ? wire.to : wire.from))!;
      const destination = [peer.owner, peer.cavity].filter(Boolean).join(".");
      const row = table?.rows.findIndex((row) => row[0] === contact.cavity && row[1] === destination) ?? -1;
      if (table && row >= 0) table.rows[row]!.push(wire.label);
      return table && row >= 0 ? [{ tableId: table.id, row }] : [];
    });
  }
  return input;
}

describe("shared contact row cleanup on opening", () => {
  it("removes only redundant rows, remaps all live sources and keeps distinct declarations", () => {
    const original = new Store();
    original.load(sourcedSharedPins());
    const input = original.snapshot();
    const table = input.tables.find(({ id }) => id === "C2-table")!;
    table.head!.push("Custom");
    const cols = tableColumns(table);
    const term = cell(table.rows[0], cols.termination);
    const spare = (cavity: string, label = "", termination = term, func = "", note = "", custom = "") => [
      cavity,
      label,
      "",
      "",
      "",
      termination,
      "",
      "",
      func,
      note,
      "",
      custom,
    ];
    // Shift every live source row as in a legacy drawing with accumulated blanks between wires.
    const insert = [spare("1C", "W27"), spare("8C", "W28"), spare("1C")];
    table.rows.splice(0, 0, ...insert);
    for (const wire of input.wires!)
      for (const source of wire.sources ?? []) if (source.tableId === table.id) source.row += insert.length;
    const retained = [
      spare("1C", "custom label"),
      spare("1C", "", "Different historical declaration"),
      spare("1C", "W27", term, "User function"),
      spare("1C", "W27", term, "", "User note"),
      spare("1C", "W27", term, "", "", "Custom value"),
    ];
    table.rows.push(...retained);
    const store = new Store();
    store.load(input);
    const loaded = () => store.doc.tables.find(({ id }) => id === table.id)!;
    const check = () => {
      expect(loaded().rows).toHaveLength(4 + retained.length);
      expect(loaded().rows.slice(-retained.length)).toEqual(retained);
      expect(store.doc.wires).toEqual(original.doc.wires);
      const bindings = connectorEndRowBindings(store.doc, loaded());
      for (const wire of store.doc.wires!)
        for (const source of wire.sources ?? [])
          if (source.tableId === table.id) expect(bindings.get(source.row)?.wireId).toBe(wire.id);
    };
    check();
    expect(
      store.edit((doc) => {
        doc.meta.title = "Unrelated";
      }),
    ).toBe(true);
    check();
    store.load(JSON.parse(serializeDoc(store.doc)));
    check();
    // Changing the actual terminal updates known former projections on live and vacant rows.
    const protection = structuredClone(store.doc.nodes.find(({ id }) => id === "C2")!.endProtection!);
    protection.contacts.find(({ contactId }) => contactId === "C2.1C")!.terminalId = "G155";
    expect(
      store.edit((doc) => {
        expect(setConnectorEndProtection(doc, "C2", protection)).toBe(true);
      }),
    ).toBe(true);
    const replacement = componentTerminalName(store.doc, "G155");
    const historical = retained[1]!;
    const expected = retained.map((row) =>
      row === historical
        ? row
        : row.map((value, index) => (index === cols.termination ? replacement : value)),
    );
    expect(loaded().rows.slice(-retained.length)).toEqual(expected);
    const live = loaded().rows.filter((row) => row[0] === "1C" && cell(row, cols.dest));
    expect(live).toHaveLength(2);
    expect(live.map((row) => cell(row, cols.termination))).toEqual([replacement, replacement]);
    expect(
      store.doc.wires!.filter(({ to }) => to === "C2.1C").map(({ toTermination }) => toTermination),
    ).toEqual([replacement, replacement]);
    store.load(JSON.parse(serializeDoc(store.doc)));
    expect(loaded().rows.slice(-retained.length)).toEqual(expected);
    expect(
      store.edit((doc) => {
        expect(moveWireEnd(doc, ["E32.W27", "C2.1C"], 1, "C2.8C", undefined, "W27").ok).toBe(true);
      }),
    ).toBe(true);
    expect(loaded().rows).toContainEqual(historical);
    store.load(JSON.parse(serializeDoc(store.doc)));
    expect(loaded().rows).toContainEqual(historical);
  });

  it("keeps one row of a vacant legacy pin, preserves unresolved declarations, and skips unrelated edits", () => {
    const store = new Store();
    store.load({
      nodes: [{ id: "A", kind: "connector", name: "A" }],
      tables: [
        {
          id: "ta",
          kind: "table",
          node: "A",
          head: ["Cavity", "To", "Termination"],
          rows: [["1"], ["1"], ["2"], ["2", "", "Old terminal"]],
        },
      ],
    });
    const rows = () => store.doc.tables.find(({ id }) => id === "ta")!.rows;
    expect(rows().map((row) => row[0])).toEqual(["1", "2"]);
    expect(cell(rows()[1], 5)).toBe("Old terminal");
    expect(store.edit(() => rows().push(["1", "", "", "", "", "", "", "", "", ""]))).toBe(true);
    expect(
      store.edit((doc) => {
        doc.meta.title = "Unrelated";
      }),
    ).toBe(true);
    expect(rows().map((row) => row[0])).toEqual(["1", "2", "1"]);
  });

  it("preserves a lone historical declaration after the last redundant projection is released", () => {
    const input = sourcedSharedPins();
    for (const wire of input.wires!.filter(({ id }) => id === "W01" || id === "W27")) {
      wire.label = "";
      wire.color = "";
      wire.section = "";
      for (const source of wire.sources ?? []) {
        const row = input.tables.find(({ id }) => id === source.tableId)!.rows[source.row]!;
        row[2] = row[3] = row[4] = "";
      }
    }
    const store = new Store();
    store.load(input);
    const historical = ["1C", "", "", "", "", "Different historical declaration", "", "", "", "", ""];
    const saved = store.snapshot();
    saved.tables.find(({ id }) => id === "C2-table")!.rows.push(historical);
    store.load(saved);
    const rows = () =>
      store.doc.tables.find(({ id }) => id === "C2-table")!.rows.filter((row) => row[0] === "1C");
    expect(rows()).toHaveLength(3);
    for (const [wireId, from] of [
      ["W27", "E32.W27"],
      ["W01", "E28.W01"],
    ] as const) {
      expect(
        store.edit((doc) => {
          expect(disconnectWire(doc, [from, "C2.1C"], wireId)).toBe(2);
        }),
      ).toBe(true);
    }
    expect(rows()).toEqual([historical]);
    store.load(JSON.parse(serializeDoc(store.doc)));
    expect(rows()).toEqual([historical]);
    expect(
      store.edit((doc) => {
        doc.meta.title = "Different title";
      }),
    ).toBe(true);
    store.load(JSON.parse(serializeDoc(store.doc)));
    expect(rows()).toEqual([historical]);
  });

  it("updates a known terminal projection at a single vacant contact when its assigned part changes", () => {
    const store = new Store();
    store.load(harness());
    const contactId = store.doc.contacts!.find(({ owner, cavity }) => owner === "C" && cavity === "1")!.id;
    for (const terminalId of ["1/02497-06", "1/20608"]) {
      expect(
        store.edit((doc) => {
          expect(setConnectorEndProtection(doc, "c", { contacts: [{ contactId, terminalId }] })).toBe(true);
        }),
      ).toBe(true);
      expect(rowOf(store.doc, "tc", "1")[5]).toBe(componentTerminalName(store.doc, terminalId));
      store.load(JSON.parse(serializeDoc(store.doc)));
      expect(rowOf(store.doc, "tc", "1")[5]).toBe(componentTerminalName(store.doc, terminalId));
    }
  });

  it("preserves ambiguous blank rows when a canonical-only wire has no source binding", () => {
    const input = sourcedSharedPins();
    const table = input.tables.find(({ id }) => id === "C2-table")!;
    const wire = input.wires!.find(({ id }) => id === "W27")!;
    delete wire.sources;
    table.rows.push(["1C", "", "", "", "W27"], ["1C", "", "", "", ""]);
    const store = new Store();
    store.load(input);
    expect(
      store.doc.tables.find(({ id }) => id === table.id)!.rows.filter((row) => row[0] === "1C"),
    ).toHaveLength(4);
    expect(store.doc.wires!.find(({ id }) => id === wire.id)?.sources).toBeUndefined();
  });
});

describe("moveWireEnd", () => {
  it.each([false, true])(
    "keeps exactly one row per wire through repeated C2 shared-pin moves (direct edit: %s)",
    (direct) => {
      const input = sourcedSharedPins();
      const store = new Store();
      store.load(input);
      function check(one: number, eight: number): void {
        const table = store.doc.tables.find(({ id }) => id === "C2-table")!;
        const cols = tableColumns(table);
        expect(table.rows.filter((row) => cell(row, cols.cavity) === "1C")).toHaveLength(one);
        expect(table.rows.filter((row) => cell(row, cols.cavity) === "8C")).toHaveLength(eight);
        expect(projectTerminationTable(store.doc, table, t).rows).toHaveLength(one + eight);
        const bindings = connectorEndRowBindings(store.doc, table);
        for (const wire of store.doc.wires!) {
          for (const source of wire.sources ?? []) {
            if (source.tableId !== table.id) continue;
            const local = store.doc.contacts!.find(
              ({ id }) => id === (wire.from.startsWith("C2.") ? wire.from : wire.to),
            )!;
            expect(cell(table.rows[source.row], cols.cavity)).toBe(local.cavity);
            expect(cell(table.rows[source.row], cols.dest)).not.toBe("");
            expect(bindings.get(source.row)?.wireId).toBe(wire.id);
          }
        }
        expect(
          buildSchematic(store.doc)
            .wires.map(({ id }) => id)
            .sort(),
        ).toEqual(["W01", "W07", "W21", "W27", "W28"]);
      }
      const move = (from: string, to: string) =>
        store.edit((doc) => {
          if (direct) expect(updatePhysicalWire(doc, "W27", { to: `C2.${to}` })).toBe(true);
          else
            expect(moveWireEnd(doc, ["E32.W27", `C2.${from}`], 1, `C2.${to}`, undefined, "W27")).toEqual({
              ok: true,
            });
        });
      check(2, 2);
      const before = store.snapshot();
      for (let turn = 0; turn < 3; turn++) {
        expect(move("1C", "8C")).toBe(true);
        check(1, 3);
        expect(move("8C", "1C")).toBe(true);
        check(2, 2);
      }
      expect(store.undo()).toBe(true);
      check(1, 3);
      expect(store.redo()).toBe(true);
      check(2, 2);
      store.load(before);
      check(2, 2);
    },
  );

  it("reuses the compatible shared row when reconnecting the exact disconnected wire", () => {
    const store = new Store();
    store.load(sourcedSharedPins());
    const table = () => store.doc.tables.find(({ id }) => id === "C2-table")!;
    const source = store.doc
      .wires!.find(({ id }) => id === "W27")!
      .sources!.find(({ tableId }) => tableId === table().id)!;
    store.edit(() => {
      table().rows[source.row]![9] = "Keep this note";
    });
    expect(
      store.edit((doc) => {
        expect(disconnectWire(doc, ["E32.W27", "C2.1C"], "W27")).toBe(2);
      }),
    ).toBe(true);
    expect(table().rows).toHaveLength(4);
    expect(
      store.edit((doc) => {
        expect(connectEnds(doc, "E32.W27", "C2.1C").ok).toBe(true);
      }),
    ).toBe(true);
    expect(table().rows).toHaveLength(4);
    expect(table().rows[source.row]![9]).toBe("Keep this note");
    expect(store.doc.wires).toHaveLength(5);
    expect(buildSchematic(store.doc).wires).toHaveLength(5);
  });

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

  it("takes the target contact terminal when moving a model-only wire", () => {
    const store = loadModelOnlyWire();
    const wire = store.doc.wires![0]!;
    const old = store.doc.contacts!.find(({ id }) => id === wire.to)!;
    const target = store.doc.contacts!.find(({ owner, cavity }) => owner === "C" && cavity === "1")!;
    expect(
      store.edit((doc) => {
        doc.wires!.push({ ...wire, id: "another-model-wire", to: target.id, color: "Blue" });
        expect(
          setConnectorEndProtection(doc, "b", {
            contacts: [{ contactId: old.id, terminalId: "1/02497-06" }],
          }),
        ).toBe(true);
        expect(
          setConnectorEndProtection(doc, "c", {
            contacts: [{ contactId: target.id, terminalId: "1/20608" }],
          }),
        ).toBe(true);
      }),
    ).toBe(true);
    const before = store.snapshot();
    expect(connectorEndProtectionProblems(before)).toEqual([]);
    expect(
      store.edit((doc) => {
        expect(moveWireEnd(doc, ["A.1", "B.1"], 1, "C.1", undefined, wire.id)).toEqual({ ok: true });
      }),
    ).toBe(true);
    expect(connectorEndProtectionProblems(store.doc)).toEqual([]);
    expect(store.doc.wires).toEqual([
      { ...before.wires![0], to: target.id, toTermination: componentTerminalName(before, "1/20608") },
      before.wires![1],
    ]);
    expect(store.doc.tables).toEqual(before.tables);
    expect(store.undo()).toBe(true);
    expect(store.doc).toEqual(before);
    expect(store.redo()).toBe(true);
    expect(connectorEndProtectionProblems(store.doc)).toEqual([]);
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

  it("reuses an empty row at a shared target and preserves its other occupied row", () => {
    const doc = parallel();
    doc.tables[2]!.rows.push(["1", "S1", "Earth", "Black", "1.5", "GXL"]);
    syncWiringFromTables(doc, structuredClone(doc));
    const blue = doc.wires!.find((w) => w.color === "Blue")!;
    const before = structuredClone(doc);
    expect(
      detailsConflict(doc, { kind: "move", ends: ["A.1", "B.1"], moving: 1, wireId: blue.id }, "C.1"),
    ).toBeNull();
    expect(moveWireEnd(doc, ["A.1", "B.1"], 1, "C.1", undefined, blue.id)).toEqual({ ok: true });
    expect(doc.tables[2]!.rows.slice(1)).toEqual(before.tables[2]!.rows.slice(1));
    expect(doc.tables[2]!.rows[0]?.slice(0, 4)).toEqual(["1", "A.1", "Sense", "Blue"]);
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
    expect(rowOf(store.doc, "tc", "1")).toEqual(["1", "", "Black", "2.5", "GXL", "", "S1", "", "Ground", ""]);
    expect(store.doc.tables[2]!.rows.at(-1)).toEqual([
      "1",
      "",
      "Red",
      "1.5 mm²",
      "GXL",
      "",
      "B",
      "1",
      "Power",
      "",
    ]);
  });

  it.each([
    { occupied: true, assigned: true, moving: 1 },
    { occupied: true, assigned: false, moving: 1 },
    { occupied: true, assigned: true, moving: 0 },
    { occupied: false, assigned: true, moving: 1 },
    { occupied: false, assigned: false, moving: 1 },
    { occupied: false, assigned: true, moving: 0 },
  ] as const)(
    "preserves contact terminals when moving end $moving to a contact (occupied: $occupied, assigned: $assigned)",
    ({ occupied, assigned, moving }) => {
      const doc = harness();
      if (occupied) rowOf(doc, "tc", "1").splice(1, 5, "D10", "W99", "Red", "2.5", "TXL");
      const store = new Store();
      store.load(doc);
      if (occupied) {
        const source = store.doc.tables.find(({ id }) => id === "tc")!;
        const sourceColumns = tableColumns(source);
        const occupying = source.rows.find((row) => cell(row, sourceColumns.cavity) === "1")!;
        expect(cell(occupying, sourceColumns.dest)).toBe("D10");
        expect(cell(occupying, sourceColumns.func)).toBe("W99");
        expect(cell(occupying, sourceColumns.color)).toBe("Red");
        expect(cell(occupying, sourceColumns.section)).toBe("2.5");
        expect(cell(occupying, sourceColumns.type)).toBe("TXL");
      }
      const oldOwner = moving === 0 ? "A" : "B";
      const oldNode = oldOwner.toLowerCase();
      const old = store.doc.contacts!.find(({ owner, cavity }) => owner === oldOwner && cavity === "1")!;
      const target = store.doc.contacts!.find(({ owner, cavity }) => owner === "C" && cavity === "1")!;
      expect(
        store.edit((drawing) => {
          expect(
            setConnectorEndProtection(drawing, oldNode, {
              contacts: [{ contactId: old.id, terminalId: "1/02497-06" }],
            }),
          ).toBe(true);
          if (assigned)
            expect(
              setConnectorEndProtection(drawing, "c", {
                contacts: [{ contactId: target.id, terminalId: "1/20608" }],
              }),
            ).toBe(true);
        }),
      ).toBe(true);
      const before = store.snapshot();
      expect(connectorEndProtectionProblems(before)).toEqual([]);
      const wire = before.wires!.find(({ color }) => color === "Red")!;
      const others = before.wires!.filter(({ id }) => id !== wire.id);
      const targetTerminal = assigned ? componentTerminalName(before, "1/20608") : undefined;
      const originalTerminal = componentTerminalName(before, "1/02497-06");
      expect(
        store.edit((drawing) => {
          expect(moveWireEnd(drawing, ["A.1", "B.1"], moving, "C.1", undefined, wire.id)).toEqual({
            ok: true,
          });
        }),
      ).toBe(true);
      const check = () => {
        expect(connectorEndProtectionProblems(store.doc)).toEqual([]);
        expect(store.doc.nodes.find(({ id }) => id === oldNode)?.endProtection).toEqual(
          before.nodes.find(({ id }) => id === oldNode)?.endProtection,
        );
        expect(store.doc.nodes.find(({ id }) => id === "c")?.endProtection).toEqual(
          before.nodes.find(({ id }) => id === "c")?.endProtection,
        );
        const moved = store.doc.wires!.find(({ id }) => id === wire.id)!;
        expect(moved).toMatchObject({
          id: wire.id,
          color: wire.color,
          section: wire.section,
          type: wire.type,
          func: wire.func,
          [moving === 0 ? "from" : "to"]: target.id,
        });
        expect(moved[moving === 0 ? "fromTermination" : "toTermination"]).toBe(targetTerminal);
        expect(store.doc.wires!.filter(({ id }) => id !== wire.id)).toEqual(others);
        expect(rowOf(store.doc, "t" + oldNode, "1")[5]).toBe(originalTerminal);
        const destinationRows = store.doc.tables
          .find(({ id }) => id === "tc")!
          .rows.filter((row) => row[0] === "1");
        expect(destinationRows).toHaveLength(occupied ? 2 : 1);
        expect(destinationRows.map((row) => row[5])).toEqual(
          Array(occupied ? 2 : 1).fill(targetTerminal ?? ""),
        );
      };
      check();
      const after = store.snapshot();
      expect(store.undo()).toBe(true);
      expect(store.doc).toEqual(before);
      expect(store.redo()).toBe(true);
      expect(store.doc).toEqual(after);
      check();
    },
  );

  it("does not copy the terminal of a newly connected W-labelled wire to an unassigned shared contact", () => {
    const store = new Store();
    store.load({
      nodes: ["E29", "E1", "C2", "D"].map((name) => ({ id: name, name, kind: "connector" })),
      tables: [
        {
          id: "t29",
          node: "E29",
          kind: "table",
          head: [...HEAD, "Termination"],
          rows: [["W20", "", "", "", "", "", "D5"]],
        },
        {
          id: "t1",
          node: "E1",
          kind: "table",
          head: HEAD,
          rows: [
            ["W01", "D.1", "Power", "Red", "1.5", "GXL"],
            ["W02", "C2.1C", "Signal", "Green", "0.5", "TXL"],
          ],
        },
        {
          id: "t2",
          node: "C2",
          kind: "table",
          head: HEAD,
          rows: [
            ["1C", "E1.W02", "Signal", "Green", "0.5", "TXL"],
            ["1C", "D.2", "Ground", "Black", "0.75", "TXL"],
          ],
        },
        {
          id: "td",
          node: "D",
          kind: "table",
          head: HEAD,
          rows: [
            ["1", "E1.W01", "Power", "Red", "1.5", "GXL"],
            ["2", "C2.1C", "Ground", "Black", "0.75", "TXL"],
          ],
        },
      ],
      defaults: { color: "Blue", size: "1.5", type: "GXL" },
    });
    const originals = structuredClone(store.doc.wires!);
    let id: string | undefined;
    expect(
      store.edit((doc) => {
        const outcome = connectEnds(doc, "E1.W01", "E29.W20");
        expect(outcome.ok).toBe(true);
        if (outcome.ok) id = outcome.wireId;
      }),
    ).toBe(true);
    expect(id).toBeTruthy();
    const before = store.snapshot();
    const wire = before.wires!.find((candidate) => candidate.id === id)!;
    expect(wire.fromTermination).toBe("D5");
    expect(
      store.edit((doc) => {
        expect(moveWireEnd(doc, ["E29.W20", "E1.W01"], 0, "C2.1C", undefined, id)).toEqual({ ok: true });
      }),
    ).toBe(true);
    expect(store.doc.wires!.filter((candidate) => candidate.id !== id)).toEqual(originals);
    const target = store.doc.contacts!.find(({ owner, cavity }) => owner === "C2" && cavity === "1C")!;
    expect(store.doc.wires!.find((candidate) => candidate.id === id)).toEqual({
      ...wire,
      from: target.id,
      fromTermination: undefined,
      sources: [
        { tableId: "t1", row: 2 },
        { tableId: "t2", row: 2 },
      ],
    });
    expect(store.doc.nodes.find(({ name }) => name === "C2")?.endProtection).toBeUndefined();
    expect(rowOf(store.doc, "t29", "W20")[5]).toBe("D5");
    expect(store.doc.tables.find(({ id }) => id === "t2")!.rows.map((row) => row[5])).toEqual(["", "", ""]);
    expect(connectorEndProtectionProblems(store.doc)).toEqual([]);
    expect(store.undo()).toBe(true);
    expect(store.doc).toEqual(before);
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

  it("moves the far end to another cavity of the same connector", () => {
    const doc = harness();
    expect(moveWireEnd(doc, ["A.1", "B.1"], 1, "A.2")).toEqual({ ok: true });
    expect(rowOf(doc, "ta", "1")[1]).toBe("A.2");
    expect(rowOf(doc, "ta", "2")[1]).toBe("A.1");
  });

  it("refuses to bring the two ends onto the very same contact", () => {
    const doc = harness();
    expect(moveWireEnd(doc, ["A.1", "B.1"], 1, "A.1")).toEqual({ ok: false, reason: "same-connector" });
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

  it("clears every row of a shared contact on both sides without a wire ID", () => {
    const store = relay();
    store.edit((doc) => {
      expect(connectEnds(doc, "C1.30", "A.1").ok).toBe(true);
    });
    store.edit((doc) => {
      expect(connectEnds(doc, "C1.30", "A.1").ok).toBe(true);
    });
    const relayRows = () => relayTable(store).rows.filter((row) => row[0] === "30");
    const aRows = () => store.doc.tables.find(({ id }) => id === "ta")!.rows.filter((row) => row[0] === "1");
    expect(relayRows()).toHaveLength(2);
    expect(aRows()).toHaveLength(2);
    expect(
      store.edit((doc) => {
        expect(disconnectWire(doc, ["C1.30", "A.1"])).toBe(4);
      }),
    ).toBe(true);
    expect(relayRows()).toHaveLength(1);
    expect(relayRows()[0]![6]).toBe("");
    expect(aRows()).toHaveLength(1);
    expect(aRows()[0]![1]).toBe("");
    expect(store.doc.wires).toHaveLength(0);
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

describe("a jumper inside one connector", () => {
  const jumper = (): Store => {
    const store = relay();
    store.edit((doc) => {
      expect(connectEnds(doc, "C1.30", "C1.86")).toEqual({ ok: true });
    });
    return store;
  };

  it("connects two cavities of one relay with one wire and a clean check", () => {
    const store = jumper();
    const table = relayTable(store);
    const thirty = table.rows[pinIndex(table, "30")]!;
    const eightySix = table.rows[pinIndex(table, "86")]!;
    expect([cell(thirty, 6), cell(thirty, 7)]).toEqual(["C1", "86"]);
    expect([cell(eightySix, 6), cell(eightySix, 7)]).toEqual(["C1", "30"]);
    expect(store.doc.wires).toHaveLength(1);
    expect(store.doc.wires![0]!.sources).toHaveLength(2);
    expect(validateDoc(store.doc, t).filter(({ severity }) => severity === "error")).toEqual([]);
  });

  it("refuses the very same relay contact", () => {
    const store = relay();
    store.edit((doc) => {
      expect(connectEnds(doc, "C1.30", "C1.30")).toEqual({ ok: false, reason: "same-connector" });
    });
  });

  it("links the mirror when its insertion shifts the source row index", () => {
    const store = new Store();
    store.load(
      normalizeDoc({
        nodes: [{ id: "a", x: 0, y: 0, kind: "connector", name: "A" }],
        tables: [{ id: "ta", x: 0, y: 0, kind: "table", node: "a", head: HEAD, rows: [["5"]] }],
      }),
    );
    expect(
      store.edit((doc) => {
        expect(connectEnds(doc, "A.5", "A.3")).toEqual({ ok: true });
      }),
    ).toBe(true);
    const table = store.doc.tables.find(({ id }) => id === "ta")!;
    const cols = tableColumns(table);
    expect(resolveDest(rowOf(store.doc, "ta", "5"), cols)).toEqual({ connector: "A", cavity: "3" });
    expect(resolveDest(rowOf(store.doc, "ta", "3"), cols)).toEqual({ connector: "A", cavity: "5" });
    expect(store.doc.wires).toHaveLength(1);
    expect(store.doc.wires![0]!.sources).toHaveLength(2);
    expect(validateDoc(store.doc, t, true).filter(({ severity }) => severity === "error")).toEqual([]);
  });

  it("moves the far end of a common wire to another relay cavity", () => {
    const store = jumper();
    store.edit((doc) => {
      expect(moveWireEnd(doc, ["C1.30", "C1.86"], 1, "C1.85")).toEqual({ ok: true });
    });
    const table = relayTable(store);
    expect(table.rows[pinIndex(table, "86")]!.slice(6, 8)).toEqual(["", ""]);
    expect(table.rows[pinIndex(table, "85")]!.slice(6, 8)).toEqual(["C1", "30"]);
    expect(table.rows[pinIndex(table, "30")]!.slice(6, 8)).toEqual(["C1", "85"]);
    expect(store.doc.wires).toHaveLength(1);
    expect(validateDoc(store.doc, t).filter(({ severity }) => severity === "error")).toEqual([]);
  });

  it("merges two relay cavities through a new splice", () => {
    const store = relay();
    store.edit((doc) => {
      expect(connectViaSplice(doc, { kind: "new", from: "C1.30" }, "C1.86")).toMatchObject({ ok: true });
    });
    const table = relayTable(store);
    const thirty = cell(table.rows[pinIndex(table, "30")], 6);
    const eightySix = cell(table.rows[pinIndex(table, "86")], 6);
    expect(thirty).toBe(eightySix);
    expect(store.doc.nodes.some(({ style, name }) => style === "splice" && name === thirty)).toBe(true);
  });

  it("keeps two wires on one cavity allowed", () => {
    const store = jumper();
    store.edit((doc) => {
      expect(connectEnds(doc, "C1.30", "C1.85")).toMatchObject({ ok: true });
    });
    expect(store.doc.wires).toHaveLength(2);
    const table = relayTable(store);
    expect(table.rows.filter((row) => row[0] === "30")).toHaveLength(2);
    const model = buildSchematic(store.doc);
    expect(model.wires.map(({ id }) => id).sort()).toEqual(store.doc.wires!.map(({ id }) => id).sort());
    for (const wire of store.doc.wires!) expect(wire.sources).toHaveLength(2);
    expect(validateDoc(store.doc, t).filter(({ severity }) => severity === "error")).toEqual([]);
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

  it("shows localized headings when the tables were standardized on load", () => {
    const doc = unlike();
    doc.tables[0]!.head = HEAD.map((heading) => (heading === "Section" ? "Section (mm²)" : heading));
    const store = new Store();
    store.load(doc);
    expect(detailsConflict(store.doc, made, "C.1")?.differences.map(({ label }) => label)).toEqual([
      t("table.head.color"),
      `${t("table.head.section")} (mm²)`,
    ]);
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

describe("linkCavityTable", () => {
  it.each([false, true])(
    "refuses binding both wire ends to the same owner without changing the document (rebind: %s)",
    (linked) => {
      const store = new Store();
      store.load({
        nodes: [
          { id: "a", name: "A", kind: "connector" },
          ...(linked ? [{ id: "b", name: "B", kind: "connector" }] : []),
        ],
        tables: [
          {
            id: "tb",
            ...(linked ? { node: "b" } : {}),
            title: "B",
            kind: "table",
            head: HEAD,
            rows: [["1", "A", "supply", "Red", "1.5", "GXL"]],
          },
        ],
      });
      expect(store.doc.wires).toHaveLength(1);
      expect(store.doc.contacts?.map(({ owner, cavity }) => [owner, cavity])).toEqual([
        ["B", "1"],
        ["A", ""],
      ]);
      const before = store.snapshot();
      expect(
        store.edit((doc) => {
          expect(linkCavityTable(doc, "tb", "a")).toBe(false);
        }),
      ).toBe(false);
      expect(store.doc).toEqual(before);
    },
  );

  it("links an orphan table under a new owner and keeps all contact and wire IDs, including legacy termination", () => {
    const doc = harness();
    const table = doc.tables.find(({ id }) => id === "tb")!;
    table.title = "B terminals";
    delete table.node;
    table.head!.push("Termination");
    table.rows[0]!.push("Legacy blade");
    doc.nodes = doc.nodes.filter(({ id }) => id !== "b");
    doc.segments = doc.segments.filter(({ id }) => id !== "s2");
    doc.nodes.push({ id: "d", name: "D", kind: "connector", style: "plug", x: 200, y: 0, refs: "" });
    const store = new Store();
    store.load(doc);
    const before = store.snapshot();
    const original = before.contacts!.find(({ owner, cavity }) => owner === "B" && cavity === "1")!;
    expect(
      store.edit((drawing) => {
        expect(linkCavityTable(drawing, "tb", "d")).toBe(true);
      }),
    ).toBe(true);
    const check = () => {
      expect(store.doc.tables.find(({ id }) => id === "tb")).toMatchObject({
        node: "d",
        title: "D terminals",
      });
      expect(rowOf(store.doc, "ta", "1").slice(6, 8)).toEqual(["D", "1"]);
      expect(store.doc.contacts!.find(({ id }) => id === original.id)).toMatchObject({
        nodeId: "d",
        tableId: "tb",
        owner: "D",
        cavity: "1",
      });
      expect(store.doc.contacts?.map(({ id }) => id).sort()).toEqual(
        before.contacts?.map(({ id }) => id).sort(),
      );
      expect(store.doc.wires?.map(({ id, from, to }) => ({ id, from, to }))).toEqual(
        before.wires?.map(({ id, from, to }) => ({ id, from, to })),
      );
      const terminal = store.doc.nodes
        .find(({ id }) => id === "d")
        ?.endProtection?.contacts.find(({ contactId }) => contactId === original.id);
      expect(terminal?.terminalId).toBeTruthy();
      expect(rowOf(store.doc, "tb", "1")[5]).toBe("Legacy blade");
    };
    check();
    expect(store.undo()).toBe(true);
    expect(store.doc).toEqual(before);
    expect(store.redo()).toBe(true);
    check();
    store.load(JSON.parse(serializeDoc(store.doc)));
    check();
  });

  it("rebinds an attached table to a free connector and moves the contacts' protection with it", () => {
    const doc = harness();
    doc.nodes.push({ id: "d", name: "D", kind: "connector", style: "plug", x: 300, y: 0, refs: "" });
    const store = new Store();
    store.load(doc);
    const contactId = store.doc.contacts!.find(({ owner, cavity }) => owner === "B" && cavity === "1")!.id;
    const wireId = store.doc.wires![0]!.id;
    store.edit((drawing) => {
      drawing.nodes.find(({ id }) => id === "b")!.endProtection = {
        bootId: "5903-3724242-01",
        contacts: [
          {
            contactId,
            terminalId: "G155",
            heatShrink: { mode: "wires", productId: "heat-shrink-adhesive", wireIds: [wireId] },
          },
        ],
      };
    });
    const before = store.snapshot();
    expect(linkCavityTable(store.doc, "tb", "c")).toBe(false); // C already owns its table.
    expect(store.doc).toEqual(before);
    expect(
      store.edit((drawing) => {
        expect(linkCavityTable(drawing, "tb", "d")).toBe(true);
      }),
    ).toBe(true);
    const check = () => {
      expect(store.doc.nodes.find(({ id }) => id === "b")?.endProtection).toEqual({
        bootId: "5903-3724242-01",
        contacts: [],
      });
      expect(store.doc.nodes.find(({ id }) => id === "d")?.endProtection?.contacts).toEqual(
        before.nodes.find(({ id }) => id === "b")?.endProtection?.contacts,
      );
      expect(store.doc.contacts!.find(({ id }) => id === contactId)).toMatchObject({
        owner: "D",
        nodeId: "d",
      });
      expect(store.doc.wires?.map(({ id }) => id)).toEqual([wireId]);
      expect(store.doc.tables.find(({ id }) => id === "tb")?.node).toBe("d");
      expect(rowOf(store.doc, "ta", "1").slice(6, 8)).toEqual(["D", "1"]);
    };
    check();
    expect(store.undo()).toBe(true);
    expect(store.doc).toEqual(before);
    expect(store.redo()).toBe(true);
    check();
    store.load(JSON.parse(serializeDoc(store.doc)));
    check();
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

  it("deletes parallel and model-only physical wires, their contacts and the node in one edit", () => {
    const store = new Store();
    store.load(parallel());
    store.edit((doc) => {
      const contact = (owner: string, cavity: string) =>
        doc.contacts!.find((candidate) => candidate.owner === owner && candidate.cavity === cavity)!.id;
      doc.wires!.push(
        {
          id: "model-only",
          from: contact("B", "2"),
          to: contact("C", "1"),
          label: "W",
          color: "Blue",
          section: "1",
          func: "",
        },
        {
          id: "survivor",
          from: contact("A", "2"),
          to: contact("C", "2"),
          label: "X",
          color: "Red",
          section: "2",
          func: "",
        },
      );
    });
    const before = store.snapshot();
    expect(connectionCount(store.doc, "B", "b")).toBe(3);
    expect(
      store.edit((doc) => {
        expect(deleteConnector(doc, "B", "b")).toBe(3);
      }),
    ).toBe(true);
    const check = () => {
      expect(store.doc.wires?.map(({ id }) => id)).toEqual(["survivor"]);
      expect(store.doc.contacts?.some(({ owner }) => owner === "B")).toBe(false);
      expect(store.doc.tables.some(({ id }) => id === "tb")).toBe(false);
      expect(store.doc.nodes.some(({ id }) => id === "b")).toBe(false);
      expect(store.doc.segments.some(({ id }) => id === "s2")).toBe(false);
      expect(rowOf(store.doc, "ta", "1")).toEqual(["1", "", "Red", "1.5", "GXL", "", "", "", "Power", ""]);
      expect(buildSchematic(store.doc).wires.map(({ id }) => id)).toEqual(["survivor"]);
      expect(buildSchematic(store.doc).byName.has("B")).toBe(false);
    };
    check();
    expect(store.undo()).toBe(true);
    expect(store.doc).toEqual(before);
    expect(store.redo()).toBe(true);
    check();
    store.load(JSON.parse(serializeDoc(store.doc)));
    check();
  });

  it("clears annotated destinations as well as numbered contacts", () => {
    const doc = harness();
    doc.tables[0]!.rows[1]![1] = "S1 (via fuse)";
    expect(deleteConnector(doc, "S1", "s")).toBe(1);
    expect(rowOf(doc, "ta", "2")[1]).toBe("");
  });

  it("leaves free independent wire ends and their route behind when removing the physical connector", () => {
    const doc = harness();
    connectEnds(doc, "A.2", "B.2");
    doc.nodes.find(({ id }) => id === "b")!.mate = "c";
    doc.nodes.find(({ id }) => id === "c")!.mate = "b";
    const store = new Store();
    store.load(doc);
    const before = store.snapshot();
    const wireIds = before.wires?.map(({ id }) => id);
    expect(
      store.edit((drawing) => {
        expect(detachConnector(drawing, "B", "b")).toBe(true);
      }),
    ).toBe(true);
    const check = () => {
      expect(store.doc.nodes.find(({ id }) => id === "b")).toMatchObject({
        style: "none",
        name: "B",
        x: 200,
        y: 0,
      });
      expect(store.doc.nodes.find(({ id }) => id === "b")?.mate).toBeUndefined();
      expect(store.doc.nodes.find(({ id }) => id === "c")?.mate).toBeUndefined();
      expect(store.doc.segments).toEqual(before.segments);
      expect(store.doc.contacts).toEqual(before.contacts);
      expect(store.doc.wires?.map(({ id }) => id)).toEqual(wireIds);
      expect(new Set(store.doc.wires?.map(({ to }) => to)).size).toBe(2);
      expect(routeWires(store.doc).map(({ path }) => path)).toEqual([
        ["s1", "s2"],
        ["s1", "s2"],
      ]);
      expect(store.doc.tables.find(({ id }) => id === "tb")?.rows).toEqual(
        before.tables.find(({ id }) => id === "tb")?.rows,
      );
    };
    check();
    expect(store.undo()).toBe(true);
    expect(store.doc).toEqual(before);
    expect(store.redo()).toBe(true);
    check();
    store.load(JSON.parse(serializeDoc(store.doc)));
    check();
  });

  it("keeps protection specifically assigned to the surviving wires when a connector is removed", () => {
    const store = new Store();
    store.load(harness());
    const contactId = store.doc.contacts!.find(({ owner, cavity }) => owner === "B" && cavity === "1")!.id;
    const wireId = store.doc.wires![0]!.id;
    store.edit((doc) => {
      doc.nodes.find(({ id }) => id === "b")!.endProtection = {
        contacts: [
          {
            contactId,
            terminalId: "G155",
            insulatorId: "G155-insulator",
            heatShrink: { mode: "wires", productId: "heat-shrink-adhesive", wireIds: [wireId] },
          },
        ],
      };
    });
    expect(
      store.edit((doc) => {
        expect(detachConnector(doc, "B", "b")).toBe(true);
      }),
    ).toBe(true);
    expect(store.doc.nodes.find(({ id }) => id === "b")?.endProtection).toEqual({
      contacts: [
        { contactId, heatShrink: { mode: "wires", productId: "heat-shrink-adhesive", wireIds: [wireId] } },
      ],
    });
    expect(store.doc.wires?.map(({ id }) => id)).toEqual([wireId]);
    expect(store.doc.contacts?.some(({ id }) => id === contactId)).toBe(true);
    store.load(JSON.parse(serializeDoc(store.doc)));
    expect(store.doc.nodes.find(({ id }) => id === "b")?.endProtection?.contacts[0]?.heatShrink).toEqual({
      mode: "wires",
      productId: "heat-shrink-adhesive",
      wireIds: [wireId],
    });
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

describe("pure wire checks", () => {
  const connectCases: Array<{
    name: string;
    from: string;
    to: string;
    seed?: (doc: HarnessDoc) => void;
  }> = [
    { name: "two free cavities", from: "A.2", to: "C.1" },
    { name: "a cavity to a splice", from: "A.2", to: "S1" },
    { name: "a splice to a cavity", from: "S1", to: "A.2" },
    {
      name: "a parallel wire at an occupied destination",
      from: "A.2",
      to: "B.1",
      seed: (doc) => {
        rowOf(doc, "ta", "3")[1] = "B.1";
      },
    },
    { name: "same connector", from: "A.2", to: "A.3" },
    { name: "invalid end", from: "not a name", to: "A.2" },
    { name: "no table on either end", from: "S1", to: "S2" },
    { name: "connectors without tables", from: "D.1", to: "E.1" },
  ];

  for (const { name, from, to, seed } of connectCases) {
    it(`canConnectEnds matches connectEnds: ${name}`, () => {
      for (const prefer of [undefined, "start", "target"] as const) {
        const doc = harness();
        seed?.(doc);
        const before = structuredClone(doc);
        const predicted = canConnectEnds(doc, from, to, prefer);
        expect(doc).toEqual(before);
        const actual = connectEnds(structuredClone(doc), from, to, prefer);
        expect(predicted).toEqual(actual.ok ? { ok: true } : actual);
      }
    });
  }

  const moveCases: Array<{
    name: string;
    ends: readonly [string, string];
    moving: 0 | 1;
    to: string;
    seed?: (doc: HarnessDoc) => void;
  }> = [
    { name: "to a free cavity", ends: ["A.1", "B.1"], moving: 1, to: "C.1" },
    {
      name: "onto an occupied contact",
      ends: ["A.1", "B.1"],
      moving: 1,
      to: "C.2",
      seed: (doc) => {
        rowOf(doc, "ta", "3")[1] = "C.2";
      },
    },
    { name: "to a splice", ends: ["A.1", "B.1"], moving: 1, to: "S1" },
    { name: "from a splice end", ends: ["A.2", "S1"], moving: 1, to: "C.2" },
    { name: "unchanged", ends: ["A.1", "B.1"], moving: 1, to: "B.1" },
    { name: "same connector", ends: ["A.1", "B.1"], moving: 1, to: "A.2" },
    { name: "invalid target", ends: ["A.1", "B.1"], moving: 1, to: "not a name" },
    { name: "invalid old end", ends: ["A.1", "not a name"], moving: 1, to: "C.1" },
    { name: "no table", ends: ["S1", "S2"], moving: 0, to: "S3" },
    { name: "splice kept to a cavity", ends: ["S1", "A.1"], moving: 0, to: "C.1" },
  ];

  for (const { name, ends, moving, to, seed } of moveCases) {
    it(`canMoveWireEnd matches moveWireEnd: ${name}`, () => {
      for (const prefer of [undefined, "start", "target"] as const) {
        const doc = harness();
        seed?.(doc);
        const before = structuredClone(doc);
        const predicted = canMoveWireEnd(doc, ends, moving, to, prefer);
        expect(doc).toEqual(before);
        const actual = moveWireEnd(structuredClone(doc), ends, moving, to, prefer);
        expect(predicted).toEqual(actual.ok ? { ok: true } : actual);
      }
    });
  }

  const modelOnlyDoc = (): HarnessDoc => {
    const store = new Store();
    const doc = harness();
    syncWiringFromTables(doc);
    delete doc.wires![0]!.sources;
    rowOf(doc, "ta", "1")[1] = "";
    rowOf(doc, "tb", "1")[1] = "";
    store.load(doc);
    return store.doc;
  };

  it("matches wiring moves with a wire ID", () => {
    for (const prefer of [undefined, "start", "target"] as const) {
      const store = new Store();
      store.load(harness());
      const wireId = store.doc.wires![0]!.id;
      const doc = structuredClone(store.doc);
      const before = structuredClone(doc);
      const predicted = canMoveWireEnd(doc, ["A.1", "B.1"], 1, "C.1", prefer, wireId);
      expect(doc).toEqual(before);
      const actual = moveWireEnd(structuredClone(doc), ["A.1", "B.1"], 1, "C.1", prefer, wireId);
      expect(predicted).toEqual(actual.ok ? { ok: true } : actual);
    }
  });

  it("refuses a wire ID that is not in the drawing without changing it", () => {
    const store = new Store();
    store.load(harness());
    const doc = store.doc;
    const before = structuredClone(doc);
    expect(canMoveWireEnd(doc, ["A.1", "B.1"], 1, "C.1", undefined, "missing")).toEqual({
      ok: false,
      reason: "no-end",
    });
    expect(doc).toEqual(before);
    expect(moveWireEnd(structuredClone(doc), ["A.1", "B.1"], 1, "C.1", undefined, "missing")).toEqual({
      ok: false,
      reason: "no-end",
    });
  });

  it("matches model-only wire moves and keeps the source document untouched", () => {
    for (const [to, expected] of [
      ["C.1", { ok: true }],
      ["C.99", { ok: false, reason: "no-end" }],
    ] as const) {
      const doc = modelOnlyDoc();
      const wire = doc.wires![0]!;
      const before = structuredClone(doc);
      const predicted = canMoveWireEnd(doc, ["A.1", "B.1"], 1, to, undefined, wire.id);
      expect(predicted).toEqual(expected);
      expect(doc).toEqual(before);
      const actual = moveWireEnd(structuredClone(doc), ["A.1", "B.1"], 1, to, undefined, wire.id);
      expect(predicted).toEqual(actual.ok ? { ok: true } : actual);
    }
  });
});
