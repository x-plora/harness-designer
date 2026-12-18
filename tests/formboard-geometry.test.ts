import { describe, expect, it } from "vitest";
import { emptyDoc, findNode, findSegment, findTable, normalizeDoc, segmentPath } from "@/core/doc";
import { normalizeFormboardLengths, normalizeSegmentLength, scaleFormboard } from "@/core/formboard-geometry";
import { polylineLength } from "@/core/geometry";
import { Store } from "@/core/store";
import type { HarnessDoc, Point } from "@/core/types";
import { serializeDoc } from "@/io/file";

const position = (doc: HarnessDoc, id: string): Point => {
  const { x, y } = findNode(doc, id)!;
  return { x, y };
};
const tablePosition = (doc: HarnessDoc, id: string): Point => {
  const { x, y } = findTable(doc, id)!;
  return { x, y };
};
const path = (doc: HarnessDoc, id: string): Point[] => segmentPath(doc, findSegment(doc, id)!)!;

function bentHarness(): HarnessDoc {
  return normalizeDoc({
    nodes: [
      { id: "b", x: 60, y: 40 },
      { id: "a", x: 30, y: 40, kind: "connector", name: "A" },
      { id: "c", x: 80, y: 50 },
      { id: "d", x: 90, y: 60, kind: "connector", name: "D" },
      { id: "e", x: 60, y: 30, kind: "connector", name: "E" },
      { id: "f", x: 300, y: 500 },
      { id: "g", x: 310, y: 500 },
      { id: "h", x: 500, y: 600 },
    ],
    segments: [
      { id: "anchor", a: "a", b: "b", len: "30 mm", refs: "anchor" },
      { id: "bent", a: "b", b: "c", len: "9 cm", lengthSource: "measured", points: [{ x: 60, y: 50 }] },
      { id: "unknown", a: "c", b: "d", len: "to be defined", points: [{ x: 90, y: 50 }] },
      { id: "tied", a: "b", b: "e", len: "3 cm", lengthSource: "estimated" },
      { id: "separate", a: "f", b: "g", len: "60 mm" },
    ],
    tables: [
      { id: "td", kind: "table", node: "d", x: 100, y: 77 },
      { id: "te", kind: "table", title: "E legacy", x: 80, y: 20 },
      { id: "ta", kind: "table", node: "a", x: 19, y: 19 },
      { id: "free", kind: "table", title: "Notes", x: 200, y: 100 },
      { id: "title", kind: "title", title: "D", x: 300, y: 100 },
      { id: "catalog", kind: "housings", title: "D", x: 400, y: 100 },
    ],
    inlines: [{ id: "label", seg: "bent", t: 0.6, text: "Marker", color: "red" }],
    schematic: { A: { x: 40, y: 60 }, E: { x: 120, y: 30 } },
  });
}

function wiredStore(): Store {
  const store = new Store();
  store.load({
    nodes: [
      { id: "a", name: "A", kind: "connector", x: 0, y: 0 },
      { id: "j", x: 10, y: 0 },
      { id: "b", name: "B", kind: "connector", x: 20, y: 0 },
    ],
    segments: [
      { id: "s1", a: "a", b: "j", len: "10" },
      { id: "s2", a: "j", b: "b", len: "30" },
    ],
    tables: [
      {
        id: "ta",
        node: "a",
        head: ["Cavity", "To", "Colour", "Section"],
        rows: [["1", "B.1", "red", "1.5"]],
      },
      {
        id: "tb",
        node: "b",
        head: ["Cavity", "To", "Colour", "Section"],
        rows: [["1", "A.1", "red", "1.5"]],
      },
    ],
  });
  return store;
}

describe("formboard length normalization", () => {
  it("uses the first shortest physical length, keeps its absolute geometry and respects bends and table offsets", () => {
    const doc = bentHarness();
    const previous = structuredClone(doc);
    expect(normalizeFormboardLengths(doc)).toEqual({
      status: "ok",
      scale: 1,
      incompatibleLoops: [],
      degenerateSegments: [],
    });

    expect(path(doc, "anchor")).toEqual(path(previous, "anchor"));
    expect(path(doc, "bent")).toEqual([
      { x: 60, y: 40 },
      { x: 60, y: 70 },
      { x: 120, y: 70 },
    ]);
    expect(path(doc, "unknown")).toEqual([
      { x: 120, y: 70 },
      { x: 130, y: 70 },
      { x: 130, y: 80 },
    ]);
    expect(polylineLength(path(doc, "bent"))).toBe(90);
    expect(polylineLength(path(doc, "unknown"))).toBe(polylineLength(path(previous, "unknown")));
    expect(position(doc, "e")).toEqual({ x: 60, y: 10 });
    expect(position(doc, "f")).toEqual(position(previous, "f"));
    expect(position(doc, "g")).toEqual({ x: 360, y: 500 });
    expect(position(doc, "h")).toEqual(position(previous, "h"));
    expect(tablePosition(doc, "td")).toEqual({ x: 140, y: 97 });
    expect(tablePosition(doc, "te")).toEqual({ x: 80, y: 0 });
    for (const id of ["ta", "free", "title", "catalog"]) {
      expect(tablePosition(doc, id)).toEqual(tablePosition(previous, id));
    }

    expect(doc.inlines).toEqual(previous.inlines);
    expect(doc.schematic).toEqual(previous.schematic);
    expect(doc.segments.map((segment) => ({ ...segment, points: undefined }))).toEqual(
      previous.segments.map((segment) => ({ ...segment, points: undefined })),
    );
  });

  it("anchors a bent reference by its full polyline length rather than its chord", () => {
    const doc = normalizeDoc({
      nodes: [
        { id: "a", x: 10, y: 20 },
        { id: "b", x: 20, y: 30 },
        { id: "c", x: 30, y: 30 },
      ],
      segments: [
        { id: "reference", a: "a", b: "b", len: "5 mm", points: [{ x: 10, y: 30 }] },
        { id: "other", a: "b", b: "c", len: "10 mm" },
      ],
    });
    const old = path(doc, "reference");
    expect(normalizeFormboardLengths(doc).scale).toBe(4);
    expect(path(doc, "reference")).toEqual(old);
    expect(polylineLength(path(doc, "other"))).toBe(40);
  });

  it("keeps an incompatible loop intact while normalizing bridges and a compatible loop sharing its vertex", () => {
    const doc = normalizeDoc({
      nodes: [
        { id: "a", x: 0, y: 0 },
        { id: "b", x: 10, y: 0 },
        { id: "c", x: 20, y: 0 },
        { id: "d", x: 30, y: 0 },
        { id: "e", x: 20, y: 10 },
        { id: "f", x: 30, y: 10 },
        { id: "g", x: 20, y: -30 },
        { id: "h", x: 60, y: -30 },
      ],
      segments: [
        { id: "anchor", a: "a", b: "b", len: "10" },
        { id: "bridge1", a: "b", b: "c", len: "20" },
        { id: "loop1", a: "c", b: "d", len: "20" },
        { id: "loop2", a: "d", b: "e", len: "30", points: [{ x: 30, y: 10 }] },
        { id: "loop3", a: "e", b: "c", len: "" },
        { id: "bridge2", a: "d", b: "f", len: "30" },
        { id: "compatible1", a: "c", b: "g", len: "60" },
        { id: "compatible2", a: "g", b: "h", len: "80" },
        { id: "compatible3", a: "h", b: "c", len: "100" },
      ],
    });
    const result = normalizeFormboardLengths(doc);
    expect(result.status).toBe("ok");
    expect(result.incompatibleLoops).toHaveLength(1);
    expect(new Set(result.incompatibleLoops[0])).toEqual(new Set(["loop1", "loop2", "loop3"]));
    expect(position(doc, "c")).toEqual({ x: 30, y: 0 });
    expect(position(doc, "d")).toEqual({ x: 40, y: 0 });
    expect(position(doc, "e")).toEqual({ x: 30, y: 10 });
    expect(path(doc, "loop2")).toEqual([
      { x: 40, y: 0 },
      { x: 40, y: 10 },
      { x: 30, y: 10 },
    ]);
    expect(position(doc, "f")).toEqual({ x: 40, y: 30 });
    expect(position(doc, "g")).toEqual({ x: 30, y: -60 });
    expect(position(doc, "h")).toEqual({ x: 110, y: -60 });
  });

  it("preserves a whole incompatible cyclic block when loops share edges", () => {
    const doc = normalizeDoc({
      nodes: [
        { id: "a", x: 0, y: 0 },
        { id: "b", x: 3, y: 0 },
        { id: "c", x: 3, y: 4 },
        { id: "d", x: 0, y: 4 },
        { id: "x", x: 10, y: 10 },
        { id: "y", x: 11, y: 10 },
      ],
      segments: [
        { id: "anchor", a: "x", b: "y", len: "1" },
        { id: "ab", a: "a", b: "b", len: "6" },
        { id: "bc", a: "b", b: "c", len: "8" },
        { id: "ac", a: "a", b: "c", len: "10" },
        { id: "cd", a: "c", b: "d", len: "7" },
        { id: "da", a: "d", b: "a", len: "8" },
      ],
    });
    const before = structuredClone(doc);
    const result = normalizeFormboardLengths(doc);
    expect(result.status).toBe("ok");
    expect(result.incompatibleLoops).toHaveLength(1);
    expect(new Set(result.incompatibleLoops[0])).toEqual(new Set(["ab", "bc", "ac", "cd", "da"]));
    expect(doc).toEqual({ ...before, normalizationScale: 1 });
  });

  it("measures square automatic bends but keeps the segment automatic even below the corner threshold", () => {
    const doc = normalizeDoc({
      square: true,
      nodes: [
        { id: "a", x: 0, y: 0 },
        { id: "b", x: 0.1, y: 0 },
        { id: "c", x: 10.1, y: 10 },
      ],
      segments: [
        { id: "anchor", a: "a", b: "b", len: "1" },
        { id: "automatic", a: "b", b: "c", len: "2", flip: true },
      ],
    });
    expect(path(doc, "automatic")).toHaveLength(4);
    expect(normalizeFormboardLengths(doc).scale).toBe(0.1);
    expect(position(doc, "c").x).toBeCloseTo(0.1 + 0.2 * Math.SQRT1_2);
    expect(position(doc, "c").y).toBeCloseTo(0.2 * Math.SQRT1_2);
    expect(findSegment(doc, "automatic")?.points).toBeUndefined();
    expect(findSegment(doc, "automatic")?.flip).toBe(true);
    expect(path(doc, "automatic")).toHaveLength(2);
  });

  it("normalizes a straight automatic branch whose corner appears at the new length in one edit", () => {
    const store = new Store();
    store.load({
      square: true,
      nodes: [
        { id: "a", x: 0, y: 0 },
        { id: "b", x: 1, y: 0 },
        { id: "c", x: 1.4, y: 0.4 },
      ],
      segments: [
        { id: "anchor", a: "a", b: "b", len: "1" },
        { id: "other", a: "b", b: "c", len: "10" },
      ],
    });
    expect(path(store.doc, "other")).toHaveLength(2);
    expect(store.edit((doc) => void normalizeFormboardLengths(doc))).toBe(true);
    expect(path(store.doc, "other")).toHaveLength(4);
    expect(polylineLength(path(store.doc, "other"))).toBeCloseTo(10, 10);
    expect(findSegment(store.doc, "other")?.points).toBeUndefined();
    const normalized = JSON.stringify(store.doc);
    expect(store.edit((doc) => void normalizeFormboardLengths(doc))).toBe(false);
    expect(JSON.stringify(store.doc)).toBe(normalized);
  });

  it.each([
    { physical: "1.6", length: Math.SQRT1_2, pathPoints: 2 },
    { physical: "1.9", length: 1, pathPoints: 4 },
  ])(
    "chooses the closest reachable automatic length in the threshold gap ($physical)",
    ({ physical, length, pathPoints }) => {
      const store = new Store();
      store.load({
        square: true,
        nodes: [
          { id: "a", x: 1000, y: 1000 },
          { id: "b", x: 1000.5, y: 1000 },
          { id: "c", x: 1000.9, y: 1000.4 },
        ],
        segments: [
          { id: "anchor", a: "a", b: "b", len: "1" },
          { id: "other", a: "b", b: "c", len: physical },
        ],
      });
      expect(store.edit((doc) => void normalizeFormboardLengths(doc))).toBe(true);
      expect(path(store.doc, "other")).toHaveLength(pathPoints);
      expect(polylineLength(path(store.doc, "other"))).toBeCloseTo(length, 9);
      expect(findSegment(store.doc, "other")?.points).toBeUndefined();
      const normalized = JSON.stringify(store.doc);
      expect(store.edit((doc) => void normalizeFormboardLengths(doc))).toBe(false);
      expect(JSON.stringify(store.doc)).toBe(normalized);
    },
  );

  it("preserves the first leg of an automatic corner with equal axes through normalization", () => {
    const doc = normalizeDoc({
      square: true,
      nodes: [
        { id: "a", x: 1000, y: 0 },
        { id: "b", x: 1001, y: 0 },
        { id: "c", x: 1011, y: 10 },
      ],
      segments: [
        { id: "anchor", a: "a", b: "b", len: "1" },
        { id: "other", a: "b", b: "c", len: "6.1" },
      ],
    });
    expect(path(doc, "other")[1]?.y).toBe(0);
    expect(normalizeFormboardLengths(doc).status).toBe("ok");
    expect(path(doc, "other")[1]?.y).toBe(0);
    expect(path(doc, "other")).toHaveLength(4);
    expect(polylineLength(path(doc, "other"))).toBeCloseTo(6.1, 10);
    expect(findSegment(doc, "other")?.points).toBeUndefined();
  });

  it("reports incompatible cycles even at very small drawing scales", () => {
    const doc = normalizeDoc({
      nodes: [
        { id: "a", x: 0, y: 0 },
        { id: "b", x: 1e-10, y: 0 },
        { id: "c", x: 1e-10, y: 1e-10 },
      ],
      segments: [
        { id: "ab", a: "a", b: "b", len: "1" },
        { id: "bc", a: "b", b: "c", len: "2" },
        { id: "ca", a: "c", b: "a", len: "3" },
      ],
    });
    const before = structuredClone(doc);
    const result = normalizeFormboardLengths(doc);
    expect(result.status).toBe("ok");
    expect(result.incompatibleLoops).toHaveLength(1);
    expect(new Set(result.incompatibleLoops[0])).toEqual(new Set(["ab", "bc", "ca"]));
    expect(doc).toEqual({ ...before, normalizationScale: 1e-10 });
  });

  it("rejects a normalized route whose resulting sheet extent overflows", () => {
    const doc = normalizeDoc({
      nodes: [
        { id: "a", x: 0, y: 0 },
        { id: "b", x: 1e307, y: 0 },
        { id: "c", x: 0, y: 10 },
        { id: "d", x: 1, y: 10 },
        { id: "e", x: -1e308, y: 0 },
      ],
      segments: [
        { id: "anchor", a: "a", b: "b", len: "1" },
        { id: "other", a: "c", b: "d", len: "10" },
      ],
    });
    const before = structuredClone(doc);
    expect(normalizeFormboardLengths(doc).status).toBe("invalid-geometry");
    expect(doc).toEqual(before);
  });

  it("skips a zero drawn length even when it has the shortest physical length", () => {
    const doc = normalizeDoc({
      nodes: [
        { id: "a", x: 0, y: 0 },
        { id: "b", x: 0, y: 0 },
        { id: "c", x: 20, y: 0 },
        { id: "d", x: 40, y: 0 },
      ],
      segments: [
        { id: "zero", a: "a", b: "b", len: "1" },
        { id: "anchor", a: "b", b: "c", len: "10" },
        { id: "other", a: "c", b: "d", len: "40" },
      ],
    });
    const result = normalizeFormboardLengths(doc);
    expect(result.status).toBe("ok");
    expect(result.scale).toBe(2);
    expect(result.degenerateSegments).toEqual(["zero"]);
    expect(position(doc, "a")).toEqual(position(doc, "b"));
    expect(position(doc, "d")).toEqual({ x: 100, y: 0 });
  });

  it("returns no-lengths without changing a document with only unusable measurements", () => {
    const doc = normalizeDoc({
      nodes: [
        { id: "a", x: 1, y: 2 },
        { id: "b", x: 1, y: 2 },
        { id: "c", x: 3, y: 4 },
      ],
      segments: [
        { id: "zero", a: "a", b: "b", len: "1" },
        { id: "unknown", a: "b", b: "c", len: "unknown" },
      ],
    });
    const before = structuredClone(doc);
    expect(normalizeFormboardLengths(doc)).toEqual({
      status: "no-lengths",
      scale: null,
      incompatibleLoops: [],
      degenerateSegments: ["zero"],
    });
    expect(doc).toEqual(before);
  });

  it("rejects overflowing geometry atomically", () => {
    const doc = normalizeDoc({
      nodes: [
        { id: "a", x: 0, y: 0 },
        { id: "b", x: 1e308, y: 0 },
        { id: "c", x: 1e308, y: 10 },
      ],
      segments: [
        { id: "anchor", a: "a", b: "b", len: "1" },
        { id: "other", a: "b", b: "c", len: "100" },
      ],
    });
    const before = structuredClone(doc);
    expect(normalizeFormboardLengths(doc).status).toBe("invalid-geometry");
    expect(doc).toEqual(before);
  });

  it("does not accumulate rounding errors or undo steps when normalizing fractional geometry again", () => {
    const store = new Store();
    store.load({
      nodes: [
        { id: "a", x: 1840, y: 760 },
        { id: "b", x: 2000, y: 760 },
        { id: "c", x: 2015.6, y: 804.7, kind: "connector", name: "C" },
      ],
      segments: [
        { id: "anchor", a: "a", b: "b", len: "18" },
        { id: "bent", a: "b", b: "c", len: "20", points: [{ x: 2004.6, y: 795.2 }] },
      ],
      tables: [{ id: "tc", kind: "table", node: "c", title: "C", x: 2110.5, y: 850.4 }],
    });
    expect(store.edit((doc) => void normalizeFormboardLengths(doc), "normalize-lengths")).toBe(true);
    const normalized = JSON.stringify(store.doc);
    expect(store.edit((doc) => void normalizeFormboardLengths(doc), "normalize-lengths")).toBe(false);
    expect(JSON.stringify(store.doc)).toBe(normalized);
    expect(store.undo()).toBe(true);
    expect(store.canUndo).toBe(false);
  });

  it("preserves the physical length, routing and wiring through a single undo/redo step", () => {
    const store = wiredStore();
    expect(store.doc.wires).toHaveLength(1);
    const before = structuredClone(store.doc);
    expect(store.edit((doc) => void normalizeFormboardLengths(doc), "normalize-lengths")).toBe(true);
    const after = structuredClone(store.doc);
    expect(after.wires).toEqual(before.wires);
    expect(after.contacts).toEqual(before.contacts);
    expect(after.segments).toEqual(before.segments);
    expect(position(after, "b")).toEqual({ x: 40, y: 0 });
    expect(store.edit((doc) => void normalizeFormboardLengths(doc), "normalize-lengths")).toBe(false);
    expect(store.undo()).toBe(true);
    expect(store.doc).toEqual(before);
    expect(store.canUndo).toBe(false);
    expect(store.redo()).toBe(true);
    expect(store.doc).toEqual(after);
  });
});

describe("formboard scaling", () => {
  it.each([0.5, 1.5, 2])("scales all geometry by %s while translating linked tables", (factor) => {
    const doc = bentHarness();
    findNode(doc, "h")!.x = -500;
    const before = structuredClone(doc);
    expect(scaleFormboard(doc, factor)).toBe(true);

    const scaled = (p: Point): Point => ({ x: p.x * factor, y: p.y * factor });
    expect(doc.nodes).toEqual(before.nodes.map((node) => ({ ...node, ...scaled(node) })));
    expect(doc.segments).toEqual(
      before.segments.map((segment) => ({
        ...segment,
        ...(segment.points && { points: segment.points.map(scaled) }),
      })),
    );
    for (const [tableId, connectorId] of [
      ["td", "d"],
      ["te", "e"],
      ["ta", "a"],
    ] as const) {
      const originalTable = tablePosition(before, tableId);
      const originalConnector = position(before, connectorId);
      const newConnector = position(doc, connectorId);
      expect(tablePosition(doc, tableId)).toEqual({
        x: originalTable.x + newConnector.x - originalConnector.x,
        y: originalTable.y + newConnector.y - originalConnector.y,
      });
    }
    for (const id of ["free", "title", "catalog"]) {
      expect(findTable(doc, id)).toEqual(findTable(before, id));
    }
    expect(doc.tables.map((table) => ({ ...table, x: 0, y: 0 }))).toEqual(
      before.tables.map((table) => ({ ...table, x: 0, y: 0 })),
    );
    expect(doc.inlines).toEqual(before.inlines);
    expect(doc.schematic).toEqual(before.schematic);
    expect(doc.contacts).toEqual(before.contacts);
    expect(doc.wires).toEqual(before.wires);
  });

  it("keeps automatic bends automatic, including branches below the corner threshold", () => {
    const doc = normalizeDoc({
      square: true,
      nodes: [
        { id: "a", x: 10, y: 20 },
        { id: "b", x: 10.6, y: 22 },
      ],
      segments: [{ id: "automatic", a: "a", b: "b", len: "20", flip: true }],
    });
    expect(path(doc, "automatic")).toHaveLength(4);
    expect(scaleFormboard(doc, 0.5)).toBe(true);
    expect(path(doc, "automatic")).toHaveLength(2);
    expect(findSegment(doc, "automatic")).toMatchObject({ flip: true, len: "20" });
    expect(findSegment(doc, "automatic")?.points).toBeUndefined();
  });

  it("scales bend coordinates directly about the origin even if their distance from the start overflows", () => {
    const doc = normalizeDoc({
      nodes: [
        { id: "a", x: 1e308, y: 0 },
        { id: "b", x: 8e307, y: 0 },
      ],
      segments: [{ id: "bent", a: "a", b: "b", points: [{ x: -1e308, y: 100 }] }],
    });
    expect(scaleFormboard(doc, 0.25)).toBe(true);
    expect(position(doc, "a")).toEqual({ x: 2.5e307, y: 0 });
    expect(findSegment(doc, "bent")?.points).toEqual([{ x: -2.5e307, y: 25 }]);
  });

  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])(
    "rejects the invalid factor %s without modifying the document",
    (factor) => {
      const doc = bentHarness();
      const before = structuredClone(doc);
      expect(scaleFormboard(doc, factor)).toBe(false);
      expect(doc).toEqual(before);
    },
  );

  it("preserves the axis of an automatic corner when scaling equal axes rounds them differently", () => {
    const doc = normalizeDoc({
      square: true,
      nodes: [
        { id: "a", x: 1001, y: 0 },
        { id: "b", x: 1011, y: 10 },
      ],
      segments: [{ id: "s1", a: "a", b: "b" }],
    });
    expect(path(doc, "s1")[1]?.y).toBe(0);
    expect(scaleFormboard(doc, 0.101)).toBe(true);
    expect(path(doc, "s1")[1]?.y).toBe(0);
    expect(findSegment(doc, "s1")?.points).toBeUndefined();
  });

  it("rejects non-finite route spans and collapsed nonzero paths without modifying the doc", () => {
    for (const [doc, factor] of [
      [
        normalizeDoc({
          nodes: [
            { id: "a", x: -10 },
            { id: "b", x: 10 },
          ],
          segments: [{ id: "s", a: "a", b: "b" }],
        }),
        1e307,
      ],
      [
        normalizeDoc({
          nodes: [
            { id: "a", x: -10 },
            { id: "b", x: 10 },
          ],
        }),
        1e307,
      ],
      [
        normalizeDoc({
          nodes: [
            { id: "a", x: 0.1 },
            { id: "b", x: 0.2 },
          ],
          segments: [{ id: "s", a: "a", b: "b" }],
        }),
        5e-324,
      ],
    ] as const) {
      const before = structuredClone(doc);
      expect(scaleFormboard(doc, factor)).toBe(false);
      expect(doc).toEqual(before);
    }
  });

  it("rejects node, bend and linked table overflow before applying any edits", () => {
    const overflow = (x: number, bendX: number, tableX: number): HarnessDoc =>
      normalizeDoc({
        nodes: [
          { id: "a", x, y: 10, name: "A", kind: "connector" },
          { id: "b", x: 20, y: 20 },
        ],
        segments: [{ id: "s1", a: "a", b: "b", points: [{ x: bendX, y: 30 }] }],
        tables: [{ id: "ta", kind: "table", node: "a", title: "A", x: tableX, y: 20 }],
      });
    for (const doc of [overflow(1e308, 20, 20), overflow(10, 1e308, 20), overflow(8e307, 20, 1.4e308)]) {
      const before = structuredClone(doc);
      expect(scaleFormboard(doc, 2)).toBe(false);
      expect(doc).toEqual(before);
    }
  });

  it("reports factor one and an empty route as valid no-ops without an undo entry", () => {
    const store = new Store();
    store.load(bentHarness());
    const before = structuredClone(store.doc);
    expect(scaleFormboard(store.doc, 1)).toBe(true);
    expect(store.edit((doc) => void scaleFormboard(doc, 1), "scale-formboard")).toBe(false);
    expect(store.doc).toEqual(before);
    expect(store.canUndo).toBe(false);

    store.load({});
    expect(scaleFormboard(store.doc, 2)).toBe(true);
    expect(store.edit((doc) => void scaleFormboard(doc, 2), "scale-formboard")).toBe(false);
    expect(store.canUndo).toBe(false);
  });

  it("preserves wiring and physical measurements through a single undo/redo step", () => {
    const store = wiredStore();
    expect(store.doc.wires).toHaveLength(1);
    const before = structuredClone(store.doc);
    expect(store.edit((doc) => void scaleFormboard(doc, 1.5), "scale-formboard")).toBe(true);
    const after = structuredClone(store.doc);
    expect(after.wires).toEqual(before.wires);
    expect(after.contacts).toEqual(before.contacts);
    expect(after.segments).toEqual(before.segments);
    expect(position(after, "b")).toEqual({ x: 30, y: 0 });
    expect(store.undo()).toBe(true);
    expect(store.doc).toEqual(before);
    expect(store.canUndo).toBe(false);
    expect(store.redo()).toBe(true);
    expect(store.doc).toEqual(after);
  });
});

describe("saved formboard normalization scale", () => {
  it("loads only finite positive numeric coefficients without a legacy default", () => {
    expect(emptyDoc()).not.toHaveProperty("normalizationScale");
    expect(normalizeDoc({})).not.toHaveProperty("normalizationScale");
    for (const value of ["2", null, 0, -1, NaN, Infinity, -Infinity, {}]) {
      expect(normalizeDoc({ normalizationScale: value })).not.toHaveProperty("normalizationScale");
    }
    expect(normalizeDoc({ normalizationScale: 2.5 }).normalizationScale).toBe(2.5);
  });

  it("saves the scale even when there is no geometry change and supports undo, redo and reopen", () => {
    const store = new Store();
    store.load({
      nodes: [
        { id: "a", x: 0, y: 0 },
        { id: "b", x: 30, y: 0 },
      ],
      segments: [{ id: "s", a: "a", b: "b", len: "12 mm" }],
    });
    const before = structuredClone(store.doc);
    expect(store.edit((doc) => void normalizeFormboardLengths(doc))).toBe(true);
    const after = { ...before, normalizationScale: 2.5 };
    expect(store.doc).toEqual(after);
    expect(store.edit((doc) => void normalizeFormboardLengths(doc))).toBe(false);
    expect(store.undo()).toBe(true);
    expect(store.doc).toEqual(before);
    expect(store.canUndo).toBe(false);
    expect(store.redo()).toBe(true);
    expect(store.doc).toEqual(after);
    const reopened = new Store();
    reopened.load(JSON.parse(serializeDoc(store.doc)));
    expect(reopened.doc).toEqual(after);
    expect(reopened.canUndo).toBe(false);
  });

  it("keeps the previous saved coefficient when overall normalization is unsuccessful", () => {
    const doc = normalizeDoc({ normalizationScale: 2.5 });
    const before = structuredClone(doc);
    expect(normalizeFormboardLengths(doc).status).toBe("no-lengths");
    expect(doc).toEqual(before);
  });

  it.each([
    [Number.MAX_VALUE, 2],
    [Number.MIN_VALUE, 0.25],
  ])("rejects a scale product outside the representable positive range atomically", (scale, factor) => {
    const doc = bentHarness();
    doc.normalizationScale = scale;
    const before = structuredClone(doc);
    expect(scaleFormboard(doc, factor)).toBe(false);
    expect(doc).toEqual(before);
  });

  it("updates the scale with whole-sheet scaling and restores it together with geometry", () => {
    const store = wiredStore();
    expect(store.edit((doc) => void normalizeFormboardLengths(doc))).toBe(true);
    const before = structuredClone(store.doc);
    expect(store.edit((doc) => void scaleFormboard(doc, 1.5))).toBe(true);
    expect(store.doc.normalizationScale).toBe(1.5);
    expect(store.doc.wires).toEqual(before.wires);
    expect(store.undo()).toBe(true);
    expect(store.doc).toEqual(before);
    expect(store.redo()).toBe(true);
    expect(store.doc.normalizationScale).toBe(1.5);
    // Change the physical measurement, then normalize at the new saved scale.
    store.edit((doc) => {
      findSegment(doc, "s2")!.len = "40";
    });
    expect(store.edit((doc) => void normalizeSegmentLength(doc, "s2", "a"))).toBe(true);
    expect(polylineLength(path(store.doc, "s2"))).toBe(60);
    expect(polylineLength(path(store.doc, "s1"))).toBe(15);
  });
});

describe("individual segment normalization", () => {
  it.each(["a", "b"] as const)(
    "keeps endpoint %s of a bent branch fixed and translates only the moving side",
    (anchor) => {
      const doc = bentHarness();
      doc.normalizationScale = 1;
      const previous = structuredClone(doc);
      expect(normalizeSegmentLength(doc, "bent", anchor)).toEqual({
        status: "ok",
        scale: 1,
        incompatibleLoops: [],
        degenerateSegments: [],
      });
      expect(path(doc, "bent")).toEqual(
        anchor === "a"
          ? [
              { x: 60, y: 40 },
              { x: 60, y: 70 },
              { x: 120, y: 70 },
            ]
          : [
              { x: 20, y: 20 },
              { x: 20, y: 50 },
              { x: 80, y: 50 },
            ],
      );
      expect(position(doc, anchor === "a" ? "b" : "c")).toEqual(
        position(previous, anchor === "a" ? "b" : "c"),
      );
      const movableSide = anchor === "a" ? ["c", "d"] : ["a", "b", "e"];
      const delta = anchor === "a" ? { x: 40, y: 20 } : { x: -40, y: -20 };
      const translated = (point: Point, moved: boolean): Point => ({
        x: point.x + (moved ? delta.x : 0),
        y: point.y + (moved ? delta.y : 0),
      });
      for (const node of previous.nodes) {
        expect(position(doc, node.id)).toEqual(translated(node, movableSide.includes(node.id)));
      }
      for (const edge of previous.segments) {
        if (edge.id === "bent") continue;
        expect(path(doc, edge.id)).toEqual(
          path(previous, edge.id).map((point) => translated(point, movableSide.includes(edge.a))),
        );
      }
      for (const [table, node] of [
        ["td", "d"],
        ["te", "e"],
        ["ta", "a"],
      ] as const) {
        expect(tablePosition(doc, table)).toEqual(
          translated(tablePosition(previous, table), movableSide.includes(node)),
        );
      }
      for (const id of ["free", "title", "catalog"])
        expect(findTable(doc, id)).toEqual(findTable(previous, id));
      expect(doc.inlines).toEqual(previous.inlines);
      expect(doc.schematic).toEqual(previous.schematic);
      expect(doc.segments.map((segment) => ({ ...segment, points: undefined }))).toEqual(
        previous.segments.map((segment) => ({ ...segment, points: undefined })),
      );
      const after = structuredClone(doc);
      expect(normalizeSegmentLength(doc, "bent", anchor).status).toBe("ok");
      expect(doc).toEqual(after);
    },
  );

  it.each(["a", "b"] as const)(
    "uses actual automatic paths and holds endpoint %s when a corner appears",
    (anchor) => {
      const doc = normalizeDoc({
        square: true,
        normalizationScale: 1,
        nodes: [
          { id: "a", x: 0, y: 0 },
          { id: "b", x: 0.4, y: 0.4 },
        ],
        segments: [{ id: "s", a: "a", b: "b", len: "10" }],
      });
      const fixed = position(doc, anchor);
      expect(normalizeSegmentLength(doc, "s", anchor).status).toBe("ok");
      expect(position(doc, anchor)).toEqual(fixed);
      expect(polylineLength(path(doc, "s"))).toBeCloseTo(10, 10);
      expect(path(doc, "s")).toHaveLength(4);
      expect(findSegment(doc, "s")?.points).toBeUndefined();
    },
  );

  it.each(["a", "b"] as const)(
    "retains automatic mode at the closest achievable length for anchor %s",
    (anchor) => {
      const doc = normalizeDoc({
        square: true,
        normalizationScale: 1,
        nodes: [
          { id: "a", x: 0, y: 0 },
          { id: "b", x: 4, y: 4 },
        ],
        segments: [{ id: "s", a: "a", b: "b", len: "0.9" }],
      });
      const fixed = position(doc, anchor);
      expect(normalizeSegmentLength(doc, "s", anchor).status).toBe("ok");
      expect(position(doc, anchor)).toEqual(fixed);
      expect(polylineLength(path(doc, "s"))).toBeCloseTo(1, 10);
      expect(path(doc, "s")).toHaveLength(4);
      expect(findSegment(doc, "s")?.points).toBeUndefined();
      const after = structuredClone(doc);
      expect(normalizeSegmentLength(doc, "s", anchor).status).toBe("ok");
      expect(doc).toEqual(after);
    },
  );

  it("preserves incompatible cyclic geometry and reports the affected segment IDs without creating history", () => {
    const store = new Store();
    store.load({
      normalizationScale: 1,
      nodes: [
        { id: "a", x: 0, y: 0 },
        { id: "b", x: 3, y: 0 },
        { id: "c", x: 3, y: 4 },
      ],
      segments: [
        { id: "ab", a: "a", b: "b", len: "6" },
        { id: "bc", a: "b", b: "c", len: "4" },
        { id: "ca", a: "c", b: "a", len: "5" },
      ],
    });
    const before = structuredClone(store.doc);
    expect(
      store.edit((doc) => {
        const result = normalizeSegmentLength(doc, "ab", "b");
        expect(result.status).toBe("ok");
        expect(result.incompatibleLoops).toHaveLength(1);
        expect(new Set(result.incompatibleLoops[0])).toEqual(new Set(["ab", "bc", "ca"]));
      }),
    ).toBe(false);
    expect(store.doc).toEqual(before);
    expect(store.canUndo).toBe(false);
  });

  it("can lengthen a bent segment with coincident ends in a compatible cycle without moving the others", () => {
    const doc = normalizeDoc({
      normalizationScale: 1,
      nodes: [
        { id: "a", x: 0, y: 0 },
        { id: "b", x: 0, y: 0 },
        { id: "c", x: 3, y: 4 },
      ],
      segments: [
        { id: "ab", a: "a", b: "b", len: "4", points: [{ x: 0, y: 1 }] },
        { id: "bc", a: "b", b: "c", len: "5" },
        { id: "ca", a: "c", b: "a", len: "5" },
      ],
    });
    const before = structuredClone(doc);
    expect(normalizeSegmentLength(doc, "ab", "b").incompatibleLoops).toEqual([]);
    expect(polylineLength(path(doc, "ab"))).toBe(4);
    expect(doc.nodes).toEqual(before.nodes);
    expect(doc.segments.slice(1)).toEqual(before.segments.slice(1));
  });

  it("does not alter geometry when there is no saved scale or the selected length cannot be used", () => {
    const doc = bentHarness();
    const original = structuredClone(doc);
    expect(normalizeSegmentLength(doc, "bent", "a").status).toBe("no-scale");
    expect(doc).toEqual(original);
    doc.normalizationScale = 1;
    const before = structuredClone(doc);
    expect(normalizeSegmentLength(doc, "unknown", "a").status).toBe("no-lengths");
    expect(normalizeSegmentLength(doc, "missing", "b").status).toBe("invalid-geometry");
    expect(doc).toEqual(before);
    const zero = normalizeDoc({
      normalizationScale: 1,
      nodes: [
        { id: "a", x: 0, y: 0 },
        { id: "b", x: 0, y: 0 },
      ],
      segments: [{ id: "zero", a: "a", b: "b", len: "10" }],
    });
    expect(normalizeSegmentLength(zero, "zero", "b")).toEqual({
      status: "no-lengths",
      scale: null,
      incompatibleLoops: [],
      degenerateSegments: ["zero"],
    });
  });

  it("rejects local normalization overflow atomically and leaves the saved scale intact", () => {
    const doc = bentHarness();
    doc.normalizationScale = Number.MAX_VALUE;
    const before = structuredClone(doc);
    expect(normalizeSegmentLength(doc, "bent", "a").status).toBe("invalid-geometry");
    expect(doc).toEqual(before);
  });

  it("preserves canonical wiring and the coefficient through an undoable local normalization", () => {
    const store = wiredStore();
    store.edit((doc) => {
      doc.normalizationScale = 2;
    });
    const before = structuredClone(store.doc);
    expect(store.edit((doc) => void normalizeSegmentLength(doc, "s2", "b"))).toBe(true);
    const after = structuredClone(store.doc);
    expect(after.wires).toEqual(before.wires);
    expect(after.contacts).toEqual(before.contacts);
    expect(after.normalizationScale).toBe(2);
    expect(after.segments).toEqual(before.segments);
    expect(position(after, "b")).toEqual(position(before, "b"));
    expect(polylineLength(path(after, "s1"))).toBe(polylineLength(path(before, "s1")));
    expect(store.edit((doc) => void normalizeSegmentLength(doc, "s2", "b"))).toBe(false);
    expect(store.undo()).toBe(true);
    expect(store.doc).toEqual(before);
    expect(store.redo()).toBe(true);
    expect(store.doc).toEqual(after);
  });
});
