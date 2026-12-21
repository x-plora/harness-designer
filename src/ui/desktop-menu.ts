import type { AppContext } from "@/app/context";
import {
  desktopBridge,
  type DesktopMenuEntry,
  type DesktopMenuGroup,
  type DesktopMenusBridge,
} from "@/app/desktop";
import { onClipboardChange } from "@/ui/clipboard";
import { isDialogOpen } from "@/ui/dialogs";
import { isTypingTarget } from "@/ui/focus";
import type { MenuItem } from "@/ui/menu";
import { focusedPopupDocument } from "@/ui/popup-host";
import {
  commandMenuItem,
  fileMenuItems,
  insertMenuItems,
  productionMenuItems,
  languageMenuItems,
  themeMenuItems,
  unitMenuItems,
  viewMenuItems,
  type CheckedMenuAction,
} from "@/ui/topbar";

type MenuAction = Extract<MenuItem, { label: string }>;
type ApplicationMenuItem = MenuItem | CheckedMenuAction;

interface ApplicationMenu {
  groups: DesktopMenuGroup[];
  actions: Map<string, MenuAction>;
}

/** Build serializable snapshots from the same actions used by the command bar. */
export function buildDesktopMenu(app: AppContext): ApplicationMenu {
  const { t, store } = app;
  const item = (id: string, label?: string): MenuAction => commandMenuItem(app, id, label);
  const separator = { separator: true } as const;
  const groups: { label: string; items: ApplicationMenuItem[] }[] = [
    { label: t("topbar.file"), items: fileMenuItems(app, true) },
    {
      label: t("desktop.menu.edit"),
      items: [
        item("edit.undo"),
        item("edit.redo"),
        separator,
        item("edit.copy"),
        item("edit.paste"),
        item("edit.delete"),
        separator,
        item("edit.find"),
        item("edit.replace"),
      ],
    },
    { label: t("topbar.insert"), items: insertMenuItems(app) },
    {
      label: t("topbar.section.view"),
      items: [
        { header: t("desktop.menu.viewModes") },
        ...viewMenuItems(app),
        item("view.cycle"),
        separator,
        item("view.zoomIn"),
        item("view.zoomOut"),
        item("view.fit"),
        separator,
        { ...item("view.snap"), checked: store.snapEnabled },
        { ...item("doc.square"), checked: store.doc.square === true },
        item("schematic.reset"),
      ],
    },
    {
      label: t("desktop.menu.tools"),
      items: [
        { ...item("tool.branch"), checked: store.tool === "branch" },
        item("doc.defaults"),
        separator,
        item("doc.check"),
        item("doc.autolink"),
        item("arrange.separate"),
        separator,
        item("wire.editor"),
        item("wire.import"),
        separator,
        item("app.palette"),
      ],
    },
    {
      label: t("production.title"),
      items: productionMenuItems(app),
    },
    {
      label: t("desktop.menu.settings"),
      items: [
        { header: t("desktop.menu.unit") },
        ...unitMenuItems(app),
        separator,
        { header: t("desktop.menu.theme") },
        ...themeMenuItems(app),
        separator,
        { header: t("desktop.menu.language") },
        ...languageMenuItems(app),
      ],
    },
    { label: t("desktop.menu.help"), items: [item("app.guide")] },
  ];

  const actions = new Map<string, MenuAction>();
  const descriptors = groups.map(({ label, items }, groupIndex) => ({
    label,
    items: items.map((entry, itemIndex): DesktopMenuEntry => {
      if ("separator" in entry) return { type: "separator" };
      if ("header" in entry) return { type: "header", label: entry.header };
      const id = `${groupIndex}-${itemIndex}`;
      actions.set(id, entry);
      return {
        type: "action",
        id,
        label: entry.label,
        enabled: entry.disabled !== true,
        ...(entry.shortcut ? { shortcut: entry.shortcut } : {}),
        ...("checked" in entry ? { checked: entry.checked } : {}),
      };
    }),
  }));
  return { groups: descriptors, actions };
}

export function installDesktopMenu(
  app: AppContext,
  inputBlocked: () => boolean = () => false,
  menus: DesktopMenusBridge | undefined = desktopBridge?.menus,
): { refresh(): void; dispose(): void } {
  if (!menus) return { refresh: () => undefined, dispose: () => undefined };
  const bridge: DesktopMenusBridge = menus;

  let disposed = false;
  let scheduled = false;
  let previous: string | undefined;
  let epoch = "";
  let actions = new Map<string, MenuAction>();

  function refresh(): void {
    if (disposed || scheduled) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      if (disposed) return;
      const next = buildDesktopMenu(app);
      actions = next.actions;
      const serialized = JSON.stringify(next.groups);
      if (serialized === previous) return;
      previous = serialized;
      const revision = crypto.randomUUID();
      epoch = revision;
      void bridge.setApplicationMenu({ epoch: revision, groups: next.groups }).catch((err: unknown) => {
        if (epoch === revision) previous = undefined;
        console.error("[harness] failed to update the application menu", err);
      });
    });
  }

  const off = [
    app.store.on("doc", refresh),
    app.store.on("selection", refresh),
    app.store.on("settings", refresh),
    app.store.on("tool", refresh),
    app.file.onChange(refresh),
    onClipboardChange(refresh),
    bridge.onAction((action) => {
      if (disposed || action.epoch !== epoch || inputBlocked() || isDialogOpen()) return;
      const focusedDocument = focusedPopupDocument() ?? document;
      if (action.accelerator && isTypingTarget(focusedDocument.activeElement)) return;
      const entry = actions.get(action.id);
      if (!entry || entry.disabled) return;
      try {
        entry.run();
      } catch (err) {
        console.error("[harness] application menu action failed", err);
      }
      refresh();
    }),
  ];
  document.addEventListener("focusin", refresh);
  document.addEventListener("focusout", refresh);
  document.addEventListener("selectionchange", refresh);
  refresh();

  return {
    refresh,
    dispose: () => {
      disposed = true;
      document.removeEventListener("focusin", refresh);
      document.removeEventListener("focusout", refresh);
      document.removeEventListener("selectionchange", refresh);
      for (const remove of off) remove();
    },
  };
}
