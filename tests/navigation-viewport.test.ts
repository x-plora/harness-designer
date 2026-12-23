import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Store } from "@/core/store";
import { componentShortName, componentSnapshot } from "@/core/component-library";
import { normalizeDoc, tableForNode } from "@/core/doc";
import { isCableEquipmentInstance, placeEquipment, setEquipmentName } from "@/core/equipment";
import { Renderer } from "@/render/renderer";
import { SchematicRenderer } from "@/render/schematic";
import * as routing from "@/core/routing";
import * as schematicCore from "@/core/schematic";
import { palette, setDrawingTheme } from "@/render/palette";
import { textWidth } from "@/render/svg";
import { drawWirePreview, WirePreview } from "@/render/wires";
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
  width = 640;
  height = 480;

  constructor(readonly localName = "g") {}

  get innerHTML(): string {
    return this.children.map((child) => child.outerHTML).join("");
  }

  get outerHTML(): string {
    const attrs = [...this.attributes].map(([key, value]) => ` ${key}="${value}"`).join("");
    return `<${this.localName}${attrs}>${this.textContent}${this.innerHTML}</${this.localName}>`;
  }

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
    return { left: 0, top: 0, width: this.width, height: this.height };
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
  let svgRoot: SvgStub;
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

  function allElements(root: SvgStub): SvgStub[] {
    return root.children.flatMap((child) => [child, ...allElements(child)]);
  }

  function byEnt(root: SvgStub, kind: string): SvgStub[] {
    return allElements(root).filter((element) => element.getAttribute("data-ent") === kind);
  }

  const wiredDoc = () =>
    normalizeDoc({
      nodes: [
        { id: "a", x: 0, y: 0, kind: "connector", name: "A" },
        { id: "b", x: 200, y: 0, kind: "connector", name: "B" },
        { id: "c", x: 100, y: 100, kind: "connector", name: "C" },
      ],
      segments: [
        { id: "s1", a: "a", b: "b", len: "400 mm" },
        { id: "s2", a: "a", b: "c", len: "200 mm" },
      ],
      tables: [
        {
          id: "ta",
          x: 0,
          y: 120,
          kind: "table",
          node: "a",
          head: ["Cavità", "Verso", "Funzione", "Colore", "Sezione"],
          rows: [
            ["1", "B.1", "Feed", "rosso", "1.5"],
            ["2", "C.1", "Ground", "blu", "1.5"],
          ],
        },
        {
          id: "tb",
          x: 200,
          y: 120,
          kind: "table",
          node: "b",
          head: ["Cavità", "Verso", "Funzione", "Colore", "Sezione"],
          rows: [["1", "A.1", "Feed", "rosso", "1.5"]],
        },
        {
          id: "tc",
          x: 100,
          y: 220,
          kind: "table",
          node: "c",
          head: ["Cavità", "Verso", "Funzione", "Colore", "Sezione"],
          rows: [["1", "A.2", "Ground", "blu", "1.5"]],
        },
      ],
    });

  beforeEach(() => {
    vi.stubGlobal("document", {
      createElementNS: (_namespace: string, tag: string) => new SvgStub(tag),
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
    svgRoot = new SvgStub("svg");
    const svg = svgRoot as unknown as SVGSVGElement;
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
        return;
      }
      if (event.reason === "selection") {
        board.requestOverlayRedraw();
        schematic.requestSelectionUpdate();
        return;
      }
      if (event.reason === "tool") {
        board.requestOverlayRedraw();
        return;
      }
      if (store.liveActive || event.reason === "live") {
        board.requestLiveRedraw();
        return;
      }
      schematic.invalidate();
      board.requestRedraw();
      schematic.requestRedraw();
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
      doc.tables[0]!.rows.push(["2", "", "giallo/verde", "1.5", "", "", "B", "2", "Second", ""]);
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

  const overlayLayer = (): SvgStub => boardWorld.children.at(-1)!;
  const ghostLayer = (): SvgStub => schematicWorld.children.at(-1)!;

  it("repaints hover, branch preview and highlights without touching the camera or strands", () => {
    store.select({ type: "node", id: "a" });
    store.setTool("branch");
    flushFrame();
    const layers = [...boardWorld.children];
    const strands = [...strandLayer().children];
    const overlay = overlayLayer();
    const wireUpdate = vi.spyOn(WirePreview.prototype, "update");
    const camera = vi.spyOn(boardWorld, "setAttribute");
    const measure = vi.spyOn(svgRoot, "getBoundingClientRect");

    board.highlight = { nodes: new Set(["b"]), segments: new Set(["s1"]) };
    board.hoverNodeId = "b";
    board.branchPreviewTo = { x: 123, y: 145 };
    board.requestOverlayRedraw();
    board.requestOverlayRedraw();
    expect(frames.size).toBe(1);
    flushFrame();
    expectSameChildren(boardWorld, layers);
    expectSameChildren(strandLayer(), strands);
    expect(overlay.getAttribute("pointer-events")).toBe("none");
    expect(overlay.children.slice(0, 4).map((child) => child.localName)).toEqual([
      "path",
      "circle",
      "circle",
      "line",
    ]);
    expect(overlay.children[1]?.getAttribute("cx")).toBe("200");
    expect(overlay.children[2]?.getAttribute("cx")).toBe("200");
    expect(overlay.children[3]?.getAttribute("x2")).toBe("200"); // snapped to hover
    expect(overlay.children[4]?.localName).toBe("rect"); // selection above transient graphics

    board.hoverNodeId = null;
    board.highlight = null;
    board.requestOverlayRedraw();
    flushFrame();
    expect(overlay.children[0]?.localName).toBe("line");
    expect(overlay.children[0]?.getAttribute("x2")).toBe("123");
    board.branchPreviewTo = null;
    board.requestOverlayRedraw();
    flushFrame();
    expect(overlay.children.every((child) => child.localName === "rect")).toBe(true);
    expectSameChildren(boardWorld, layers);
    expectSameChildren(strandLayer(), strands);
    expect(wireUpdate).not.toHaveBeenCalled();
    expect(camera).not.toHaveBeenCalled();
    expect(measure).not.toHaveBeenCalled();
  });

  it("repaints and clears the schematic wire ghost without rebuilding its model or static layers", () => {
    const layers = [...schematicWorld.children];
    const ghost = ghostLayer();
    const model = vi.spyOn(schematic, "model");
    const camera = vi.spyOn(schematicWorld, "setAttribute");
    const measure = vi.spyOn(svgRoot, "getBoundingClientRect");
    schematic.ghost = {
      from: { x: 10, y: 20 },
      to: { x: 100, y: 200 },
      hot: { box: "B", pin: -1, ok: false },
    };
    schematic.requestGhostRedraw();
    flushFrame();
    expectSameChildren(schematicWorld, layers);
    expect(ghost.getAttribute("pointer-events")).toBe("none");
    expect(ghost.children.map((child) => child.localName)).toEqual(["rect", "line", "circle"]);
    expect(ghost.children[0]?.getAttribute("stroke")).toBe(palette().errorStroke);
    expect(ghost.children[1]?.getAttribute("x2")).toBe("100");

    schematic.ghost = { ...schematic.ghost, to: { x: 120, y: 210 }, hot: null };
    schematic.requestGhostRedraw();
    flushFrame();
    expect(ghost.children.map((child) => child.localName)).toEqual(["line", "circle"]);
    expect(ghost.children[0]?.getAttribute("x2")).toBe("120");
    schematic.ghost = null;
    schematic.requestGhostRedraw();
    flushFrame();
    expect(ghost.children).toHaveLength(0);
    expectSameChildren(schematicWorld, layers);
    expect(model).not.toHaveBeenCalled();
    expect(camera).not.toHaveBeenCalled();
    expect(measure).not.toHaveBeenCalled();
  });

  it("coalesces independent view and transient-layer updates into one frame per drawing", () => {
    store.select({ type: "segment", id: "s1" });
    flushFrame();
    const boardLayers = [...boardWorld.children];
    const schematicLayers = [...schematicWorld.children];
    const strands = [...strandLayer().children];
    const wireUpdate = vi.spyOn(WirePreview.prototype, "update");
    const boardCamera = vi.spyOn(boardWorld, "setAttribute");
    const schematicCamera = vi.spyOn(schematicWorld, "setAttribute");

    board.hoverNodeId = "a";
    board.requestOverlayRedraw();
    store.setView({ x: 35, y: 110, k: 1 });
    schematic.setPan(20, 40);
    schematic.ghost = { from: { x: 10, y: 20 }, to: { x: 30, y: 40 }, hot: null };
    schematic.requestGhostRedraw();
    expect(frames.size).toBe(2);
    flushFrame();
    expectSameChildren(boardWorld, boardLayers);
    expectSameChildren(schematicWorld, schematicLayers);
    expectSameChildren(strandLayer(), strands);
    expect(wireUpdate).toHaveBeenCalledTimes(1);
    expect(boardCamera).toHaveBeenCalledTimes(1);
    expect(schematicCamera).toHaveBeenCalledTimes(1);
    expect(boardWorld.getAttribute("transform")).toBe("translate(35,110) scale(1)");
    expect(schematicWorld.getAttribute("transform")).toBe("translate(20,40) scale(1)");
    expect(overlayLayer().children[0]?.getAttribute("cx")).toBe("0");
    expect(ghostLayer().children[0]?.getAttribute("x2")).toBe("30");
  });

  it("draws the initial scene on a transient request and restores the current state when shown again", () => {
    const newBoardWorld = new SvgStub();
    const newSchematicWorld = new SvgStub();
    const svg = svgRoot as unknown as SVGSVGElement;
    const newBoard = new Renderer({ store, t, svg, world: newBoardWorld as unknown as SVGGElement });
    const newSchematic = new SchematicRenderer({
      store,
      t,
      svg,
      world: newSchematicWorld as unknown as SVGGElement,
    });
    newBoard.hoverNodeId = "a";
    newBoard.requestOverlayRedraw();
    newSchematic.ghost = { from: { x: 1, y: 2 }, to: { x: 3, y: 4 }, hot: null };
    newSchematic.requestGhostRedraw();
    flushFrame();
    expect(newBoardWorld.children[0]?.localName).toBe("rect");
    expect(newBoardWorld.children.at(-1)?.children[0]?.getAttribute("cx")).toBe("0");
    expect(newSchematicWorld.children[0]?.children.length).toBeGreaterThan(0);
    expect(newSchematicWorld.children.at(-1)?.children).toHaveLength(2);

    // A view hidden during cleanup still drops its transient graphics. A full
    // redraw when shown again uses the current camera and document.
    svgRoot.width = 0;
    svgRoot.height = 0;
    newBoard.hoverNodeId = null;
    newBoard.requestOverlayRedraw();
    newSchematic.ghost = null;
    newSchematic.requestGhostRedraw();
    flushFrame();
    expect(newBoardWorld.children.at(-1)?.children).toHaveLength(0);
    expect(newSchematicWorld.children.at(-1)?.children).toHaveLength(0);
    svgRoot.width = 640;
    svgRoot.height = 480;
    newBoard.requestRedraw();
    newSchematic.requestRedraw();
    flushFrame();
    expect(newBoardWorld.children.at(-1)?.children).toHaveLength(0);
    expect(newSchematicWorld.children.at(-1)?.children).toHaveLength(0);
  });

  it.each(["left", "right"])(
    "keeps the node name in the export without end-protection callouts when facing %s",
    (facing) => {
      store.load(
        normalizeDoc({
          nodes: [
            {
              id: "terminal",
              x: 0,
              y: 0,
              kind: "connector",
              name: "E35",
              refs: "[2]",
              style: "ring",
              facing,
            },
          ],
        }),
      );
      flushFrame();
      const initialBounds = board.contentBBox();
      store.edit((doc) => {
        doc.nodes[0]!.endProtection = {
          contacts: [{ contactId: "", terminalId: "4573738526", heatShrink: { mode: "terminal" } }],
        };
      });
      flushFrame();
      expect(board.contentBBox()).toEqual(initialBounds);
      expect(boardWorld.innerHTML).toContain(">E35 [2]</text>");
      expect(boardWorld.innerHTML).not.toContain('data-end-protection="terminal"');
      const expectNameInViewBox = (drawing: string) => {
        const [, x, y] = /<text x="([^"]+)" y="([^"]+)"[^>]*>E35 \[2\]<\/text>/.exec(drawing)!;
        const [, dx, dy] = /<g transform="translate\(([^,]+),([^)]+)\)">/.exec(drawing)!;
        const [, w, h] = /viewBox="0 0 (\d+) (\d+)"/.exec(drawing)!;
        const width = textWidth("E35 [2]", 12.5, true);
        const centerX = Number(x) + Number(dx);
        const baselineY = Number(y) + Number(dy);
        expect(centerX - width / 2).toBeGreaterThanOrEqual(0);
        expect(centerX + width / 2).toBeLessThanOrEqual(Number(w));
        expect(baselineY - 12.5).toBeGreaterThanOrEqual(0);
        expect(baselineY + 4).toBeLessThanOrEqual(Number(h));
      };
      const exported = board.renderToString();
      expectNameInViewBox(exported);
      expect(exported).not.toContain(componentShortName("4573738526"));
      expect(exported).not.toContain(t("connectorEndProtection.sheet.heatShrinkTerminal"));
      expect(exported).not.toContain('data-end-protection="terminal"');
      store.select({ type: "node", id: "terminal" });
      flushFrame();
      expect(board.contentBBox()).toEqual(initialBounds);
      expectNameInViewBox(board.renderToString());
      store.select(null);

      store.edit((doc) => {
        doc.nodes[0]!.endProtection!.bootId = "RTI-102M";
      });
      flushFrame();
      const withBoot = board.contentBBox();
      // The outline fits inside the existing connector body and name bounds.
      expect(withBoot).toEqual(initialBounds);
      for (const drawing of [boardWorld.innerHTML, board.renderToString()]) {
        expect(drawing).toContain(">E35 [2]</text>");
        const bootGroup = /<g data-end-protection="terminal"[^>]*>(.*?)<\/g>/.exec(drawing)?.[1];
        expect(bootGroup).toMatch(/^<rect .*data-end-protection-boot="RTI-102M".*><\/rect>$/);
        expect(drawing).not.toContain(componentShortName("RTI-102M"));
      }
    },
  );

  it("flushes a pending overlay for the working drawing without including it in the export", () => {
    store.select({ type: "node", id: "a" });
    store.setTool("branch");
    flushFrame();
    board.branchPreviewTo = { x: 123, y: 145 };
    board.requestOverlayRedraw();
    const exported = board.renderToString();
    expect(exported).not.toContain('x2="123" y2="145"');
    expect(exported).not.toContain('stroke-dasharray="5 4"');
    expect(frames.size).toBe(0);
    expect(overlayLayer().children[0]?.getAttribute("x2")).toBe("123");
    expect(overlayLayer().children[0]?.getAttribute("y2")).toBe("145");
    expect(strandLayer().children.length).toBeGreaterThan(0);
    board.branchPreviewTo = null;
    board.requestOverlayRedraw();
    flushFrame();
    expect(overlayLayer().children.every((child) => child.localName === "rect")).toBe(true);
  });

  it("omits internal equipment tables from the board and its exported SVG", () => {
    const component = componentSnapshot("lj18a3-8-z-by")!;
    // The SVG stub tests the complete export path without parsing library artwork.
    const generic = { ...component, id: "custom-equipment-svg-test", views: {}, artwork: {} };
    let internalId = "";
    let endTableId = "";
    store.edit((doc) => {
      const placed = placeEquipment(doc, t, generic, { x: 300, y: 120 })!;
      if (!isCableEquipmentInstance(placed)) throw new Error("Expected cable equipment");
      const instance = placed;
      setEquipmentName(doc, instance.id, "Travel limit");
      internalId = tableForNode(doc, instance.equipmentNodeId)!.id;
      endTableId = tableForNode(doc, instance.cableEndNodeId)!.id;
    });
    flushFrame();
    expect(internalId).not.toBe("");
    const exported = board.renderToString();
    for (const drawing of [boardWorld.innerHTML, exported]) {
      expect(drawing).not.toContain(`data-id="${internalId}"`);
      expect(drawing).toContain(`data-id="${endTableId}"`);
      expect(drawing).toContain("Travel limit");
    }
  });

  it.each([true, false])(
    "gives a content redraw priority over camera and transient updates (camera first: %s)",
    (cameraFirst) => {
      const boardGrid = boardWorld.children[0];
      const schematicWires = schematicWorld.children[0];
      const camera = () => {
        store.setView({ x: 15, y: 25, k: 2 });
        schematic.setPan(40, 50);
        board.hoverNodeId = "a";
        board.requestOverlayRedraw();
        schematic.ghost = { from: { x: 10, y: 20 }, to: { x: 30, y: 40 }, hot: null };
        schematic.requestGhostRedraw();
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
      expect(overlayLayer().children[0]?.getAttribute("cx")).toBe("10");
      expect(ghostLayer().children[0]?.getAttribute("x2")).toBe("30");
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

  it("updates selection, facing and bend controls and wire preview without rebuilding the world", () => {
    store.edit((doc) => {
      doc.segments[0]!.points = [{ x: 100, y: 0 }];
    });
    flushFrame();
    const previous = [...boardWorld.children];
    const strands = strandLayer();
    const route = vi.spyOn(routing, "routeWires");

    store.select({ type: "node", id: "a" });
    flushFrame();
    expectSameChildren(boardWorld, previous);
    expect(strandLayer()).toBe(strands);
    expect(route).toHaveBeenCalledTimes(1);
    expect(strands.children.length).toBeGreaterThan(0);
    const facing = byEnt(boardWorld, "facing");
    expect(facing.map((element) => element.getAttribute("data-facing"))).toEqual([
      "right",
      "left",
      "up",
      "down",
    ]);
    expect(facing.every((element) => element.getAttribute("data-id") === "a")).toBe(true);
    expect(facing.every((element) => element.getAttribute("pointer-events") === "all")).toBe(true);
    const labels = allElements(boardWorld).filter(
      (element) =>
        element.localName === "text" &&
        element.getAttribute("data-ent") === "node" &&
        element.getAttribute("data-id") === "a" &&
        element.textContent === "A",
    );
    expect(labels.some((element) => element.getAttribute("display") === "none")).toBe(true);
    expect(labels.some((element) => element.getAttribute("pointer-events") === "all")).toBe(true);

    // Hover and highlights do not rebuild the preview.
    route.mockClear();
    board.hoverNodeId = "b";
    board.requestOverlayRedraw();
    flushFrame();
    expect(route).not.toHaveBeenCalled();
    expectSameChildren(boardWorld, previous);
    expect(strands.children.length).toBeGreaterThan(0);
    board.hoverNodeId = null;

    store.select({ type: "segment", id: "s1" });
    flushFrame();
    expectSameChildren(boardWorld, previous);
    const bends = byEnt(boardWorld, "bend");
    expect(bends).toHaveLength(1);
    expect(bends[0]!.getAttribute("data-id")).toBe("s1");
    expect(bends[0]!.getAttribute("data-bend")).toBe("0");
    expect(bends[0]!.getAttribute("style")).toBe("cursor:move");
    expect(bends[0]!.getAttribute("pointer-events")).toBe("all");
    expect(byEnt(boardWorld, "facing")).toHaveLength(0);
    expect(labels[0]!.getAttribute("display")).toBe("inline");

    store.select(null);
    flushFrame();
    expectSameChildren(boardWorld, previous);
    expect(byEnt(boardWorld, "facing")).toHaveLength(0);
    expect(byEnt(boardWorld, "bend")).toHaveLength(0);
    expect(strands.children).toHaveLength(0);

    store.select({ type: "node", id: "a" });
    flushFrame();
    const exported = board.renderToString();
    expect(exported).not.toContain('data-ent="facing"');
    expect(exported).not.toContain('data-ent="bend"');
    expect(exported).not.toContain('stroke-dasharray="6 4"');
  });

  it("updates a live drag incrementally and rebuilds the world when it ends", () => {
    const layers = [...boardWorld.children];
    const grid = boardWorld.children[0];
    const tableGroup = (id: string) =>
      allElements(boardWorld).find((element) => element.getAttribute("data-table-id") === id)!;
    const table = tableGroup("ta");
    const tableChild = table.children[0];
    board.beginLiveDrag("node", "a");
    store.beginLive();
    store.live((doc) => {
      doc.nodes[0]!.x += 20;
    }, "move");
    expect(frames.size).toBe(1);
    flushFrame();
    expectSameChildren(boardWorld, layers);
    expect(boardWorld.children[0]).toBe(grid);
    expect(tableGroup("ta")).toBe(table);
    expect(table.children[0]).toBe(tableChild);

    store.endLive("move");
    board.endLiveDrag();
    flushFrame();
    expect(boardWorld.children[0]).not.toBe(grid);
  });

  it("updates the schematic selection layer without rebuilding the model or base elements", () => {
    store.load(wiredDoc());
    flushFrame();
    const cached = schematic["cached"];
    const previous = [...schematicWorld.children];
    const boxGroup = (id: string) =>
      allElements(schematicWorld).find(
        (element) => element.getAttribute("data-sch") === "box" && element.getAttribute("data-id") === id,
      )!;
    const wireHit = (id: string) =>
      allElements(schematicWorld).find(
        (element) => element.getAttribute("data-sch") === "wire" && element.getAttribute("data-id") === id,
      )!;
    const wires = schematic.model().wires;
    const redWire = wires.find((wire) => wire.fromLabel === "A.1" || wire.toLabel === "A.1")!;
    const blueWire = wires.find((wire) => wire.fromLabel === "A.2" || wire.toLabel === "A.2")!;
    const boxB = boxGroup("B");
    const boxBRect = boxB.children.find((child) => child.localName === "rect")!;
    const redHit = wireHit(redWire.id);
    const blueHit = wireHit(blueWire.id);
    const build = vi.spyOn(schematicCore, "buildSchematic");
    const model = vi.spyOn(schematic, "model");

    store.select({ type: "node", id: "b" });
    flushFrame();
    expect(model).not.toHaveBeenCalled();
    expect(build).not.toHaveBeenCalled();
    expect(schematic["cached"]).toBe(cached);
    expectSameChildren(schematicWorld, previous);
    expect(boxGroup("B")).toBe(boxB);
    expect(wireHit(redWire.id)).toBe(redHit);
    expect(wireHit(blueWire.id)).toBe(blueHit);
    expect(boxBRect.getAttribute("stroke")).toBe(palette().tableBorder);
    expect(boxBRect.getAttribute("stroke-width")).toBe("1.2");

    const elements = allElements(schematicWorld);
    const frames = elements.filter(
      (element) =>
        element.localName === "rect" &&
        element.getAttribute("stroke") === palette().selection &&
        element.getAttribute("stroke-width") === "2.2",
    );
    expect(frames).toHaveLength(1);
    expect(
      elements
        .find((element) => element.localName === "path" && element.getAttribute("stroke") === "#1d4fd7")
        ?.getAttribute("opacity"),
    ).toBe("0.18");
    expect(
      elements.find(
        (element) =>
          element.localName === "path" &&
          element.getAttribute("stroke") === "#c62828" &&
          element.getAttribute("opacity") === "1",
      ),
    ).toBeDefined();
    expect(
      elements.filter(
        (element) =>
          element.localName === "path" &&
          element.getAttribute("stroke") === palette().selection &&
          element.getAttribute("stroke-width") === "7",
      ).length,
    ).toBeGreaterThan(0);

    // Ctrl-style multi-selection lights both boxes and stops dimming the rest.
    store.toggle({ type: "node", id: "c" });
    flushFrame();
    expect(model).not.toHaveBeenCalled();
    expect(build).not.toHaveBeenCalled();
    expectSameChildren(schematicWorld, previous);
    expect(
      allElements(schematicWorld).filter(
        (element) =>
          element.localName === "rect" &&
          element.getAttribute("stroke") === palette().selection &&
          element.getAttribute("stroke-width") === "2.2",
      ),
    ).toHaveLength(2);
    expect(
      allElements(schematicWorld).find(
        (element) =>
          element.localName === "path" &&
          element.getAttribute("stroke") === "#1d4fd7" &&
          element.getAttribute("opacity") === "1",
      ),
    ).toBeDefined();

    store.select(null);
    flushFrame();
    schematic.focusedWire = redWire.id;
    schematic.requestSelectionUpdate();
    flushFrame();
    expect(model).not.toHaveBeenCalled();
    expect(build).not.toHaveBeenCalled();
    expectSameChildren(schematicWorld, previous);
    const focusedRows = allElements(schematicWorld).filter(
      (element) =>
        element.localName === "rect" &&
        element.getAttribute("fill") === palette().selection &&
        element.getAttribute("fill-opacity") === "0.18",
    );
    expect(focusedRows.length).toBeGreaterThan(0);
    expect(
      allElements(schematicWorld).find(
        (element) =>
          element.localName === "path" &&
          element.getAttribute("stroke") === "#1d4fd7" &&
          element.getAttribute("opacity") === "0.18",
      ),
    ).toBeDefined();
  });

  it("highlights a mated schematic joint in the selection layer and restores it after deselect", () => {
    store.load(
      normalizeDoc({
        nodes: [
          { id: "a", x: 0, y: 0, kind: "connector", name: "A", mate: "b" },
          { id: "b", x: 100, y: 0, kind: "connector", name: "B", mate: "a" },
        ],
        tables: [
          {
            id: "ta",
            x: 0,
            y: 100,
            kind: "table",
            node: "a",
            head: ["Cavità", "Verso", "Funzione", "Colore", "Sezione"],
            rows: [["1", "B", "Feed", "rosso", "1.5"]],
          },
          {
            id: "tb",
            x: 100,
            y: 100,
            kind: "table",
            node: "b",
            head: ["Cavità", "Verso", "Funzione", "Colore", "Sezione"],
            rows: [["1", "A", "Feed", "rosso", "1.5"]],
          },
        ],
      }),
    );
    flushFrame();
    expect(schematic.model().joints).toHaveLength(1);
    const previous = [...schematicWorld.children];
    const joints = schematicWorld.children[3]!;
    const neutral = [...joints.children];
    expect(neutral).toHaveLength(3);
    store.select({ type: "node", id: "a" });
    flushFrame();
    expectSameChildren(schematicWorld, previous);
    expect(neutral.every((element) => element.getAttribute("display") === "none")).toBe(true);
    const lit = allElements(schematicWorld).filter(
      (element) =>
        element.localName === "path" &&
        element.getAttribute("stroke") === palette().selection &&
        element.getAttribute("stroke-width") === "2",
    );
    expect(lit).toHaveLength(3);
    store.select(null);
    flushFrame();
    expect(neutral.every((element) => element.getAttribute("display") === "inline")).toBe(true);
  });

  it("defers a schematic selection refresh until the view has been drawn", () => {
    const pending = new Store();
    pending.load(wiredDoc());
    pending.select({ type: "node", id: "b" });
    const world = new SvgStub();
    const renderer = new SchematicRenderer({
      store: pending,
      t,
      svg: svgRoot as unknown as SVGSVGElement,
      world: world as unknown as SVGGElement,
    });
    const model = vi.spyOn(renderer, "model");
    renderer.requestSelectionUpdate();
    expect(frames.size).toBe(0);
    expect(world.children).toHaveLength(0);
    renderer.requestRedraw();
    flushFrame();
    expect(model).toHaveBeenCalled();
    expect(world.children.length).toBeGreaterThan(0);
    expect(
      allElements(world).filter(
        (element) =>
          element.localName === "rect" &&
          element.getAttribute("stroke") === palette().selection &&
          element.getAttribute("stroke-width") === "2.2",
      ),
    ).toHaveLength(1);
  });
});
