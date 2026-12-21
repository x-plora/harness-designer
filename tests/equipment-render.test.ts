import { DOMImplementation, DOMParser } from "@xmldom/xmldom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { componentSnapshot } from "@/core/component-library";
import { findNode } from "@/core/doc";
import { placeEquipment } from "@/core/equipment";
import { Store } from "@/core/store";
import { t } from "@/i18n";
import { Renderer } from "@/render/renderer";
import { SchematicRenderer } from "@/render/schematic";
import { SVGNS } from "@/render/svg";

afterEach(() => vi.unstubAllGlobals());

function surface() {
  const doc = new DOMImplementation().createDocument(SVGNS, "svg", null);
  const root = doc.documentElement!;
  vi.stubGlobal("document", { createElement: () => ({ getContext: () => null }) });
  vi.stubGlobal("DOMParser", DOMParser);
  return {
    root,
    svg: root as unknown as SVGSVGElement,
    world: root as unknown as SVGGElement,
  };
}

describe("equipment drawing", () => {
  it("embeds the saved sensor body separately from the factory cable in both views", () => {
    const component = componentSnapshot("lj18a3-8-z-by")!;
    const store = new Store();
    const instance = placeEquipment(store.doc, t, component, { x: 200, y: 100 })!;
    const node = findNode(store.doc, instance.equipmentNodeId)!;
    const body = surface();
    const renderer = new Renderer({ store, t, ...body });
    renderer["drawConnector"](store.doc, node, body.world);
    const symbol = body.root.getElementsByTagName("svg")[0]!;
    const expected = new DOMParser().parseFromString(component.artwork!.body!, "image/svg+xml");
    expect(symbol.getAttribute("viewBox")).toBe(expected.documentElement!.getAttribute("viewBox"));
    expect(symbol.getAttribute("preserveAspectRatio")).toBe("xMaxYMid meet");
    expect(body.root.textContent).toContain(component.partNumber);
    const bounds = renderer.entityBBox({ type: "node", id: node.id })!;
    expect(bounds.x).toBeLessThanOrEqual(node.x - 100);
    expect(bounds.x + bounds.w).toBeGreaterThanOrEqual(node.x);
    const schematic = surface();
    const schematicRenderer = new SchematicRenderer({ store, t, ...schematic });
    const model = schematicRenderer.model();
    const box = model.byName.get(node.name)!;
    expect(box.equipmentArtworkHeight).toBeGreaterThan(0);
    schematicRenderer["drawBox"](box, [], schematic.world, false, new Set(), model.boxes);
    expect(schematic.root.getElementsByTagName("svg")[0]!.getAttribute("viewBox")).toBe(
      symbol.getAttribute("viewBox"),
    );
    expect(schematic.root.textContent).toContain(component.partNumber);
    expect(model.wires).toHaveLength(3);
  });
});
