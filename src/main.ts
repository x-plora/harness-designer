import "./styles/app.css";
import "./styles/production.css";
import "./styles/production-settings.css";
import "./styles/revisions.css";
import "./ui/webawesome";

import { APP_VERSION } from "./app/version";
import { desktopBridge, isDesktop } from "./app/desktop";
import { createDesktopInputLock, startDesktopSession } from "./app/desktop-session";
import type { AppContext, SidebarSection } from "./app/context";
import { Store } from "./core/store";
import { setLibraryComponents } from "./core/component-library";
import { createLibraryUpdates } from "./ui/library-updates";
import { normalizeDoc } from "./core/doc";
import { hasRevisionRelease } from "./core/production-revision";
import { SchematicInputTracker } from "./core/schematic-input";
import { sampleDoc } from "./core/sample";
import { validateDoc } from "./core/validate";
import type { HarnessDoc, Issue, Point, Selection } from "./core/types";
import { getLocale, locales, onLocaleChange, syncLocaleFromStorage, t } from "./i18n";
import { Renderer } from "./render/renderer";
import { SchematicRenderer } from "./render/schematic";
import { attachInteraction } from "./ui/interaction";
import { editEquipmentFuse } from "./ui/equipment";
import { setNavigationDebug } from "./ui/navigation";
import type { Prefer } from "./core/rewire";
import { attachSchematicInteraction } from "./ui/schematic";
import { deleteWiresFlow } from "./ui/wire-actions";
import { openWireEditor } from "./ui/wire-editor";
import { initViewMode, onViewModeChange, setViewMode, showsBoard, showsSchematic } from "./ui/viewmode";
import { closeMenu, closeMenuOnBlur, isMenuOpen, isNativeMenuOpen, openMenu } from "./ui/menu";
import { closeColorPicker } from "./ui/colorpicker";
import { closeCommandPalette } from "./ui/palette";
import { contextMenuItems, schematicMenuItems } from "./ui/contextmenu";
import { createCommandRegistry, registerBuiltinCommands } from "./ui/commands";
import { attachKeyboard } from "./ui/keyboard";
import { renderTopbar } from "./ui/topbar";
import { installDesktopMenu } from "./ui/desktop-menu";
import { createDialogs, isDialogOpen } from "./ui/dialogs";
import { createToasts } from "./ui/toast";
import { clearReportFocus, renderReport } from "./ui/report";
import type { ReportFocus } from "./ui/report";
import { renderPluginsPanel } from "./ui/pluginsPanel";
import { createPluginHost } from "./plugins/host";
import { builtinExporters } from "./io/exporters";
import { DOC_KEY } from "./io/storage";
import { adoptRecoveryFrom, readRecovery, recoveryDigest, writeRecovery } from "./io/recovery";
import { announceDocSaved, watchOtherTabs } from "./io/tabs";
import { readDrawingFile, serializeDocCompact } from "./io/file";
import { createFileSession, describeFileError } from "./io/filesession";
import { createDesktopFilePlatform } from "./io/desktop-files";
import { closeAllPanels, initPanels, isPanelOpen, openPanel, refreshPanel, refreshPanels } from "./ui/panel";
import { onPopupDocumentsChange, popupDocuments } from "./ui/popup-host";
import { closeInlineEditor, initInlineEdit, isInlineEditing } from "./ui/inline-edit";
import { editOnSheet, editTargetFrom } from "./ui/sheet-edit";
import { renderGuide } from "./ui/guide";
import { renderPluginGuide } from "./ui/pluginGuide";
import { initTheme, onThemeChange, resolvedTheme, syncThemeFromStorage } from "./ui/theme";
import { initTooltips } from "./ui/tooltip";
import { setDrawingTheme } from "./render/palette";

/* ---------------- document elements ---------------- */

if (isDesktop) document.documentElement.dataset["desktop"] = "true";

const need = <T extends Element>(selector: string): T => {
  const node = document.querySelector<T>(selector);
  if (!node) throw new Error(`missing element in the document: ${selector}`);
  return node;
};

const appHost = need<HTMLElement>("#app");
const svg = need<SVGSVGElement>("#svg");
const world = need<SVGGElement>("#world");
const views = need<HTMLElement>("#views");
const boardTag = need<HTMLElement>("#boardTag");
const schematicSvg = need<SVGSVGElement>("#schematicSvg");
const schematicWorld = need<SVGGElement>("#schematicWorld");
const schematicZoom = need<HTMLElement>("#schematicZoom");
const schematicTag = need<HTMLElement>("#schematicTag");
const topbarHost = need<HTMLElement>("#topbar");
const overlay = need<HTMLElement>("#overlay");
const panelHost = need<HTMLElement>("#panels");
const hint = need<HTMLElement>("#hint");
const zoomLabel = need<HTMLElement>("#zoomLabel");
const toastHost = need<HTMLElement>("#toasts");
const fileInput = need<HTMLInputElement>("#fileInput");
const csvInput = need<HTMLInputElement>("#csvInput");

/* ---------------- state and services ---------------- */

syncLocaleFromStorage();
document.documentElement.lang = getLocale();
initTheme();
setDrawingTheme(resolvedTheme());
initTooltips();

const store = new Store();
const updateHint = (): void => {
  hint.textContent = t(store.tool === "branch" ? "hint.branch" : "hint.select");
};
const renderer = new Renderer({ store, t, svg, world, zoomLabel });
const schematic = new SchematicRenderer({
  store,
  t,
  svg: schematicSvg,
  world: schematicWorld,
  zoomLabel: schematicZoom,
});
const dialogs = createDialogs(t);
const toast = createToasts(toastHost);
const commands = createCommandRegistry();

initPanels(panelHost, (error) => {
  toast.error(
    t("desktop.popup.openFailed", { error: error instanceof Error ? error.message : String(error) }),
  );
});
initInlineEdit({ host: overlay, renderer, store });
initViewMode(views);

/** Identifiers of the floating panels. */
const PANEL = { report: "report", plugins: "plugins", guide: "guide", pluginGuide: "plugin-guide" } as const;
let lastIssues: Issue[] | undefined;
const reportFocus: ReportFocus = { key: null, row: null, revision: 0 };
let reportHistory = store.historyPosition;
let reportDocument = store.doc;
const schematicInputs = new SchematicInputTracker();
let desktopMenu: ReturnType<typeof installDesktopMenu> | undefined;

const desktopTabs = desktopBridge?.tabs;
const file = createFileSession({
  store,
  toast,
  dialogs,
  t,
  platform: desktopBridge?.files && createDesktopFilePlatform(desktopBridge.files),
  ...(desktopTabs && { openInTab: () => desktopTabs.open() }),
  openWithoutLink: () => fileInput.click(),
});

const app: AppContext = {
  store,
  file,
  renderer,
  schematic,
  t,
  locale: getLocale(),
  dialogs,
  toast,
  commands,
  plugins: undefined as never, // assigned right below: the host needs the context
  exporters: [...builtinExporters()],
  sidebarSections: [] as SidebarSection[],
  version: APP_VERSION,
  get doc(): HarnessDoc {
    return store.doc;
  },
  refreshUi(): void {
    document.documentElement.lang = getLocale();
    app.locale = getLocale();
    updateHint();
    // each view says which one it is, in the same place and the same shape:
    // side by side they are two halves of one interface, not two programs
    boardTag.textContent = t("board.title");
    schematicTag.textContent = t("schematic.title");
    renderTopbar(app, topbarHost);
    refreshPanels();
    desktopMenu?.refresh();
  },
  refreshProps(): void {
    // There is no properties panel any more: edits happen on the sheet. What
    // is left to refresh are the floating panels that happen to be open.
    refreshPanels();
  },
  showReport(issues?: Issue[]): void {
    lastIssues = issues ?? validateDoc(store.doc, t);
    reportHistory = store.historyPosition;
    reportDocument = store.doc;
    openPanel({
      id: PANEL.report,
      title: () => t("validate.title"),
      width: 600,
      dock: "top-right",
      resizable: true,
      preserveScroll: true,
      render: (body) => renderReport(app, body, reportFocus, (lastIssues ??= validateDoc(store.doc, t))),
      onClose: () => clearReportFocus(app, reportFocus),
    });
  },
  focusWire(id: string | null): void {
    store.select(null);
    schematic.focusedWire = id;
    if (id && (!showsBoard() || !showsSchematic())) setViewMode("split");
    syncHighlight();
    schematic.requestSelectionUpdate();
  },
  showPlugins(): void {
    openPanel({
      id: PANEL.plugins,
      title: () => t("plugins.title"),
      width: 340,
      render: (body) => {
        renderPluginsPanel(app, body);
        // sections registered by plugins used to live in the sidebar; they now
        // sit at the end of the panel, which is their natural home
        for (const section of app.sidebarSections) {
          try {
            section(body, store.selection, app);
          } catch (err) {
            console.error("[harness] a plugin panel section threw", err);
          }
        }
      },
    });
  },
  showProps(): void {
    // kept for plugin compatibility: closes whatever covers the sheet
    closeAllPanels();
  },
  showGuide(): void {
    openPanel({
      id: PANEL.guide,
      title: () => t("props.quickGuide"),
      width: 360,
      render: (body) => renderGuide(app, body),
    });
  },
  showPluginGuide(): void {
    openPanel({
      id: PANEL.pluginGuide,
      title: () => t("plugins.docsLink"),
      width: 460,
      render: (body) => renderPluginGuide(app, body),
    });
  },
  openFilePicker(): void {
    void file.open();
  },
  pickCsv(allowTsv = false, ownerDocument = document): Promise<string | null> {
    const ownerWindow = ownerDocument.defaultView ?? window;
    const input = ownerDocument === document ? csvInput : ownerDocument.createElement("input");
    if (input !== csvInput) {
      input.type = "file";
      input.hidden = true;
      ownerDocument.body.append(input);
    }
    input.accept = allowTsv ? ".csv,.tsv,text/csv,text/tab-separated-values" : ".csv,text/csv";
    return new Promise((resolve) => {
      let settled = false;
      const done = (value: string | null): void => {
        if (settled) return;
        settled = true;
        input.value = "";
        input.onchange = null;
        input.oncancel = null;
        ownerWindow.removeEventListener("focus", onWindowFocus);
        ownerWindow.removeEventListener("pagehide", onPageHide);
        if (input !== csvInput) input.remove();
        resolve(value);
      };
      // if the user dismisses the picker without choosing, `change` never
      // fires, and without this way out the promise would hang forever
      const onWindowFocus = (): void => {
        ownerWindow.setTimeout(() => {
          if (!input.files?.length) done(null);
        }, 400);
      };
      const onPageHide = (): void => done(null);
      input.oncancel = () => done(null);
      input.onchange = () => {
        const file = input.files?.[0];
        if (!file) return done(null);
        file
          .text()
          .then((text) => done(text))
          .catch(() => done(null));
      };
      ownerWindow.addEventListener("focus", onWindowFocus);
      ownerWindow.addEventListener("pagehide", onPageHide);
      input.click();
    });
  },
};

app.plugins = createPluginHost({
  getApp: () => app,
  allowExternal: !isDesktop,
  builtins: [],
});

/* ---------------- autosave ---------------- */

let storageWarned = false;
let saveTimer: number | undefined;
let autosaveReady = false;
let lastDigest: string | null = null;
let saveVersion = 0;
let saveChain: Promise<void> = Promise.resolve();
let initialRecoveryText: string | null = null;

const recoveryText = (doc: HarnessDoc): string =>
  hasRevisionRelease(doc) ? serializeDocCompact(doc) : JSON.stringify(doc);

const persistAutosave = (force = false): Promise<boolean> => {
  window.clearTimeout(saveTimer);
  saveTimer = undefined;
  if (desktopBridge?.tabs || !autosaveReady) return Promise.resolve(true);
  let text: string;
  try {
    text = recoveryText(store.doc);
  } catch (err) {
    console.error("[harness] failed to encode autosave", err);
    return Promise.resolve(false);
  }
  const digest = recoveryDigest(text);
  const version = ++saveVersion;
  const write = async (): Promise<boolean> => {
    if (version !== saveVersion && !force) return true;
    if (!force && digest === lastDigest) return true;
    const result = await writeRecovery(DOC_KEY, text);
    if (result === "ok") {
      lastDigest = digest;
      if (!isDesktop) announceDocSaved();
      return true;
    }
    if (storageWarned) return false;
    storageWarned = true;
    toast.error(t(result === "quota" ? "toast.storageFull" : "toast.storageOff"));
    return false;
  };
  const next = saveChain.then(write, write);
  saveChain = next.then(
    () => undefined,
    () => undefined,
  );
  return next.catch((err: unknown) => {
    console.error("[harness] failed to save autosave", err);
    if (!storageWarned) {
      storageWarned = true;
      toast.error(t("toast.storageOff"));
    }
    return false;
  });
};

const scheduleSave = (): void => {
  if (desktopBridge?.tabs || !autosaveReady) return;
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    saveTimer = undefined;
    void persistAutosave();
  }, 250);
};

if (!desktopBridge?.tabs) {
  store.setPersister(() => {
    // the file on disk, when one is linked, is where the work really lives; the
    // browser's own copy below stays as the safety net for a drawing with no file
    file.queueAutosave();
    scheduleSave();
  });
}

/* ---------------- event wiring ---------------- */

/* ---------------- the two views ---------------- */

/**
 * Views waiting to be fitted to what they are showing.
 *
 * Neither can be fitted while it is hidden (a view with no size on screen has
 * no ratio to fit to), so a fit asked for while a view is away waits until it
 * is shown. Both come round again whenever a different drawing is loaded.
 */
let boardToFit = true;
let schematicToFit = true;

const drawViews = (): void => {
  if (showsBoard()) renderer.requestRedraw();
  if (showsSchematic()) schematic.requestRedraw();
};

const invalidateNativePopup = (): void => {
  if (isNativeMenuOpen()) closeMenu();
};
if (desktopBridge?.menus) {
  for (const event of ["doc", "load", "selection", "tool", "settings", "connectorTypeConflict"] as const) {
    store.on(event, invalidateNativePopup);
  }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") invalidateNativePopup();
  });
}

/**
 * The sheet answering the schematic: the branches a wire picked over there
 * runs through, and the connectors at its two ends.
 */
const syncHighlight = (): void => {
  invalidateNativePopup();
  const lit = schematic.boardHighlight();
  renderer.highlight = lit.nodes.size || lit.segments.size ? lit : null;
  renderer.requestOverlayRedraw();
};

/** Fits each view the first moment it is both waiting for it and on screen. */
const fitViewsIfNeeded = (): void => {
  const sized = (element: SVGSVGElement): boolean =>
    !isDesktop || (element.clientWidth > 0 && element.clientHeight > 0);
  if (boardToFit && showsBoard() && sized(svg)) {
    boardToFit = false;
    renderer.fitView();
  }
  if (schematicToFit && showsSchematic() && sized(schematicSvg)) {
    schematicToFit = false;
    schematic.fitView();
  }
};

store.on("connectorTypeConflict", ({ kind, name, part, pin }) => {
  if (kind === "housing") toast.error(t("connectorTypes.housingMismatch", { name, part }));
  else toast.error(t("connectorTypes.pinMismatch", { name, part, pin: pin || "?" }));
});
store.on("equipmentConflict", ({ kind, nominalLengthMm }) => {
  toast.error(
    kind === "length" && nominalLengthMm !== undefined
      ? t("equipment.lengthInvalid", { max: nominalLengthMm })
      : t("equipment.ownershipConflict"),
  );
});
store.on("doc", (event) => {
  const { reason } = event;
  const viewChanged = store.isViewChange(event);
  // A redraw is not a rebuild. Panning, picking or changing tool alters nothing
  // the schematic is made of, and rebuilding it would route every wire in the
  // harness again on a frame that only had to move the view.
  if (viewChanged) {
    if (showsBoard()) renderer.requestViewUpdate();
    return;
  }
  if (reason === "selection") {
    if (showsBoard()) renderer.requestOverlayRedraw();
    schematic.requestSelectionUpdate();
    return;
  }
  if (reason === "tool") {
    if (showsBoard()) renderer.requestOverlayRedraw();
    return;
  }
  if (store.liveActive || reason === "live") {
    // During a drag only the sheet keeps up with the pointer, touching just the
    // groups the gesture moves. The schematic waits for the completed edit, so
    // its model and routing are not rebuilt for every frame, and the panels are
    // refreshed once when the gesture ends.
    if (showsBoard()) renderer.requestLiveRedraw();
    return;
  }
  const schematicChanged = schematicInputs.changed(store.doc);
  if (schematicChanged) schematic.invalidate();
  if (schematic.focusedWire) {
    if (!schematic.model().wires.some(({ id }) => id === schematic.focusedWire)) schematic.focusedWire = null;
    syncHighlight();
  }
  if (isPanelOpen(PANEL.report)) {
    // Row indices describe the checked table, so invalidate the highlight as soon as the drawing changes.
    clearReportFocus(app, reportFocus);
    // A live drag changes the document in place but has not committed a new history step.
    if (reportHistory !== store.historyPosition || reportDocument !== store.doc) {
      reportHistory = store.historyPosition;
      reportDocument = store.doc;
      lastIssues = undefined;
      refreshPanel(PANEL.report);
    }
  }
  if (showsBoard()) renderer.requestRedraw();
  if (schematicChanged && showsSchematic()) schematic.requestRedraw();
});
store.on("load", ({ reason }) => {
  closeMenu();
  closeInlineEditor();
  schematic.invalidate();
  schematic.focusedWire = null;
  schematicInputs.reset();
  renderer.highlight = null;
  clearReportFocus(app, reportFocus);
  reportHistory = store.historyPosition;
  reportDocument = store.doc;
  // a reload is the same drawing, a little different: the view stays where it is
  if (reason !== "reload") {
    boardToFit = true;
    schematicToFit = true;
    requestAnimationFrame(fitViewsIfNeeded);
  }
  lastIssues = undefined;
  refreshPanels();
});
// picking something on the sheet is a different question from the wire in hand:
// two answers lit at once in both views would be two, not one
store.on("selection", ({ selection }) => {
  if (!selection || !schematic.focusedWire) return;
  schematic.focusedWire = null;
  schematic.requestSelectionUpdate();
  syncHighlight();
});

onViewModeChange(() => {
  app.refreshUi();
  // a view that was hidden has no size, so nothing could be drawn or fitted to
  // it while it was away: both happen the moment it comes back
  requestAnimationFrame(() => {
    drawViews();
    fitViewsIfNeeded();
  });
});
const showHint = (): void => {
  updateHint();
  hint.hidden = false;
};
const hideHint = (): void => {
  hint.hidden = true;
};
hint.addEventListener("wa-hide", (event) => {
  // Keep the toast in the DOM so switching tools can show it again.
  event.preventDefault();
  hideHint();
});
for (const drawing of [svg, schematicSvg]) {
  drawing.addEventListener("pointerdown", hideHint, { capture: true });
  drawing.addEventListener("wheel", hideHint, { capture: true, passive: true });
  drawing.addEventListener("gesturestart", hideHint, { passive: true });
}
store.on("tool", showHint);
showHint();

onLocaleChange(() => {
  lastIssues = undefined;
  app.refreshUi();
  // Both drawing views display localized labels.
  drawViews();
});
// the sheet follows the theme: light paper by day, dark sheet by night
onThemeChange(() => {
  setDrawingTheme(resolvedTheme());
  drawViews();
});

/* ---------------- interaction and commands ---------------- */

registerBuiltinCommands(app);
attachKeyboard(app, () => isDesktop && appHost.inert);
if (isDesktop) {
  const panelKeyboards = new Map<Document, () => void>();
  onPopupDocumentsChange(() => {
    const documents = popupDocuments();
    for (const [target, detach] of panelKeyboards) {
      if (documents.includes(target)) continue;
      detach();
      panelKeyboards.delete(target);
    }
    for (const target of documents) {
      const root = target.querySelector<HTMLElement>("#popup.panel--desktop");
      if (!root || !target.defaultView || panelKeyboards.has(target)) continue;
      panelKeyboards.set(
        target,
        attachKeyboard(app, () => appHost.inert || root.inert, target.defaultView),
      );
    }
  });
}
attachInteraction({
  store,
  renderer,
  svg,
  t,
  notify: (message: string) => toast.show(message),
  onEquipmentSlot: (nodeId: string, slotId: string) => void editEquipmentFuse(app, nodeId, slotId),
  onContextMenu: (target: Selection | null, world_: Point, ev: MouseEvent, bendIndex?: number) => {
    const hit = editTargetFrom(ev.target as Element | null);
    const cell = hit?.row !== undefined && hit.col !== undefined ? { row: hit.row, col: hit.col } : undefined;
    openMenu(ev.clientX, ev.clientY, contextMenuItems(app, target, world_, cell, bendIndex));
  },
  onEdit: (ev: MouseEvent) => {
    const world_ = renderer.screenToWorld(ev);
    // The first click selects and redraws the sheet, so by the second one the
    // element under the pointer is a different object and the double click
    // bubbles to the SVG. In that case the selection just made is the one that
    // counts, with the cell worked out from the point.
    const hit =
      editTargetFrom(ev.target as Element | null) ??
      (store.selection ? { selection: store.selection } : null);
    if (hit) editOnSheet(app, { ...hit, world: world_ });
  },
});

attachSchematicInteraction({
  store,
  schematic,
  svg: schematicSvg,
  onFocusChange: syncHighlight,
  onEditWire: (request) => openWireEditor(app, request),
  onDeleteWires: (ids) => deleteWiresFlow(app, ids),
  menuFor: (target) => schematicMenuItems(app, target),
  notify: (message, kind) => (kind === "error" ? toast.error(message) : toast.show(message)),
  askDetails: (conflict) =>
    dialogs.choose<Prefer | "splice">({
      title: t("dialog.wireDetails.title"),
      body: t("dialog.wireDetails.body", { start: conflict.start, target: conflict.target }),
      rows: [
        ["", conflict.start, conflict.target],
        ...conflict.differences.map((d) => [d.label, d.start, d.target]),
      ],
      choices: [
        { label: t("dialog.wireDetails.start", { name: conflict.start }), value: "start" },
        { label: t("dialog.wireDetails.target", { name: conflict.target }), value: "target" },
        { label: t("dialog.wireDetails.splice"), value: "splice" },
      ],
    }),
  onReveal: (selection) => {
    // asking where a connector is on the sheet, from a view the sheet may not
    // even be next to: it is brought out first, then centred once it has a size
    if (!showsBoard()) setViewMode("split");
    requestAnimationFrame(() => {
      const box = renderer.entityBBox(selection);
      if (box) renderer.centerOn(box);
    });
  },
});

fileInput.addEventListener("change", () => {
  const picked = fileInput.files?.[0];
  fileInput.value = "";
  if (!picked) return;
  readDrawingFile(picked)
    .then((result) => {
      // this route cannot give back a file to write to: nothing stays linked
      file.detach();
      // keep the archive history so a later .hdraw download still contains it
      file.setArchiveState(result.archive ?? null);
      // normalizeDoc takes any structure, so an incomplete document can no
      // longer leave the application in an unrecoverable state
      // the fit is the business of the load listener, which knows which of the
      // two views is on screen and can fit one that is not yet
      store.load(result.doc, { reason: "open" });
      toast.show(t("toast.opened"));
    })
    .catch((err: unknown) => {
      console.error(err);
      void dialogs.alert({
        title: t("topbar.open"),
        body: t("dialog.invalidFile", { error: describeFileError(err, t) }),
      });
    });
});

// the view fits the container again whenever the window is resized
window.addEventListener("resize", () => {
  drawViews();
  if (isDesktop) requestAnimationFrame(fitViewsIfNeeded);
});
window.addEventListener("blur", closeMenuOnBlur);

/* ---------------- multiple tabs ---------------- */

window.addEventListener("storage", syncLocaleFromStorage);
if (!isDesktop) watchOtherTabs(() => toast.show(t("toast.otherTab")));

/* ---------------- startup ---------------- */

async function initialDoc(): Promise<unknown> {
  // a drawing left open under a key another build used is carried over rather
  // than silently abandoned
  if (!isDesktop) await adoptRecoveryFrom(["harness.doc.v2", "harnessDoc"]);
  const saved = await readRecovery(DOC_KEY);
  initialRecoveryText = saved;
  if (saved) {
    try {
      const parsed: unknown = JSON.parse(saved);
      return hasRevisionRelease(parsed) ? parsed : normalizeDoc(parsed, true);
    } catch {
      // unreadable autosave: start from the sample rather than stall
    }
  }
  return sampleDoc(t);
}

function finishStartup(): void {
  if (desktopBridge?.menus) {
    desktopMenu = installDesktopMenu(app, () => appHost.inert);
    window.addEventListener(
      "pagehide",
      () => {
        closeMenu();
        desktopMenu?.dispose();
      },
      { once: true },
    );
  }
  app.refreshUi();
  requestAnimationFrame(fitViewsIfNeeded);
  void app.plugins.loadAll().then(() => app.refreshUi());

  // handy for console diagnostics and for in-browser integration tests
  if (import.meta.env.DEV) {
    Object.defineProperty(window, "harness", {
      value: { app, store, renderer, t, locales, isInlineEditing, setNavigationDebug },
      writable: false,
    });
  }
}

// Keep a catalogue choice or active pointer gesture on the library revision it began with.
const gesturePointers = new Set<number>();
for (const drawing of [svg, schematicSvg]) {
  drawing.addEventListener("pointerdown", (event) => gesturePointers.add(event.pointerId), { capture: true });
}
for (const eventName of ["pointerup", "pointercancel"] as const) {
  document.addEventListener(eventName, (event) => gesturePointers.delete(event.pointerId), { capture: true });
}
window.addEventListener("blur", () => gesturePointers.clear());

let libraryWarnings = new Set<string>();
let libraryUnavailable = false;
let libraryStarted = false;
const libraryBridgeFailure = (error: unknown): void => {
  console.error("[harness] failed to load component libraries", error);
  toast.error(t("library.bridgeFailure"));
};
const libraryUpdates =
  desktopBridge?.libraries &&
  createLibraryUpdates(
    desktopBridge.libraries,
    ({ components, warnings }) => {
      setLibraryComponents(components);
      for (const detail of warnings) {
        if (!libraryWarnings.has(detail)) toast.error(t("library.loadWarning", { detail }));
      }
      libraryWarnings = new Set(warnings);
      if (!components.length && !libraryUnavailable) toast.show(t("library.unavailable"));
      libraryUnavailable = !components.length;
      if (!libraryStarted) return;
      lastIssues = undefined;
      schematic.invalidate();
      syncHighlight();
      app.refreshUi();
      // Inactive tabs redraw when they next become visible; the model is already current.
      drawViews();
    },
    () => appHost.inert || isMenuOpen() || isDialogOpen() || isInlineEditing() || gesturePointers.size > 0,
    libraryBridgeFailure,
  );
window.addEventListener("pagehide", () => libraryUpdates?.dispose(), { once: true });

async function startup(): Promise<void> {
  if (libraryUpdates) {
    appHost.inert = true;
    try {
      await libraryUpdates.initialize();
    } finally {
      appHost.inert = false;
    }
  } else if (isDesktop) {
    libraryBridgeFailure(new Error("Missing component library bridge"));
  }
  if (desktopBridge?.files && desktopBridge.tabs) {
    window.addEventListener("storage", (event) => {
      if (syncThemeFromStorage(event)) app.refreshUi();
    });
    await startDesktopSession({
      app,
      file,
      files: desktopBridge.files,
      tabs: desktopBridge.tabs,
      tabId: desktopBridge.tabId,
      onActivate: () => {
        closeMenu();
        libraryUpdates?.flush();
        syncLocaleFromStorage();
        if (syncThemeFromStorage()) app.refreshUi();
        desktopMenu?.refresh();
        requestAnimationFrame(() => {
          drawViews();
          fitViewsIfNeeded();
        });
      },
      beforeClose: () => {
        closeMenu();
        closeColorPicker();
        closeCommandPalette();
        if (isInlineEditing() && document.activeElement instanceof HTMLElement) document.activeElement.blur();
      },
      setInputBlocked: createDesktopInputLock(appHost),
    });
  } else {
    try {
      store.load(await initialDoc(), { reason: "init" });
    } catch (error) {
      toast.error(describeFileError(error, t));
    }
    autosaveReady = true;
    lastDigest = initialRecoveryText === null ? null : recoveryDigest(initialRecoveryText);
    scheduleSave();
  }
  finishStartup();
  libraryStarted = true;
  libraryUpdates?.enable();
}
void startup();
