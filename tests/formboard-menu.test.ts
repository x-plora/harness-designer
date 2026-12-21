import { describe, expect, it, vi } from "vitest";
import type { AppContext } from "@/app/context";
import { Store } from "@/core/store";
import { t } from "@/i18n";
import { contextMenuItems, schematicMenuItems } from "@/ui/contextmenu";

function appFor(input: unknown) {
  const store = new Store();
  store.load(input);
  const translate = vi.fn(t);
  const show = vi.fn();
  const error = vi.fn();
  const alert = vi.fn(() => Promise.resolve());
  const prompt = vi.fn<() => Promise<string | null>>().mockResolvedValue(null);
  const refreshProps = vi.fn();
  const app = {
    store,
    t: translate,
    toast: { show, error },
    dialogs: { alert, prompt },
    refreshProps,
    get doc() {
      return store.doc;
    },
  } as unknown as AppContext;
  const items = contextMenuItems(app, null, { x: 0, y: 0 });
  const command = (key: string) => {
    const item = items.find((item) => "label" in item && item.label === t(key));
    if (!item || !("run" in item)) throw new Error(`Missing formboard command ${key}`);
    return item.run;
  };
  const segmentCommand = (id: string, x: number, y = 0) => {
    const item = contextMenuItems(app, { type: "segment", id }, { x, y }).find(
      (item) => "label" in item && item.label === t("menu.normalizeSegmentLength"),
    );
    if (!item || !("run" in item)) throw new Error("Missing segment normalization command");
    return item;
  };
  return {
    app,
    store,
    translate,
    show,
    error,
    alert,
    prompt,
    refreshProps,
    normalize: command("menu.normalizeLengths"),
    scale: command("menu.scaleFormboard"),
    segmentCommand,
  };
}

const chain = (len1: string, len2: string) => ({
  nodes: [
    { id: "a", x: 0, y: 0 },
    { id: "b", x: 10, y: 0 },
    { id: "c", x: 40, y: 0 },
  ],
  segments: [
    { id: "ab", a: "a", b: "b", len: len1 },
    { id: "bc", a: "b", b: "c", len: len2 },
  ],
});

describe("normalize lengths from the formboard context menu", () => {
  it("edits the document once and refreshes the properties without adding the action to the schematic", () => {
    const { app, store, normalize, show, refreshProps } = appFor(chain("10 mm", "20 mm"));
    const before = JSON.stringify(store.doc);
    expect(schematicMenuItems(app, { kind: "background" })).not.toContainEqual(
      expect.objectContaining({ label: t("menu.normalizeLengths") }),
    );

    normalize();
    expect(store.doc.nodes.map(({ x }) => x)).toEqual([0, 10, 30]);
    expect(store.doc.normalizationScale).toBe(1);
    expect(refreshProps).toHaveBeenCalledOnce();
    expect(show).toHaveBeenCalledWith(t("toast.normalizeLengths.done", { scale: 1 }));
    const after = JSON.stringify(store.doc);
    expect(store.undo()).toBe(true);
    expect(JSON.stringify(store.doc)).toBe(before);
    expect(store.canUndo).toBe(false);
    expect(store.redo()).toBe(true);
    expect(JSON.stringify(store.doc)).toBe(after);
  });

  it("records the scale once and reports a repeated normalization without adding history", () => {
    const { store, normalize, show, refreshProps, alert } = appFor(chain("10 mm", "30 mm"));
    const before = JSON.stringify(store.doc);
    normalize();
    expect(store.doc.normalizationScale).toBe(1);
    expect(store.canUndo).toBe(true);
    const after = JSON.stringify(store.doc);
    refreshProps.mockClear();
    normalize();
    expect(JSON.stringify(store.doc)).toBe(after);
    expect(refreshProps).not.toHaveBeenCalled();
    expect(alert).not.toHaveBeenCalled();
    expect(show).toHaveBeenCalledWith(t("toast.normalizeLengths.unchanged"));
    expect(store.undo()).toBe(true);
    expect(JSON.stringify(store.doc)).toBe(before);
    expect(store.canUndo).toBe(false);
  });

  it("reports that no usable lengths were supplied", () => {
    const { store, normalize, show, refreshProps, alert } = appFor(chain("", "unknown"));
    normalize();
    expect(store.canUndo).toBe(false);
    expect(refreshProps).not.toHaveBeenCalled();
    expect(alert).not.toHaveBeenCalled();
    expect(show).toHaveBeenCalledWith(t("toast.normalizeLengths.empty"));
  });

  it("reports an incompatible cycle with its segment IDs and keeps its geometry", () => {
    const { store, normalize, translate, alert } = appFor({
      nodes: [
        { id: "a", x: 0, y: 0 },
        { id: "b", x: 10, y: 0 },
        { id: "c", x: 10, y: 10 },
      ],
      segments: [
        { id: "ab", a: "a", b: "b", len: "10 mm" },
        { id: "bc", a: "b", b: "c", len: "10 mm" },
        { id: "ca", a: "c", b: "a", len: "20 mm" },
      ],
    });
    const before = JSON.stringify(store.doc);
    normalize();
    const params = translate.mock.calls.find(([key]) => key === "dialog.normalizeLengths.loops")?.[1];
    expect(String(params?.["segments"]).split(", ").sort()).toEqual(["ab", "bc", "ca"]);
    expect(alert).toHaveBeenCalledWith({
      title: t("dialog.normalizeLengths.title"),
      body: t("dialog.normalizeLengths.loops", { segments: params?.["segments"] ?? "" }),
      scrollable: true,
    });
    const { normalizationScale, ...geometry } = store.doc;
    expect(normalizationScale).toBe(1);
    expect(geometry).toEqual(JSON.parse(before));
    expect(store.undo()).toBe(true);
    expect(JSON.stringify(store.doc)).toBe(before);
    expect(store.canUndo).toBe(false);
  });

  it("reports degenerate measured segments even if no reference segment exists", () => {
    const { normalize, show, translate, alert, store } = appFor({
      nodes: [
        { id: "a", x: 0, y: 0 },
        { id: "b", x: 0, y: 0 },
      ],
      segments: [{ id: "ab", a: "a", b: "b", len: "10 mm" }],
    });
    normalize();
    expect(show).toHaveBeenCalledWith(t("toast.normalizeLengths.empty"));
    expect(translate).toHaveBeenCalledWith("dialog.normalizeLengths.degenerate", { segments: "ab" });
    expect(alert).toHaveBeenCalledOnce();
    expect(store.canUndo).toBe(false);
  });
});

describe("normalize an individual segment from its context menu", () => {
  it("requires a saved scale even for a segment with a readable physical length", () => {
    const { app, store, normalize, segmentCommand, show } = appFor(chain("10 mm", "20 mm"));
    const item = segmentCommand("bc", 15);
    expect(item.disabled).toBe(true);
    item.run();
    expect(show).toHaveBeenCalledWith(t("toast.normalizeSegmentLength.noScale"));
    expect(store.canUndo).toBe(false);
    expect(contextMenuItems(app, null, { x: 0, y: 0 })).not.toContainEqual(
      expect.objectContaining({ label: t("menu.normalizeSegmentLength") }),
    );

    normalize();
    expect(segmentCommand("bc", 15).disabled).toBe(false);
    expect(store.undo()).toBe(true);
    expect(segmentCommand("bc", 15).disabled).toBe(true);
    expect(store.redo()).toBe(true);
    expect(segmentCommand("bc", 15).disabled).toBe(false);
  });

  it.each([
    [15, [0, 10, 30]],
    [25, [0, 10, 30]],
    [35, [10, 20, 40]],
  ] as const)("fixes the endpoint nearest the click at x=%s in one undoable edit", (x, expected) => {
    const { store, segmentCommand, show, refreshProps } = appFor({
      ...chain("10 mm", "20 mm"),
      normalizationScale: 1,
    });
    const before = JSON.stringify(store.doc);
    const item = segmentCommand("bc", x);
    expect(item.disabled).toBe(false);
    item.run();
    store.doc.nodes.forEach((node, index) => expect(node.x).toBeCloseTo(expected[index]!, 12));
    expect(store.doc.nodes[x === 35 ? 2 : 1]!.x).toBe(x === 35 ? 40 : 10);
    expect(store.doc.segments.map(({ len }) => len)).toEqual(["10 mm", "20 mm"]);
    expect(store.doc.normalizationScale).toBe(1);
    expect(show).toHaveBeenCalledWith(t("toast.normalizeSegmentLength.done"));
    expect(refreshProps).toHaveBeenCalledOnce();
    const after = JSON.stringify(store.doc);
    expect(store.undo()).toBe(true);
    expect(JSON.stringify(store.doc)).toBe(before);
    expect(store.canUndo).toBe(false);
    expect(store.redo()).toBe(true);
    expect(JSON.stringify(store.doc)).toBe(after);
  });

  it("chooses the fixed endpoint using distance along a bent polyline", () => {
    const { store, segmentCommand } = appFor({
      normalizationScale: 1,
      nodes: [
        { id: "a", x: 0, y: 0 },
        { id: "b", x: 100, y: 0 },
      ],
      segments: [
        {
          id: "ab",
          a: "a",
          b: "b",
          len: "150 mm",
          points: [
            { x: 80, y: 0 },
            { x: 80, y: 100 },
            { x: 100, y: 100 },
          ],
        },
      ],
    });
    segmentCommand("ab", 70, 0).run();
    // The click is closer to b on the chord, while its projected arc position is 70 / 300.
    expect(store.doc.nodes.map(({ x, y }) => ({ x, y }))).toEqual([
      { x: 0, y: 0 },
      { x: 50, y: 0 },
    ]);
    expect(store.doc.segments[0]!.points).toEqual([
      { x: 40, y: 0 },
      { x: 40, y: 50 },
      { x: 50, y: 50 },
    ]);
  });

  it("reports a segment already at the saved scale without recording history", () => {
    const { store, segmentCommand, show, refreshProps, alert } = appFor({
      ...chain("10 mm", "30 mm"),
      normalizationScale: 1,
    });
    const before = JSON.stringify(store.doc);
    segmentCommand("bc", 15).run();
    expect(JSON.stringify(store.doc)).toBe(before);
    expect(store.canUndo).toBe(false);
    expect(refreshProps).not.toHaveBeenCalled();
    expect(alert).not.toHaveBeenCalled();
    expect(show).toHaveBeenCalledWith(t("toast.normalizeSegmentLength.unchanged"));
  });

  it("reports an unusable physical length without changing the saved scale or geometry", () => {
    const { store, segmentCommand, show, refreshProps } = appFor({
      ...chain("10 mm", "unknown"),
      normalizationScale: 1,
    });
    const before = JSON.stringify(store.doc);
    segmentCommand("bc", 15).run();
    expect(show).toHaveBeenCalledWith(t("toast.normalizeLengths.empty"));
    expect(JSON.stringify(store.doc)).toBe(before);
    expect(store.canUndo).toBe(false);
    expect(refreshProps).not.toHaveBeenCalled();
  });

  it("keeps an incompatible closed loop intact and reports its segment IDs", () => {
    const { store, segmentCommand, translate, alert, refreshProps } = appFor({
      normalizationScale: 1,
      nodes: [
        { id: "a", x: 0, y: 0 },
        { id: "b", x: 10, y: 0 },
        { id: "c", x: 10, y: 10 },
      ],
      segments: [
        { id: "ab", a: "a", b: "b", len: "20 mm" },
        { id: "bc", a: "b", b: "c", len: "10 mm" },
        { id: "ca", a: "c", b: "a", len: "20 mm" },
      ],
    });
    const before = JSON.stringify(store.doc);
    segmentCommand("ab", 3).run();
    const params = translate.mock.calls.find(([key]) => key === "dialog.normalizeLengths.loops")?.[1];
    expect(String(params?.["segments"]).split(", ").sort()).toEqual(["ab", "bc", "ca"]);
    expect(alert).toHaveBeenCalledWith({
      title: t("dialog.normalizeLengths.title"),
      body: t("dialog.normalizeLengths.loops", { segments: params?.["segments"] ?? "" }),
      scrollable: true,
    });
    expect(JSON.stringify(store.doc)).toBe(before);
    expect(store.canUndo).toBe(false);
    expect(refreshProps).not.toHaveBeenCalled();
  });

  it("does not apply an old context menu to a replacement document with the same segment IDs", () => {
    const { store, segmentCommand, refreshProps } = appFor({
      ...chain("10 mm", "20 mm"),
      normalizationScale: 1,
    });
    const item = segmentCommand("bc", 15);
    store.load({ ...chain("10 mm", "15 mm"), normalizationScale: 2 });
    const before = JSON.stringify(store.doc);
    item.run();
    expect(JSON.stringify(store.doc)).toBe(before);
    expect(store.canUndo).toBe(false);
    expect(refreshProps).not.toHaveBeenCalled();
  });

  it("uses the updated saved scale after scaling the whole sheet", async () => {
    const { store, prompt, scale, segmentCommand } = appFor({
      ...chain("10 mm", "20 mm"),
      normalizationScale: 1,
    });
    prompt.mockResolvedValue("2");
    scale();
    await Promise.resolve();
    expect(store.doc.normalizationScale).toBe(2);

    segmentCommand("bc", 25).run();
    expect(store.doc.nodes.map(({ x }) => x)).toEqual([0, 20, 60]);
    expect(store.undo()).toBe(true);
    expect(store.doc.nodes.map(({ x }) => x)).toEqual([0, 20, 80]);
    expect(store.doc.normalizationScale).toBe(2);
    expect(store.undo()).toBe(true);
    expect(store.doc.nodes.map(({ x }) => x)).toEqual([0, 10, 40]);
    expect(store.doc.normalizationScale).toBe(1);
    expect(store.canUndo).toBe(false);
  });
});

describe("scale the formboard from the context menu", () => {
  it.each([
    ["0,5", 0.5],
    ["1.5", 1.5],
    ["2", 2],
    ["5e-1", 0.5],
  ])("accepts %s and records exactly one undo step", async (input, factor) => {
    const { app, store, prompt, scale, show, refreshProps, error } = appFor(chain("10 mm", "20 mm"));
    const before = JSON.stringify(store.doc);
    expect(schematicMenuItems(app, { kind: "background" })).not.toContainEqual(
      expect.objectContaining({ label: t("menu.scaleFormboard") }),
    );
    prompt.mockResolvedValue(input);
    scale();
    await Promise.resolve();
    expect(prompt).toHaveBeenCalledWith({
      title: t("dialog.scaleFormboard.title"),
      label: t("dialog.scaleFormboard.label"),
      value: "1",
    });
    expect(store.doc.nodes.map(({ x }) => x)).toEqual([0, 10 * factor, 40 * factor]);
    expect(store.doc.segments.map(({ len }) => len)).toEqual(["10 mm", "20 mm"]);
    expect(error).not.toHaveBeenCalled();
    expect(show).toHaveBeenCalledWith(t("toast.scaleFormboard.done"));
    expect(refreshProps).toHaveBeenCalledOnce();
    const after = JSON.stringify(store.doc);
    expect(store.undo()).toBe(true);
    expect(JSON.stringify(store.doc)).toBe(before);
    expect(store.canUndo).toBe(false);
    expect(store.redo()).toBe(true);
    expect(JSON.stringify(store.doc)).toBe(after);
  });

  it.each(["", "0", "-1", "Infinity", "1e309", "0x10", "0,5.1", "xyz"])(
    "rejects invalid factor %j without entering a Store transaction",
    async (input) => {
      const { store, prompt, scale, error, refreshProps } = appFor(chain("10 mm", "20 mm"));
      const before = JSON.stringify(store.doc);
      const edit = vi.spyOn(store, "edit");
      prompt.mockResolvedValue(input);
      scale();
      await Promise.resolve();
      expect(error).toHaveBeenCalledWith(t("toast.scaleFormboard.invalidFactor"));
      expect(edit).not.toHaveBeenCalled();
      expect(refreshProps).not.toHaveBeenCalled();
      expect(store.canUndo).toBe(false);
      expect(JSON.stringify(store.doc)).toBe(before);
    },
  );

  it("reports a factor producing invalid geometry without recording history", async () => {
    const { store, prompt, scale, error, refreshProps } = appFor(chain("10 mm", "20 mm"));
    const before = JSON.stringify(store.doc);
    prompt.mockResolvedValue("1e308");
    scale();
    await Promise.resolve();
    expect(error).toHaveBeenCalledWith(t("toast.scaleFormboard.invalidGeometry"));
    expect(refreshProps).not.toHaveBeenCalled();
    expect(store.canUndo).toBe(false);
    expect(JSON.stringify(store.doc)).toBe(before);
  });

  it("leaves the document and history intact when the prompt is cancelled", async () => {
    const { store, scale, error, show } = appFor(chain("10 mm", "20 mm"));
    const before = JSON.stringify(store.doc);
    const edit = vi.spyOn(store, "edit");
    scale();
    await Promise.resolve();
    expect(edit).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    expect(show).not.toHaveBeenCalled();
    expect(store.canUndo).toBe(false);
    expect(JSON.stringify(store.doc)).toBe(before);
  });

  it("reports an unchanged scale without recording history", async () => {
    const { store, prompt, scale, show, error, refreshProps } = appFor(chain("10 mm", "20 mm"));
    prompt.mockResolvedValue("1");
    scale();
    await Promise.resolve();
    expect(show).toHaveBeenCalledWith(t("toast.scaleFormboard.unchanged"));
    expect(error).not.toHaveBeenCalled();
    expect(refreshProps).not.toHaveBeenCalled();
    expect(store.canUndo).toBe(false);
  });
});
