import { describe, expect, it } from "vitest";
import type { SchemBox } from "@/core/schematic";
import { occupiedPortX } from "@/render/schematic";

const box = (id: string, x: number, y = 0): SchemBox => ({
  id,
  title: id,
  pins: [{ cavity: "1", label: "", color: "", section: "", row: 0 }],
  x,
  y,
  w: 124,
  h: 50,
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
});
