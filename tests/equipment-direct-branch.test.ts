import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RendererApi } from "@/app/context";
import { componentSnapshot } from "@/core/component-library";
import { createJunction, findNode } from "@/core/doc";
import { isDirectEquipmentInstance, placeEquipment } from "@/core/equipment";
import { Store } from "@/core/store";
import type { Point } from "@/core/types";
import { t } from "@/i18n";
import { attachInteraction } from "@/ui/interaction";
import { setViewMode } from "@/ui/viewmode";

class ElementStub extends EventTarget {
  readonly classList = { toggle: vi.fn() };
  readonly clientWidth = 640;
  readonly clientHeight = 480;
  private readonly captures = new Set<number>();

  getAttribute(): string | null {
    return null;
  }

  closest(): ElementStub | null {
    return null;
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

  getBoundingClientRect() {
    return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight };
  }
}

function click(svg: ElementStub, position: Point): void {
  const event = Object.assign(new Event("pointerdown", { cancelable: true }), {
    clientX: position.x,
    clientY: position.y,
    pointerId: 1,
    button: 0,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
  });
  svg.dispatchEvent(event);
}

describe("branch tool with direct equipment", () => {
  let cleanup: (() => void) | undefined;

  beforeEach(() => {
    vi.stubGlobal("Element", ElementStub);
    vi.stubGlobal("HTMLElement", ElementStub);
    vi.stubGlobal("window", new EventTarget());
    const body = new ElementStub();
    vi.stubGlobal(
      "document",
      Object.assign(new EventTarget(), { body, activeElement: body, elementFromPoint: () => null }),
    );
    setViewMode("board");
  });

  afterEach(() => {
    cleanup?.();
    cleanup = undefined;
    setViewMode("board");
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("uses a direct block as both the start and the target of a branch", () => {
    const store = new Store();
    const component = componentSnapshot("bp-2-01")!;
    let directId = "";
    store.edit((doc) => {
      const placed = placeEquipment(doc, t, component, { x: 400, y: 100 });
      if (!placed || !isDirectEquipmentInstance(placed)) throw new Error("Expected a direct block");
      directId = placed.equipmentNodeId;
    });
    const direct = findNode(store.doc, directId)!;
    let firstTarget = "";
    let secondTarget = "";
    store.edit((doc) => {
      firstTarget = createJunction(doc, direct.x + 120, direct.y).id;
      secondTarget = createJunction(doc, direct.x, direct.y + 120).id;
    });

    const svg = new ElementStub();
    const notify = vi.fn();
    const renderer = {
      branchPreviewTo: null,
      screenToWorld: (ev: { clientX: number; clientY: number }) => ({ x: ev.clientX, y: ev.clientY }),
      nodeNear: (point: Point, radius: number) => {
        let best: string | null = null;
        let bestDist = radius;
        for (const node of store.doc.nodes) {
          const distance = Math.hypot(node.x - point.x, node.y - point.y);
          if (distance < bestDist) {
            bestDist = distance;
            best = node.id;
          }
        }
        return best;
      },
      requestRedraw: vi.fn(),
      requestOverlayRedraw: vi.fn(),
      zoomBy: vi.fn(),
    } as unknown as RendererApi;
    cleanup = attachInteraction({
      store,
      renderer,
      svg: svg as unknown as SVGSVGElement,
      t,
      onContextMenu: vi.fn(),
      notify,
    });

    store.select({ type: "node", id: directId });
    store.setTool("branch");
    click(svg, { x: findNode(store.doc, firstTarget)!.x, y: findNode(store.doc, firstTarget)!.y });
    expect(notify).not.toHaveBeenCalled();
    expect(store.doc.segments).toHaveLength(1);
    const first = store.doc.segments[0]!;
    expect(new Set([first.a, first.b])).toEqual(new Set([directId, firstTarget]));

    store.setTool("select");
    store.select({ type: "node", id: secondTarget });
    store.setTool("branch");
    click(svg, { x: direct.x, y: direct.y });
    expect(notify).not.toHaveBeenCalled();
    expect(store.doc.segments).toHaveLength(2);
    const second = store.doc.segments[1]!;
    expect(new Set([second.a, second.b])).toEqual(new Set([directId, secondTarget]));
  });
});
