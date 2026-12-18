import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Store } from "@/core/store";
import { normalizeDoc } from "@/core/doc";
import { Renderer } from "@/render/renderer";
import { SchematicRenderer } from "@/render/schematic";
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
