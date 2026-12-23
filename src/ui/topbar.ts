/**
 * Command bar.
 *
 * It is arranged by **task**, not as a list: the document and what gets
 * inserted on the left, actions on the drawing and the view in the middle, the
 * environment tools on the right (search, guide, appearance,
 * language). Rarely used entries live in dropdowns; the constant ones stay one
 * click away.
 *
 * The bar holds no application logic: every control invokes a command from the
 * registry, which keeps bar, shortcuts and palette a single thing. It is
 * rebuilt in full only when language, theme or the set of plugins changes; the
 * varying state (undo, grid, number of problems) updates in place.
 */
import type { AppContext } from "@/app/context";
import type WaButton from "@awesome.me/webawesome/dist/components/button/button.js";
import { desktopBridge, isDesktop } from "@/app/desktop";
import { validateDoc } from "@/core/validate";
import { WIRE_UNITS, unitLabel, wireUnitOf } from "@/core/wiresize";
import { getLocale, localeName, locales, setLocale } from "@/i18n";
import { closeMenu, openMenu } from "@/ui/menu";
import type { MenuItem } from "@/ui/menu";
import { icon } from "@/ui/icons";
import { THEMES, getTheme, setTheme } from "@/ui/theme";
import { VIEW_MODES, getViewMode } from "@/ui/viewmode";
import type { ViewMode } from "@/ui/viewmode";
import { labelWithoutShortcut, setTip } from "@/ui/tooltip";
import { createButton, focusWhenReady } from "@/ui/form-controls";
import { isDialogOpen } from "@/ui/dialogs";

/** Store-event unsubscribes belonging to the bar currently on screen. */
let disposers: Array<() => void> = [];

interface ButtonOptions {
  label?: string;
  iconName?: string;
  tip: string;
  onClick: (ev: MouseEvent) => void;
  variant?: "primary" | "outline" | "ghost";
  /** the label disappears on narrow screens, the icon stays */
  collapsible?: boolean;
  menu?: boolean;
}

/** WA's actionable element lives in its shadow root. Mirror the current host
 * attributes when it renders, so tooltip names and toggled states reach it. */
function buttonAria(control: WaButton, attributes: Record<string, string>): void {
  for (const [name, value] of Object.entries(attributes)) control.setAttribute(name, value);
  const sync = (): void => {
    if (!control.isConnected || !control.button) return;
    for (const name of Object.keys(attributes)) {
      const current = control.getAttribute(name);
      if (current !== null) control.button.setAttribute(name, current);
    }
  };
  if (control.isConnected && control.button) sync();
  else void control.updateComplete.then(sync);
}

function button(options: ButtonOptions): WaButton {
  const el = createButton("", {
    variant: options.variant === "primary" ? "brand" : "neutral",
    appearance:
      options.variant === "primary" ? "accent" : options.variant === "outline" ? "outlined" : "plain",
  });
  el.className = "topbar__button";
  if (options.variant === "primary") el.classList.add("topbar__button--primary");
  if (!options.label) el.classList.add("topbar__button--icon");
  // the tooltip is the only label an icon-only button has
  setTip(el, options.tip);
  // the drawer prints this instead of the icon alone; the shortcut is dropped
  // because a phone has no keyboard to press it on
  el.dataset["label"] = labelWithoutShortcut(options.tip);
  if ("commandId" in options.onClick && typeof options.onClick.commandId === "string")
    el.dataset["commandId"] = options.onClick.commandId;
  buttonAria(el, { "aria-label": options.label ? `${options.label} · ${options.tip}` : options.tip });

  if (options.iconName) {
    const svg = icon(options.iconName);
    svg.setAttribute("slot", "start");
    el.appendChild(svg);
  }
  const span = document.createElement("span");
  span.className = "topbar__label";
  span.textContent = options.label ?? labelWithoutShortcut(options.tip);
  if (!options.label) span.classList.add("topbar__label--drawer");
  if (options.collapsible) span.classList.add("btn__label--optional");
  el.appendChild(span);
  if (options.menu) {
    const chevron = icon("chevron", 13);
    chevron.classList.add("topbar__chevron");
    chevron.setAttribute("slot", "end");
    el.appendChild(chevron);
    buttonAria(el, { "aria-haspopup": "menu" });
  }
  el.addEventListener("click", options.onClick);
  return el;
}

/**
 * A group of controls. `section` is the heading the drawer prints above it: on
 * a wide screen the pill shape is enough to tell the groups apart, but in a
 * single column the eye needs a word.
 */
function group(section: string, ...children: HTMLElement[]): HTMLElement {
  const box = document.createElement("div");
  box.className = "navgroup";
  box.dataset["section"] = section;
  box.append(...children);
  return box;
}

function plainGroup(section: string, ...children: HTMLElement[]): HTMLElement {
  const box = document.createElement("div");
  box.className = "navgroup navgroup--plain";
  box.dataset["section"] = section;
  box.append(...children);
  return box;
}

function spacer(): HTMLElement {
  const el = document.createElement("div");
  el.className = "navspacer";
  return el;
}

/**
 * Name above, tagline below. On one line the pair pushed the whole bar wide;
 * stacked, the two lines fit inside the height of the mark, so the bar itself
 * does not grow.
 */
function brand(name: string, tagline: string): HTMLElement {
  const box = document.createElement("div");
  box.className = "brand";
  const mark = document.createElement("span");
  mark.className = "brand__mark";
  mark.appendChild(icon("wire", 17));
  const text = document.createElement("div");
  text.className = "brand__text";
  const title = document.createElement("span");
  title.className = "brand__name";
  title.textContent = name;
  const sub = document.createElement("span");
  sub.className = "brand__sub btn__label--optional";
  sub.textContent = tagline;
  text.append(title, sub);
  box.append(mark, text);
  box.dataset["tip"] = `${name} · ${tagline}`;
  return box;
}

/** True while the bar is a drawer rather than a row. */
const inDrawer = (): boolean => !isDesktop && window.innerWidth <= 860;

/**
 * Expands the entries in place, under the button that asked for them.
 *
 * In the drawer a floating menu would be the wrong answer twice: it covers the
 * list it came from, and it has to close the drawer to have room. Unfolding
 * keeps the place you were reading, which is how a menu on a phone behaves.
 */
function expandInline(anchor: WaButton, items: MenuItem[]): void {
  const group = anchor.parentElement;
  if (!group) return;
  const existing = anchor.nextElementSibling;
  const already = existing?.classList.contains("navsub") === true;

  // one open section at a time, so the list never turns into a wall
  group
    .closest(".topbar__nav")
    ?.querySelectorAll(".navsub")
    .forEach((n) => n.remove());
  group
    .closest(".topbar__nav")
    ?.querySelectorAll<WaButton>("wa-button[aria-expanded=true][aria-haspopup]")
    .forEach((b) => buttonAria(b, { "aria-expanded": "false" }));
  if (already) {
    buttonAria(anchor, { "aria-expanded": "false" });
    return;
  }

  const sub = document.createElement("div");
  sub.className = "navsub";
  for (const item of items) {
    if ("separator" in item) {
      const line = document.createElement("div");
      line.className = "navsub__sep";
      sub.appendChild(line);
      continue;
    }
    if ("header" in item) {
      const head = document.createElement("div");
      head.className = "navsub__header";
      head.textContent = item.header;
      sub.appendChild(head);
      continue;
    }
    const entry = createButton(item.label, {
      appearance: "plain",
      variant: item.danger ? "danger" : "neutral",
      disabled: item.disabled === true,
    });
    entry.className = "topbar__button navsub__item";
    buttonAria(entry, { "aria-label": item.label });
    if (item.checked !== undefined) {
      buttonAria(entry, { "aria-pressed": String(item.checked) });
      const marker = document.createElement("span");
      marker.className = "navsub__check";
      marker.slot = "start";
      marker.setAttribute("aria-hidden", "true");
      marker.textContent = item.checked ? "●" : "○";
      entry.appendChild(marker);
    }
    entry.addEventListener("click", item.run);
    sub.appendChild(entry);
  }
  buttonAria(anchor, { "aria-expanded": "true" });
  anchor.after(sub);
}

/** Opens a menu anchored under the button that asked for it. */
function dropdown(anchor: WaButton, items: MenuItem[]): void {
  if (inDrawer()) {
    expandInline(anchor, items);
    return;
  }
  const box = anchor.getBoundingClientRect();
  openMenu(box.left, box.bottom + 6, items);
}

const run = (app: AppContext, id: string) =>
  Object.assign((): void => app.commands.run(id), { commandId: id });

type MenuAction = Extract<MenuItem, { label: string }>;
export type CheckedMenuAction = MenuAction & { checked: boolean };

/** Use the same command, availability and shortcut in both kinds of menu. */
export function commandMenuItem(
  app: AppContext,
  id: string,
  label?: string,
  includeShortcut = true,
): MenuAction {
  const command = app.commands.get(id);
  return {
    label: label ?? app.t(command?.titleKey ?? id),
    disabled: !command || command.enabled?.(app) === false,
    ...(includeShortcut && command?.shortcut ? { shortcut: command.shortcut } : {}),
    run: run(app, id),
  };
}

export function fileMenuItems(app: AppContext, native = false): MenuItem[] {
  const { t } = app;
  const item = (id: string, key: string, shortcut = native): MenuAction =>
    commandMenuItem(app, id, t(key), shortcut);
  const items: MenuItem[] = [item("doc.new", "topbar.new"), item("doc.open", "topbar.open", true)];
  if (native) items.push(item("doc.save", "topbar.save"));
  items.push(item("doc.saveAs", "topbar.saveAs", true));
  if (native) items.push(item("doc.reload", "topbar.reload"));
  items.push(
    item("doc.sample", "topbar.sample"),
    { separator: true },
    { header: t("topbar.export") },
    item("export.svg", "export.svg"),
    item("export.png", "export.png"),
    item("export.csv", "export.csv"),
    item("export.json", "export.json"),
    item("export.protectionSpecification", "protectionSpec.title"),
  );
  if (native && app.commands.get("export.pdf")) items.push(item("export.pdf", "export.pdf"));
  items.push(item("export.print", "export.print"));

  // The explicitly listed exports must not appear a second time in the plugin list.
  const represented = new Set([
    "export.svg",
    "export.png",
    "export.csv",
    "export.print",
    "export.json",
    "export.protectionSpecification",
  ]);
  if (native && app.commands.get("export.pdf")) represented.add("export.pdf");
  for (const exporter of app.exporters) {
    if (represented.has(exporter.id)) continue;
    represented.add(exporter.id);
    if (native && exporter.id === "export.cutList") items.push(item(exporter.id, exporter.labelKey));
    else {
      items.push({
        label: t(exporter.labelKey),
        run: () => void app.exporters.find(({ id }) => id === exporter.id)?.run(app),
      });
    }
  }
  return items;
}

export function productionMenuItems(app: AppContext): MenuItem[] {
  return [
    commandMenuItem(app, "production.open"),
    commandMenuItem(app, "production.settings"),
    { separator: true },
    commandMenuItem(app, "production.revisions"),
    commandMenuItem(app, "production.publish"),
    commandMenuItem(app, "production.newRevision"),
  ];
}

export function insertMenuItems(app: AppContext): MenuItem[] {
  const item = (id: string, key: string): MenuAction => commandMenuItem(app, id, app.t(key));
  return [
    item("insert.connectorType", "connectorTypes.insert"),
    item("insert.equipment", "equipment.insert"),
    item("insert.cavity", "insert.cavity"),
    item("insert.housings", "insert.housings"),
    item("insert.terminations", "insert.terminations"),
    item("insert.typeColumn", "insert.typeColumn"),
    item("insert.notes", "insert.notes"),
    item("insert.revisions", "insert.revisions"),
    item("insert.wirelist", "insert.wirelist"),
    { separator: true },
    item("insert.titleblock", "insert.titleblock"),
  ];
}

export function unitMenuItems(app: AppContext): CheckedMenuAction[] {
  return WIRE_UNITS.map((unit) => ({
    ...commandMenuItem(app, unit === "awg" ? "doc.unitAwg" : "doc.unitMm2", unitLabel(unit)),
    checked: wireUnitOf(app.store.doc) === unit,
  }));
}

export function viewMenuItems(app: AppContext): CheckedMenuAction[] {
  return VIEW_MODES.map((mode) => ({
    ...commandMenuItem(app, `view.${mode}`, app.t(`view.mode.${mode}`)),
    checked: getViewMode() === mode,
  }));
}

export function themeMenuItems(app: AppContext): CheckedMenuAction[] {
  return THEMES.map((value) => ({
    label: app.t(`theme.${value}`),
    checked: getTheme() === value,
    run: () => {
      setTheme(value);
      app.refreshUi();
    },
  }));
}

export function languageMenuItems(app: AppContext): CheckedMenuAction[] {
  return locales().map((value) => ({
    label: localeName(value),
    checked: getLocale() === value,
    run: () => {
      setLocale(value);
      app.refreshUi();
    },
  }));
}

export type FileTagStateKind =
  | "unsupported"
  | "readOnly"
  | "unattached"
  | "requiresNewCopy"
  | "failed"
  | "stale"
  | "paused"
  | "autosaving"
  | "saved"
  | "noAutosave";

export interface FileTagState {
  hidden: boolean;
  reloadDisabled: boolean;
  reloadTip: string;
  stale: boolean;
  off: boolean;
  failed: boolean;
  state: FileTagStateKind;
  text: string;
  tip: string;
}

/**
 * What the document group says about the linked file. Kept apart from the DOM so
 * every save state can be checked without a browser.
 */
export function fileTagState(app: AppContext): FileTagState {
  const { file, store, t } = app;
  const unsupported: FileTagState = {
    hidden: true,
    reloadDisabled: true,
    reloadTip: t("topbar.reload.none"),
    stale: false,
    off: true,
    failed: false,
    state: "unsupported",
    text: "",
    tip: "",
  };
  if (!file.supported) return unsupported;
  const status = file.status?.();
  const reloadTip = file.stale
    ? t("topbar.reload.stale")
    : file.attached
      ? t("topbar.reload.tip")
      : t("topbar.reload.none");
  const base = {
    hidden: false,
    reloadDisabled: !file.attached,
    reloadTip,
    stale: file.stale,
    failed: false,
  };
  const title = file.name ?? t("topbar.file.none");
  if (store.readOnly) {
    const readOnlyLabel = file.revision
      ? t("revision.readOnlyLabel", { id: file.revision })
      : t("production.status.approved");
    return {
      ...base,
      off: true,
      state: "readOnly",
      text: `${title} · ${readOnlyLabel}`,
      tip: t("topbar.file.revisionReadOnly.tip"),
    };
  }
  if (!file.attached) {
    return {
      ...base,
      off: true,
      state: "unattached",
      text: t("topbar.file.none"),
      tip: t("topbar.file.none.tip"),
    };
  }
  if (file.requiresNewCopy) {
    return {
      ...base,
      off: true,
      state: "requiresNewCopy",
      text: `${title} · ${t("topbar.file.status.saveAs")}`,
      tip: t("file.error.migratedSaveAs"),
    };
  }
  if (status?.autosaveFailed === true) {
    return {
      ...base,
      off: true,
      failed: true,
      state: "failed",
      text: `${title} · ${t("topbar.file.status.failed")}`,
      tip: t("topbar.file.autosaveFailed.tip", { name: file.name ?? "" }),
    };
  }
  if (file.stale || status?.paused === true) {
    const undo = status?.pauseReason === "undo";
    return {
      ...base,
      off: true,
      stale: true,
      state: undo ? "paused" : "stale",
      text: `${title} · ${undo ? t("topbar.file.status.paused") : t("topbar.file.status.stale")}`,
      tip: undo ? t("topbar.file.paused.tip") : t("topbar.file.stale.tip"),
    };
  }
  if (file.autosaving) {
    const saved = status?.dirty !== true;
    return {
      ...base,
      off: false,
      state: saved ? "saved" : "autosaving",
      text: `${title} · ${saved ? t("topbar.file.status.saved") : t("topbar.file.status.autosave")}`,
      tip: t("topbar.file.linked.tip", { name: file.name ?? "" }),
    };
  }
  return {
    ...base,
    off: true,
    state: "noAutosave",
    text: `${title} · ${t("topbar.file.status.noAutosave")}`,
    tip: t("topbar.file.readonly.tip", { name: file.name ?? "" }),
  };
}

/**
 * Below the breakpoint the controls move into a drawer instead of being crammed
 * into one row. The markup is the same in both cases: only the container
 * changes shape, so nothing has to be built twice.
 */
function createDrawer(t: AppContext["t"]): {
  nav: HTMLElement;
  burger: WaButton;
  backdrop: HTMLElement;
  dispose: () => void;
} {
  const nav = document.createElement("div");
  nav.className = "topbar__nav";
  nav.id = "topbar-nav";
  // inert only matters while the drawer exists as a drawer; on a wide screen the
  // media query never turns it into one and the attribute is cleared at startup
  if (inDrawer()) nav.setAttribute("inert", "");

  // Header of the drawer, shown only when it is one. A panel that covers the
  // screen has to say what it is and offer a way out that is not a guess.
  const head = document.createElement("div");
  head.className = "navhead";
  const headTitle = document.createElement("span");
  headTitle.className = "navhead__title";
  headTitle.textContent = t("topbar.menu");
  const closeBtn = button({ iconName: "close", tip: t("topbar.menu.close"), onClick: () => close() });
  closeBtn.classList.add("navhead__close");
  head.append(headTitle, closeBtn);
  nav.append(head);

  const backdrop = document.createElement("div");
  backdrop.className = "nav-veil";
  backdrop.hidden = true;

  const burger = button({
    iconName: "menu",
    tip: t("topbar.menu"),
    onClick: () => setOpen(!nav.classList.contains("is-open")),
  });
  burger.classList.add("topbar__burger");
  buttonAria(burger, { "aria-controls": nav.id, "aria-expanded": "false" });
  void burger.updateComplete.then(() => {
    if (burger.isConnected && "ariaControlsElements" in Element.prototype)
      burger.button.ariaControlsElements = [nav];
  });

  const setOpen = (open: boolean): void => {
    nav.classList.toggle("is-open", open);
    backdrop.hidden = !open;
    buttonAria(burger, { "aria-expanded": String(open) });
    // `inert` and not `visibility: hidden`: a closed drawer has to be out of the
    // tab order, but hiding it that way would also refuse the focus we hand it
    // on opening, since the transition is still running on this frame
    if (open) nav.removeAttribute("inert");
    else nav.setAttribute("inert", "");
    // the first real command, not the close button: the drawer was opened to
    // reach a command, and landing on the way out would be a small insult
    if (open) {
      void focusWhenReady(
        nav.querySelector<WaButton>(".navgroup wa-button:not([disabled]):not([hidden])"),
        undefined,
        () => nav.classList.contains("is-open"),
      );
    }
  };
  const close = (): void => {
    if (nav.classList.contains("is-open")) {
      setOpen(false);
      void focusWhenReady(burger);
    }
  };

  backdrop.addEventListener("click", close);
  // Choosing a command is the end of the errand the drawer was opened for, so
  // it closes. Unfolding a section is not: it is a step towards the command,
  // and closing there would throw away what was just opened.
  nav.addEventListener("click", (ev) => {
    const control = ev
      .composedPath()
      .find((target) => target instanceof HTMLElement && target.localName === "wa-button");
    if (!(control instanceof HTMLElement) || control === closeBtn) return;
    if (control.hasAttribute("aria-haspopup")) return;
    close();
  });
  nav.addEventListener("keydown", (ev) => {
    if (nav.classList.contains("is-open")) ev.stopPropagation();
  });

  const onKeyDown = (ev: KeyboardEvent): void => {
    if (ev.key === "Escape" && nav.classList.contains("is-open")) {
      ev.preventDefault();
      ev.stopPropagation();
      close();
    }
  };
  // back on a wide screen the drawer has no meaning: it must not stay latched,
  // and its controls have to be reachable again as an ordinary row
  const onResize = (): void => {
    if (!inDrawer()) {
      nav.classList.remove("is-open");
      backdrop.hidden = true;
      buttonAria(burger, { "aria-expanded": "false" });
      nav.removeAttribute("inert");
      // a section unfolded in the drawer has no place in a row: it would sit
      // between two groups with nothing to explain it
      nav.querySelectorAll(".navsub").forEach((n) => n.remove());
      nav
        .querySelectorAll<WaButton>("wa-button[aria-haspopup]")
        .forEach((b) => buttonAria(b, { "aria-expanded": "false" }));
    } else if (!nav.classList.contains("is-open")) {
      nav.setAttribute("inert", "");
    }
  };
  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("resize", onResize);

  return {
    nav,
    burger,
    backdrop,
    dispose: () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", onResize);
    },
  };
}

export function renderTopbar(app: AppContext, host: HTMLElement): void {
  const active = document.activeElement;
  const restoreBurger =
    inDrawer() &&
    active !== null &&
    (host.querySelector(".topbar__nav.is-open")?.contains(active) ||
      host.querySelector(".topbar__burger") === active);
  closeMenu();
  for (const off of disposers) off();
  disposers = [];
  host.replaceChildren();

  const { t, store } = app;

  const drawer = createDrawer(t);
  disposers.push(drawer.dispose);
  if (!isDesktop) host.append(brand(t("app.name"), t("app.tagline")));
  host.append(drawer.burger, drawer.nav, drawer.backdrop);

  if (restoreBurger) {
    // Locale/theme selection can rebuild the bar twice in the same event.
    // Focus the last mounted burger, unless another control or dialog owns focus.
    queueMicrotask(() => {
      const burger = host.querySelector<WaButton>(".topbar__burger");
      void focusWhenReady(
        burger,
        { preventScroll: true },
        () => inDrawer() && !isDialogOpen() && document.activeElement === document.body,
      );
    });
  }

  // every control goes into the drawer container: on a wide screen it is simply
  // the row of the bar, on a narrow one it slides in from the side
  const nav = drawer.nav;

  // A spacer on each side of the command groups, so on a wide screen they sit
  // in the middle between the brand and the environment tools instead of
  // trailing off to the left. Both are hidden inside the drawer.
  nav.append(spacer());

  /* ---------------- document ---------------- */

  const fileMenu = (ev: MouseEvent): void => dropdown(ev.currentTarget as WaButton, fileMenuItems(app));

  // lit while the file on disk has been changed by something other than this window
  const reload = button({
    label: t("topbar.reload"),
    iconName: "reload",
    tip: t("topbar.reload.none"),
    onClick: run(app, "doc.reload"),
    collapsible: true,
  });
  // which file the edits are going to, or that they are going nowhere but the browser
  const fileTag = document.createElement("span");
  fileTag.className = "filetag btn__label--optional";

  nav.append(
    group(
      t("topbar.section.document"),
      ...(desktopBridge?.menus
        ? []
        : [
            button({
              label: t("topbar.file"),
              iconName: "file",
              tip: t("topbar.file.tip"),
              onClick: fileMenu,
              menu: true,
              collapsible: true,
            }),
          ]),
      button({
        label: t("topbar.save"),
        iconName: "save",
        tip: `${t("topbar.save")} (Ctrl+S)`,
        onClick: run(app, "doc.save"),
        variant: "primary",
        collapsible: true,
      }),
      reload,
      fileTag,
    ),
  );

  /* ---------------- inserting and drawing ---------------- */

  const insertMenu = (ev: MouseEvent): void => dropdown(ev.currentTarget as WaButton, insertMenuItems(app));

  /**
   * The unit wire sizes are written in. It sits with the drawing tools because
   * it changes what the tables say, and it shows the unit in force: pressing
   * the other one converts every size in the drawing.
   */
  const unitMenu = (ev: MouseEvent): void => dropdown(ev.currentTarget as WaButton, unitMenuItems(app));
  const unitButton = button({
    label: unitLabel(wireUnitOf(store.doc)),
    iconName: "wire",
    tip: t("topbar.unit.tip"),
    onClick: unitMenu,
    menu: true,
  });

  const defaultsButton = button({
    label: t("topbar.defaults"),
    iconName: "sliders",
    tip: t("topbar.defaults.tip"),
    onClick: run(app, "doc.defaults"),
    collapsible: true,
  });

  nav.append(
    group(
      t("topbar.section.draw"),
      ...(desktopBridge?.menus
        ? []
        : [
            button({
              label: t("topbar.insert"),
              iconName: "plus",
              tip: t("topbar.insert.tip"),
              onClick: insertMenu,
              menu: true,
              collapsible: true,
            }),
          ]),
      button({
        label: t("topbar.branch"),
        iconName: "branch",
        tip: `${t("topbar.branch")} (B)`,
        onClick: run(app, "tool.branch"),
        collapsible: true,
      }),
      unitButton,
      defaultsButton,
    ),
  );

  /* ---------------- editing ---------------- */

  const undo = button({ iconName: "undo", tip: t("topbar.undo.tip"), onClick: run(app, "edit.undo") });
  const redo = button({ iconName: "redo", tip: t("topbar.redo.tip"), onClick: run(app, "edit.redo") });
  nav.append(group(t("topbar.section.edit"), undo, redo));

  /* ---------------- harness check ---------------- */

  const checkButton = button({
    label: t("topbar.check"),
    iconName: "check",
    tip: t("topbar.check.tip"),
    onClick: run(app, "doc.check"),
    collapsible: true,
  });
  const checkBadge = document.createElement("span");
  checkBadge.className = "badge badge--muted";
  // The content is a glyph or a digit: on its own it says nothing to someone
  // who cannot see the screen. The button label states the whole thing.
  checkBadge.setAttribute("aria-hidden", "true");
  checkBadge.slot = "end";
  checkButton.appendChild(checkBadge);

  nav.append(
    group(
      t("topbar.section.check"),
      checkButton,
      button({ iconName: "link", tip: t("cmd.autoLinkAll"), onClick: run(app, "doc.autolink") }),
    ),
  );

  /* ---------------- view ---------------- */

  const toggleButton = (label: string, tip: string, action: () => void): WaButton => {
    const control = button({ label, tip, onClick: action, collapsible: true });
    setTip(control, `${label} · ${tip}`);
    control.classList.add("topbar__switch");
    const track = document.createElement("span");
    track.className = "switch__track";
    track.slot = "start";
    track.setAttribute("aria-hidden", "true");
    control.append(track);
    return control;
  };
  const snap = toggleButton(t("topbar.snap"), t("topbar.snap.tip"), run(app, "view.snap"));
  const square = toggleButton(t("topbar.square"), t("topbar.square.tip"), run(app, "doc.square"));

  /**
   * The three ways to look at the harness. It sits at the head of the view
   * group because it decides what the rest of that group acts on, and it says
   * which one is on now: a control that switches between three things and
   * shows none of them makes you press it to find out.
   */
  const viewMenu = (ev: MouseEvent): void => dropdown(ev.currentTarget as WaButton, viewMenuItems(app));
  const modeIcon: Record<ViewMode, string> = { board: "wire", schematic: "schematic", split: "split" };

  nav.append(
    group(
      t("topbar.section.view"),
      button({
        label: t(`view.mode.${getViewMode()}`),
        iconName: modeIcon[getViewMode()],
        tip: t("view.mode.tip"),
        onClick: viewMenu,
        menu: true,
        collapsible: true,
      }),
      button({ iconName: "zoomOut", tip: `${t("cmd.zoomOut")} (-)`, onClick: run(app, "view.zoomOut") }),
      button({ iconName: "fit", tip: `${t("topbar.fit")} (F)`, onClick: run(app, "view.fit") }),
      button({ iconName: "zoomIn", tip: `${t("cmd.zoomIn")} (+)`, onClick: run(app, "view.zoomIn") }),
      snap,
      square,
    ),
  );

  nav.append(spacer());

  /* ---------------- ambiente ---------------- */

  const themeMenu = (ev: MouseEvent): void => dropdown(ev.currentTarget as WaButton, themeMenuItems(app));

  const languageMenu = (ev: MouseEvent): void =>
    dropdown(ev.currentTarget as WaButton, languageMenuItems(app));

  const themeIcon = getTheme() === "light" ? "sun" : getTheme() === "dark" ? "moon" : "auto";

  nav.append(
    plainGroup(
      t("topbar.section.tools"),
      button({
        label: t("production.title"),
        iconName: "table",
        tip: t("production.title"),
        onClick: (ev) => dropdown(ev.currentTarget as WaButton, productionMenuItems(app)),
        menu: true,
        collapsible: true,
      }),
      button({
        iconName: "table",
        tip: t("wire.editor.title"),
        onClick: run(app, "wire.editor"),
      }),
      button({
        iconName: "search",
        tip: `${t("topbar.commands")} (Ctrl+K)`,
        onClick: run(app, "app.palette"),
      }),
      button({ iconName: "help", tip: `${t("cmd.guide")} (F1)`, onClick: run(app, "app.guide") }),
      button({ iconName: themeIcon, tip: t("theme.tip"), onClick: themeMenu, menu: true }),
      button({ iconName: "language", tip: t("topbar.language.tip"), onClick: languageMenu, menu: true }),
    ),
  );

  /* ---------------- state updated without rebuilding the bar ---------------- */

  const syncEdit = (): void => {
    for (const control of host.querySelectorAll<WaButton>("[data-command-id]")) {
      const command = app.commands.get(control.dataset["commandId"] ?? "");
      control.disabled = !command || command.enabled?.(app) === false;
    }
    undo.disabled = !store.canUndo;
    redo.disabled = !store.canRedo;
    unitButton.disabled = store.readOnly;
  };
  const syncSnap = (): void => {
    snap.classList.toggle("is-on", store.snapEnabled);
    buttonAria(snap, { "aria-pressed": String(store.snapEnabled) });
    // squaring is a property of the drawing, so this one follows the document
    square.classList.toggle("is-on", store.doc.square === true);
    buttonAria(square, { "aria-pressed": String(store.doc.square === true) });
  };
  /** The problem counter is the drawing's health light. */
  const syncCheck = (): void => {
    const issues = validateDoc(store.doc, t);
    const errors = issues.filter((i) => i.severity === "error").length;
    checkBadge.textContent = issues.length === 0 ? "✓" : String(issues.length);
    checkBadge.className = "badge" + (errors > 0 ? "" : issues.length ? " badge--muted" : " badge--ok");
    const state = issues.length ? t("topbar.check.count", { n: issues.length }) : t("topbar.check.none");
    setTip(checkButton, state);
    buttonAria(checkButton, { "aria-label": state });
  };

  const syncUnit = (): void => {
    const label = unitButton.querySelector(".topbar__label");
    const unit = unitLabel(wireUnitOf(store.doc));
    if (label) label.textContent = unit;
    buttonAria(unitButton, { "aria-label": `${unit} · ${t("topbar.unit.tip")}` });
  };

  const syncFile = (): void => {
    const view = fileTagState(app);
    // where the browser cannot keep a link to a file there is nothing to name, reload or autosave
    reload.hidden = view.hidden;
    fileTag.hidden = view.hidden;
    if (view.hidden) return;
    reload.disabled = view.reloadDisabled;
    reload.classList.toggle("is-stale", view.stale);
    setTip(reload, view.reloadTip);
    buttonAria(reload, { "aria-label": view.reloadTip });

    fileTag.textContent = view.text;
    fileTag.classList.toggle("is-off", view.off);
    fileTag.classList.toggle("is-stale", view.stale);
    fileTag.classList.toggle("is-error", view.failed);
    fileTag.dataset["state"] = view.state;
    setTip(fileTag, view.tip);
    fileTag.setAttribute("aria-label", view.tip);
  };

  syncEdit();
  syncSnap();
  syncCheck();
  syncUnit();
  syncFile();
  disposers.push(app.file.onChange(syncFile));

  // the count costs a full scan of the tables, so it refreshes once a burst of
  // edits settles rather than on every keystroke
  let pending: number | undefined;
  disposers.push(
    store.on("doc", () => {
      syncEdit();
      syncUnit();
      syncFile();
      window.clearTimeout(pending);
      pending = window.setTimeout(syncCheck, 400);
    }),
    store.on("settings", syncSnap),
    store.on("load", syncCheck),
    store.on("load", syncUnit),
    store.on("load", syncFile),
  );
}
