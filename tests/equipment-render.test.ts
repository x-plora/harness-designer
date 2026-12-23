import { DOMImplementation, DOMParser, type Element as XmlElement } from "@xmldom/xmldom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { componentSnapshot } from "@/core/component-library";
import { findNode, tableForNode } from "@/core/doc";
import { attachEquipmentCable, placeEquipment, setEquipmentName } from "@/core/equipment";
import { DEFAULT_FIND_OPTIONS, findAll, replaceAt } from "@/core/find";
import { Store } from "@/core/store";
import { t } from "@/i18n";
import { Renderer } from "@/render/renderer";
import { drawAssemblyEquipment } from "@/render/assembly-equipment";
import { inlineComponentArtwork } from "@/render/component-artwork";
import { setDrawingTheme, withPaper } from "@/render/palette";
import { SchematicRenderer } from "@/render/schematic";
import { SVGNS } from "@/render/svg";
import type { AppContext } from "@/app/context";
import type { CableEquipmentInstance } from "@/core/types";
import { contextMenuItems, schematicMenuItems } from "@/ui/contextmenu";
import { selectedSourceCable } from "@/ui/equipment";
import type { MenuItem } from "@/ui/menu";

afterEach(() => {
  setDrawingTheme("light");
  vi.unstubAllGlobals();
});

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

function expectOriginalArtwork(artwork: XmlElement, original: XmlElement): void {
  const siblings = Array.from(artwork.parentNode!.childNodes).filter(
    (element): element is XmlElement => element.nodeType === 1,
  );
  expect(
    siblings.some(
      (element) =>
        element.localName === "rect" &&
        element.getAttribute("fill") === "#fff" &&
        ["x", "y", "width", "height"].every(
          (attribute) => element.getAttribute(attribute) === artwork.getAttribute(attribute),
        ),
    ),
  ).toBe(false);
  const colors = (element: XmlElement) =>
    Array.from(element.getElementsByTagName("*")).map((part) => [
      part.localName,
      part.getAttribute("fill"),
      part.getAttribute("stroke"),
    ]);
  expect(colors(artwork)).toEqual(colors(original));
}

describe("equipment drawing", () => {
  it.each(["light", "dark"] as const)(
    "embeds the original sensor body without a backing rectangle in the %s views",
    (theme) => {
      setDrawingTheme(theme);
      const component = componentSnapshot("lj18a3-8-z-by")!;
      const store = new Store();
      const instance = placeEquipment(store.doc, t, component, { x: 200, y: 100 }) as CableEquipmentInstance;
      setEquipmentName(store.doc, instance.id, "Travel limit");
      const node = findNode(store.doc, instance.equipmentNodeId)!;
      const body = surface();
      const renderer = new Renderer({ store, t, ...body });
      renderer["drawConnector"](store.doc, node, body.world);
      const symbol = body.root.getElementsByTagName("svg")[0]!;
      const expected = new DOMParser().parseFromString(component.artwork!.body!, "image/svg+xml");
      expect(symbol.getAttribute("viewBox")).toBe(expected.documentElement!.getAttribute("viewBox"));
      expect(symbol.getAttribute("preserveAspectRatio")).toBe("xMaxYMid meet");
      expectOriginalArtwork(symbol, expected.documentElement!);
      expect(body.root.textContent).toContain(component.partNumber);
      expect(body.root.textContent).toContain("Travel limit");
      const bounds = renderer.entityBBox({ type: "node", id: node.id })!;
      expect(bounds.x).toBeLessThanOrEqual(node.x - 100);
      expect(bounds.x + bounds.w).toBeGreaterThanOrEqual(node.x);
      const schematic = surface();
      const schematicRenderer = new SchematicRenderer({ store, t, ...schematic });
      const model = schematicRenderer.model();
      const box = model.byName.get(node.name)!;
      expect(box.equipmentArtworkHeight).toBeGreaterThan(0);
      schematicRenderer["drawBox"](box, [], schematic.world, false, new Set(), model.boxes);
      const schematicArtwork = schematic.root.getElementsByTagName("svg")[0]!;
      expect(schematicArtwork.getAttribute("viewBox")).toBe(symbol.getAttribute("viewBox"));
      expectOriginalArtwork(schematicArtwork, expected.documentElement!);
      expect(schematic.root.textContent).toContain(component.partNumber);
      expect(schematic.root.textContent).toContain("Travel limit");
      expect(model.wires).toHaveLength(3);

      // The exported assembly map supplies a standalone SVG parser and paper palette.
      const assembly = surface();
      withPaper(() =>
        drawAssemblyEquipment(assembly.svg, store.doc, instance.cableEndNodeId, ["1", "2", "3"], t, "en", {
          y: 0,
          minWidth: 0,
          inlineArtwork: (source) =>
            inlineComponentArtwork(source, {
              parse: (value) =>
                new DOMParser().parseFromString(value, "image/svg+xml") as unknown as Document,
              prefix: "equipment-test-",
            }),
        }),
      );
      const assemblyArtwork = assembly.root.getElementsByTagName("svg")[0]!;
      expect(assemblyArtwork.getAttribute("viewBox")).toBe(symbol.getAttribute("viewBox"));
      expectOriginalArtwork(assemblyArtwork, expected.documentElement!);
    },
  );

  it("keeps equipment connectors in stable node groups during incremental live drags", () => {
    const component = componentSnapshot("lj18a3-8-z-by")!;
    const store = new Store();
    const instance = placeEquipment(store.doc, t, component, { x: 200, y: 100 }) as CableEquipmentInstance;
    setEquipmentName(store.doc, instance.id, "Travel limit");
    const node = findNode(store.doc, instance.equipmentNodeId)!;
    const body = surface();
    const root = body.root;
    const owner = root.ownerDocument!;
    const createElementNS = owner.createElementNS.bind(owner);
    owner.createElementNS = (namespace: string | null, name: string) => {
      const element = createElementNS(namespace, name);
      if (element.localName === "g") {
        Object.assign(element, {
          replaceChildren() {
            while (element.firstChild) element.removeChild(element.firstChild);
          },
        });
      }
      return element;
    };
    Object.assign(root, {
      replaceChildren() {
        while (root.firstChild) root.removeChild(root.firstChild);
      },
      querySelector() {
        return null;
      },
      getBoundingClientRect() {
        return { left: 0, top: 0, width: 640, height: 480 };
      },
    });
    const renderer = new Renderer({ store, t, svg: body.svg, world: body.world });
    renderer.redrawNow();
    const wrappers = () =>
      Array.from(root.getElementsByTagName("g")).filter(
        (element) => element.getAttribute("data-node-id") === node.id,
      );
    expect(wrappers()).toHaveLength(1);
    const wrapper = wrappers()[0]!;
    const child = wrapper.getElementsByTagName("g")[0]!;
    const transform = (element: XmlElement) =>
      element.getElementsByTagName("g")[0]!.getAttribute("transform");
    const before = transform(child);

    renderer.beginLiveDrag("node", node.id);
    store.beginLive();
    store.live((doc) => {
      findNode(doc, node.id)!.x += 40;
    }, "move");
    expect(renderer["updateLiveGeometry"]()).toBe(true);
    expect(wrappers()).toHaveLength(1);
    expect(wrappers()[0]).toBe(wrapper);
    expect(wrapper.getElementsByTagName("g")[0]).not.toBe(child);
    expect(transform(wrapper.getElementsByTagName("g")[0]!)).not.toBe(before);
    store.endLive("move");
    renderer.endLiveDrag();
  });

  it("keeps the internal table out of bounds and Find, but keeps the device name searchable", () => {
    const component = componentSnapshot("lj18a3-8-z-by")!;
    const store = new Store();
    const instance = placeEquipment(store.doc, t, component, { x: 200, y: 100 }) as CableEquipmentInstance;
    setEquipmentName(store.doc, instance.id, "Limit device");
    const table = tableForNode(store.doc, instance.equipmentNodeId)!;
    const initialTitle = table.title;
    const body = surface();
    const renderer = new Renderer({ store, t, ...body });
    const bounds = renderer.contentBBox();
    table.x = table.y = 100000;
    expect(renderer.entityBBox({ type: "table", id: table.id })).toBeNull();
    expect(renderer.tableRowsBBox(table.id, [0])).toBeNull();
    expect(renderer.contentBBox()).toEqual(bounds);
    expect(findAll(store.doc, "S1", DEFAULT_FIND_OPTIONS)).not.toContainEqual({
      kind: "title",
      table: table.id,
    });
    const hits = findAll(store.doc, "Limit device", DEFAULT_FIND_OPTIONS);
    expect(hits).toEqual([{ kind: "equipmentName", node: instance.equipmentNodeId }]);
    expect(replaceAt(store.doc, hits[0]!, "Limit", "Travel", DEFAULT_FIND_OPTIONS)).toBe(true);
    expect(instance.displayName).toBe("Travel device");
    expect(table.title).toBe(initialTitle);
  });

  it("uses the clicked cable end as the retained connector and avoids arbitrary operations after sharing", () => {
    const component = componentSnapshot("lj18a3-8-z-by")!;
    const store = new Store();
    const first = placeEquipment(store.doc, t, component, { x: 100, y: 0 }) as CableEquipmentInstance;
    const second = placeEquipment(store.doc, t, component, { x: 100, y: 220 }) as CableEquipmentInstance;
    const target = first.cableEndNodeId;
    const source = second.cableEndNodeId;
    const point = { x: 0, y: 0 };
    const toast = { show: vi.fn(), error: vi.fn() };
    const app = {
      store,
      t,
      get doc() {
        return store.doc;
      },
      toast,
    } as unknown as AppContext;
    const menuLabels = (items: MenuItem[]) => items.flatMap((item) => ("label" in item ? [item.label] : []));
    store.select({ type: "node", id: target });
    store.toggle({ type: "node", id: source });
    expect(selectedSourceCable(app, target)?.id).toBe(second.id);
    expect(selectedSourceCable(app, source)?.id).toBe(first.id);
    expect(menuLabels(contextMenuItems(app, { type: "node", id: target }, point))).toContain(
      t("equipment.shared.merge"),
    );
    expect(
      menuLabels(schematicMenuItems(app, { kind: "box", name: "C1", nodeId: target, hasTable: true })),
    ).toContain(t("equipment.shared.merge"));
    expect(
      store.edit((doc) => attachEquipmentCable(doc, second.id, target, { "1": "1", "2": "2", "3": "3" })),
    ).toBe(true);
    store.select({ type: "node", id: target });
    const sharedMenu = contextMenuItems(app, { type: "node", id: target }, point);
    expect(menuLabels(sharedMenu)).not.toContain(t("equipment.actualLength"));
    expect(menuLabels(sharedMenu)).toContain(t("connectorTypes.assign"));
    const remove = sharedMenu.find((item) => "label" in item && item.label === t("menu.deleteConnector"));
    if (remove && "run" in remove) remove.run();
    expect(toast.error).toHaveBeenCalledWith(t("equipment.shared.deleteBlocked"));
    expect(store.doc.equipment).toHaveLength(2);
    expect(menuLabels(contextMenuItems(app, { type: "node", id: first.equipmentNodeId }, point))).toContain(
      t("equipment.shared.detach"),
    );
    expect(
      menuLabels(contextMenuItems(app, { type: "segment", id: second.cableSegmentId }, point)),
    ).toContain(t("equipment.shared.detach"));
  });
});
