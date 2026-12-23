import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cell, findNode, normalizeDoc, resolveDest, tableColumns } from "@/core/doc";
import { portOffset } from "@/core/schematic";
import { prepareReleaseSnapshot } from "@/core/production-revision";
import { Store } from "@/core/store";
import type { HarnessDoc, Point } from "@/core/types";
import { t } from "@/i18n";
import { Renderer } from "@/render/renderer";
import { SchematicRenderer } from "@/render/schematic";
import { attachInteraction } from "@/ui/interaction";
import { attachSchematicInteraction } from "@/ui/schematic";
import { pointerAt } from "@/ui/pointer";
import { setViewMode } from "@/ui/viewmode";

/** Minimal SVG hit targets and pointer capture; the actual handlers and cameras run unchanged. */
class ElementStub extends EventTarget {
  private readonly captures = new Set<number>();
  readonly classList = { toggle: vi.fn() };
  readonly clientWidth = 640;
  readonly clientHeight = 480;
  textContent = "";

  constructor(
    private readonly attrs: Record<string, string> = {},
    private readonly parent: ElementStub | null = null,
  ) {
    super();
  }

  getAttribute(name: string): string | null {
    return this.attrs[name] ?? null;
  }

  closest(selector: string): ElementStub | null {
    const match = selector.match(/^\[([\w-]+)(?:="([^"]+)")?\]$/);
    if (match?.[1] && this.getAttribute(match[1]) !== null) {
      if (match[2] === undefined || this.getAttribute(match[1]) === match[2]) return this;
    }
    return this.parent?.closest(selector) ?? null;
  }

  contains(element: ElementStub | null): boolean {
    return !!element && (element === this || this.contains(element.parent));
  }

  getBoundingClientRect() {
    return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight };
  }

  setPointerCapture(id: number): void {
    this.captures.add(id);
  }

  hasPointerCapture(id: number): boolean {
    return this.captures.has(id);
  }

  releasePointerCapture(id: number): void {
    this.captures.delete(id);
  }
}

function pointer(
  svg: ElementStub,
  type: string,
  position: Point,
  target = svg,
  button = 0,
  ctrlKey = false,
): void {
  const event = Object.assign(new Event(type, { cancelable: true }), {
    clientX: position.x,
    clientY: position.y,
    pointerId: 1,
    button,
    ctrlKey,
    metaKey: false,
    altKey: false,
  });
  Object.defineProperty(event, "target", { value: target });
  svg.dispatchEvent(event);
}

function wheel(svg: ElementStub, position: Point, dx: number, dy: number, ctrlKey = false): Event {
  const event = Object.assign(new Event("wheel", { cancelable: true }), {
    clientX: position.x,
    clientY: position.y,
    deltaMode: 0,
    deltaX: dx,
    deltaY: dy,
    ctrlKey,
  });
  svg.dispatchEvent(event);
  return event;
}

describe("navigation while interacting with the drawing", () => {
  const cleanups: (() => void)[] = [];
  let boardSvg: ElementStub;
  let schematicSvg: ElementStub;
  let hit: ElementStub;
  let store: Store;
  let board: Renderer;
  let schematic: SchematicRenderer;
  const onEdit = vi.fn();
  const onEditWire = vi.fn();
  const onDeleteWires = vi.fn(() => Promise.resolve(true));
  const svg = (element: ElementStub) => element as unknown as SVGSVGElement;

  const destOf = (doc: HarnessDoc, tableId: string, cavity: string): string => {
    const table = doc.tables.find(({ id }) => id === tableId)!;
    const cols = tableColumns(table);
    const row = table.rows.find((item) => cell(item, cols.cavity) === cavity)!;
    const dest = resolveDest(row, cols);
    return dest ? `${dest.connector}.${dest.cavity}` : cell(row, cols.dest);
  };

  const interactionDoc = (wired = false): HarnessDoc =>
    normalizeDoc({
      nodes: [
        { id: "a", kind: "connector", name: "A", x: 40, y: 40 },
        { id: "b", kind: "connector", name: "B", x: 300, y: 40 },
        { id: "c", kind: "connector", name: "C", x: 300, y: 200 },
      ],
      segments: [
        { id: "s1", a: "a", b: "b", len: "100 mm" },
        { id: "s2", a: "b", b: "c", len: "100 mm" },
      ],
      tables: [
        {
          id: "ta",
          node: "a",
          title: "A",
          head: ["Cavity", "To", "Function", "Colour", "Section"],
          rows: [
            ["1", wired ? "B.1" : "", wired ? "Power" : "", wired ? "Red" : "", wired ? "1.5" : ""],
            ["2", "", "", "", ""],
          ],
        },
        {
          id: "tb",
          node: "b",
          title: "B",
          head: ["Cavity", "To", "Function", "Colour", "Section"],
          rows: [
            ["1", wired ? "A.1" : "", wired ? "Power" : "", wired ? "Red" : "", wired ? "1.5" : ""],
            ["2", "", "", "", ""],
          ],
        },
        {
          id: "tc",
          node: "c",
          title: "C",
          head: ["Cavity", "To", "Function", "Colour", "Section"],
          rows: [
            ["1", "", "", "", ""],
            ["2", "", "", "", ""],
          ],
        },
      ],
      schematic: { A: { x: 40, y: 40 }, B: { x: 300, y: 40 }, C: { x: 300, y: 200 } },
    });

  beforeEach(() => {
    vi.useFakeTimers();
    onEdit.mockClear();
    onEditWire.mockClear();
    onDeleteWires.mockClear();
    vi.stubGlobal("Element", ElementStub);
    vi.stubGlobal("HTMLElement", ElementStub);
    vi.stubGlobal("window", new EventTarget());
    const body = new ElementStub();
    vi.stubGlobal(
      "document",
      Object.assign(new EventTarget(), {
        body,
        activeElement: body,
        elementFromPoint: () => hit,
        createElement: () => ({ getContext: () => null }),
      }),
    );
    vi.stubGlobal(
      "requestAnimationFrame",
      vi.fn(() => 1),
    );
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    setViewMode("board");
    boardSvg = new ElementStub();
    schematicSvg = new ElementStub();
    hit = boardSvg;
    store = new Store();
    store.load(normalizeDoc({ nodes: [{ id: "a", kind: "connector", name: "A", x: 100, y: 120 }] }));
    store.snapEnabled = false;
    board = new Renderer({ store, t, svg: svg(boardSvg), world: {} as SVGGElement });
    schematic = new SchematicRenderer({ store, t, svg: svg(schematicSvg), world: {} as SVGGElement });
    cleanups.push(
      attachInteraction({
        store,
        renderer: board,
        svg: svg(boardSvg),
        t,
        onContextMenu: vi.fn(),
        onEdit,
      }),
      attachSchematicInteraction({
        store,
        schematic,
        svg: svg(schematicSvg),
        onFocusChange: vi.fn(),
        onEditWire,
        onDeleteWires,
      }),
    );
  });

  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup();
    vi.restoreAllMocks();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("keeps panning additive when mouse drag and two-axis wheel events alternate", () => {
    store.select({ type: "node", id: "a" });
    pointer(boardSvg, "pointerdown", { x: 50, y: 60 }, boardSvg, 1);
    pointer(boardSvg, "pointermove", { x: 55, y: 70 });
    expect(store.view).toEqual({ x: 5, y: 10, k: 1 });
    expect(wheel(boardSvg, { x: 55, y: 70 }, 10.25, 4.5).defaultPrevented).toBe(true);
    expect(store.view).toEqual({ x: -5.25, y: 5.5, k: 1 });
    pointer(boardSvg, "pointermove", { x: 60, y: 75 });
    pointer(boardSvg, "pointerup", { x: 60, y: 75 }, boardSvg, 1);
    expect(store.view).toEqual({ x: -0.25, y: 10.5, k: 1 });
    expect(store.selection).toEqual({ type: "node", id: "a" });
    expect(store.historyPosition).toBe(0);
    expect(schematic.pan()).toEqual({ x: 0, y: 0 });
  });

  it("does not move the held node during a camera change or on the next stationary pointer event", () => {
    const node = new ElementStub({ "data-ent": "node", "data-id": "a" }, boardSvg);
    pointer(boardSvg, "pointerdown", { x: 100, y: 120 }, node);
    pointer(boardSvg, "pointermove", { x: 120, y: 130 });
    expect(store.doc.nodes[0]).toMatchObject({ x: 120, y: 130 });
    const snapshot = structuredClone(store.doc);
    wheel(boardSvg, { x: 120, y: 130 }, 30, 20);
    pointer(boardSvg, "pointermove", { x: 120, y: 130 });
    expect(store.doc).toEqual(snapshot);
    pointer(boardSvg, "pointermove", { x: 125, y: 134 });
    expect(store.doc.nodes[0]).toMatchObject({ x: 125, y: 134 });
    pointer(boardSvg, "pointerup", { x: 125, y: 134 });
    expect(store.historyPosition).toBe(1);
    store.undo();
    expect(store.doc.nodes[0]).toMatchObject({ x: 100, y: 120 });
  });

  it("updates a branch preview and the pointer's document coordinates without an edit", () => {
    store.select({ type: "node", id: "a" });
    store.setTool("branch");
    const fullRedraw = vi.spyOn(board, "requestRedraw");
    const overlayRedraw = vi.spyOn(board, "requestOverlayRedraw");
    pointer(boardSvg, "pointermove", { x: 160, y: 160 });
    expect(board.branchPreviewTo).toEqual({ x: 160, y: 160 });
    const snapshot = structuredClone(store.doc);
    wheel(boardSvg, { x: 160, y: 160 }, 12.5, 6.25);
    expect(board.branchPreviewTo).toEqual({ x: 172.5, y: 166.25 });
    expect(pointerAt()).toEqual(board.branchPreviewTo);
    expect(store.doc).toEqual(snapshot);
    expect(store.tool).toBe("branch");
    expect(store.historyPosition).toBe(0);
    expect(fullRedraw).not.toHaveBeenCalled();
    expect(overlayRedraw).toHaveBeenCalledTimes(2);
    pointer(boardSvg, "pointerleave", { x: 160, y: 160 });
    expect(board.branchPreviewTo).toBeNull();
    expect(overlayRedraw).toHaveBeenCalledTimes(3);
  });

  it("keeps the schematic box drag independent of simultaneous wheel panning", () => {
    hit = schematicSvg;
    setViewMode("split");
    const box = schematic.model().byName.get("A")!;
    const target = new ElementStub({ "data-sch": "box", "data-id": box.id }, schematicSvg);
    pointer(schematicSvg, "pointerdown", { x: box.x + 10, y: box.y + 10 }, target);
    const moved = { x: box.x + 30, y: box.y + 20 };
    pointer(schematicSvg, "pointermove", moved);
    const snapshot = structuredClone(store.doc);
    wheel(schematicSvg, moved, 20, 10);
    pointer(schematicSvg, "pointermove", moved);
    expect(store.doc).toEqual(snapshot);
    pointer(schematicSvg, "pointermove", { x: moved.x + 6, y: moved.y + 8 });
    expect(store.doc.schematic?.[box.id]).toEqual({ x: box.x + 26, y: box.y + 18 });
    pointer(schematicSvg, "pointerup", { x: moved.x + 6, y: moved.y + 8 });
    expect(store.historyPosition).toBe(1);
    expect(store.view).toEqual({ x: 0, y: 0, k: 1 });
    expect(schematic.pan()).toEqual({ x: -20, y: -10 });
  });

  it("redraws the schematic frame on every live shift and reverts it on Escape", () => {
    hit = schematicSvg;
    setViewMode("schematic");
    store.load(interactionDoc());
    const invalidate = vi.spyOn(schematic, "invalidate");
    const redraw = vi.spyOn(schematic, "requestRedraw");
    const box = schematic.model().byName.get("A")!;
    const start = structuredClone(store.doc.schematic!.A!);
    const target = new ElementStub({ "data-sch": "box", "data-id": box.id }, schematicSvg);
    pointer(schematicSvg, "pointerdown", { x: box.x + 10, y: box.y + 10 }, target);

    // under the drag threshold neither the model nor the frame moves
    pointer(schematicSvg, "pointermove", { x: box.x + 12, y: box.y + 11 });
    expect(invalidate).not.toHaveBeenCalled();
    expect(redraw).not.toHaveBeenCalled();
    expect(store.doc.schematic?.A).toEqual(start);
    expect(store.historyPosition).toBe(0);

    // every live shift rebuilds and redraws the frame before the pointer is released
    pointer(schematicSvg, "pointermove", { x: box.x + 20, y: box.y + 30 });
    expect(invalidate).toHaveBeenCalledTimes(1);
    expect(redraw).toHaveBeenCalledTimes(1);
    expect(store.doc.schematic?.A).toEqual({ x: box.x + 10, y: box.y + 20 });
    expect(store.historyPosition).toBe(0);

    pointer(schematicSvg, "pointermove", { x: box.x + 40, y: box.y + 50 });
    expect(invalidate).toHaveBeenCalledTimes(2);
    expect(redraw).toHaveBeenCalledTimes(2);
    expect(store.doc.schematic?.A).toEqual({ x: box.x + 30, y: box.y + 40 });
    expect(store.historyPosition).toBe(0);

    // Escape puts the frame back and leaves no history step behind
    window.dispatchEvent(Object.assign(new Event("keydown"), { key: "Escape" }));
    expect(store.doc.schematic?.A).toEqual(start);
    expect(store.historyPosition).toBe(0);
    expect(schematicSvg.hasPointerCapture(1)).toBe(false);
  });

  it("collects two connectors with Ctrl-click on either view without dragging them", () => {
    store.load({
      nodes: [
        { id: "a", kind: "connector", name: "A", x: 100, y: 120 },
        { id: "b", kind: "connector", name: "B", x: 300, y: 120 },
      ],
    });
    const before = structuredClone(store.doc);
    const targetA = new ElementStub({ "data-ent": "node", "data-id": "a" }, boardSvg);
    const targetB = new ElementStub({ "data-ent": "node", "data-id": "b" }, boardSvg);
    for (const [node, target] of [
      [store.doc.nodes[0]!, targetA],
      [store.doc.nodes[1]!, targetB],
    ] as const) {
      pointer(boardSvg, "pointerdown", node, target, 0, true);
      pointer(boardSvg, "pointerup", node, target);
    }
    expect(store.selected().map(({ id }) => id)).toEqual(["b", "a"]);
    pointer(boardSvg, "contextmenu", store.doc.nodes[0]!, targetA, 2);
    expect(store.selected().map(({ id }) => id)).toEqual(["b", "a"]);
    store.select(null);
    setViewMode("schematic");
    for (const box of schematic.model().boxes) {
      const target = new ElementStub({ "data-sch": "box", "data-id": box.id }, schematicSvg);
      const at = { x: box.x + 10, y: box.y + 10 };
      pointer(schematicSvg, "pointerdown", at, target, 0, true);
      pointer(schematicSvg, "pointerup", at, target);
    }
    expect(new Set(store.selected().map(({ id }) => id))).toEqual(new Set(["a", "b"]));
    expect(store.doc).toEqual(before);
    expect(store.historyPosition).toBe(0);
  });

  it("keeps the live schematic wire preview under its pointer after navigation", () => {
    hit = schematicSvg;
    setViewMode("schematic");
    const box = schematic.model().byName.get("A")!;
    const port = new ElementStub(
      { "data-sch": "port", "data-id": box.id, "data-pin": "-1", "data-x": "0" },
      schematicSvg,
    );
    const start = { x: box.x, y: box.y + 10 };
    const moved = { x: start.x + 100, y: start.y + 60 };
    const fullRedraw = vi.spyOn(schematic, "requestRedraw");
    const ghostRedraw = vi.spyOn(schematic, "requestGhostRedraw");
    const snapshot = structuredClone(store.doc);
    pointer(schematicSvg, "pointerdown", start, port);
    wheel(schematicSvg, start, 10, 4);
    expect(schematic.ghost).toBeNull();
    pointer(schematicSvg, "pointermove", moved);
    const from = schematic.ghost?.from;
    expect(from).toBeDefined();
    wheel(schematicSvg, moved, 6, 3);
    expect(schematic.ghost).toMatchObject({
      from,
      to: schematic.screenToWorld({ clientX: moved.x, clientY: moved.y }),
    });
    expect(store.doc).toEqual(snapshot);
    expect(store.historyPosition).toBe(0);
    pointer(schematicSvg, "pointercancel", moved);
    expect(schematic.ghost).toBeNull();
    expect(fullRedraw).not.toHaveBeenCalled();
    expect(ghostRedraw).toHaveBeenCalledTimes(3);
  });

  it("previews a new wire without cloning or mutating the document and cancels with Escape", () => {
    hit = schematicSvg;
    setViewMode("schematic");
    store.load(interactionDoc());
    const model = schematic.model();
    const a = model.byName.get("A")!;
    const b = model.byName.get("B")!;
    const port = new ElementStub(
      { "data-sch": "port", "data-id": "A", "data-pin": "0", "data-x": "1" },
      schematicSvg,
    );
    const snapshot = structuredClone(store.doc);
    const history = store.historyPosition;
    const start = { x: a.x + a.w, y: a.y + portOffset(a, 0) };
    const overB1 = { x: b.x + 20, y: b.y + portOffset(b, 0) };
    const overB2 = { x: b.x + 20, y: b.y + portOffset(b, 1) };
    const overA2 = { x: a.x + 20, y: a.y + portOffset(a, 1) };
    const overA1 = { x: a.x + 20, y: a.y + portOffset(a, 0) };
    const stringify = vi.spyOn(JSON, "stringify");
    pointer(schematicSvg, "pointerdown", start, port);
    stringify.mockClear();
    pointer(schematicSvg, "pointermove", { x: start.x + 10, y: start.y });
    pointer(schematicSvg, "pointermove", overB1);
    expect(schematic.ghost?.hot).toEqual({ box: "B", pin: 0, ok: true });
    expect(stringify).not.toHaveBeenCalled();
    pointer(schematicSvg, "pointermove", { x: overB1.x + 2, y: overB1.y + 1 });
    expect(schematic.ghost?.hot).toEqual({ box: "B", pin: 0, ok: true });
    expect(stringify).not.toHaveBeenCalled();
    pointer(schematicSvg, "pointermove", overB2);
    expect(schematic.ghost?.hot).toEqual({ box: "B", pin: 1, ok: true });
    pointer(schematicSvg, "pointermove", overA2);
    expect(schematic.ghost?.hot).toEqual({ box: "A", pin: 1, ok: true });
    // the very same cavity of the same connector is not a wire
    pointer(schematicSvg, "pointermove", overA1);
    expect(schematic.ghost?.hot).toEqual({ box: "A", pin: 0, ok: false });
    expect(stringify).not.toHaveBeenCalled();
    expect(store.doc).toEqual(snapshot);
    expect(store.historyPosition).toBe(history);
    window.dispatchEvent(Object.assign(new Event("keydown"), { key: "Escape" }));
    expect(schematic.ghost).toBeNull();
    expect(store.doc).toEqual(snapshot);
    expect(store.historyPosition).toBe(history);
  });

  it("creates a new connection when the previewed wire is dropped", () => {
    hit = schematicSvg;
    setViewMode("schematic");
    store.load(interactionDoc());
    const model = schematic.model();
    const a = model.byName.get("A")!;
    const b = model.byName.get("B")!;
    const port = new ElementStub(
      { "data-sch": "port", "data-id": "A", "data-pin": "0", "data-x": "1" },
      schematicSvg,
    );
    const start = { x: a.x + a.w, y: a.y + portOffset(a, 0) };
    const overB1 = { x: b.x + 20, y: b.y + portOffset(b, 0) };
    const history = store.historyPosition;
    pointer(schematicSvg, "pointerdown", start, port);
    pointer(schematicSvg, "pointermove", overB1);
    expect(schematic.ghost?.hot).toEqual({ box: "B", pin: 0, ok: true });
    pointer(schematicSvg, "pointerup", overB1);
    expect(schematic.ghost).toBeNull();
    expect(destOf(store.doc, "ta", "1")).toBe("B.1");
    expect(destOf(store.doc, "tb", "1")).toBe("A.1");
    expect(store.historyPosition).toBe(history + 1);
  });

  it("moves an existing wire end through a previewed drop", () => {
    hit = schematicSvg;
    setViewMode("schematic");
    store.load(interactionDoc(true));
    const model = schematic.model();
    const c = model.byName.get("C")!;
    const wire = model.wires[0]!;
    const end = wire.points.at(-1)!;
    const endTarget = new ElementStub({ "data-sch": "end", "data-id": wire.id }, schematicSvg);
    const overC1 = { x: c.x + 20, y: c.y + portOffset(c, 0) };
    const snapshot = structuredClone(store.doc);
    const history = store.historyPosition;
    pointer(schematicSvg, "pointerdown", end, endTarget);
    pointer(schematicSvg, "pointermove", overC1);
    expect(schematic.ghost?.hot).toEqual({ box: "C", pin: 0, ok: true });
    expect(store.doc).toEqual(snapshot);
    pointer(schematicSvg, "pointerup", overC1);
    expect(schematic.ghost).toBeNull();
    expect(destOf(store.doc, "ta", "1")).toBe("C.1");
    expect(destOf(store.doc, "tb", "1")).toBe("");
    expect(destOf(store.doc, "tc", "1")).toBe("A.1");
    expect(store.historyPosition).toBe(history + 1);
  });

  it("discards a pending ambiguous wheel operation when the view changes", () => {
    wheel(boardSvg, { x: 150, y: 150 }, 0, 0.25);
    setViewMode("schematic");
    vi.advanceTimersByTime(200);
    expect(store.view).toEqual({ x: 0, y: 0, k: 1 });
    expect(store.historyPosition).toBe(0);
  });

  it("keeps approved sheet selections and navigation without starting edits", async () => {
    const release = await prepareReleaseSnapshot(store.doc, "B", "Engineer", "en");
    store.load(release.doc);
    const snapshot = structuredClone(store.doc);
    const beginLive = vi.spyOn(store, "beginLive");
    const node = new ElementStub({ "data-ent": "node", "data-id": "a" }, boardSvg);
    pointer(boardSvg, "pointerdown", { x: 100, y: 120 }, node);
    pointer(boardSvg, "pointermove", { x: 140, y: 160 });
    pointer(boardSvg, "pointerup", { x: 140, y: 160 });
    expect(store.selection).toEqual({ type: "node", id: "a" });
    expect(beginLive).not.toHaveBeenCalled();
    pointer(boardSvg, "dblclick", { x: 100, y: 120 }, node);
    expect(onEdit).not.toHaveBeenCalled();
    pointer(boardSvg, "pointerdown", { x: 60, y: 60 }, boardSvg, 1);
    pointer(boardSvg, "pointermove", { x: 85, y: 90 });
    pointer(boardSvg, "pointerup", { x: 85, y: 90 }, boardSvg, 1);
    expect(store.view).toEqual({ x: 25, y: 30, k: 1 });
    expect(wheel(boardSvg, { x: 85, y: 90 }, 3, 5).defaultPrevented).toBe(true);
    expect(store.view).toEqual({ x: 22, y: 25, k: 1 });
    expect(store.doc).toEqual(snapshot);
    expect(store.historyPosition).toBe(0);
  });

  it("keeps schematic focus and camera navigation but prevents approved box and wire drags", async () => {
    store.load({
      nodes: [
        { id: "a", kind: "connector", name: "A", x: 100, y: 120 },
        { id: "b", kind: "connector", name: "B", x: 200, y: 120 },
      ],
      tables: [
        { id: "ta", kind: "table", node: "a", title: "A", head: ["Cavity", "To"], rows: [["1", "B.1"]] },
        { id: "tb", kind: "table", node: "b", title: "B", head: ["Cavity", "To"], rows: [["1", "A.1"]] },
      ],
    });
    const release = await prepareReleaseSnapshot(store.doc, "A", "Engineer", "en");
    store.load(release.doc);
    setViewMode("schematic");
    const snapshot = structuredClone(store.doc);
    const beginLive = vi.spyOn(store, "beginLive");
    const box = schematic.model().byName.get("A")!;
    const boxTarget = new ElementStub({ "data-sch": "box", "data-id": box.id }, schematicSvg);
    const start = { x: box.x + 10, y: box.y + 10 };
    const moved = { x: start.x + 100, y: start.y + 60 };
    pointer(schematicSvg, "pointerdown", start, boxTarget);
    pointer(schematicSvg, "pointermove", moved);
    pointer(schematicSvg, "pointerup", moved);
    expect(store.selection).toEqual({ type: "node", id: "a" });
    expect(beginLive).not.toHaveBeenCalled();
    const port = new ElementStub(
      { "data-sch": "port", "data-id": box.id, "data-pin": "0", "data-x": "0" },
      boxTarget,
    );
    pointer(schematicSvg, "pointerdown", start, port);
    pointer(schematicSvg, "pointermove", moved);
    pointer(schematicSvg, "pointerup", moved);
    expect(schematic.ghost).toBeNull();
    const wire = schematic.model().wires[0]!;
    const wireTarget = new ElementStub({ "data-sch": "wire", "data-id": wire.id }, schematicSvg);
    pointer(schematicSvg, "pointerdown", start, wireTarget);
    pointer(schematicSvg, "pointerup", start, wireTarget);
    expect(schematic.focusedWire).toBe(wire.id);
    pointer(schematicSvg, "pointerdown", start, wireTarget);
    pointer(schematicSvg, "pointerup", start, wireTarget);
    expect(onEditWire).not.toHaveBeenCalled();
    expect(schematic.focusedWire).toBe(wire.id);
    window.dispatchEvent(Object.assign(new Event("keydown"), { key: "Delete" }));
    expect(onDeleteWires).not.toHaveBeenCalled();
    expect(wheel(schematicSvg, start, 8, 4).defaultPrevented).toBe(true);
    expect(schematic.pan().x).toBeLessThan(0);
    expect(store.doc).toEqual(snapshot);
  });

  it("starts and ends the renderer live drag around a node gesture", () => {
    const begin = vi.spyOn(board, "beginLiveDrag");
    const end = vi.spyOn(board, "endLiveDrag");
    const seenBeforeLive = vi.fn();
    store.on("doc", (event) => {
      if (event.reason === "move" && store.liveActive) seenBeforeLive(begin.mock.calls.length);
    });
    const target = new ElementStub({ "data-ent": "node", "data-id": "a" }, boardSvg);
    pointer(boardSvg, "pointerdown", { x: 100, y: 120 }, target);
    pointer(boardSvg, "pointermove", { x: 140, y: 160 });
    expect(store.doc.nodes[0]).toMatchObject({ x: 140, y: 160 });
    expect(begin).toHaveBeenCalledTimes(1);
    expect(begin).toHaveBeenCalledWith("node", "a");
    expect(seenBeforeLive).toHaveBeenCalledWith(1);
    expect(end).not.toHaveBeenCalled();
    pointer(boardSvg, "pointerup", { x: 140, y: 160 });
    expect(store.liveActive).toBe(false);
    expect(end).toHaveBeenCalledTimes(1);
  });

  it("announces table, inline and bend drag kinds to the renderer", () => {
    store.load(
      normalizeDoc({
        nodes: [
          { id: "a", kind: "connector", name: "A", x: 100, y: 120 },
          { id: "b", kind: "connector", name: "B", x: 320, y: 120 },
        ],
        segments: [{ id: "s", a: "a", b: "b", len: "100 mm", points: [{ x: 200, y: 140 }] }],
        inlines: [{ id: "n1", seg: "s", t: 0.5, text: "TAG", color: "#e8942a" }],
        tables: [{ id: "t1", x: 20, y: 20, kind: "table", title: "T", head: ["A"], rows: [["1"]] }],
      }),
    );
    const begin = vi.spyOn(board, "beginLiveDrag");
    const end = vi.spyOn(board, "endLiveDrag");
    for (const [kind, id, target, start, move] of [
      [
        "table",
        "t1",
        new ElementStub({ "data-ent": "table", "data-id": "t1" }, boardSvg),
        { x: 30, y: 30 },
        { x: 50, y: 55 },
      ],
      [
        "inline",
        "n1",
        new ElementStub({ "data-ent": "inline", "data-id": "n1" }, boardSvg),
        { x: 60, y: 60 },
        { x: 240, y: 180 },
      ],
    ] as const) {
      begin.mockClear();
      end.mockClear();
      pointer(boardSvg, "pointerdown", start, target);
      pointer(boardSvg, "pointermove", move);
      expect(begin).toHaveBeenCalledWith(kind, id);
      expect(end).not.toHaveBeenCalled();
      pointer(boardSvg, "pointerup", move);
      expect(end).toHaveBeenCalledTimes(1);
    }

    store.select({ type: "segment", id: "s" });
    begin.mockClear();
    end.mockClear();
    const handle = new ElementStub({ "data-ent": "bend", "data-id": "s", "data-bend": "0" }, boardSvg);
    pointer(boardSvg, "pointerdown", { x: 200, y: 140 }, handle);
    pointer(boardSvg, "pointermove", { x: 220, y: 170 });
    expect(begin).toHaveBeenCalledWith("bend", "s");
    pointer(boardSvg, "pointerup", { x: 220, y: 170 });
    expect(end).toHaveBeenCalledTimes(1);
  });

  it("cancels a live drag on Escape and ends the renderer live state", () => {
    const end = vi.spyOn(board, "endLiveDrag");
    const target = new ElementStub({ "data-ent": "node", "data-id": "a" }, boardSvg);
    pointer(boardSvg, "pointerdown", { x: 100, y: 120 }, target);
    pointer(boardSvg, "pointermove", { x: 140, y: 160 });
    expect(store.liveActive).toBe(true);
    expect(store.doc.nodes[0]).toMatchObject({ x: 140, y: 160 });
    window.dispatchEvent(Object.assign(new Event("keydown"), { key: "Escape" }));
    expect(store.liveActive).toBe(false);
    expect(store.doc.nodes[0]).toMatchObject({ x: 100, y: 120 });
    expect(end).toHaveBeenCalledTimes(1);
  });

  it("applies facing buttons and drags bend handles from the selection layer", () => {
    store.load(
      normalizeDoc({
        nodes: [
          { id: "a", kind: "connector", name: "A", x: 100, y: 120 },
          { id: "b", kind: "connector", name: "B", x: 320, y: 120 },
        ],
        segments: [{ id: "s", a: "a", b: "b", len: "100 mm", points: [{ x: 100, y: 120 }] }],
      }),
    );
    store.select({ type: "node", id: "a" });
    const facingHistory = store.historyPosition;
    const face = new ElementStub({ "data-ent": "facing", "data-id": "a", "data-facing": "left" }, boardSvg);
    pointer(boardSvg, "pointerdown", { x: 100, y: 120 }, face);
    expect(findNode(store.doc, "a")?.facing).toBe("left");
    expect(store.selection).toEqual({ type: "node", id: "a" });
    expect(store.historyPosition).toBe(facingHistory + 1);

    store.select({ type: "segment", id: "s" });
    const bendHistory = store.historyPosition;
    const bendTarget = new ElementStub({ "data-ent": "bend", "data-id": "s", "data-bend": "0" }, boardSvg);
    pointer(boardSvg, "pointerdown", { x: 120, y: 130 }, bendTarget);
    expect(store.selection).toEqual({ type: "segment", id: "s" });
    pointer(boardSvg, "pointermove", { x: 140, y: 150 });
    expect(store.doc.segments[0]!.points?.[0]).toEqual({ x: 140, y: 150 });
    pointer(boardSvg, "pointerup", { x: 140, y: 150 });
    expect(store.selection).toEqual({ type: "segment", id: "s" });
    expect(store.historyPosition).toBe(bendHistory + 1);
  });
});
