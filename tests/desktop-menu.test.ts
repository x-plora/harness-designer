import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppContext } from "@/app/context";
import type { DesktopMenuSnapshot, DesktopMenusBridge } from "@/app/desktop";
import { Store } from "@/core/store";
import { createCommandRegistry, registerBuiltinCommands } from "@/ui/commands";
import { buildDesktopMenu, installDesktopMenu } from "@/ui/desktop-menu";
import type { MenuItem } from "@/ui/menu";
import { fileMenuItems, insertMenuItems } from "@/ui/topbar";

const popup = vi.hoisted(() => ({ focused: undefined as Document | undefined }));
vi.mock("@/ui/popup-host", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/ui/popup-host")>()),
  focusedPopupDocument: () => popup.focused,
}));

function fixture() {
  const commands = createCommandRegistry();
  const store = new Store();
  store.load({ ...store.doc, square: false });
  const file = { attached: false, onChange: () => () => undefined };
  const pluginExport = vi.fn();
  const app = {
    commands,
    store,
    file,
    t: (key: string) => key,
    exporters: [
      { id: "export.svg", labelKey: "export.svg", run: vi.fn() },
      { id: "export.cutList", labelKey: "export.cutList", run: vi.fn() },
      { id: "plugin.export", labelKey: "plugin.export", run: pluginExport },
    ],
  } as unknown as AppContext;
  registerBuiltinCommands(app);
  return { app, store, file, pluginExport };
}

function labels(items: MenuItem[]): string[] {
  return items.map((item) => ("separator" in item ? "-" : "header" in item ? item.header : item.label));
}

function findAction(snapshot: Pick<DesktopMenuSnapshot, "groups">, label: string) {
  const action = snapshot.groups
    .flatMap(({ items }) => items)
    .find((item) => item.type === "action" && item.label === label);
  if (action?.type !== "action") throw new Error(`Missing menu action: ${label}`);
  return action;
}

describe("desktop application menu", () => {
  afterEach(() => {
    popup.focused = undefined;
    vi.unstubAllGlobals();
  });

  it("preserves the web File and Insert menu ordering", () => {
    const { app, pluginExport } = fixture();
    const items = fileMenuItems(app);
    expect(labels(items)).toEqual([
      "topbar.new",
      "topbar.open",
      "topbar.saveAs",
      "topbar.sample",
      "-",
      "topbar.export",
      "export.svg",
      "export.png",
      "export.csv",
      "export.json",
      "protectionSpec.title",
      "export.print",
      "export.cutList",
      "plugin.export",
    ]);
    const plugin = items.find((item) => "label" in item && item.label === "plugin.export");
    if (plugin && "run" in plugin) plugin.run();
    expect(pluginExport).toHaveBeenCalledOnce();
    expect(labels(insertMenuItems(app))).toEqual([
      "connectorTypes.insert",
      "equipment.insert",
      "insert.cavity",
      "insert.housings",
      "insert.terminations",
      "insert.typeColumn",
      "insert.notes",
      "insert.revisions",
      "insert.wirelist",
      "-",
      "insert.titleblock",
    ]);
  });

  it("includes native save, reload, PDF, plugin export, checked states and live command availability", () => {
    const { app, store, file } = fixture();
    app.commands.register({ id: "export.pdf", titleKey: "cmd.exportPdf", run: vi.fn() });
    let menu = buildDesktopMenu(app);
    expect(findAction(menu, "topbar.save").shortcut).toBe("Ctrl+S");
    expect(findAction(menu, "topbar.reload").enabled).toBe(false);
    expect(findAction(menu, "export.pdf").enabled).toBe(true);
    expect(findAction(menu, "plugin.export").enabled).toBe(true);
    expect(findAction(menu, "cmd.undo").enabled).toBe(false);
    expect(findAction(menu, "cmd.square").checked).toBe(false);
    expect(findAction(menu, "view.mode.board").checked).toBe(true);

    file.attached = true;
    store.edit((doc) => {
      doc.square = true;
    }, "test");
    menu = buildDesktopMenu(app);
    expect(findAction(menu, "topbar.reload").enabled).toBe(true);
    expect(findAction(menu, "cmd.undo").enabled).toBe(true);
    expect(findAction(menu, "cmd.square").checked).toBe(true);
  });

  it("omits the plugin management entry from the command registry and native Tools menu", () => {
    const { app } = fixture();
    expect(app.commands.get("app.plugins")).toBeUndefined();
    const tools = buildDesktopMenu(app).groups.find(({ label }) => label === "desktop.menu.tools")!;
    expect(tools.items.some((item) => item.type === "action" && item.label === "cmd.plugins")).toBe(false);
    expect(tools.items.some((item) => item.type === "action" && item.label === "cmd.palette")).toBe(true);
  });

  it("rejects stale, blocked and typing accelerator actions; refreshes only changed descriptors", async () => {
    const { app, store } = fixture();
    const save = vi.fn();
    app.commands.register({ id: "doc.save", titleKey: "cmd.save", shortcut: "Ctrl+S", run: save });
    class Field extends EventTarget {
      tagName: string;
      isContentEditable = false;
      shadowRoot?: { activeElement: Field };

      constructor(tagName = "INPUT") {
        super();
        this.tagName = tagName;
      }
    }
    const page = Object.assign(new EventTarget(), { activeElement: null as Field | null });
    vi.stubGlobal("HTMLElement", Field);
    vi.stubGlobal("document", page);
    const snapshots: DesktopMenuSnapshot[] = [];
    let receive: Parameters<DesktopMenusBridge["onAction"]>[0] = () => undefined;
    const detach = vi.fn();
    const menus: DesktopMenusBridge = {
      popup: () => Promise.resolve(null),
      dismiss: () => Promise.resolve(),
      setApplicationMenu: (snapshot) => {
        snapshots.push(snapshot);
        return Promise.resolve();
      },
      onAction: (callback) => {
        receive = callback;
        return detach;
      },
    };
    let blocked = false;
    const installed = installDesktopMenu(app, () => blocked, menus);
    await Promise.resolve();
    expect(snapshots).toHaveLength(1);
    const old = snapshots[0]!;
    installed.refresh();
    installed.refresh();
    await Promise.resolve();
    expect(snapshots).toHaveLength(1);

    store.edit((doc) => {
      doc.square = true;
    }, "test");
    await Promise.resolve();
    expect(snapshots).toHaveLength(2);
    const current = snapshots[1]!;
    const click = (snapshot: DesktopMenuSnapshot, accelerator = false): void =>
      receive({ epoch: snapshot.epoch, id: findAction(snapshot, "topbar.save").id, accelerator });

    click(old);
    blocked = true;
    click(current);
    blocked = false;
    page.activeElement = new Field();
    click(current, true);
    page.activeElement = new Field("WA-SELECT");
    click(current, true);
    page.activeElement = new Field("CUSTOM-FIELD");
    page.activeElement.shadowRoot = { activeElement: new Field() };
    click(current, true);
    expect(save).not.toHaveBeenCalled();
    page.activeElement = null;
    // The action is dispatched to the owning editor even when a
    // separate panel owns the real keyboard focus.
    popup.focused = { activeElement: new Field("WA-INPUT") } as unknown as Document;
    click(current, true);
    expect(save).not.toHaveBeenCalled();
    popup.focused = undefined;
    click(current, true);
    expect(save).toHaveBeenCalledOnce();

    installed.dispose();
    expect(detach).toHaveBeenCalledOnce();
    click(current);
    expect(save).toHaveBeenCalledOnce();
  });
});
