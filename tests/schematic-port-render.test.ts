import { describe, expect, it } from "vitest";
import { portOffset } from "@/core/schematic";
import type { SchemBox, Schematic, SchemWire } from "@/core/schematic";
import { occupiedPortX, schematicDropTarget } from "@/render/schematic";

const box = (id: string, x: number, y = 0): SchemBox => ({
  id,
  title: id,
  pins: [{ cavity: "1", label: "", color: "", section: "", row: 0 }],
  x,
  y,
  w: 124,
  h: 50,
});

const wire = (a: SchemBox, b: SchemBox): SchemWire => ({
  id: "w",
  from: { box: a.id, pin: 0 },
  to: { box: b.id, pin: 0 },
  fromLabel: `${a.id}.1`,
  toLabel: `${b.id}.1`,
  func: "",
  section: "",
  color: "",
  bands: null,
  points: [
    { x: a.x + a.w, y: a.y + portOffset(a, 0) },
    { x: b.x, y: b.y + portOffset(b, 0) },
  ],
  segments: [],
  unreachable: false,
});

const model = (boxes: SchemBox[], wires: SchemWire[] = []): Schematic => ({
  boxes,
  wires,
  joints: [],
  byName: new Map(boxes.map((item) => [item.id, item])),
  bbox: { x: 0, y: 0, w: 500, h: 200 },
});

describe("add-wire handles at occupied schematic contacts", () => {
  it("keeps both handles separate from existing end handles", () => {
    const a = box("A", 0);
    expect(occupiedPortX(a, 0, 0, [a])).toBe(-13);
    expect(occupiedPortX(a, 0, a.w, [a])).toBe(a.w + 13);
  });

  it("places facing handles inside their own boxes when the gap is narrow", () => {
    const a = box("A", 0);
    const b = box("B", a.w + 24);
    const boxes = [a, b];
    expect(occupiedPortX(a, 0, a.w, boxes)).toBe(a.w - 13);
    expect(occupiedPortX(b, 0, 0, boxes)).toBe(13);
    expect(occupiedPortX(a, 0, 0, boxes)).toBe(-13);
    expect(occupiedPortX(b, 0, b.w, boxes)).toBe(b.w + 13);
  });

  it("does not consume space inside the row for a box at a different height", () => {
    const a = box("A", 0);
    const b = box("B", a.w + 24, 80);
    expect(occupiedPortX(a, 0, a.w, [a, b])).toBe(a.w + 13);
  });

  it("accepts a drop on an outside add handle and its hover bridge", () => {
    const a = box("A", 0);
    const b = box("B", 300);
    const schematic = model([a, b], [wire(a, b)]);
    const y = a.y + portOffset(a, 0);
    for (const x of [a.w + 8, a.w + 13, a.w + 19]) {
      expect(schematicDropTarget(schematic, { x, y })).toEqual({ box: a, pin: 0 });
    }
    expect(schematicDropTarget(schematic, { x: a.w + 22, y })).toBeNull();
  });

  it("accepts an inset add handle without targeting the adjacent box", () => {
    const a = box("A", 0);
    const b = box("B", a.w + 24);
    const schematic = model([a, b], [wire(a, b)]);
    const y = a.y + portOffset(a, 0);
    expect(schematicDropTarget(schematic, { x: a.w - 13, y })).toEqual({ box: a, pin: 0 });
    expect(schematicDropTarget(schematic, { x: b.x + 13, y })).toEqual({ box: b, pin: 0 });
    expect(schematicDropTarget(schematic, { x: a.w + 13, y })).toBeNull();
  });

  it("resolves an offset end by its physical port even if it reaches out of the row", () => {
    const a = box("A", 0);
    const b = box("B", 300);
    const item = wire(a, b);
    item.points[0]!.y += 9;
    expect(schematicDropTarget(model([a, b], [item]), item.points[0]!)).toEqual({ box: a, pin: 0 });
  });

  it("still accepts a drop just outside the edge at a free port", () => {
    const a = box("A", 0);
    const schematic = model([a]);
    const y = a.y + portOffset(a, 0);
    expect(schematicDropTarget(schematic, { x: a.w + 4, y })).toEqual({ box: a, pin: 0 });
    expect(schematicDropTarget(schematic, { x: a.w + 8, y })).toBeNull();
  });
});
