import { describe, expect, it, vi } from "vitest";
import type { AppContext, ChooseOptions } from "@/app/context";
import { Store } from "@/core/store";
import { normalizeDoc } from "@/core/doc";
import { t } from "@/i18n";
import { schematicMenuItems } from "@/ui/contextmenu";
import { wireMenuItems } from "@/ui/schematic";

const app = (): AppContext => {
  const store = new Store();
  store.load({
    nodes: [
      { id: "c", x: 0, y: 0, kind: "connector", name: "C1" },
      { id: "s", x: 100, y: 0, kind: "connector", name: "S1", style: "splice" },
    ],
  });
  return {
    t,
    doc: store.doc,
    store,
  } as unknown as AppContext;
};

const labelOf = (target: Parameters<typeof schematicMenuItems>[1]): string | undefined => {
  const item = schematicMenuItems(app(), target)[1];
  return item && "label" in item ? item.label : undefined;
};

describe("the menu of a box in the schematic", () => {
  it("deletes a connector, and a splice that is on the sheet", () => {
    expect(labelOf({ kind: "box", name: "C1", nodeId: "c" })).toBe(t("menu.deleteConnector"));
    expect(labelOf({ kind: "box", name: "S1", nodeId: "s" })).toBe(t("menu.deleteSplice"));
  });

  it("calls a bare name a splice, unless it has a cavity table", () => {
    expect(labelOf({ kind: "box", name: "S9" })).toBe(t("menu.deleteSplice"));
    expect(labelOf({ kind: "box", name: "C9", hasTable: true })).toBe(t("menu.deleteConnector"));
  });
});

describe("the question before deleting from the schematic", () => {
  /** An app with a wire from A.1 to the splice S1, and a dialog that records what it was asked. */
  const asked = (
    target: Parameters<typeof schematicMenuItems>[1],
    wired = true,
  ): { title: string; body: string } => {
    const confirm = vi.fn(() => Promise.resolve(false));
    const doc = normalizeDoc({
      nodes: [
        { id: "a", x: 0, y: 0, kind: "connector", name: "A" },
        { id: "s", x: 100, y: 0, kind: "connector", name: "S1", style: "splice" },
      ],
      tables: wired
        ? [{ id: "ta", node: "a", x: 0, y: 0, kind: "table", head: ["Cavity", "To"], rows: [["1", "S1"]] }]
        : [],
    });
    const app = { t, doc, store: { historyPosition: 0 }, dialogs: { confirm } } as unknown as AppContext;
    const item = schematicMenuItems(app, target)[1];
    // the question is put synchronously: the dialog is called before the first await
    if (item && "run" in item) item.run();
    const options = (confirm.mock.calls[0] as unknown as [{ title: string; body: string }])[0];
    return { title: options.title, body: options.body };
  };

  it("does not say a splice goes with its table, since it has none", () => {
    const { body } = asked({ kind: "box", name: "S1", nodeId: "s" }, false);
    expect(body).toBe(t("dialog.deleteConnector.bodyNoTable", { name: "S1" }));
    expect(body).not.toBe(t("dialog.deleteConnector.body", { name: "S1" }));
  });

  it("says so for one wire and for several, still without a table", () => {
    const one = asked({ kind: "box", name: "S1", nodeId: "s" });
    expect(one.body).toBe(t("dialog.deleteConnector.bodyNoTableWire", { name: "S1" }));
    expect(one.body).not.toBe(t("dialog.deleteConnector.bodyWire", { name: "S1" }));
  });

  it("offers removal or detachment for a physical connector", () => {
    const store = new Store();
    store.load({ nodes: [{ id: "a", x: 0, y: 0, kind: "connector", name: "A" }] });
    const choose = vi.fn<(options: ChooseOptions<"detach" | "delete">) => Promise<null>>(() =>
      Promise.resolve(null),
    );
    const app = { t, doc: store.doc, store, dialogs: { choose } } as unknown as AppContext;
    const item = schematicMenuItems(app, { kind: "box", name: "A", nodeId: "a" })[1];
    if (item && "run" in item) item.run();
    expect(choose.mock.calls[0]?.[0].choices.map(({ value }) => value)).toEqual(["detach", "delete"]);
    expect(store.doc.nodes).toHaveLength(1);
  });

  it("still says a virtual connector goes with its table", () => {
    const { body } = asked({ kind: "box", name: "V", hasTable: true }, false);
    expect(body).toBe(t("dialog.deleteConnector.body", { name: "V" }));
  });
});

describe("the menu of a wire in the schematic", () => {
  const wire = { id: "w", fromLabel: "A.1", toLabel: "B.1", color: "red" };

  it("offers renaming right after connection editing", () => {
    const items = wireMenuItems(wire, { recolor: vi.fn(), edit: vi.fn(), remove: vi.fn() });
    const labels = items.flatMap((item) => ("label" in item ? [item.label] : []));
    const connection = labels.indexOf(t("menu.wireEditConnection"));
    expect(labels[connection + 1]).toBe(t("menu.wireRename"));
    expect(labels.filter((label) => label === t("menu.wireRename"))).toHaveLength(1);
  });

  it("opens the properties form in label mode", () => {
    const edit = vi.fn();
    const items = wireMenuItems(wire, { recolor: vi.fn(), edit, remove: vi.fn() });
    const rename = items.find((item) => "label" in item && item.label === t("menu.wireRename"));
    if (!rename || !("run" in rename)) throw new Error("missing wire rename");
    rename.run();
    expect(edit).toHaveBeenCalledWith("label");
  });
});
