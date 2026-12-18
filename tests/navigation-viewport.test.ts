import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Store } from "@/core/store";
import { normalizeDoc } from "@/core/doc";
import { Renderer } from "@/render/renderer";
import { SchematicRenderer } from "@/render/schematic";
import * as routing from "@/core/routing";
import { palette, setDrawingTheme } from "@/render/palette";
import { drawWirePreview } from "@/render/wires";
import { t } from "@/i18n";
import type { Point } from "@/core/types";

const screen = { clientX: 397.75, clientY: 242.5 };
const anchor = { x: screen.clientX, y: screen.clientY };

function svgAt(left: number, top: number): SVGSVGElement {
  return {
    getBoundingClientRect: () => ({ left, top, width: 640, height: 480 }),
  } as unknown as SVGSVGElement;
}

function expectPoint(actual: Point, expected: Point): void {
  expect(actual.x).toBeCloseTo(expected.x, 9);
  expect(actual.y).toBeCloseTo(expected.y, 9);
}

describe("navigation of the independent drawing viewports", () => {
  let store: Store;
  let board: Renderer;
  let schematic: SchematicRenderer;
  const persist = vi.fn();

  beforeEach(() => {
    vi.stubGlobal(
      "requestAnimationFrame",
      vi.fn(() => 1),
    );
    persist.mockClear();
    store = new Store();
    store.load(normalizeDoc({ nodes: [{ id: "n1", x: 25, y: 30, kind: "junction" }] }));
    store.setPersister(persist);
    store.setView({ x: -40.5, y: 78.25, k: 1.25 });
    board = new Renderer({ store, t, svg: svgAt(17, 61), world: {} as SVGGElement });
    schematic = new SchematicRenderer({ store, t, svg: svgAt(657, 61), world: {} as SVGGElement });
    schematic.setPan(10.5, -12.75);
  });

  afterEach(() => vi.unstubAllGlobals());

  it("keeps the formboard anchor fixed through fractional zoom and both scale limits", () => {
    const world = board.screenToWorld(screen);
    for (const factor of [1.01, 0.96, 100, 2, 0.0001, 0.5, 1.11]) {
      board.zoomBy(factor, anchor);
      expect(store.view.k).toBeGreaterThanOrEqual(0.15);
      expect(store.view.k).toBeLessThanOrEqual(4);
      expectPoint(board.screenToWorld(screen), world);
      expectPoint(board.worldToScreen(world), anchor);
    }
  });

  it("keeps the schematic anchor fixed independently at its own scale limits", () => {
    const pivot = { clientX: screen.clientX + 640, clientY: screen.clientY };
    const world = schematic.screenToWorld(pivot);
    const initialBoard = { ...store.view };
    for (const factor of [1.01, 0.96, 100, 2, 0.0001, 0.5, 1.11]) {
      schematic.zoomBy(factor, { x: pivot.clientX, y: pivot.clientY });
      expectPoint(schematic.screenToWorld(pivot), world);
      const step = schematic.screenToWorld({ ...pivot, clientX: pivot.clientX + 1 });
      const scale = 1 / (step.x - world.x);
      expect(scale).toBeGreaterThanOrEqual(0.08 - 1e-9);
      expect(scale).toBeLessThanOrEqual(3 + 1e-9);
      expect(store.view).toEqual(initialBoard);
    }
  });

  it("translates both axes with subpixel precision without touching the document or history", () => {
    store.select({ type: "node", id: "n1" });
    const snapshot = structuredClone(store.doc);
    const historyPosition = store.historyPosition;
    const boardWorld = board.screenToWorld(screen);
    const schematicScreen = { clientX: screen.clientX + 640, clientY: screen.clientY };
    const schematicWorld = schematic.screenToWorld(schematicScreen);
    const dx = 2.75;
    const dy = -9.125;

    store.setView({ ...store.view, x: store.view.x + dx, y: store.view.y + dy });
    expectPoint(board.worldToScreen(boardWorld), { x: anchor.x + dx, y: anchor.y + dy });
    expectPoint(schematic.screenToWorld(schematicScreen), schematicWorld);

    const pan = schematic.pan();
    schematic.setPan(pan.x + dx, pan.y + dy);
    expectPoint(
      schematic.screenToWorld({
        clientX: schematicScreen.clientX + dx,
        clientY: schematicScreen.clientY + dy,
      }),
      schematicWorld,
    );
    expectPoint(board.worldToScreen(boardWorld), { x: anchor.x + dx, y: anchor.y + dy });
    expect(store.doc).toEqual(snapshot);
    expect(store.selection).toEqual({ type: "node", id: "n1" });
    expect(store.historyPosition).toBe(historyPosition);
    expect(store.canUndo).toBe(false);
    expect(persist).not.toHaveBeenCalled();
  });
});

class SvgStub {
  readonly attributes = new Map<string, string>();
  readonly children: SvgStub[] = [];
  private parent: SvgStub | null = null;
  textContent = "";

  get nextElementSibling(): SvgStub | null {
    if (!this.parent) return null;
    return this.parent.children[this.parent.children.indexOf(this) + 1] ?? null;
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  appendChild(child: SvgStub): void {
    this.insertBefore(child, null);
  }

  insertBefore(child: SvgStub, before: SvgStub | null): void {
    if (child === before) return;
    child.remove();
    const index = before ? this.children.indexOf(before) : this.children.length;
    if (index < 0) throw new Error("Reference node is not a child of this element");
    this.children.splice(index, 0, child);
    child.parent = this;
  }

  remove(): void {
    if (!this.parent) return;
    const children = this.parent.children;
    children.splice(children.indexOf(this), 1);
    this.parent = null;
  }

  replaceChildren(): void {
    for (const child of this.children) child.parent = null;
    this.children.length = 0;
  }

  querySelector(): null {
    return null;
  }

  getBoundingClientRect() {
    return { left: 0, top: 0, width: 640, height: 480 };
  }
}

describe("retaining the drawn SVG during navigation", () => {
  const frames = new Map<number, FrameRequestCallback>();
  let nextFrame = 0;
  let store: Store;
  let board: Renderer;
  let schematic: SchematicRenderer;
  let boardWorld: SvgStub;
  let schematicWorld: SvgStub;
  let zoom: { textContent: string };
  let schematicZoom: { textContent: string };

  function flushFrame(): void {
    for (const [id, callback] of [...frames]) {
      frames.delete(id);
      callback(0);
    }
  }

  function expectSameChildren(world: SvgStub, previous: SvgStub[]): void {
    expect(world.children).toHaveLength(previous.length);
    previous.forEach((element, index) => expect(world.children[index]).toBe(element));
  }

  beforeEach(() => {
    vi.stubGlobal("document", {
      createElementNS: () => new SvgStub(),
      createElement: () => ({ getContext: () => null }),
    });
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      const id = ++nextFrame;
      frames.set(id, callback);
      return id;
    });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));

    store = new Store();
    store.load(
      normalizeDoc({
        nodes: [
          { id: "a", x: 0, y: 0, kind: "connector", name: "A" },
          { id: "b", x: 200, y: 0, kind: "connector", name: "B" },
        ],
        segments: [{ id: "s1", a: "a", b: "b", len: "400 mm" }],
        tables: [
          {
            id: "ta",
            x: 0,
            y: 120,
            kind: "table",
            node: "a",
            head: ["Cavità", "Verso", "Funzione", "Colore", "Sezione"],
            rows: [["1", "B.1", "Feed", "rosso/bianco/blu", "1.5"]],
          },
        ],
      }),
    );
    store.setView({ x: 30, y: 100, k: 1 });
    const svg = new SvgStub() as unknown as SVGSVGElement;
    boardWorld = new SvgStub();
    schematicWorld = new SvgStub();
    zoom = { textContent: "" };
    schematicZoom = { textContent: "" };
    board = new Renderer({
      store,
      t,
      svg,
      world: boardWorld as unknown as SVGGElement,
      zoomLabel: zoom as HTMLElement,
    });
    schematic = new SchematicRenderer({
      store,
      t,
      svg,
      world: schematicWorld as unknown as SVGGElement,
      zoomLabel: schematicZoom as HTMLElement,
    });
    store.on("doc", (event) => {
      if (store.isViewChange(event)) {
        board.requestViewUpdate();
      } else {
        if (event.reason !== "selection" && event.reason !== "tool") schematic.invalidate();
        board.requestRedraw();
        schematic.requestRedraw();
      }
    });
    board.requestRedraw();
    schematic.requestRedraw();
    flushFrame();
  });

  afterEach(() => {
    frames.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    setDrawingTheme("light");
  });

  it("coalesces multiple camera requests and retains both scenes without recalculating unselected strands", () => {
    const preview = vi.spyOn(routing, "routeWires");
    const previousBoard = [...boardWorld.children];
    const previousSchematic = [...schematicWorld.children];
    const previousModel = schematic.model();

    store.setView({ x: 15, y: 20, k: 1 });
    store.setView({ x: 30, y: 40, k: 2 });
    expect(frames.size).toBe(1);
    flushFrame();
    expectSameChildren(boardWorld, previousBoard);
    expectSameChildren(schematicWorld, previousSchematic);
    expect(boardWorld.attributes.get("transform")).toBe("translate(30,40) scale(2)");
    expect(zoom.textContent).toBe(t("canvas.zoom", { percent: 200 }));
    expect(schematicWorld.attributes.get("transform")).toBe("translate(0,0) scale(1)");
    expect(schematic.model()).toBe(previousModel);
    expect(preview).not.toHaveBeenCalled();

    schematic.zoomBy(1.5);
    schematic.setPan(10, 20);
    expect(frames.size).toBe(1);
    flushFrame();
    expectSameChildren(boardWorld, previousBoard);
    expectSameChildren(schematicWorld, previousSchematic);
    expect(schematicWorld.attributes.get("transform")).toBe("translate(10,20) scale(1.5)");
    expect(schematicZoom.textContent).toBe(t("canvas.zoom", { percent: 150 }));
    expect(preview).not.toHaveBeenCalled();
  });

  // The strand group is the eighth drawing layer after the grid. Keeping this
  // slot is part of the drawing contract (the strands must stay above the bundles).
  const strandLayer = (): SvgStub => boardWorld.children[8]!;

  it("retains the strand paths and updates only the visible colour patches", () => {
    const routes = vi.spyOn(routing, "routeWires");
    store.select({ type: "segment", id: "s1" });
    flushFrame();
    const layer = strandLayer();
    const previous = [...boardWorld.children];
    const paths = [...layer.children];
    expect(paths).toHaveLength(4);
    expect(paths.map((path) => path.getAttribute("stroke") ?? path.getAttribute("fill"))).toEqual([
      palette().paper,
      "#c62828",
      "#ffffff",
      "#1d4fd7",
    ]);
    const white = paths[2]!;
    const blue = paths[3]!;
    const whiteData = white.getAttribute("d");
    const blueData = blue.getAttribute("d");
    expect(whiteData).toContain("M7.50,5.40 L11.00,7.60 L14.75,7.60 L11.25,5.40Z");
    expect(blueData).toContain("M11.25,5.40 L14.75,7.60 L18.50,7.60 L15.00,5.40Z");
    const writeWhite = vi.spyOn(white, "setAttribute");
    const writeBlue = vi.spyOn(blue, "setAttribute");
    routes.mockClear();

    store.setView({ x: 31, y: 100, k: 1 });
    flushFrame();
    expectSameChildren(boardWorld, previous);
    expectSameChildren(layer, paths);
    expect(writeWhite).not.toHaveBeenCalled();
    expect(writeBlue).not.toHaveBeenCalled();

    store.setView({ x: -100, y: 100, k: 1 });
    flushFrame();
    expectSameChildren(layer, paths);
    expect(white.getAttribute("d")).not.toBe(whiteData);
    expect(blue.getAttribute("d")).not.toBe(blueData);
    expect(writeWhite).toHaveBeenCalledTimes(1);
    expect(writeBlue).toHaveBeenCalledTimes(1);

    // At low zoom the band width is below one pixel. Keep only the two main paths.
    store.setView({ x: 30, y: 100, k: 0.15 });
    flushFrame();
    expectSameChildren(layer, paths.slice(0, 2));
    expect(white.getAttribute("d")).toBe("");
    expect(blue.getAttribute("d")).toBe("");

    store.setView({ x: -2000, y: 100, k: 1 });
    flushFrame();
    expectSameChildren(boardWorld, previous);
    expect(layer.children).toHaveLength(0);

    store.setView({ x: 30, y: 100, k: 1 });
    flushFrame();
    expectSameChildren(boardWorld, previous);
    expectSameChildren(layer, paths);
    expect(white.getAttribute("d")).toBe(whiteData);
    expect(blue.getAttribute("d")).toBe(blueData);
    expect(routes).not.toHaveBeenCalled();
  });

  it("preserves paint order when some bands disappear and re-enter before another strand", () => {
    store.edit((doc) => {
      doc.tables[0]!.rows.push(["2", "B.2", "Second", "giallo/verde", "1.5"]);
    });
    store.select({ type: "segment", id: "s1" });
    flushFrame();
    const layer = strandLayer();
    const paths = [...layer.children];
    expect(paths).toHaveLength(7);
    const original = paths.map((path) => [...path.attributes]);

    // At this zoom, the narrower markings of the first wire disappear while
    // the second wire's band is still visible.
    store.setView({ x: 30, y: 100, k: 0.24 });
    flushFrame();
    expectSameChildren(layer, [...paths.slice(0, 2), ...paths.slice(4)]);

    store.setView({ x: 30, y: 100, k: 1 });
    flushFrame();
    expectSameChildren(layer, paths);
    expect(layer.children.map((path) => [...path.attributes])).toEqual(original);

    const otherParent = new SvgStub();
    const earlier = new SvgStub();
    otherParent.appendChild(earlier);
    expect(drawWirePreview(store.doc, store.selection, otherParent as unknown as SVGGElement)).toBe(2);
    expect(otherParent.children[0]).toBe(earlier);
    expect(otherParent.children.slice(1).map((path) => [...path.attributes])).toEqual(original);
  });

  it("rebuilds the preview after geometry, colours, theme or selection change", () => {
    store.select({ type: "segment", id: "s1" });
    flushFrame();
    const layer = strandLayer();
    const base = layer.children[1]!;
    const oldData = base.getAttribute("d");
    store.edit((doc) => {
      doc.nodes[1]!.x += 40;
      doc.wires![0]!.color = "verde/nero";
    });
    flushFrame();
    const revised = strandLayer();
    expect(revised).not.toBe(layer);
    expect(revised.children[1]?.getAttribute("d")).not.toBe(oldData);
    expect(revised.children[1]?.getAttribute("stroke")).toBe("#2e9e3f");
    expect(revised.children[2]?.getAttribute("fill")).toBe("#111111");

    setDrawingTheme("dark");
    board.requestRedraw();
    flushFrame();
    expect(strandLayer()).not.toBe(revised);
    expect(strandLayer().children[0]?.getAttribute("stroke")).toBe(palette().paper);

    store.select(null);
    flushFrame();
    expect(strandLayer().children).toHaveLength(0);
    store.setView({ x: 30, y: 100, k: 1 });
    flushFrame();
    expect(strandLayer().children).toHaveLength(0);
  });

  it.each([true, false])(
    "gives a content redraw priority over a camera update (camera first: %s)",
    (cameraFirst) => {
      const boardGrid = boardWorld.children[0];
      const schematicWires = schematicWorld.children[0];
      const camera = () => {
        store.setView({ x: 15, y: 25, k: 2 });
        schematic.setPan(40, 50);
      };
      const redraw = () => {
        store.edit((doc) => {
          doc.nodes[0]!.x += 10;
        });
      };
      if (cameraFirst) {
        camera();
        redraw();
      } else {
        redraw();
        camera();
      }
      expect(frames.size).toBe(2);
      flushFrame();
      expect(boardWorld.children[0]).not.toBe(boardGrid);
      expect(schematicWorld.children[0]).not.toBe(schematicWires);
      expect(boardWorld.attributes.get("transform")).toBe("translate(15,25) scale(2)");
      expect(schematicWorld.attributes.get("transform")).toBe("translate(40,50) scale(1)");
    },
  );

  it("rebuilds the drawings when a document edit supplies the same reason as camera navigation", () => {
    const boardGrid = boardWorld.children[0];
    const schematicWires = schematicWorld.children[0];
    const previousModel = schematic.model();

    expect(
      store.edit((doc) => {
        doc.nodes[0]!.x += 10;
      }, "view"),
    ).toBe(true);
    expect(frames.size).toBe(2);
    flushFrame();
    expect(boardWorld.children[0]).not.toBe(boardGrid);
    expect(schematicWorld.children[0]).not.toBe(schematicWires);
    expect(schematic.model()).not.toBe(previousModel);
  });

  it("replaces a queued camera update with an immediate full redraw", () => {
    const grid = boardWorld.children[0];
    store.setView({ x: 1, y: 2, k: 3 });
    expect(frames.size).toBe(1);
    board.redrawNow();
    expect(frames.size).toBe(0);
    expect(boardWorld.children[0]).not.toBe(grid);
    expect(boardWorld.attributes.get("transform")).toBe("translate(1,2) scale(3)");
    const previous = [...boardWorld.children];
    store.setView({ x: 2, y: 2, k: 3 });
    flushFrame();
    expectSameChildren(boardWorld, previous);
  });
});
