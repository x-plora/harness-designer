import { DOMImplementation, DOMParser, type Element as XmlElement } from "@xmldom/xmldom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { componentSnapshot, documentComponentLabel } from "@/core/component-library";
import { findNode, tableForNode } from "@/core/doc";
import {
  equipmentForNode,
  equipmentSlots,
  isDirectEquipmentInstance,
  placeEquipment,
  setEquipmentFuse,
} from "@/core/equipment";
import { EQUIPMENT_INTERNAL_ROW, HEAD_H, equipmentInternalPanelHeight, portOffset } from "@/core/schematic";
import { Store } from "@/core/store";
import type { AppContext, RendererApi } from "@/app/context";
import type { DirectEquipmentInstance, Point } from "@/core/types";
import { t } from "@/i18n";
import { setDrawingTheme } from "@/render/palette";
import { Renderer } from "@/render/renderer";
import { SchematicRenderer } from "@/render/schematic";
import { SVGNS } from "@/render/svg";
import { contextMenuItems } from "@/ui/contextmenu";
import { createCommandRegistry, registerBuiltinCommands } from "@/ui/commands";
import { openDialog } from "@/ui/dialogs";
import { deleteEquipmentFlow, editEquipmentFuse, equipmentFuseDialogChoices } from "@/ui/equipment";
import { attachInteraction } from "@/ui/interaction";

vi.mock("@/ui/dialogs", () => ({ openDialog: vi.fn() }));

afterEach(() => {
  setDrawingTheme("light");
  vi.mocked(openDialog).mockReset();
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

function descendants(root: XmlElement): XmlElement[] {
  const elements: XmlElement[] = Array.from(root.getElementsByTagName("*"));
  return elements;
}

class InteractionElementStub extends EventTarget {
  readonly classList = { toggle: vi.fn() };
  readonly clientWidth = 640;
  readonly clientHeight = 480;
  slot: { id: string; slot: string } | null = null;
  readonly setPointerCapture = vi.fn();
  readonly releasePointerCapture = vi.fn();
  readonly hasPointerCapture = vi.fn(() => false);

  getAttribute(): string | null {
    return null;
  }

  closest(selector: string): { getAttribute: (name: string) => string | null } | null {
    if (selector !== '[data-ent="equipment-slot"]' || !this.slot) return null;
    const { id, slot } = this.slot;
    return {
      getAttribute: (name) => (name === "data-id" ? id : name === "data-slot" ? slot : null),
    };
  }

  getBoundingClientRect() {
    return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight };
  }
}

function clickSheet(svg: InteractionElementStub, position: Point): void {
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

function attachSheetInteraction(
  store: Store,
  svg: InteractionElementStub,
  onEquipmentSlot: (nodeId: string, slotId: string) => void,
) {
  const body = new InteractionElementStub();
  vi.stubGlobal("Element", InteractionElementStub);
  vi.stubGlobal("HTMLElement", InteractionElementStub);
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal(
    "document",
    Object.assign(new EventTarget(), { body, activeElement: body, elementFromPoint: () => null }),
  );
  const renderer = {
    branchPreviewTo: null,
    screenToWorld: (ev: { clientX: number; clientY: number }) => ({ x: ev.clientX, y: ev.clientY }),
    nodeNear: () => null,
    requestRedraw: vi.fn(),
    requestOverlayRedraw: vi.fn(),
    zoomBy: vi.fn(),
    hoverNodeId: null,
  } as unknown as RendererApi;
  return attachInteraction({
    store,
    renderer,
    svg: svg as unknown as SVGSVGElement,
    t,
    onContextMenu: vi.fn(),
    notify: vi.fn(),
    onEquipmentSlot,
  });
}

function placedBlock(): { store: Store; instance: DirectEquipmentInstance; nodeId: string } {
  const component = componentSnapshot("bp-2-01")!;
  const store = new Store();
  let instance: DirectEquipmentInstance | undefined;
  expect(
    store.edit((doc) => {
      const placed = placeEquipment(doc, t, component, { x: 400, y: 100 });
      if (!placed || !isDirectEquipmentInstance(placed)) throw new Error("Expected a direct block");
      instance = placed;
      expect(setEquipmentFuse(doc, placed.id, "F2", "ato-20a")).toBe(true);
    }),
  ).toBe(true);
  return { store, instance: instance!, nodeId: instance!.equipmentNodeId };
}

describe("BP-2-01 direct equipment interface", () => {
  it("draws the front view, six slots and the installed fuse on the sheet", () => {
    const { store, instance, nodeId } = placedBlock();
    const node = findNode(store.doc, nodeId)!;
    const body = surface();
    const renderer = new Renderer({ store, t, ...body });
    renderer["drawConnector"](store.doc, node, body.world);

    const elements = descendants(body.root);
    const front = elements.find(
      (element) => element.localName === "svg" && element.getAttribute("viewBox") === "0 0 620 176",
    );
    expect(front).toBeDefined();

    const slots = elements
      .filter((element) => element.getAttribute("data-ent") === "equipment-slot")
      .sort((a, b) => Number(a.getAttribute("x")) - Number(b.getAttribute("x")));
    expect(slots.map((slot) => slot.getAttribute("data-slot"))).toEqual(["F1", "F2", "F3", "F4", "F5", "F6"]);
    const xs = slots.map((slot) => Number(slot.getAttribute("x")));
    expect(xs).toEqual([...xs].sort((a, b) => a - b));
    const modelSlotXs = ["F1", "F2", "F3", "F4", "F5", "F6"].map(
      (id) => equipmentSlots(store.doc, instance).find((slot) => slot.id === id)!.x,
    );
    expect(modelSlotXs).toEqual([...modelSlotXs].sort((a, b) => a - b));
    expect(new Set(modelSlotXs).size).toBe(6);

    const width = 160;
    const height = (160 * 176) / 620;
    const slotWidth = (36 * 160) / 620;
    const slotHeight = (120 * height) / 176;
    for (const slot of slots) {
      expect(Number(slot.getAttribute("width"))).toBeCloseTo(slotWidth, 6);
      expect(Number(slot.getAttribute("height"))).toBeCloseTo(slotHeight, 6);
    }
    const f2 = slots.find((slot) => slot.getAttribute("data-slot") === "F2")!;
    expect(Number(f2.getAttribute("x"))).toBeCloseTo(-width + (178 * width) / 620, 6);
    expect(Number(f2.getAttribute("y"))).toBeCloseTo(-height / 2 + (28 * height) / 176, 6);
    const f2Name = documentComponentLabel(store.doc.components, "ato-20a", "fuse", "name")!;
    expect(f2.getAttribute("data-tip")).toBe(
      t("equipment.fuse.slotTip", {
        slot: "F2",
        state: f2Name,
      }),
    );
    expect(f2.getAttribute("data-tip")).not.toContain(
      `${f2Name} · ${t("equipment.fuse.rating", { value: 20 })}`,
    );
    const f6 = slots.find((slot) => slot.getAttribute("data-slot") === "F6")!;
    expect(f6.getAttribute("data-tip")).toContain(t("equipment.fuse.empty"));
    expect(f2.getAttribute("pointer-events")).toBeNull();

    const fuses = elements.filter((element) => element.getAttribute("data-ent") === "equipment-fuse");
    expect(fuses).toHaveLength(1);
    const fuse = fuses[0]!;
    expect(fuse.localName).toBe("svg");
    expect(fuse.getAttribute("pointer-events")).toBe("none");
    expect(fuse.getAttribute("data-slot")).toBe("F2");
    expect(fuse.getAttribute("data-rating")).toBe("20");
    expect(fuse.getAttribute("viewBox")).toBe("0 0 36 120");
    expect(fuse.getAttribute("preserveAspectRatio")).toBe("xMidYMid meet");
    for (const attribute of ["x", "y", "width", "height"]) {
      expect(fuse.getAttribute(attribute)).toBe(f2.getAttribute(attribute));
    }
    expect(descendants(fuse).some((element) => element.getAttribute("fill") === "#f1cc43")).toBe(true);

    const bounds = renderer.entityBBox({ type: "node", id: nodeId })!;
    expect(bounds.x).toBeLessThanOrEqual(node.x - width);
    expect(bounds.x + bounds.w).toBeGreaterThanOrEqual(node.x);
    expect(bounds.y).toBeLessThanOrEqual(node.y - height / 2);
    expect(bounds.y + bounds.h).toBeGreaterThanOrEqual(node.y + height / 2);
    expect(instance.fuseSlots.F2).toBeDefined();
  });

  it.each([
    ["without artwork", undefined],
    ["with artwork that has no top view", {}],
  ])("draws the library fuse artwork for a saved snapshot %s", (_label, artwork) => {
    const { store, instance, nodeId } = placedBlock();
    expect(
      store.edit((doc) => {
        const legacy = {
          ...componentSnapshot("ato-20a")!,
          id: "ato-20a~legacy",
          sourceComponentId: "ato-20a",
          ...(artwork === undefined ? { artwork: undefined } : { artwork }),
        };
        doc.components = [...(doc.components ?? []).filter(({ id }) => id !== legacy.id), legacy];
        const direct = doc.equipment?.find(({ id }) => id === instance.id);
        if (!direct || !isDirectEquipmentInstance(direct)) throw new Error("Expected a direct block");
        direct.fuseSlots.F2 = legacy.id;
      }),
    ).toBe(true);
    const node = findNode(store.doc, nodeId)!;
    const body = surface();
    const renderer = new Renderer({ store, t, ...body });
    renderer["drawConnector"](store.doc, node, body.world);
    const fuse = descendants(body.root).find(
      (element) => element.getAttribute("data-ent") === "equipment-fuse",
    );
    expect(fuse).toBeDefined();
    expect(fuse!.localName).toBe("svg");
    expect(fuse!.getAttribute("data-slot")).toBe("F2");
    expect(fuse!.getAttribute("data-rating")).toBe("20");
    expect(fuse!.getAttribute("pointer-events")).toBe("none");
    expect(descendants(fuse!).some((element) => element.getAttribute("fill") === "#f1cc43")).toBe(true);
  });

  it("draws a saved fuse whose style mismatches the block and selects it in the fuse dialog", async () => {
    const { store, instance, nodeId } = placedBlock();
    const base = componentSnapshot("ato-20a")!;
    const properties = base.properties as Record<string, unknown>;
    const blade = {
      ...base,
      id: "blade-saved",
      partNumber: "0600420",
      properties: { ...properties, style: "blade" },
    };
    expect(
      store.edit((doc) => {
        doc.components = [...(doc.components ?? []).filter(({ id }) => id !== blade.id), blade];
        const direct = doc.equipment?.find(({ id }) => id === instance.id);
        if (!direct || !isDirectEquipmentInstance(direct)) throw new Error("Expected a direct block");
        direct.fuseSlots.F1 = blade.id;
      }),
    ).toBe(true);
    const node = findNode(store.doc, nodeId)!;
    const body = surface();
    const renderer = new Renderer({ store, t, ...body });
    renderer["drawConnector"](store.doc, node, body.world);
    const elements = descendants(body.root);
    const fuse = elements.find((element) => element.getAttribute("data-ent") === "equipment-fuse");
    expect(fuse).toBeDefined();
    expect(fuse!.getAttribute("data-slot")).toBe("F1");
    const f1 = elements.find(
      (element) =>
        element.getAttribute("data-ent") === "equipment-slot" && element.getAttribute("data-slot") === "F1",
    )!;
    const expectedName = documentComponentLabel([blade], blade.id, "fuse", "name")!;
    expect(f1.getAttribute("data-tip")).toBe(
      t("equipment.fuse.slotTip", { slot: "F1", state: expectedName }),
    );

    const direct = equipmentForNode(store.doc, nodeId) as DirectEquipmentInstance;
    const slot = equipmentSlots(store.doc, direct).find(({ id }) => id === "F1")!;
    const { choices, selected } = equipmentFuseDialogChoices(store.doc, direct, slot);
    expect(selected).toBe(blade.id);
    expect(choices.find(({ id }) => id === blade.id)).toEqual({
      id: blade.id,
      name: expectedName,
      article: "0600420",
      rating: 20,
      color: "#f1cc43",
    });
    expect(choices.some(({ id }) => id === "ato-20a")).toBe(true);

    const app = {
      store,
      t,
      get doc() {
        return store.doc;
      },
      dialogs: { confirm: vi.fn(() => true) },
      toast: { error: vi.fn() },
      schematic: { focusedWire: null, requestRedraw: vi.fn() },
    } as unknown as AppContext;
    vi.mocked(openDialog).mockImplementationOnce((config) => {
      expect(config.confirmValue?.()).toBe(blade.id);
      return Promise.resolve(null);
    });
    expect(await editEquipmentFuse(app, nodeId, "F1")).toBe(false);
    expect(openDialog).toHaveBeenCalledOnce();

    vi.mocked(openDialog).mockImplementationOnce(() => Promise.resolve("ato-5a"));
    expect(await editEquipmentFuse(app, nodeId, "F1")).toBe(true);
    expect(
      equipmentSlots(store.doc, equipmentForNode(store.doc, nodeId) as DirectEquipmentInstance).find(
        ({ id }) => id === "F1",
      )?.fuse?.properties.ratedCurrentA,
    ).toBe(5);
  });

  it("keeps slot clicks selecting the block in read-only mode and opens the fuse dialog when editable", () => {
    const readOnly = placedBlock();
    readOnly.store.doc.revisionInfo = { projectId: "p", release: {} as never };
    const readOnlySlot = vi.fn();
    const readOnlySheet = new InteractionElementStub();
    readOnlySheet.slot = { id: readOnly.nodeId, slot: "F2" };
    const cleanupReadOnly = attachSheetInteraction(readOnly.store, readOnlySheet, readOnlySlot);
    try {
      readOnly.store.select({ type: "node", id: "other" });
      clickSheet(readOnlySheet, { x: 10, y: 10 });
      expect(readOnly.store.selection).toEqual({ type: "node", id: readOnly.nodeId });
      expect(readOnlySlot).not.toHaveBeenCalled();
      expect(readOnlySheet.setPointerCapture).not.toHaveBeenCalled();
    } finally {
      cleanupReadOnly();
    }
    vi.unstubAllGlobals();

    const editable = placedBlock();
    const onSlot = vi.fn();
    const editableSheet = new InteractionElementStub();
    editableSheet.slot = { id: editable.nodeId, slot: "F2" };
    const cleanupEditable = attachSheetInteraction(editable.store, editableSheet, onSlot);
    try {
      editable.store.select({ type: "node", id: "other" });
      clickSheet(editableSheet, { x: 10, y: 10 });
      expect(onSlot).toHaveBeenCalledWith(editable.nodeId, "F2");
      expect(editable.store.selection).toEqual({ type: "node", id: "other" });
      expect(editableSheet.setPointerCapture).not.toHaveBeenCalled();
    } finally {
      cleanupEditable();
    }
  });

  it("shows only the internal slots, fuse colours and the open slot in the schematic", () => {
    const { store, nodeId } = placedBlock();
    const node = findNode(store.doc, nodeId)!;
    const surfaceView = surface();
    const renderer = new SchematicRenderer({ store, t, ...surfaceView });
    const model = renderer.model();
    const box = model.byName.get(node.name)!;
    expect(box.equipmentInternal).toBeDefined();
    expect(Object.hasOwn(box.equipmentInternal!, "buses")).toBe(false);
    expect(box.equipmentInternal?.slots.map(({ id }) => id)).toEqual(["F1", "F2", "F3", "F4", "F5", "F6"]);
    expect(box.equipmentInternal?.slots.find(({ id }) => id === "F2")?.fuse).toMatchObject({
      color: "#f1cc43",
      ratedCurrentA: 20,
    });

    renderer["drawBox"](box, [], surfaceView.world, false, new Set(), model.boxes);
    const elements = descendants(surfaceView.root);
    expect(elements.filter((element) => element.hasAttribute("data-eq-bus"))).toHaveLength(0);
    const slotMarks = elements.filter((element) => element.hasAttribute("data-eq-slot"));
    expect(slotMarks.map((slot) => slot.getAttribute("data-slot"))).toEqual([
      "F1",
      "F2",
      "F3",
      "F4",
      "F5",
      "F6",
    ]);
    expect(slotMarks.find((slot) => slot.getAttribute("data-slot") === "F2")?.getAttribute("data-fuse")).toBe(
      "installed",
    );
    expect(slotMarks.find((slot) => slot.getAttribute("data-slot") === "F1")?.getAttribute("data-fuse")).toBe(
      "empty",
    );

    const content = surfaceView.root.textContent;
    expect(content).not.toContain("A1.1, A1.2");
    expect(content).not.toContain("A2, A3, A4, A5, A6");
    expect(content).toContain("A2→B2");
    const f2ShortName = documentComponentLabel(store.doc.components, "ato-20a", "fuse", "shortName")!;
    const f2Rating = t("equipment.fuse.rating", { value: 20 });
    expect(content).toContain(f2ShortName);
    expect(content).not.toContain(`${f2ShortName} · ${f2Rating}`);
    expect(content).toContain(t("equipment.fuse.empty"));
    const f2 = slotMarks.find((slot) => slot.getAttribute("data-slot") === "F2")!;
    expect(f2.getAttribute("data-rating")).toBe("20");
    expect(f2.getAttribute("data-slot")).toBe("F2");
    const f2Text = f2.textContent ?? "";
    expect(f2Text).toContain(f2ShortName);
    expect(f2Text).not.toContain(`${f2ShortName} · ${f2Rating}`);
    expect(f2Text.split(f2Rating)).toHaveLength(2);
    expect(
      descendants(f2).some(
        (element) =>
          element.getAttribute("fill") === "#f1cc43" || element.getAttribute("stroke") === "#f1cc43",
      ),
    ).toBe(true);
    const f1 = slotMarks.find((slot) => slot.getAttribute("data-slot") === "F1")!;
    expect(f1.textContent).toContain(t("equipment.fuse.empty"));
    expect(descendants(f1).some((element) => element.getAttribute("stroke-dasharray") === "2 2")).toBe(true);

    const panelHeight = equipmentInternalPanelHeight(box.equipmentInternal!);
    expect(panelHeight).toBe(6 * EQUIPMENT_INTERNAL_ROW);
    const panelRect = descendants(
      elements.find((element) => element.getAttribute("data-eq-panel") === "internal")!,
    ).find((element) => element.localName === "rect")!;
    const panelTop = HEAD_H + (box.equipmentArtworkHeight ?? 0);
    expect(Number(panelRect.getAttribute("y"))).toBe(panelTop);
    expect(Number(panelRect.getAttribute("height"))).toBe(panelHeight);
    const panelBottom = panelTop + panelHeight;
    box.pins.forEach((_, index) => {
      expect(portOffset(box, index)).toBeGreaterThan(panelBottom);
    });
    expect(portOffset(box, 0) - 9).toBe(panelBottom);
    expect(box.h).toBeGreaterThan(panelBottom);
  });

  it("confirms direct deletion and rejects fuse editing for invalid targets or read-only drawings", async () => {
    const { store, instance, nodeId } = placedBlock();
    const app = {
      store,
      t,
      get doc() {
        return store.doc;
      },
      dialogs: { confirm: vi.fn(() => true) },
      toast: { error: vi.fn() },
      schematic: { focusedWire: null, requestRedraw: vi.fn() },
    } as unknown as AppContext;

    const labels = contextMenuItems(app, { type: "node", id: nodeId }, { x: 0, y: 0 }).flatMap((item) =>
      "label" in item ? [item.label] : [],
    );
    expect(labels).not.toContain(t("equipment.actualLength"));
    expect(labels).not.toContain(t("equipment.shared.detach"));
    expect(labels).toContain(t("equipment.displayName"));
    expect(labels).toContain(t("connectorEnd.title"));
    expect(labels).toContain(t("equipment.designation"));
    expect(labels).toContain(t("equipment.deleteTitle"));

    expect(await editEquipmentFuse(app, "missing", "F1")).toBe(false);
    expect(await editEquipmentFuse(app, nodeId, "F99")).toBe(false);
    store.doc.revisionInfo = {
      projectId: "p",
      release: {} as never,
    };
    expect(await editEquipmentFuse(app, nodeId, "F1")).toBe(false);
    delete store.doc.revisionInfo;

    await deleteEquipmentFlow(app, instance.id);
    expect((app.dialogs.confirm as unknown as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]).toMatchObject({
      body: t("equipment.deleteDirectBody"),
    });
    expect(store.doc.equipment).toBeUndefined();
    expect(findNode(store.doc, nodeId)).toBeUndefined();
    expect(store.doc.tables.some(({ id }) => id === tableForNode(store.doc, nodeId)?.id)).toBe(false);
  });

  it("lets the branch tool start from a direct block but still refuses cable equipment", () => {
    const { store, nodeId } = placedBlock();
    const toast = { error: vi.fn(), show: vi.fn() };
    const appFor = (store: Store) =>
      ({
        store,
        get doc() {
          return store.doc;
        },
        t,
        commands: createCommandRegistry(),
        toast,
      }) as unknown as AppContext;

    const app = appFor(store);
    registerBuiltinCommands(app);
    store.select({ type: "node", id: nodeId });
    app.commands.run("tool.branch");
    expect(store.tool).toBe("branch");
    expect(toast.error).not.toHaveBeenCalled();

    const cableStore = new Store();
    const cable = componentSnapshot("lj18a3-8-z-by")!;
    let cableNode = "";
    cableStore.edit((doc) => {
      cableNode = placeEquipment(doc, t, cable, { x: 100, y: 100 })!.equipmentNodeId;
    });
    const cableApp = appFor(cableStore);
    registerBuiltinCommands(cableApp);
    cableStore.select({ type: "node", id: cableNode });
    cableApp.commands.run("tool.branch");
    expect(cableStore.tool).toBe("select");
    expect(toast.error).toHaveBeenCalledWith(t("equipment.ownershipConflict"));
  });
});
