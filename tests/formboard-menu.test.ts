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
    expect(refreshProps).toHaveBeenCalledOnce();
    expect(show).toHaveBeenCalledWith(t("toast.normalizeLengths.done", { scale: 1 }));
    const after = JSON.stringify(store.doc);
    expect(store.undo()).toBe(true);
    expect(JSON.stringify(store.doc)).toBe(before);
    expect(store.canUndo).toBe(false);
    expect(store.redo()).toBe(true);
    expect(JSON.stringify(store.doc)).toBe(after);
  });

  it("reports an already normalized drawing without recording history", () => {
    const { store, normalize, show, refreshProps, alert } = appFor(chain("10 mm", "30 mm"));
    normalize();
    expect(store.canUndo).toBe(false);
    expect(refreshProps).not.toHaveBeenCalled();
    expect(alert).not.toHaveBeenCalled();
    expect(show).toHaveBeenCalledWith(t("toast.normalizeLengths.unchanged"));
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
    });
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
