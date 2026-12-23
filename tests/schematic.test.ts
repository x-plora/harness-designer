import { describe, expect, it } from "vitest";
import { emptyDoc, findTable, normalizeDoc } from "@/core/doc";
import { connectorEndRowBindings } from "@/core/termination-table";
import { connectorTypeChoices, placeTypedConnector } from "@/core/connector-types";
import {
  boardHighlight,
  buildSchematic,
  CONNECTOR_PROJECTIONS_HEIGHT,
  CONNECTOR_PROJECTIONS_WIDTH,
  connectorProjectionsSize,
  HEAD_H,
  PIN_H,
  portOffset,
  schematicHighlight,
  targetAt,
  targetLabel,
} from "@/core/schematic";
import { connectEnds, moveWireEnd } from "@/core/rewire";
import { Store } from "@/core/store";
import type { HarnessDoc, Point } from "@/core/types";
import { schematicDropTarget, schematicEndAt } from "@/render/schematic";
import { t } from "@/i18n";
import { sharedTerminationHarness } from "./fixtures/production-harness";

const HEAD = ["Cavità", "Verso", "Funzione", "Colore", "Sezione"];

/**
 * The same T-shaped harness the routing tests use: two connectors either side
 * of a junction and a third hanging under it.
 *
 *   A ---400--- J ---600--- B
 *               |
 *              200
 *               |
 *               C
 */
function tHarness(rows: Record<string, string[][]> = {}, extra: Partial<HarnessDoc> = {}): HarnessDoc {
  return normalizeDoc({
    nodes: [
      { id: "a", x: 0, y: 0, kind: "connector", name: "A" },
      { id: "j", x: 100, y: 0, kind: "junction", name: "" },
      { id: "b", x: 200, y: 0, kind: "connector", name: "B" },
      { id: "c", x: 100, y: 100, kind: "connector", name: "C" },
    ],
    segments: [
      { id: "s1", a: "a", b: "j", len: "400 mm" },
      { id: "s2", a: "j", b: "b", len: "600 mm" },
      { id: "s3", a: "j", b: "c", len: "200 mm" },
    ],
    tables: Object.entries(rows).map(([node, r]) => ({
      id: "t" + node,
      x: 0,
      y: 0,
      kind: "table",
      node,
      head: HEAD,
      rows: r,
    })),
    ...extra,
  });
}

const wired = (): HarnessDoc =>
  tHarness({
    a: [
      ["1", "B.1", "Positivo", "rosso", "1.5 mm²"],
      ["2", "C.1", "Massa", "nero", "1.5 mm²"],
    ],
    b: [["1", "A.1", "Positivo", "rosso", "1.5 mm²"]],
    c: [["1", "A.2", "Massa", "nero", "1.5 mm²"]],
  });

const overlaps = (a: { x: number; y: number; w: number; h: number }, b: typeof a): boolean =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

describe("boxes", () => {
  it("gives every connector a box and leaves the junctions out", () => {
    const model = buildSchematic(wired());
    expect(model.boxes.map((b) => b.id).sort()).toEqual(["A", "B", "C"]);
    expect(model.byName.get("A")?.nodeId).toBe("a");
    expect(model.byName.get("A")?.tableId).toBe("ta");
  });

  it("reads the cavities from the table in natural designation order", () => {
    const model = buildSchematic(wired());
    expect(model.byName.get("A")?.pins.map((p) => p.cavity)).toEqual(["1", "2"]);
    expect(model.byName.get("A")?.pins[0]?.label).toBe("Positivo");
    expect(model.byName.get("A")?.pins[1]?.color).toBe("nero");
  });

  it("falls back to the destination when nothing says what the wire does", () => {
    const doc = tHarness({ a: [["1", "B.1", "", "rosso", ""]], b: [["1", "A.1", "", "rosso", ""]] });
    expect(buildSchematic(doc).byName.get("A")?.pins[0]?.label).toBe("B.1");
  });

  it("still gives a box to a connector with no cavity table", () => {
    const model = buildSchematic(tHarness());
    const box = model.byName.get("B");
    expect(box?.pins).toEqual([]);
    expect(box?.unknown).toBeUndefined();
  });

  it("inserts contacts without source rows in the natural display order", () => {
    const doc = tHarness({ a: [["10"], ["1"], ["3"]] });
    doc.contacts = ["10", "1", "3", "2"].map((cavity) => ({
      id: `a.${cavity}`,
      owner: "A",
      cavity,
      nodeId: "a",
      tableId: "ta",
    }));
    const before = JSON.stringify(doc);
    expect(
      buildSchematic(doc)
        .byName.get("A")
        ?.pins.map(({ cavity, row }) => [cavity, row]),
    ).toEqual([
      ["1", 1],
      ["2", -1],
      ["3", 2],
      ["10", 0],
    ]);
    expect(JSON.stringify(doc)).toBe(before);
  });

  it("gives a landing to a destination the drawing does not have, and marks it", () => {
    const doc = tHarness({ a: [["1", "Z.4", "Ignoto", "rosso", ""]] });
    const model = buildSchematic(doc);
    expect(model.byName.get("Z")?.unknown).toBe(true);
    expect(model.wires).toHaveLength(1);
  });

  it("never lays two boxes on top of each other", () => {
    const model = buildSchematic(wired());
    for (const a of model.boxes) {
      for (const b of model.boxes) {
        if (a === b) continue;
        expect(overlaps(a, b)).toBe(false);
      }
    }
  });

  it("adds the connector projections above the real ports and includes them in the layout", () => {
    const doc = wired();
    const plain = buildSchematic(doc).byName.get("A")!;
    const view = {
      outlines: [
        [
          { x: 10, y: 20 },
          { x: 90, y: 20 },
          { x: 90, y: 80 },
          { x: 10, y: 80 },
        ],
      ],
      contacts: [
        { label: "1", x: 35, y: 50 },
        { label: "2", x: 65, y: 50 },
      ],
    };
    doc.connectorTypes = [
      {
        id: "two-pin",
        name: "Sample housing",
        manufacturer: "Sample",
        series: "Series",
        partNumber: "123",
        pins: ["1", "2"],
        wireSide: view,
        latchSide: view,
      },
    ];
    doc.tables[0]!.connectorTypeId = "two-pin";

    const schematic = buildSchematic(normalizeDoc(doc));
    const typed = schematic.byName.get("A")!;
    const generic = schematic.byName.get("B")!;
    expect(typed.connectorType?.id).toBe("two-pin");
    expect(generic.connectorType).toBeUndefined();
    expect(typed.pins).toEqual(plain.pins);
    expect(typed.h).toBe(plain.h + CONNECTOR_PROJECTIONS_HEIGHT);
    expect(typed.w).toBeGreaterThanOrEqual(CONNECTOR_PROJECTIONS_WIDTH);
    expect(overlaps(typed, generic)).toBe(false);
    expect(schematic.bbox.y + schematic.bbox.h).toBeGreaterThan(typed.y + typed.h);

    const y = typed.y + portOffset(typed, 0);
    const x = typed.x + typed.w / 2;
    expect(portOffset(typed, 0)).toBe(portOffset(plain, 0) + CONNECTOR_PROJECTIONS_HEIGHT);
    expect(targetAt(schematic, { x, y: typed.y + HEAD_H + 30 })).toBeNull();
    expect(targetAt(schematic, { x, y })).toEqual({ box: typed, pin: 0 });
    expect(schematic.wires.find((wire) => wire.fromLabel === "A.1")?.points[0]?.y).toBe(y);
  });
  it("reserves all three Aptiv projections without moving the ports into the artwork", () => {
    const type = connectorTypeChoices(tHarness()).find((choice) => choice.id === "aptiv-33504115-black")!;
    const doc = tHarness({
      a: type.pins.map((pin) => [pin, pin === "1A" ? "B.1" : ""]),
      b: [["1", "A.1A"]],
    });
    const plain = buildSchematic(doc).byName.get("A")!;
    doc.connectorTypes = [type];
    doc.tables[0]!.connectorTypeId = type.id;
    const schematic = buildSchematic(normalizeDoc(doc));
    const typed = schematic.byName.get("A")!;
    const { w, h } = connectorProjectionsSize(type);
    expect(w).toBe(382);
    expect(h).toBe(CONNECTOR_PROJECTIONS_HEIGHT);
    expect(typed.w).toBeGreaterThanOrEqual(w);
    expect(typed.h).toBe(plain.h + h);
    expect(typed.pins.map((pin) => pin.cavity)).toEqual(
      Array.from({ length: 8 }, (_, index) =>
        ["A", "B", "C"].map((suffix) => `${index + 1}${suffix}`),
      ).flat(),
    );
    expect(overlaps(typed, schematic.byName.get("B")!)).toBe(false);
    const x = typed.x + typed.w / 2;
    expect(targetAt(schematic, { x, y: typed.y + HEAD_H + h - 1 })).toBeNull();
    for (let pin = 0; pin < typed.pins.length; pin++) {
      const y = typed.y + portOffset(typed, pin);
      expect(portOffset(typed, pin)).toBe(portOffset(plain, pin) + h);
      expect(targetAt(schematic, { x, y })).toEqual({ box: typed, pin });
    }
    expect(schematic.wires.find((wire) => wire.fromLabel === "A.1A")?.points[0]?.y).toBe(
      typed.y + portOffset(typed, 0),
    );
  });
});

describe("the header", () => {
  it("says what the cavity table on the sheet says, in full", () => {
    const doc = wired();
    doc.tables[0]!.title = "A - Centralina motore (12 vie)";
    const box = buildSchematic(doc).byName.get("A");
    expect(box?.title).toBe("A - Centralina motore (12 vie)");
  });

  it("makes the box wide enough for that title", () => {
    const plain = buildSchematic(wired()).byName.get("A")!;
    const doc = wired();
    doc.tables[0]!.title = "A - Centralina motore, vano batteria, 12 vie sigillate";
    const titled = buildSchematic(doc).byName.get("A")!;
    expect(titled.w).toBeGreaterThan(plain.w);
    expect(titled.w).toBeGreaterThan(titled.title.length * 6);
  });

  it("falls back to the connector name when the table has no title", () => {
    const doc = wired();
    delete doc.tables[0]!.title;
    expect(buildSchematic(doc).byName.get("A")?.title).toBe("A");
  });
});

/**
 * A connector everything hangs off, with four connectors on it in cavity order
 * and deliberately scattered about the sheet.
 */
function hubHarness(): HarnessDoc {
  const spokes = ["A", "B", "C", "D"];
  return normalizeDoc({
    nodes: [
      { id: "h", x: 0, y: 0, kind: "connector", name: "H" },
      // the sheet order is the reverse of the cavity order on purpose: the
      // schematic must follow the wiring, not the shape of the harness
      ...spokes.map((name, i) => ({
        id: name.toLowerCase(),
        x: 300,
        y: 400 - i * 100,
        kind: "connector",
        name,
      })),
    ],
    segments: spokes.map((name) => ({
      id: "s" + name,
      a: "h",
      b: name.toLowerCase(),
      len: "100 mm",
    })),
    tables: [
      {
        id: "th",
        node: "h",
        x: 0,
        y: 0,
        kind: "table",
        head: HEAD,
        rows: spokes.map((name, i) => [String(i + 1), `${name}.1`, "Filo " + name, "rosso", ""]),
      },
      ...spokes.map((name) => ({
        id: "t" + name,
        node: name.toLowerCase(),
        x: 0,
        y: 0,
        kind: "table",
        head: HEAD,
        rows: [["1", `H.${spokes.indexOf(name) + 1}`, "Filo " + name, "rosso", ""]],
      })),
    ],
  });
}

describe("arrangement", () => {
  it("puts the connector everything hangs off in the first column", () => {
    const model = buildSchematic(hubHarness());
    const hub = model.byName.get("H")!;
    for (const name of ["A", "B", "C", "D"]) {
      expect(model.byName.get(name)!.x).toBeGreaterThan(hub.x + hub.w);
    }
  });

  it("orders a column by where its wires arrive from, not by the sheet", () => {
    const model = buildSchematic(hubHarness());
    const order = ["A", "B", "C", "D"].map((name) => model.byName.get(name)!.y);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("leaves the fan of a hub without a single crossing", () => {
    // no pair of wires swaps order between the two ends: that is what a
    // crossing is, and a fan drawn in cavity order has none. The wires cannot
    // all be straight (the cavities of one connector are closer together than
    // whole boxes can be), but they can all stay in their lane.
    const wires = buildSchematic(hubHarness()).wires;
    expect(wires.length).toBe(4);
    for (const a of wires) {
      for (const b of wires) {
        if (a === b) continue;
        const startA = a.points[0]!.y;
        const startB = b.points[0]!.y;
        const endA = a.points[a.points.length - 1]!.y;
        const endB = b.points[b.points.length - 1]!.y;
        if (startA === startB) continue;
        expect(Math.sign(startA - startB)).toBe(Math.sign(endA - endB));
      }
    }
  });

  it("leaves alone the boxes somebody has placed", () => {
    const doc = hubHarness();
    doc.schematic = { C: { x: -400, y: -400 } };
    const box = buildSchematic(doc).byName.get("C")!;
    expect({ x: box.x, y: box.y }).toEqual({ x: -400, y: -400 });
  });

  it("moves only the box that was moved, and nothing else with it", () => {
    const before = buildSchematic(hubHarness());
    const doc = hubHarness();
    // the connector everything hangs off: taking it out of the arrangement
    // would decide every column and every order differently
    doc.schematic = { H: { x: 900, y: -300 } };
    const after = buildSchematic(doc);
    for (const box of before.boxes) {
      if (box.id === "H") continue;
      const now = after.byName.get(box.id)!;
      expect({ id: box.id, x: now.x, y: now.y }).toEqual({ id: box.id, x: box.x, y: box.y });
    }
  });
});

describe("wires", () => {
  it("binds canonical-only wires by their destinations at shared housing pins", () => {
    const store = new Store();
    store.load(sharedTerminationHarness());
    const doc = store.doc;
    const table = findTable(doc, "C2-table")!;
    const rows = connectorEndRowBindings(doc, table);
    expect([...rows.values()].map(({ wireId, side }) => [wireId, side])).toEqual([
      ["W01", "to"],
      ["W21", "to"],
      ["W27", "to"],
      ["W28", "to"],
    ]);
    const model = buildSchematic(doc);
    const c2 = model.byName.get("C2")!;
    expect(c2.pins.map(({ row, wireId }) => [row, wireId])).toEqual([
      [0, "W01"],
      [2, "W27"],
      [1, "W21"],
      [3, "W28"],
    ]);
    expect(model.wires.filter(({ to }) => to.box === "C2").map(({ id, to }) => [id, to.pin])).toEqual([
      ["W01", 0],
      ["W21", 2],
      ["W27", 1],
      ["W28", 3],
    ]);
  });

  it("uses explicit source rows first and leaves identical canonical declarations ambiguous", () => {
    const store = new Store();
    store.load(sharedTerminationHarness());
    const doc = structuredClone(store.doc);
    const table = findTable(doc, "C2-table")!;
    const first = doc.wires!.find(({ id }) => id === "W01")!;
    const second = doc.wires!.find(({ id }) => id === "W27")!;
    second.from = first.from;
    table.rows[2] = [...table.rows[0]!];
    const binding = (row: number) => connectorEndRowBindings(doc, table).get(row)?.wireId;
    expect(binding(0)).toBeUndefined();
    expect(binding(2)).toBeUndefined();
    first.sources = [{ tableId: table.id, row: 0 }];
    expect(binding(0)).toBe("W01");
    expect(binding(2)).toBe("W27");
    second.sources = [{ tableId: table.id, row: 0 }];
    expect(binding(0)).toBeUndefined();
    expect(binding(2)).toBeUndefined();
  });
  it("draws one line per wire, mirrored rows collapsed", () => {
    const model = buildSchematic(wired());
    expect(model.wires).toHaveLength(2);
  });

  it("lands on the cavity it names, at both ends", () => {
    const model = buildSchematic(wired());
    const wire = model.wires.find((w) => w.fromLabel === "A.1");
    expect(wire?.from).toEqual({ box: "A", pin: 0 });
    expect(wire?.to).toEqual({ box: "B", pin: 0 });
  });

  it("draws parallel physical wires on separate rows with one shared contact", () => {
    const doc = tHarness({
      a: [
        ["2", "", "Reserve", "", ""],
        ["1", "B.1", "Feed", "rosso", ""],
        ["1", "B.1", "Feed", "blu", ""],
      ],
      b: [
        ["1", "A.1", "Feed", "rosso", ""],
        ["1", "A.1", "Feed", "blu", ""],
      ],
    });
    doc.schematic = { A: { x: 45, y: 80 } };
    doc.contacts = [
      { id: "a1", owner: "A", cavity: "1", nodeId: "a", tableId: "ta" },
      { id: "a2", owner: "A", cavity: "2", nodeId: "a", tableId: "ta" },
      { id: "b1", owner: "B", cavity: "1", nodeId: "b", tableId: "tb" },
    ];
    doc.wires = [
      { id: "w1", from: "a1", to: "b1", label: "Feed", color: "rosso", section: "", func: "Feed" },
      { id: "w2", from: "a1", to: "b1", label: "Feed", color: "blu", section: "", func: "Feed" },
    ];

    const model = buildSchematic(doc);
    expect(model.byName.get("A")).toMatchObject({
      x: 45,
      y: 80,
      pins: [
        { contactId: "a1", row: 1, cavitySpan: 2, terminationSpan: 2, wireId: "w1" },
        { contactId: "a1", row: 2, cavitySpan: 0, terminationSpan: 0, wireId: "w2" },
        { contactId: "a2", row: 0 },
      ],
    });
    expect(model.byName.get("B")?.pins.map((pin) => pin.contactId)).toEqual(["b1", "b1"]);
    expect(model.wires.map((wire) => [wire.id, wire.from.pin, wire.to.pin])).toEqual([
      ["w1", 0, 0],
      ["w2", 1, 1],
    ]);
    expect(model.wires[0]?.points[0]).not.toEqual(model.wires[1]?.points[0]);
    expect(Math.abs(model.wires[0]!.points[0]!.y - model.wires[1]!.points[0]!.y)).toBe(PIN_H);
    expect([...boardHighlight(model, "w2").segments]).toEqual(["s1", "s2"]);
  });

  it.each([3, 5])("selects and moves each end at adjacent cavities with %i wires apiece", (count) => {
    const source = new Store();
    source.load(
      tHarness(
        {
          a: [["1"], ["2"]],
          b: [["1"], ["2"]],
          c: [["1"]],
        },
        { schematic: { A: { x: 0, y: 0 }, B: { x: 400, y: 0 }, C: { x: 800, y: 0 } } },
      ),
    );
    for (const pin of [1, 2]) {
      for (let index = 0; index < count; index++) {
        expect(
          source.edit((edited) => {
            expect(connectEnds(edited, `A.${pin}`, `B.${pin}`)).toMatchObject({ ok: true });
          }),
        ).toBe(true);
      }
    }
    const doc = source.doc;
    const model = buildSchematic(doc);
    const a = model.byName.get("A")!;
    const ends = model.wires
      .map((wire) => {
        const moving = wire.from.box === "A" ? 0 : 1;
        const pin = (moving === 0 ? wire.from : wire.to).pin;
        const point = wire.points[moving === 0 ? 0 : wire.points.length - 1]!;
        return { wire, moving, pin, point };
      })
      .sort((left, right) => left.point.y - right.point.y);
    expect(ends).toHaveLength(2 * count);
    expect(new Set(ends.map(({ point }) => point.y)).size).toBe(2 * count);
    for (const { wire, moving, pin, point } of ends) {
      expect(point.x).toBe(a.x + a.w);
      expect(Math.abs(point.y - a.y - portOffset(a, pin))).toBeLessThan(PIN_H / 2);
      expect(schematicEndAt(model, point)).toEqual({ wire, moving });
      expect(schematicDropTarget(model, point)).toEqual({ box: a, pin });
    }

    // The last wire on one cavity and the first on the next have separate
    // rows. Both must still select their own physical wire.
    const upper = ends[count - 1]!;
    const lower = ends[count]!;
    expect([upper.pin, lower.pin]).toEqual([count - 1, count]);
    const gap = lower.point.y - upper.point.y;
    expect(gap).toBe(PIN_H);
    for (const [expected, fraction] of [
      [upper, 0.25],
      [lower, 0.75],
    ] as const) {
      const pointer = { x: upper.point.x, y: upper.point.y + gap * fraction };
      const picked = schematicEndAt(model, pointer)!;
      expect(picked).toEqual({ wire: expected.wire, moving: expected.moving });
      expect(schematicDropTarget(model, pointer)).toEqual({ box: a, pin: expected.pin });

      const store = new Store();
      store.load(doc);
      const before = store.snapshot();
      const released = before
        .wires!.find(({ id }) => id === picked.wire.id)!
        .sources!.find(({ tableId }) => tableId === "ta")!;
      const destination = model.byName.get("C")!;
      const target = schematicDropTarget(model, {
        x: destination.x,
        y: destination.y + portOffset(destination, 0),
      })!;
      expect(
        store.edit((edited) => {
          expect(
            moveWireEnd(
              edited,
              [picked.wire.fromLabel, picked.wire.toLabel],
              picked.moving,
              targetLabel(target),
              undefined,
              picked.wire.id,
            ),
          ).toMatchObject({ ok: true });
        }),
      ).toBe(true);
      const moved = buildSchematic(store.doc).wires.find(({ id }) => id === picked.wire.id)!;
      const labels = [moved.fromLabel, moved.toLabel];
      expect(labels).toContain("C.1");
      expect(labels).toContain(picked.moving === 0 ? picked.wire.toLabel : picked.wire.fromLabel);
      expect(moved.func).toBe(picked.wire.func);
      const oldTable = findTable(before, "ta")!;
      const newTable = findTable(store.doc, "ta")!;
      expect(newTable.rows).toEqual(oldTable.rows.filter((_, index) => index !== released.row));
      const expectedWires = before
        .wires!.filter(({ id }) => id !== picked.wire.id)
        .map((wire) => ({
          ...wire,
          sources: wire.sources?.map((source) => ({
            ...source,
            row:
              source.tableId === released.tableId && source.row > released.row ? source.row - 1 : source.row,
          })),
        }));
      expect(store.doc.wires!.filter(({ id }) => id !== picked.wire.id)).toEqual(expectedWires);
      const bindings = connectorEndRowBindings(store.doc, newTable);
      for (const wire of expectedWires)
        for (const source of wire.sources ?? [])
          if (source.tableId === newTable.id) expect(bindings.get(source.row)?.wireId).toBe(wire.id);
    }
  });

  it("attaches to the box itself when the destination names no cavity", () => {
    const doc = tHarness({ a: [["1", "B", "Massa", "nero", ""]] });
    const wire = buildSchematic(doc).wires[0];
    expect(wire?.to).toEqual({ box: "B", pin: -1 });
  });

  it("runs square: every leg is horizontal or vertical", () => {
    const model = buildSchematic(wired());
    for (const wire of model.wires) {
      expect(wire.points.length).toBeGreaterThanOrEqual(2);
      wire.points.forEach((p: Point, i: number) => {
        const prev = wire.points[i - 1];
        if (!prev) return;
        expect(Math.abs(p.x - prev.x) < 0.01 || Math.abs(p.y - prev.y) < 0.01).toBe(true);
      });
    }
  });

  it("starts and ends on the edge of the boxes it joins", () => {
    const model = buildSchematic(wired());
    for (const wire of model.wires) {
      const from = model.byName.get(wire.from.box)!;
      const to = model.byName.get(wire.to.box)!;
      const start = wire.points[0]!;
      const end = wire.points[wire.points.length - 1]!;
      expect([from.x, from.x + from.w]).toContain(start.x);
      expect([to.x, to.x + to.w]).toContain(end.x);
      expect(start.y).toBeGreaterThanOrEqual(from.y);
      expect(start.y).toBeLessThanOrEqual(from.y + from.h);
    }
  });

  it("carries the branches it runs through, so the sheet can light them up", () => {
    const model = buildSchematic(wired());
    const wire = model.wires.find((w) => w.fromLabel === "A.1");
    expect(wire?.segments).toEqual(["s1", "s2"]);
  });

  it("never lands two wires on the same point", () => {
    // two grounds onto a ring terminal, which has no cavities to tell them
    // apart: drawn as they come, one wire would be hidden under the other
    const doc = tHarness({
      a: [
        ["1", "B", "Massa uno", "nero", ""],
        ["2", "B", "Massa due", "nero", ""],
      ],
    });
    const model = buildSchematic(doc);
    expect(model.wires).toHaveLength(2);
    const ends = model.wires.map((w) => w.points[w.points.length - 1]!.y);
    expect(Math.abs(ends[0]! - ends[1]!)).toBeGreaterThanOrEqual(4);
  });

  it("keeps every wire clear of every other one where they run together", () => {
    const model = buildSchematic(wired());
    const seen = new Set<string>();
    for (const wire of model.wires) {
      for (const p of [wire.points[0]!, wire.points[wire.points.length - 1]!]) {
        const key = `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
        expect(seen.has(key)).toBe(false);
        seen.add(key);
      }
    }
  });

  it("reads the colour as bands", () => {
    const doc = tHarness({ a: [["1", "B.1", "Massa", "bianco/nero", ""]] });
    expect(buildSchematic(doc).wires[0]?.bands).toEqual(["#ffffff", "#111111"]);
  });

  it("never runs two wires down the same line", () => {
    // deliberately crossed over: these cannot all be drawn straight, so they
    // have to come down the gutter between the boxes, each in its own lane
    const doc = tHarness({
      a: [
        ["1", "B.3", "Uno", "rosso", ""],
        ["2", "B.1", "Due", "blu", ""],
        ["3", "B.2", "Tre", "verde", ""],
      ],
      b: [
        ["1", "A.2", "Due", "blu", ""],
        ["2", "A.3", "Tre", "verde", ""],
        ["3", "A.1", "Uno", "rosso", ""],
      ],
    });

    const legs: { wire: string; x: number; from: number; to: number }[] = [];
    for (const wire of buildSchematic(doc).wires) {
      wire.points.forEach((p, i) => {
        const before = wire.points[i - 1];
        if (!before || Math.abs(before.x - p.x) > 0.01) return;
        legs.push({
          wire: wire.id,
          x: p.x,
          from: Math.min(before.y, p.y),
          to: Math.max(before.y, p.y),
        });
      });
    }
    for (const a of legs) {
      for (const b of legs) {
        if (a.wire === b.wire) continue;
        const sameLine = Math.abs(a.x - b.x) < 4;
        const together = a.from < b.to && b.from < a.to;
        expect(sameLine && together, `${a.wire} runs over ${b.wire}`).toBe(false);
      }
    }
  });
});

describe("mated pairs", () => {
  /** Two harness halves that plug into each other, wired on both sides. */
  const withJoint = (): HarnessDoc => {
    const doc = tHarness({
      a: [["1", "X.1", "Uno", "rosso", ""]],
      b: [["1", "Y.1", "Uno", "verde", ""]],
    });
    doc.nodes.push(
      { id: "x", x: 300, y: 0, kind: "connector", name: "X", style: "plug", refs: "", mate: "y" },
      { id: "y", x: 400, y: 0, kind: "connector", name: "Y", style: "plug", refs: "", mate: "x" },
    );
    doc.segments.push({ id: "sx", a: "b", b: "x", len: "100 mm", refs: "" });
    doc.tables.push(
      {
        id: "tx",
        node: "x",
        x: 0,
        y: 0,
        kind: "table",
        head: HEAD,
        rows: [["1", "A.1", "Uno", "rosso", ""]],
      },
      {
        id: "ty",
        node: "y",
        x: 0,
        y: 0,
        kind: "table",
        head: HEAD,
        rows: [["1", "B.1", "Uno", "verde", ""]],
      },
    );
    return normalizeDoc(doc);
  };

  it("draws the joint between the two boxes, once", () => {
    const model = buildSchematic(withJoint());
    expect(model.joints).toHaveLength(1);
    expect([model.joints[0]!.a, model.joints[0]!.b].sort()).toEqual(["X", "Y"]);
  });

  it("stands the two halves side by side and level, so the arrow reads", () => {
    const model = buildSchematic(withJoint());
    const x = model.byName.get("X")!;
    const y = model.byName.get("Y")!;
    expect(Math.abs(x.y - y.y)).toBeLessThan(4);
    expect(Math.abs(x.x - y.x)).toBeGreaterThan(Math.max(x.w, y.w));
  });

  it("runs the arrow from the edge of one box to the edge of the other", () => {
    const model = buildSchematic(withJoint());
    const joint = model.joints[0]!;
    const left = model.byName.get(joint.a)!;
    const right = model.byName.get(joint.b)!;
    expect(joint.from.x).toBeCloseTo(left.x + left.w, 5);
    expect(joint.to.x).toBeCloseTo(right.x, 5);
  });

  it("says nothing about a connector paired with one that is not drawn", () => {
    const doc = wired();
    doc.nodes[0]!.mate = "ghost";
    expect(buildSchematic(normalizeDoc(doc)).joints).toEqual([]);
  });
});

describe("hand-placed boxes", () => {
  it("puts a box exactly where the document says", () => {
    const doc = wired();
    doc.schematic = { A: { x: 900, y: 40 } };
    const box = buildSchematic(doc).byName.get("A");
    expect({ x: box?.x, y: box?.y }).toEqual({ x: 900, y: 40 });
    expect(box?.placed).toBe(true);
  });

  it("keeps a position only for a connector the drawing still has", () => {
    const doc = normalizeDoc({ ...wired(), schematic: { A: { x: 10, y: 20 }, GONE: { x: 0, y: 0 } } });
    expect(doc.schematic).toEqual({ A: { x: 10, y: 20 } });
  });

  it("refuses a position that is not two numbers", () => {
    const doc = normalizeDoc({ ...wired(), schematic: { A: { x: "left" }, B: null } });
    expect(doc.schematic).toBeUndefined();
  });

  it("says nothing about the layout when nobody has moved anything", () => {
    expect(normalizeDoc(wired()).schematic).toBeUndefined();
  });
});

describe("the two views pointing at each other", () => {
  it("lights the box of the connector selected on the sheet, and its wires", () => {
    const doc = wired();
    const model = buildSchematic(doc);
    const lit = schematicHighlight(model, { type: "node", id: "a" }, doc);
    expect([...lit.boxes]).toEqual(["A"]);
    expect(lit.wires.size).toBe(2);
  });

  it("lights nothing at all when nothing is selected", () => {
    const doc = wired();
    const lit = schematicHighlight(buildSchematic(doc), null, doc);
    expect(lit.boxes.size + lit.wires.size).toBe(0);
  });

  it("lights the box of a cavity table selected on the sheet", () => {
    const doc = wired();
    const model = buildSchematic(doc);
    expect([...schematicHighlight(model, { type: "table", id: "tc" }, doc).boxes]).toEqual(["C"]);
  });

  it("lights every wire that runs through a branch picked on the sheet", () => {
    const doc = wired();
    const model = buildSchematic(doc);
    const lit = schematicHighlight(model, { type: "segment", id: "s3" }, doc);
    expect([...lit.wires]).toEqual(["A.2 C.1"]);
    expect([...lit.boxes].sort()).toEqual(["A", "C"]);
  });

  it("lights the road of a wire picked in the schematic", () => {
    const model = buildSchematic(wired());
    const lit = boardHighlight(model, "A.1 B.1");
    expect([...lit.segments].sort()).toEqual(["s1", "s2"]);
    expect([...lit.nodes].sort()).toEqual(["a", "b"]);
  });

  it("lights nothing for a wire that is no longer there", () => {
    const model = buildSchematic(wired());
    const lit = boardHighlight(model, "X.1 Y.1");
    expect(lit.segments.size + lit.nodes.size).toBe(0);
  });
});

describe("indexed lookups", () => {
  const indexedHarness = (): HarnessDoc => {
    const doc = normalizeDoc({
      nodes: [
        { id: "a", x: 0, y: 0, kind: "connector", name: "A" },
        { id: "j", x: 100, y: 0, kind: "junction", name: "" },
        { id: "b", x: 200, y: 0, kind: "connector", name: "B" },
        { id: "s", x: 100, y: 100, kind: "connector", name: "S1", style: "splice" },
        { id: "x", x: 300, y: 0, kind: "connector", name: "X", mate: "y" },
        { id: "y", x: 400, y: 0, kind: "connector", name: "Y", mate: "x" },
      ],
      segments: [
        { id: "s1", a: "a", b: "j", len: "400 mm" },
        { id: "s2", a: "j", b: "b", len: "600 mm" },
        { id: "s3", a: "j", b: "s", len: "200 mm" },
        { id: "s4", a: "b", b: "x", len: "100 mm" },
        { id: "s5", a: "x", b: "y", len: "50 mm" },
      ],
      inlines: [{ id: "lbl", seg: "s1", t: 0.5, text: "L", color: "" }],
      tables: [
        {
          id: "ta",
          node: "a",
          x: 0,
          y: 0,
          kind: "table",
          head: HEAD,
          rows: [
            ["1", "B.1", "Power", "red", "1.5 mm²"],
            ["2", "Z.1", "Unknown", "blue", "0.75 mm²"],
            ["3", "S1", "Splice", "black", "1 mm²"],
          ],
        },
        {
          id: "tb",
          node: "b",
          x: 200,
          y: 0,
          kind: "table",
          head: HEAD,
          rows: [["1", "A.1", "Power", "red", "1.5 mm²"]],
        },
        {
          id: "tx",
          node: "x",
          x: 300,
          y: 0,
          kind: "table",
          head: HEAD,
          rows: [["1", "Y.1", "Mated", "green", "0.75 mm²"]],
        },
        {
          id: "ty",
          node: "y",
          x: 400,
          y: 0,
          kind: "table",
          head: HEAD,
          rows: [["1", "X.1", "Mated", "green", "0.75 mm²"]],
        },
      ],
      schematic: { A: { x: 900, y: 40 } },
    });
    // duplicates placed after their originals: the first one must win, as Array.find did
    doc.nodes.push({ id: "b", x: 999, y: 999, kind: "connector", name: "B", style: "plug", refs: "" });
    doc.tables.push({
      id: "tb",
      node: "b",
      x: 0,
      y: 0,
      kind: "table",
      head: HEAD,
      rows: [["1", "A.2", "Duplicate", "", ""]],
    });
    return doc;
  };

  it("builds the same drawing for mates, unknown boxes, splices and placements", () => {
    const model = buildSchematic(indexedHarness());
    expect({
      boxes: model.boxes,
      wires: model.wires,
      joints: model.joints,
      bbox: model.bbox,
    }).toMatchSnapshot();
  });

  it("keeps the first node with a duplicated id as the layout anchor", () => {
    const doc = normalizeDoc({
      nodes: [
        { id: "b", x: 0, y: 100, kind: "connector", name: "B" },
        { id: "c", x: 0, y: 0, kind: "connector", name: "C" },
      ],
    });
    doc.nodes.push({ id: "b", x: 0, y: 0, kind: "connector", name: "B", style: "plug", refs: "" });
    const model = buildSchematic(doc);
    expect(model.byName.get("B")!.y).toBeGreaterThan(model.byName.get("C")!.y);
  });

  it("keeps the first table with a duplicated id as the layout anchor", () => {
    const doc = normalizeDoc({
      tables: [
        { id: "tq", title: "Q", x: 0, y: 100, kind: "table", head: HEAD, rows: [] },
        { id: "tr", title: "R", x: 0, y: 0, kind: "table", head: HEAD, rows: [] },
      ],
    });
    doc.tables.push({ id: "tq", title: "Q dup", x: 0, y: 0, kind: "table", head: HEAD, rows: [] });
    const model = buildSchematic(doc);
    expect(model.byName.get("Q")!.y).toBeGreaterThan(model.byName.get("R")!.y);
  });

  it("keeps the first node when a mated id is duplicated", () => {
    const doc = normalizeDoc({
      nodes: [
        { id: "x", name: "X", x: 0, y: 0, kind: "connector", mate: "y" },
        { id: "y", name: "Y", x: 100, y: 0, kind: "connector", mate: "x" },
      ],
    });
    doc.nodes.push({ id: "y", name: "Y", x: 900, y: 900, kind: "connector", style: "plug", refs: "" });
    expect(buildSchematic(doc).joints).toHaveLength(1);
  });

  it("lights an inline label through the model index", () => {
    const doc = indexedHarness();
    const model = buildSchematic(doc);
    const lit = schematicHighlight(model, { type: "inline", id: "lbl" }, doc);
    expect(lit.wires.size).toBeGreaterThan(0);
    expect(lit.boxes.has("A")).toBe(true);
    expect(lit.boxes.has("B")).toBe(true);
  });

  it("builds a large harness with finite, non-overlapping boxes", () => {
    const count = 120;
    const nodes = Array.from({ length: count }, (_, index) => ({
      id: `n${index}`,
      x: index * 40,
      y: (index % 3) * 20,
      kind: "connector" as const,
      name: `C${index}`,
    }));
    const segments = Array.from({ length: count - 1 }, (_, index) => ({
      id: `s${index}`,
      a: `n${index}`,
      b: `n${index + 1}`,
      len: "100 mm",
    }));
    const tables = Array.from({ length: count }, (_, index) => ({
      id: `t${index}`,
      node: `n${index}`,
      x: 0,
      y: 0,
      kind: "table" as const,
      head: HEAD,
      rows:
        index < count - 1
          ? [
              ["1", `C${index + 1}.1`, "Next", "red", "1.5 mm²"],
              ["2", "", "", "", ""],
            ]
          : [
              ["1", "", "", "", ""],
              ["2", "", "", "", ""],
            ],
    }));
    const model = buildSchematic(normalizeDoc({ nodes, segments, tables }));
    expect(model.boxes).toHaveLength(count);
    expect(model.wires).toHaveLength(count - 1);
    for (const box of model.boxes) {
      expect(Number.isFinite(box.x) && Number.isFinite(box.y)).toBe(true);
    }
    for (let i = 0; i < model.boxes.length; i++) {
      for (let j = i + 1; j < model.boxes.length; j++) {
        expect(overlaps(model.boxes[i]!, model.boxes[j]!)).toBe(false);
      }
    }
  });
});

describe("a jumper inside one connector", () => {
  const relay = (): Store => {
    const store = new Store();
    store.load(emptyDoc());
    store.edit((doc) => {
      const type = connectorTypeChoices(doc).find(({ id }) => id === "bosch-3334485008")!;
      placeTypedConnector(doc, t, type, { x: 0, y: 0 }, { x: 100, y: 0 });
    });
    return store;
  };

  it("draws the wire between two cavities of the same box", () => {
    const store = relay();
    store.edit((doc) => {
      expect(connectEnds(doc, "C1.30", "C1.86").ok).toBe(true);
    });
    const model = buildSchematic(store.doc);
    expect(model.wires).toHaveLength(1);
    const [wire] = model.wires;
    expect([wire!.fromLabel, wire!.toLabel].sort()).toEqual(["C1.30", "C1.86"]);
    expect(wire!.from.box).toBe(wire!.to.box);
    expect(wire!.points.length).toBeGreaterThan(1);
  });
});
