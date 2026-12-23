import { DOMImplementation } from "@xmldom/xmldom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BOX_PAD, HEAD_H, PIN_H, portOffset } from "@/core/schematic";
import type { SchemBox, Schematic, SchemWire } from "@/core/schematic";
import { Store } from "@/core/store";
import { t } from "@/i18n";
import { occupiedPortX, schematicDropTarget, SchematicRenderer } from "@/render/schematic";
import { SVGNS, textWidth } from "@/render/svg";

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
  byWireId: new Map(wires.map((item) => [item.id, item])),
  byInlineId: new Map(),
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

describe("schematic contact labels", () => {
  afterEach(() => vi.unstubAllGlobals());

  function drawContacts(id: string, cavities: [string, number][], occupied: number[], inwardHandles = false) {
    const contactBox = box(id, 0);
    contactBox.pins = cavities.map(([cavity, cavitySpan], index) => ({
      cavity,
      cavitySpan,
      label: "",
      color: "",
      section: "",
      row: index * 2,
    }));
    contactBox.h = HEAD_H + PIN_H * cavities.length + BOX_PAD;
    const neighbor = { ...box("neighbor", -148), h: 40 };
    const boxes = inwardHandles ? [contactBox, neighbor] : [contactBox];
    const xml = new DOMImplementation().createDocument(SVGNS, "svg", null);
    const root = xml.documentElement!;
    vi.stubGlobal("document", { createElement: () => ({ getContext: () => null }) });
    const renderer = new SchematicRenderer({
      store: new Store(),
      t,
      svg: root as unknown as SVGSVGElement,
      world: root as unknown as SVGGElement,
    });
    renderer["drawBox"](
      contactBox,
      [],
      root as unknown as SVGGElement,
      false,
      new Set(occupied.map((index) => `${id}:${index}`)),
      boxes,
    );
    const groups = Array.from(root.getElementsByTagName("g"));
    const pinRows = groups.filter((group) => group.getAttribute("data-sch") === "pin");
    const labels = pinRows.flatMap((row) =>
      Array.from(row.getElementsByTagName("text")).map((text) => ({
        label: text.textContent,
        x: Number(text.getAttribute("x")),
        y: Number(text.getAttribute("y")),
        row: Number(row.getAttribute("data-row")),
      })),
    );
    const dividers = Array.from(root.getElementsByTagName("line")).filter(
      (line) => line.getAttribute("x1") === line.getAttribute("x2"),
    );
    const leftPorts = Array.from(root.getElementsByTagName("*")).filter(
      (port) => port.getAttribute("data-sch") === "port" && port.getAttribute("data-x") === "0",
    );
    return { contactBox, labels, pinRows, dividers, leftPorts };
  }

  it.each([
    [
      "C2",
      [
        ["1C", 2],
        ["1C", 0],
        ["2C", 1],
        ["8C", 2],
        ["8C", 0],
        ["9C", 1],
      ],
    ],
    [
      "E1",
      [
        ["W13", 2],
        ["W13", 0],
        ["W14", 2],
        ["W14", 0],
        ["W15", 1],
      ],
    ],
  ] as [string, [string, number][]][])(
    "aligns every contact in %s, preserving the vertical centre and column margin",
    (id, cavities) => {
      for (const inward of [false, true]) {
        const { contactBox, labels, pinRows, dividers, leftPorts } = drawContacts(
          id,
          cavities,
          [0, 1],
          inward,
        );
        const left = inward ? 23 : 7;
        const expected = cavities.flatMap(([label, span], index) =>
          span
            ? [
                {
                  label,
                  x: left,
                  y: portOffset(contactBox, index) + ((span - 1) * PIN_H) / 2 + 3.6,
                  row: index * 2,
                },
              ]
            : [],
        );
        expect(labels).toEqual(expected);
        expect(pinRows.map((row) => row.getAttribute("data-row"))).toEqual(
          cavities.map((_, index) => String(index * 2)),
        );
        expect(dividers).toHaveLength(1);
        const dividerX = Number(dividers[0]!.getAttribute("x1"));
        for (const { label, x } of labels) {
          expect(dividerX - x - textWidth(label!, 10.5, true)).toBeGreaterThanOrEqual(4);
        }
        expect(leftPorts).toHaveLength(cavities.length);
        expect(leftPorts[0]!.getAttribute("data-pin")).toBe("0");
        const firstPort = leftPorts[0]!.getElementsByTagName("circle")[0]!;
        expect(Number(firstPort.getAttribute("cx"))).toBe(inward ? 13 : -13);
        if (inward) {
          const rightEdge = Number(firstPort.getAttribute("cx")) + Number(firstPort.getAttribute("r"));
          expect(left - rightEdge).toBeGreaterThanOrEqual(4);
        }
      }
    },
  );

  it("keeps the existing individual inset when a box has no shared contact column", () => {
    const { labels, dividers } = drawContacts(
      "C3",
      [
        ["1", 1],
        ["2", 1],
      ],
      [0],
      true,
    );
    expect(labels.map(({ x }) => x)).toEqual([23, 7]);
    expect(dividers).toHaveLength(0);
  });
});
