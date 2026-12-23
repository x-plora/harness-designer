import { app, BaseWindow, dialog, ipcMain, Menu, protocol, screen, session, WebContentsView } from "electron";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createFileService, FILE_CHANNEL_PREFIX, FILE_OPERATIONS, sameFileSource } from "./files.mjs";
import { readLibraryFile } from "../shared/component-library.mjs";
import { createLibraryService, libraryLocations } from "./library-service.mjs";
import { createMenuService } from "./menus.mjs";
import { createPrintService } from "./print.mjs";
import { protectContents } from "./protection.mjs";
import { createProductionService } from "./production.mjs";
import { createPopupService } from "./popup-windows.mjs";
import { createRecoveryService } from "./recovery.mjs";
import { assertWritableRevisionPathSync } from "./revision-path.mjs";
import { buildTrustedReleaseReports } from "../dist-native/production-native.mjs";
import { APP_SCHEME, APP_URL, serveBundle } from "./protocol.mjs";
import { createTabsManifestStore, validTabId } from "./tabs-state.mjs";
import { validRevisionId } from "../shared/revision-checksum.mjs";

protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

const smokeMode = process.argv.includes("--harness-smoke");
const smokeUserData = process.argv
  .find((argument) => argument.startsWith("--harness-smoke-user-data="))
  ?.slice("--harness-smoke-user-data=".length);
if (smokeMode && smokeUserData) {
  app.setPath("userData", smokeUserData);
  app.setPath("sessionData", smokeUserData);
}
let smokeCompleted = false;
let smokeInFlight = false;
let smokeTimer;

const TAB_HEIGHT = 40;
const shellUrl = `${APP_URL}tabs.html`;
const nativeMessages = {
  en: {
    drawing: "Harness drawing",
    jsonDrawing: "JSON drawing",
    file: "File",
    quit: "Quit",
    openFailed: "The selected drawing could not be opened.",
    openTooLarge: "The file is too large to open.",
    startupFailed: "The desktop editor could not open its bundled application.",
    invalidFileOperation: "Invalid file operation.",
    printFailed: "The print operation failed.",
    revisionWriteProtected: "This file belongs to an approved revision and is protected from writing.",
    libraryConflictTitle: "Component library conflict",
    libraryConflictMessage: "Replace the conflicting components?",
    libraryConflictDetail: "Existing assignments in drawings retain their saved definitions and artwork.",
    libraryConflictReplace: "Replace components",
    libraryConflictKeep: "Keep current components",
    libraryReleaseConflictMessage: "Replace the current library with this file?",
    libraryReleaseConflictReplace: "Replace library",
    libraryReleaseConflictKeep: "Keep current library",
    labels: {
      aria: "Document tabs",
      new: "New document",
      close: "Close {name}",
      dirty: "Unsaved changes",
      stale: "File changed on disk",
      protectedSource: "Protected original file",
    },
  },
  it: {
    drawing: "Disegno cablaggio",
    jsonDrawing: "Disegno JSON",
    file: "File",
    quit: "Esci",
    openFailed: "Impossibile aprire il disegno selezionato.",
    openTooLarge: "Il file è troppo grande per essere aperto.",
    startupFailed: "L'editor desktop non è riuscito ad aprire l'applicazione integrata.",
    invalidFileOperation: "Operazione sul file non valida.",
    printFailed: "Operazione di stampa non riuscita.",
    revisionWriteProtected: "Questo file appartiene a una revisione approvata ed è protetto da scrittura.",
    libraryConflictTitle: "Conflitto tra librerie di componenti",
    libraryConflictMessage: "Sostituire i componenti in conflitto?",
    libraryConflictDetail:
      "I componenti già assegnati nei disegni conservano le definizioni e le immagini salvate.",
    libraryConflictReplace: "Sostituisci componenti",
    libraryConflictKeep: "Mantieni componenti attuali",
    libraryReleaseConflictMessage: "Sostituire la libreria attuale con questo file?",
    libraryReleaseConflictReplace: "Sostituisci libreria",
    libraryReleaseConflictKeep: "Mantieni libreria attuale",
    labels: {
      aria: "Schede dei documenti",
      new: "Nuovo documento",
      close: "Chiudi {name}",
      dirty: "Modifiche da salvare",
      stale: "File modificato su disco",
      protectedSource: "File originale protetto",
    },
  },
  ru: {
    drawing: "Чертёж жгута",
    jsonDrawing: "Чертёж JSON",
    file: "Файл",
    quit: "Выход",
    openFailed: "Не удалось открыть выбранный чертёж.",
    openTooLarge: "Файл слишком большой для открытия.",
    startupFailed: "Не удалось запустить встроенное приложение.",
    invalidFileOperation: "Недопустимая операция с файлом.",
    printFailed: "Не удалось выполнить печать.",
    revisionWriteProtected: "Этот файл относится к утверждённой ревизии и защищён от записи.",
    libraryConflictTitle: "Конфликт библиотек компонентов",
    libraryConflictMessage: "Заменить конфликтующие компоненты?",
    libraryConflictDetail: "Ранее назначенные компоненты сохранят описания и графику из чертежей.",
    libraryConflictReplace: "Заменить компоненты",
    libraryConflictKeep: "Оставить текущие компоненты",
    libraryReleaseConflictMessage: "Заменить текущую библиотеку этим файлом?",
    libraryReleaseConflictReplace: "Заменить библиотеку",
    libraryReleaseConflictKeep: "Оставить текущую библиотеку",
    labels: {
      aria: "Вкладки документов",
      new: "Новый документ",
      close: "Закрыть {name}",
      dirty: "Несохранённые изменения",
      stale: "Файл изменился на диске",
      protectedSource: "Защищённый исходный файл",
    },
  },
};
const labelKeys = Object.keys(nativeMessages.en.labels);
let preferredSystemLanguages = [];
let desktop;
let editorSession;
let manifestStore;
let printService;
let libraryService;
let productionService;
let recoveryService;
let selectionQueue = Promise.resolve();
const fileOwners = new Map();

function nativeLanguage(tag) {
  try {
    const language = Intl.getCanonicalLocales(tag)[0]?.split("-")[0];
    return Object.hasOwn(nativeMessages, language) ? language : undefined;
  } catch {
    return undefined;
  }
}

function nativeLocale(context = desktop) {
  const selected = context?.tabs.get(context.activeId)?.state.locale;
  if (selected) return nativeLanguage(selected) ?? "en";
  return preferredSystemLanguages.map(nativeLanguage).find(Boolean) ?? "en";
}

function nativeText() {
  return nativeMessages[nativeLocale()];
}

function openDrawingFilters() {
  return [{ name: nativeText().drawing, extensions: ["hdraw", "json"] }];
}

function saveDrawingFilters() {
  return [
    { name: nativeText().drawing, extensions: ["hdraw"] },
    { name: nativeText().jsonDrawing, extensions: ["json"] },
  ];
}

function isActiveTab(tab) {
  return (
    !!tab &&
    tab.context === desktop &&
    tab.context.activeId === tab.id &&
    !tab.context.closing &&
    !tab.crashed &&
    !tab.view.webContents.isDestroyed() &&
    !tab.context.window.isDestroyed()
  );
}

const menuService = createMenuService(
  Menu,
  (tab) => isActiveTab(tab) && !popupService.blocked(tab.context),
  process.platform,
  (tab) => {
    const context = tab?.context ?? desktop;
    if (context && !context.window.isDestroyed()) resize(context);
  },
  () => ({ file: nativeText().file, quit: nativeText().quit }),
);
const popupService = createPopupService({
  screen: { getDisplayMatching: (bounds) => screen.getDisplayMatching(bounds) },
  preload: fileURLToPath(new URL("./popup-preload.cjs", import.meta.url)),
  showMessageBox: (...args) => dialog.showMessageBox(...args),
  cancelMenu: (tab) => menuService.cancel(tab),
  onUnblocked: (context) => {
    if (context.closing) return;
    const deferred = context.deferredActivation;
    context.deferredActivation = undefined;
    if (deferred && context.tabs.has(deferred.id)) {
      activate(context, deferred.id, deferred.focusEditor);
      persistLater(context);
    } else {
      menuService.install(context.tabs.get(context.activeId));
    }
  },
});

function canUseEditor(tab) {
  return isActiveTab(tab) && !popupService.blocked(tab.context);
}

function desktopNativeDialog(window, run) {
  const context = desktop;
  if (!context || context.window.isDestroyed()) throw new Error("Editor window is closed");
  return popupService.withNativeWindow(context, window, run);
}

function select(job) {
  const task = selectionQueue.then(job);
  selectionQueue = task.catch(() => undefined);
  return task;
}

function confirmLibraryConflict({ kind, incumbent, candidate, componentIds, related }) {
  return select(async () => {
    const text = nativeText();
    const wholeLibrary = kind === "library";
    const caption = ({ id, version, name, fileName }) => `${name} (${id}, v${version}) — ${fileName}`;
    const options = {
      type: "warning",
      title: text.libraryConflictTitle,
      message: wholeLibrary ? text.libraryReleaseConflictMessage : text.libraryConflictMessage,
      detail: [
        `${caption(incumbent)} → ${caption(candidate)}`,
        ...related.map(caption),
        componentIds.join(", "),
        text.libraryConflictDetail,
      ].join("\n\n"),
      buttons: wholeLibrary
        ? [text.libraryReleaseConflictKeep, text.libraryReleaseConflictReplace]
        : [text.libraryConflictKeep, text.libraryConflictReplace],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    };
    const tab = desktop?.tabs.get(desktop.activeId);
    const window = desktop?.window;
    menuService.cancel();
    const result = await (tab
      ? popupService.withNativeDialog(tab, (parent) => dialog.showMessageBox(parent, options))
      : window && !window.isDestroyed()
        ? dialog.showMessageBox(window, options)
        : dialog.showMessageBox(options));
    return result.response === 1;
  });
}

function publishLibraries(snapshot) {
  for (const tab of fileOwners.values()) {
    const contents = tab.view.webContents;
    if (!tab.crashed && !contents.isDestroyed() && editorUrl(contents.getURL())) {
      contents.send("harness:libraries:changed", snapshot);
    }
  }
}

function ownerDialog(owner, run) {
  const tab = fileOwners.get(owner);
  if (!tab) throw new Error("Editor window is closed");
  return popupService.withNativeDialog(tab, run);
}

async function pickOpenPath(win) {
  const result = await dialog.showOpenDialog(win, {
    properties: ["openFile"],
    filters: openDrawingFilters(),
  });
  return result.canceled ? null : (result.filePaths[0] ?? null);
}

const fileService = createFileService({
  pickOpen(owner) {
    return ownerDialog(owner, pickOpenPath);
  },
  async pickSave(owner, name) {
    const result = await ownerDialog(owner, (win) =>
      dialog.showSaveDialog(win, {
        defaultPath: name,
        filters: saveDrawingFilters(),
        properties: ["showOverwriteConfirmation"],
      }),
    );
    return result.canceled ? null : result.filePath || null;
  },
  async pickFolder(owner) {
    const result = await ownerDialog(owner, (win) =>
      dialog.showOpenDialog(win, { properties: ["openDirectory"] }),
    );
    return result.canceled ? null : (result.filePaths[0] ?? null);
  },
  async approveSave(owner, source) {
    const tab = fileOwners.get(owner);
    if (!tab) return false;
    const existing = await findSource(tab.context, source, tab.id);
    if (!existing) return true;
    activate(tab.context, existing.id, true);
    persistLater(tab.context);
    return false;
  },
});

function senderFrame(event, contents) {
  if (!contents || contents.isDestroyed() || event.sender !== contents) return null;
  try {
    const frame = event.senderFrame;
    return frame && frame === contents.mainFrame ? frame : null;
  } catch {
    return null;
  }
}

function editorUrl(value) {
  try {
    const url = new URL(value);
    return (
      url.protocol === `${APP_SCHEME}:` &&
      url.host === "app" &&
      !url.username &&
      !url.password &&
      (url.pathname === "/" || url.pathname === "/index.html")
    );
  } catch {
    return false;
  }
}

function trustedTab(event) {
  const tab = fileOwners.get(event.sender.id);
  const frame = senderFrame(event, tab?.view.webContents);
  return frame && editorUrl(frame.url) ? tab : null;
}

function trustedShell(event) {
  const frame = senderFrame(event, desktop?.shell.webContents);
  return frame?.url === shellUrl ? desktop : null;
}

/** Ordinary drawing exports use Chromium downloads; protect release files here too. */
function saveEditorDownload(event, item, contents, frame) {
  const tab = fileOwners.get(contents?.id);
  if (
    !isActiveTab(tab) ||
    !editorUrl(contents.getURL()) ||
    (frame && (frame !== contents.mainFrame || !editorUrl(frame.url)))
  ) {
    event.preventDefault();
    return;
  }
  if (popupService.hasNativeDialog(tab.context)) {
    event.preventDefault();
    return;
  }
  let target;
  try {
    target = popupService.withNativeWindow(tab.context, popupService.parent(tab), (win) =>
      dialog.showSaveDialogSync(win, {
        defaultPath: path.join(app.getPath("downloads"), path.basename(item.getFilename())),
        properties: ["showOverwriteConfirmation"],
      }),
    );
  } catch (error) {
    event.preventDefault();
    console.error("[harness desktop] export destination could not be selected", error);
    return;
  }
  if (!target) {
    event.preventDefault();
    return;
  }
  try {
    assertWritableRevisionPathSync(target, { rejectHardLinks: true });
    item.setSavePath(target);
  } catch (error) {
    event.preventDefault();
    dialog.showErrorBox(nativeText().revisionWriteProtected, error.message);
  }
}

function createView(preload, additionalArguments = []) {
  return new WebContentsView({
    webPreferences: {
      session: editorSession,
      preload: fileURLToPath(new URL(preload, import.meta.url)),
      additionalArguments,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      webSecurity: true,
      webviewTag: false,
      backgroundThrottling: false,
    },
  });
}

function initialState(name, source) {
  const locale = nativeLocale();
  return {
    title: name || "Harness Designer",
    attached: !!source,
    dirty: false,
    stale: false,
    requiresNewCopy: source?.protected === true,
    locale,
    theme: "dark",
    labels: nativeMessages[locale].labels,
  };
}

function cleanState(value) {
  const flags = ["attached", "dirty", "stale", "requiresNewCopy"];
  if (
    !value ||
    typeof value.title !== "string" ||
    typeof value.locale !== "string" ||
    (value.theme !== "light" && value.theme !== "dark") ||
    !flags.every((key) => typeof value[key] === "boolean") ||
    (value.revision !== undefined && !validRevisionId(value.revision)) ||
    !value.labels ||
    !labelKeys.every((key) => typeof value.labels[key] === "string")
  )
    return null;
  return {
    title: value.title,
    locale: value.locale,
    theme: value.theme,
    ...Object.fromEntries(flags.map((key) => [key, value[key]])),
    ...(value.revision !== undefined ? { revision: value.revision } : {}),
    labels: Object.fromEntries(labelKeys.map((key) => [key, value.labels[key]])),
  };
}

function shellState(context) {
  const active = context.tabs.get(context.activeId)?.state ?? initialState();
  return {
    activeId: context.activeId,
    tabs: [...context.tabs.values()].map(({ id, state }) => ({
      id,
      title: state.title,
      attached: state.attached,
      dirty: state.dirty,
      stale: state.stale,
      requiresNewCopy: state.requiresNewCopy,
      ...(state.revision !== undefined ? { revision: state.revision } : {}),
    })),
    locale: active.locale,
    theme: active.theme,
    labels: active.labels,
  };
}

function pushState(context) {
  const contents = context.shell.webContents;
  if (!contents.isDestroyed()) contents.send("harness:tabs-shell:state", shellState(context));
}

function resize(context) {
  const { width, height } = context.window.getContentBounds();
  context.shell.setBounds({ x: 0, y: 0, width, height: TAB_HEIGHT });
  for (const tab of context.tabs.values()) {
    tab.view.setBounds({ x: 0, y: TAB_HEIGHT, width, height: Math.max(0, height - TAB_HEIGHT) });
  }
}

function activate(context, id, focusEditor = false) {
  const selected = context.tabs.get(id);
  if (!selected) return;
  if (context.activeId !== id && popupService.blocked(context)) {
    // Internal workflows (e.g. Save As targeting an already opened document)
    // can request another tab while a child dialog still owns the input.
    context.deferredActivation = { id, focusEditor };
    return;
  }
  if (context.activeId !== id) menuService.cancel();
  context.activeId = id;
  for (const tab of context.tabs.values()) tab.view.setVisible(tab === selected);
  popupService.activate(context);
  const contents = selected.view.webContents;
  if (!contents.isDestroyed()) {
    contents.send("harness:tabs:activate");
    if (focusEditor) contents.focus();
  }
  menuService.install(selected);
  resize(context);
  pushState(context);
}

async function findSource(context, source, excludeId) {
  for (const tab of context.tabs.values()) {
    if (tab.id === excludeId) continue;
    const known = await fileService.knownSources(tab.owner);
    if (known.some((candidate) => sameFileSource(candidate, source))) return tab;
    if (tab.pendingSource && sameFileSource(tab.pendingSource, source)) return tab;
  }
  return undefined;
}

function sourceOf(tab) {
  return fileService.boundState(tab.owner) ?? tab.pendingSource ?? tab.unavailableSource;
}

function manifest(context, excludeId, activeId = context.activeId) {
  return {
    version: 1,
    activeId,
    tabs: [...context.tabs.values()]
      .filter(({ id }) => id !== excludeId)
      .map((tab) => {
        const source = sourceOf(tab);
        return {
          id: tab.id,
          kind: tab.kind,
          ...(tab.revision !== undefined ? { revision: tab.revision } : {}),
          ...(source ? { source } : {}),
        };
      }),
  };
}

function persist(context) {
  if (!context.ready || context.closing || context.window.isDestroyed()) return Promise.resolve();
  return manifestStore.save(manifest(context));
}

function persistLater(context) {
  void persist(context).catch((error) => console.error("[harness desktop] tabs could not be saved", error));
}

function queue(context, job) {
  const task = context.queue.then(async () => {
    if (!context.window.isDestroyed()) await job();
  });
  context.queue = task.catch(() => undefined);
  return task.catch((error) => console.error("[harness desktop] tab operation failed", error));
}

async function addTab(context, descriptor, prepared, restoring = false) {
  if (!validTabId(descriptor.id) || context.tabs.has(descriptor.id)) throw new Error("Invalid tab identity");
  const id = descriptor.id;
  const revision = prepared?.kind === "revision" ? prepared.revision : descriptor.revision;
  if (revision !== undefined && !validRevisionId(revision)) throw new Error("Invalid tab revision");
  const view = createView("./preload.cjs", [
    `--harness-tab-id=${id}`,
    `--harness-system-languages=${encodeURIComponent(JSON.stringify(preferredSystemLanguages))}`,
  ]);
  const contents = view.webContents;
  const owner = contents.id;
  const tab = {
    id,
    kind: descriptor.kind,
    ...(revision !== undefined ? { revision } : {}),
    context,
    view,
    owner,
    state: initialState(),
    startup: {
      kind: restoring ? "restore" : descriptor.kind,
      ...(revision !== undefined ? { revision } : {}),
    },
  };
  fileOwners.set(owner, tab);
  fileService.registerOwner(owner);
  try {
    if (prepared?.kind === "revision") {
      const opened = await fileService.grantRevision(owner, prepared);
      tab.pendingSource = opened.source;
      tab.pendingToken = opened.token.token;
      tab.startup.source = opened.token;
      tab.startup.sourceState = { revision: opened.source.revision, protected: opened.source.protected };
      tab.startup.sourceName = opened.token.name;
    } else if (prepared) {
      const opened = fileService.grantOpen(owner, prepared);
      tab.pendingSource = opened.source;
      tab.pendingToken = opened.token.token;
      tab.startup.source = opened.token;
      tab.startup.sourceState = { revision: opened.source.revision, protected: opened.source.protected };
      tab.startup.sourceName = opened.token.name;
    } else if (descriptor.source) {
      tab.startup.source = await fileService.restore(owner, descriptor.source);
      tab.startup.sourceState = {
        revision: descriptor.source.revision,
        protected: fileService.boundState(owner).protected,
      };
      tab.startup.sourceName = tab.startup.source.name;
    }
    tab.state = initialState(tab.startup.sourceName, sourceOf(tab));
    tab.ready = new Promise((resolve) => {
      tab.resolveReady = resolve;
    });
    context.tabs.set(id, tab);
    view.setVisible(false);
    protectContents(contents);
    popupService.attach(tab);
    contents.once("destroyed", () => {
      popupService.clear(tab, true);
      menuService.cancel(tab);
      tab.unavailableSource = sourceOf(tab);
      if (context.tabs.has(id)) tab.crashed = true;
      fileOwners.delete(owner);
      fileService.revokeOwner(owner);
      productionService?.revokeOwner(owner);
      tab.resolveReady(false);
      answerClose(tab, false);
      tab.closeRequest = undefined;
    });
    contents.on("render-process-gone", () => {
      tab.crashed = true;
      popupService.clear(tab);
      menuService.cancel(tab);
      if (context.activeId === id) menuService.install(undefined);
      tab.resolveReady(false);
      answerClose(tab, false);
    });
    contents.on("did-start-navigation", (event) => {
      if (!event.isMainFrame || event.isSameDocument) return;
      popupService.clear(tab);
      menuService.cancel(tab);
      tab.menuSnapshot = undefined;
      if (context.activeId === id) menuService.install(tab);
      if (tab.closeRequest) {
        tab.closeRequest.interrupted = true;
        answerClose(tab, false);
      }
      tab.resolveReady(false);
      tab.ready = new Promise((resolve) => {
        tab.resolveReady = resolve;
      });
    });
    context.window.contentView.addChildView(view);
    resize(context);
    await contents.loadURL(APP_URL);
    return tab;
  } catch (error) {
    context.tabs.delete(id);
    fileOwners.delete(owner);
    fileService.revokeOwner(owner);
    productionService?.revokeOwner(owner);
    if (!context.window.isDestroyed()) context.window.contentView.removeChildView(view);
    if (!contents.isDestroyed()) contents.close({ waitForBeforeUnload: false });
    throw error;
  }
}

async function newTab(context, kind) {
  if (context.closing || popupService.blocked(context)) return;
  const tab = await addTab(context, { id: randomUUID(), kind });
  activate(context, tab.id, true);
  await persist(context);
}

async function openTab(context) {
  if (context.closing || popupService.blocked(context)) return;
  await select(async () => {
    try {
      if (popupService.blocked(context)) return;
      const selected = await popupService.withNativeWindow(context, context.window, pickOpenPath);
      if (selected === null || context.closing || context.window.isDestroyed()) return;
      await openDrawingPath(context, selected);
    } catch (error) {
      console.error("[harness desktop] file could not be opened", error);
      if (!context.window.isDestroyed()) {
        const options = {
          type: "error",
          title: "Harness Designer",
          message: error?.code === "too-large" ? nativeText().openTooLarge : nativeText().openFailed,
          buttons: ["OK"],
        };
        const tab = context.tabs.get(context.activeId);
        const parent = tab ? popupService.parent(tab) : context.window;
        await popupService.withNativeWindow(context, parent, (win) => dialog.showMessageBox(win, options));
      }
    }
  });
}

/** A selected drawing or a trusted, scoped revision capability uses the same tab workflow. */
async function openDrawingPath(context, selected) {
  if (context.closing || context.window.isDestroyed()) throw new Error(nativeText().openFailed);
  const prepared = await fileService.prepareOpen(selected);
  const existing = await findSource(context, await fileService.describeEntry(prepared));
  if (existing) activate(context, existing.id, true);
  else {
    const tab = await addTab(context, { id: randomUUID(), kind: "open" }, prepared);
    activate(context, tab.id, true);
  }
  await persist(context);
}

/** Open a checked revision of a linked archive in its own read-only tab. */
async function openRevisionTab(context, opened) {
  if (context.closing || context.window.isDestroyed()) throw new Error(nativeText().openFailed);
  const prepared = {
    kind: "revision",
    path: opened.path,
    revision: opened.revision,
    digest: opened.digest,
  };
  const tab = await addTab(context, { id: randomUUID(), kind: "open", revision: opened.revision }, prepared);
  activate(context, tab.id, true);
  await persist(context);
}

function waitAtMost(promise, milliseconds) {
  let timer;
  return Promise.race([
    promise,
    new Promise((resolve) => {
      timer = setTimeout(() => resolve(false), milliseconds);
    }),
  ]).finally(() => clearTimeout(timer));
}

function answerClose(tab, ready) {
  const request = tab.closeRequest;
  if (!request || request.answered) return;
  request.answered = true;
  request.resolve(ready);
}

function abortClose(tab) {
  const request = tab.closeRequest;
  if (!request) return;
  answerClose(tab, false);
  tab.closeRequest = undefined;
  if (!tab.view.webContents.isDestroyed() && !tab.crashed) {
    tab.view.webContents.send("harness:tabs:close-aborted", request.requestId);
  }
}

async function prepareClose(tab, reason) {
  if (tab.crashed) return reason === "window";
  if (!(await waitAtMost(tab.ready, 15000)) || tab.view.webContents.isDestroyed()) {
    return reason === "window" && tab.crashed === true;
  }
  const requestId = randomUUID();
  const answer = new Promise((resolve) => {
    tab.closeRequest = { requestId, resolve, answered: false };
  });
  tab.view.webContents.send("harness:tabs:prepare-close", { requestId, reason });
  // Closing a tab may involve a user confirmation; do not time out that dialog.
  const ready = await (reason === "window" ? waitAtMost(answer, 60000) : answer);
  if (tab.closeRequest?.requestId === requestId) answerClose(tab, false);
  return ready === true || (reason === "window" && tab.crashed === true);
}

function destroyTab(context, tab) {
  popupService.clear(tab, true);
  menuService.cancel(tab);
  tab.closeRequest = undefined;
  context.tabs.delete(tab.id);
  if (!context.window.isDestroyed()) context.window.contentView.removeChildView(tab.view);
  if (!tab.view.webContents.isDestroyed()) tab.view.webContents.close({ waitForBeforeUnload: false });
}

async function forgetRecovery(tab) {
  if (!validTabId(tab.id)) return;
  if (recoveryService) {
    try {
      await recoveryService.remove(tab.id);
    } catch (error) {
      console.warn("[harness desktop] closed tab recovery cleanup failed", error);
    }
  }
  if (tab.view.webContents.isDestroyed()) return;
  try {
    await tab.view.webContents.executeJavaScript(
      `localStorage.removeItem(${JSON.stringify("harness.doc.desktop." + tab.id)})`,
    );
  } catch (error) {
    console.warn("[harness desktop] closed tab recovery cleanup failed", error);
  }
}

async function closeTab(context, id) {
  if (context.closing || popupService.blocked(context)) return;
  const tab = context.tabs.get(id);
  if (!tab) return;
  context.closing = true;
  menuService.cancel();
  menuService.install(undefined);
  let replacement;
  let committed = false;
  try {
    activate(context, tab.id, true);
    if (!(await prepareClose(tab, "tab"))) return;
    const ordered = [...context.tabs.keys()];
    const index = ordered.indexOf(id);
    if (ordered.length === 1) replacement = await addTab(context, { id: randomUUID(), kind: "new" });
    const next = replacement?.id ?? ordered[index + 1] ?? ordered[index - 1];
    await fileService.drain();
    if (tab.closeRequest?.interrupted) return;
    editorSession.flushStorageData();
    // Persist removal before deleting the local recovery or destroying the view.
    await manifestStore.save(manifest(context, id, next));
    committed = true;
    replacement = undefined;
    await forgetRecovery(tab);
    editorSession.flushStorageData();
    destroyTab(context, tab);
    activate(context, next, false);
    context.shell.webContents.focus();
  } finally {
    if (!committed) abortClose(tab);
    if (replacement && context.tabs.has(replacement.id)) destroyTab(context, replacement);
    context.closing = false;
    menuService.install(context.tabs.get(context.activeId));
    persistLater(context);
  }
}

async function closeWindow(context) {
  if (context.closing || context.allowClose || popupService.hasNativeDialog(context)) return;
  context.closing = true;
  menuService.cancel();
  menuService.install(undefined);
  try {
    const ready = await Promise.all([...context.tabs.values()].map((tab) => prepareClose(tab, "window")));
    if (ready.some((answer) => !answer)) {
      context.quitRequested = false;
      return;
    }
    await fileService.drain();
    if ([...context.tabs.values()].some((tab) => tab.closeRequest?.interrupted && !tab.crashed)) return;
    editorSession.flushStorageData();
    await manifestStore.save(manifest(context));
    // The recovery is committed and every renderer is input-locked. Remove
    // child windows before closing the root, so a child's close interception
    // cannot delay the already accepted application shutdown.
    for (const tab of context.tabs.values()) popupService.clear(tab);
    context.allowClose = true;
    context.window.close();
  } finally {
    context.closing = false;
    if (!context.allowClose) {
      for (const tab of context.tabs.values()) abortClose(tab);
      context.quitRequested = false;
      menuService.install(context.tabs.get(context.activeId));
      persistLater(context);
    }
  }
}

function scheduleWindowClose(context) {
  if (context.closeScheduled) return;
  context.closeScheduled = true;
  void queue(context, async () => {
    try {
      await closeWindow(context);
    } finally {
      context.closeScheduled = false;
    }
  });
}

for (const operation of FILE_OPERATIONS) {
  ipcMain.handle(FILE_CHANNEL_PREFIX + operation, async (event, ...args) => {
    const tab = trustedTab(event);
    const picker = ["pickOpen", "pickSave", "pickFolder"].includes(operation);
    const invalid = { ok: false, code: "invalid", message: nativeText().invalidFileOperation };
    if (!tab) return invalid;
    const mayPick = () =>
      !tab.closeRequest?.answered && (tab.context.activeId === tab.id || !!tab.closeRequest);
    if (picker && !mayPick()) return invalid;
    const invoke = () => (picker && !mayPick() ? invalid : fileService.invoke(tab.owner, operation, ...args));
    const result = await (picker ? select(invoke) : invoke());
    if (result.ok) {
      if (operation === "bind" || (operation === "release" && args[0] === tab.pendingToken)) {
        tab.pendingToken = undefined;
        tab.pendingSource = undefined;
      }
      if (["bind", "write", "protect", "release"].includes(operation)) {
        try {
          await persist(tab.context);
        } catch (error) {
          console.error("[harness desktop] file binding could not be saved", error);
        }
      }
    }
    return result;
  });
}

ipcMain.handle("harness:tabs:startup", (event) => {
  const tab = trustedTab(event);
  if (!tab) throw new Error("Invalid editor");
  if (!tab.started) {
    tab.started = true;
    return tab.startup;
  }
  const token = fileService.boundToken(tab.owner);
  const source = fileService.boundState(tab.owner);
  if (token && source)
    return {
      kind: "restore",
      source: token,
      sourceState: { revision: source.revision, protected: source.protected },
      sourceName: token.name,
      ...(tab.revision !== undefined ? { revision: tab.revision } : {}),
    };
  return tab.pendingToken ? tab.startup : { kind: "restore" };
});

ipcMain.handle("harness:libraries:snapshot", (event) => {
  if (!trustedTab(event) || !libraryService) throw new Error("Invalid editor");
  return libraryService.getSnapshot();
});

ipcMain.handle("harness:tabs:new", (event, kind) => {
  const tab = trustedTab(event);
  if (canUseEditor(tab) && (kind === "new" || kind === "sample"))
    return queue(tab.context, () => newTab(tab.context, kind));
});

ipcMain.handle("harness:tabs:open", (event) => {
  const tab = trustedTab(event);
  if (canUseEditor(tab)) return queue(tab.context, () => openTab(tab.context));
});

ipcMain.handle("harness:tabs:update-state", (event, value) => {
  const tab = trustedTab(event);
  const state = cleanState(value);
  if (!tab || !state) return;
  const localeChanged = tab.state.locale !== state.locale;
  tab.state = state;
  tab.crashed = false;
  tab.resolveReady(true);
  tab.ready = Promise.resolve(true);
  if (localeChanged && isActiveTab(tab)) menuService.install(tab);
  pushState(tab.context);
  if (smokeMode) {
    tab.smokeReady = true;
    maybeFinishSmoke();
  }
});

ipcMain.handle("harness:recovery:read", async (event) => {
  const tab = trustedTab(event);
  if (!tab || !recoveryService) return null;
  return recoveryService.read(tab.id);
});

ipcMain.handle("harness:recovery:write", async (event, text) => {
  const tab = trustedTab(event);
  if (!tab || !recoveryService || typeof text !== "string") return "unavailable";
  const result = await recoveryService.write(tab.id, text);
  return result === "ok" || result === "quota" || result === "unavailable" ? result : "unavailable";
});

ipcMain.handle("harness:recovery:remove", async (event) => {
  const tab = trustedTab(event);
  if (!tab || !recoveryService) return;
  await recoveryService.remove(tab.id);
});

ipcMain.handle("harness:tabs:close-result", (event, result) => {
  const tab = trustedTab(event);
  const request = tab?.closeRequest;
  if (!request || result?.requestId !== request.requestId || typeof result.ready !== "boolean") return;
  answerClose(tab, result.ready);
});

ipcMain.handle("harness:menus:popup", (event, request) => {
  const tab = trustedTab(event);
  return tab ? menuService.popup(tab, request) : null;
});

ipcMain.handle("harness:menus:dismiss", (event, requestId) => {
  const tab = trustedTab(event);
  if (tab) menuService.dismiss(tab, requestId);
});

ipcMain.handle("harness:menus:set-application-menu", (event, snapshot) => {
  const tab = trustedTab(event);
  if (tab) menuService.setSnapshot(tab, snapshot);
});

for (const [channel, operation] of [
  ["prepare", "prepare"],
  ["show", "show"],
  ["focus", "focus"],
  ["set-title", "setTitle"],
  ["close", "close"],
  ["message", "message"],
]) {
  ipcMain.handle(`harness:popups:${channel}`, (event, ...args) => {
    const tab = trustedTab(event);
    if (!tab) throw new Error("Invalid editor");
    return popupService[operation](tab, ...args);
  });
}

ipcMain.handle("harness:print:run", async (event, request) => {
  const tab = trustedTab(event);
  if (!isActiveTab(tab) || !printService) return "cancelled";
  menuService.cancel(tab);
  try {
    return await select(() =>
      isActiveTab(tab) ? printService.run(popupService.parent(tab), request) : "cancelled",
    );
  } catch {
    throw new Error(nativeText().printFailed);
  }
});

for (const [channel, operation] of [
  ["export", "exportReport"],
  ["browse", "browse"],
  ["publish", "publish"],
  ["open", "openRevision"],
]) {
  ipcMain.handle(`harness:production:${channel}`, async (event, request) => {
    const tab = trustedTab(event);
    const invalid = { ok: false, code: "invalid", message: nativeText().invalidFileOperation };
    if (!isActiveTab(tab) || !productionService) return invalid;
    menuService.cancel(tab);
    return select(async () => {
      if (!isActiveTab(tab) || tab.context.closing) return invalid;
      try {
        if (operation === "openRevision") {
          const opened = await productionService.openRevision(tab.owner, request);
          await openRevisionTab(tab.context, opened);
          return { ok: true, value: null };
        }
        const value = await productionService[operation](tab.owner, popupService.parent(tab), request);
        if (operation === "publish" && value) {
          try {
            await persist(tab.context);
          } catch (error) {
            console.error("[harness desktop] published revision could not be saved", error);
          }
        }
        return { ok: true, value };
      } catch (error) {
        const code = ["stale", "not-found", "exists", "permission", "invalid", "too-large"].includes(
          error?.code,
        )
          ? error.code
          : [
                "invalid-archive",
                "invalid-manifest",
                "invalid-entry",
                "invalid-asset",
                "invalid-revision",
                "unsupported-version",
                "corrupt",
              ].includes(error?.code)
            ? "invalid"
            : "io";
        return { ok: false, code, message: error instanceof Error ? error.message : String(error) };
      }
    });
  });
}

ipcMain.handle("harness:tabs-shell:get-state", (event) => {
  const context = trustedShell(event);
  if (!context) throw new Error("Invalid tab shell");
  return shellState(context);
});

ipcMain.handle("harness:tabs-shell:activate", (event, id) => {
  const context = trustedShell(event);
  if (!context || !validTabId(id) || context.closing || popupService.blocked(context)) return;
  activate(context, id);
  persistLater(context);
});

ipcMain.handle("harness:tabs-shell:new", (event) => {
  const context = trustedShell(event);
  if (context) return queue(context, () => newTab(context, "new"));
});

ipcMain.handle("harness:tabs-shell:close", (event, id) => {
  const context = trustedShell(event);
  if (context && validTabId(id)) return queue(context, () => closeTab(context, id));
});

async function createMainWindow() {
  if (desktop && !desktop.window.isDestroyed()) {
    desktop.window.focus();
    return;
  }
  const win = new BaseWindow({
    title: "Harness Designer",
    width: 1280,
    height: 840,
    minWidth: 720,
    minHeight: 520,
    show: false,
  });
  const shell = createView("./tabs-preload.cjs");
  let finishStartup;
  const context = {
    window: win,
    shell,
    tabs: new Map(),
    activeId: "",
    queue: new Promise((resolve) => {
      finishStartup = resolve;
    }),
  };
  desktop = context;
  protectContents(shell.webContents);
  popupService.guardKeyboardInput(context, win, shell.webContents);
  win.contentView.addChildView(shell);
  win.on("resize", () => resize(context));
  win.on("focus", () => {
    if (popupService.blocked(context)) popupService.redirectFocus(context);
  });
  win.on("close", (event) => {
    if (context.allowClose) return;
    event.preventDefault();
    if (popupService.blocked(context)) {
      popupService.redirectFocus(context);
      return;
    }
    scheduleWindowClose(context);
  });
  win.on("closed", () => {
    menuService.cancel();
    menuService.install(undefined);
    for (const tab of context.tabs.values()) destroyTab(context, tab);
    if (!shell.webContents.isDestroyed()) shell.webContents.close({ waitForBeforeUnload: false });
    if (desktop === context) desktop = undefined;
    if (context.quitRequested) app.quit();
  });
  try {
    const saved = await manifestStore.load();
    resize(context);
    await shell.webContents.loadURL(shellUrl);
    const entries = saved?.tabs.length
      ? saved.tabs
      : [{ id: saved ? randomUUID() : "main", kind: saved ? "new" : "restore" }];
    for (const entry of entries) await addTab(context, entry, undefined, !!saved?.tabs.length);
    context.ready = true;
    activate(context, context.tabs.has(saved?.activeId) ? saved.activeId : entries[0].id);
    await persist(context);
    if (!win.isDestroyed() && !smokeMode) {
      win.show();
      context.tabs.get(context.activeId)?.view.webContents.focus();
    }
    if (smokeMode) maybeFinishSmoke();
  } finally {
    finishStartup();
  }
}

async function verifyPackagedDrawingArchive() {
  const archive = await import("../shared/drawing-archive.mjs");
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="red"/></svg>';
  const document = {
    version: 2,
    meta: { title: "Smoke" },
    components: [{ id: "smoke", artwork: { front: svg } }],
  };
  const bytes = await archive.packDrawingArchive(document, { assets: {} });
  const inspected = archive.inspectDrawingArchive(bytes);
  if (inspected.kind !== "hdraw" || inspected.documentVersion !== 2 || inspected.revisionIds.length !== 0) {
    throw new Error(`Unexpected drawing archive inspection: ${JSON.stringify(inspected)}`);
  }
  const unpacked = await archive.unpackDrawingArchive(bytes);
  if (unpacked.document.components[0]?.artwork?.front !== svg) {
    throw new Error("Drawing archive SVG asset did not round-trip");
  }
  if (JSON.stringify(unpacked.document) !== JSON.stringify(document)) {
    throw new Error("Drawing archive document did not round-trip");
  }
  if (Object.values(unpacked.assets).length !== 1) {
    throw new Error("Drawing archive asset list did not round-trip");
  }
}

function failSmoke(error) {
  if (smokeCompleted) return;
  smokeCompleted = true;
  if (smokeTimer) clearTimeout(smokeTimer);
  console.error("[harness desktop] smoke failed", error);
  app.exit(1);
}

function maybeFinishSmoke() {
  if (!smokeMode || smokeCompleted || smokeInFlight) return;
  if (!desktop?.ready) return;
  const tab = desktop.tabs.get(desktop.activeId);
  if (!tab?.smokeReady || !isActiveTab(tab)) return;
  smokeInFlight = true;
  void finishSmoke(tab).finally(() => {
    smokeInFlight = false;
  });
}

async function finishSmoke(tab) {
  if (smokeCompleted) return;
  try {
    if (!desktop?.ready) throw new Error("Application window did not become ready");
    if (!isActiveTab(tab)) throw new Error("The active editor tab is not available");
    if (!editorUrl(tab.view.webContents.getURL())) {
      throw new Error("The editor did not load through the harness:// protocol");
    }
    if (desktop.shell.webContents.getURL() !== shellUrl) {
      throw new Error("The tab shell did not load");
    }
    const snapshot = libraryService?.getSnapshot();
    if (!snapshot || !Array.isArray(snapshot.components) || snapshot.components.length === 0) {
      throw new Error("The packaged component library is unavailable");
    }
    const editorBridge = await tab.view.webContents.executeJavaScript(
      "Boolean(window.harnessDesktop && window.harnessDesktop.isDesktop && window.harnessDesktop.files && window.harnessDesktop.tabs && window.harnessDesktop.libraries && window.harnessDesktop.production)",
      true,
    );
    if (!editorBridge) throw new Error("The editor preload bridge is unavailable");
    const shellBridge = await desktop.shell.webContents.executeJavaScript(
      "Boolean(window.harnessTabs && typeof window.harnessTabs.getState === 'function')",
      true,
    );
    if (!shellBridge) throw new Error("The tab shell preload bridge is unavailable");
    if (!tab.state.title) throw new Error("The sample tab did not report a state");
    smokeCompleted = true;
    if (smokeTimer) clearTimeout(smokeTimer);
    editorSession?.flushStorageData();
    process.stdout.write(`HARNESS_SMOKE_OK ${process.platform} ${process.arch} packaged=${app.isPackaged}\n`);
    app.exit(0);
  } catch (error) {
    failSmoke(error);
  }
}

function reportStartupFailure(error) {
  console.error("[harness desktop] startup failed", error);
  if (smokeMode) {
    smokeCompleted = true;
    if (smokeTimer) clearTimeout(smokeTimer);
    app.exit(1);
    return;
  }
  dialog.showErrorBox("Harness Designer", nativeText().startupFailed);
  if (desktop && !desktop.window.isDestroyed()) {
    desktop.allowClose = true;
    desktop.window.destroy();
  }
  app.quit();
}

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("before-quit", (event) => {
  if (desktop && !desktop.allowClose && !desktop.window.isDestroyed()) {
    event.preventDefault();
    if (popupService.hasNativeDialog(desktop)) return;
    desktop.quitRequested = true;
    scheduleWindowClose(desktop);
  } else if (fileService.hasPendingWrites) {
    event.preventDefault();
    void fileService.drain().then(() => app.quit());
  }
});

app.on("will-quit", () => libraryService?.close());

function startApplication() {
  void app
    .whenReady()
    .then(async () => {
      if (smokeMode) {
        smokeTimer = setTimeout(
          () => failSmoke(new Error("Installed application smoke check timed out")),
          30000,
        );
        try {
          await verifyPackagedDrawingArchive();
        } catch (error) {
          failSmoke(error);
          return;
        }
      }
      try {
        preferredSystemLanguages = app.getPreferredSystemLanguages();
      } catch {
        preferredSystemLanguages = [];
      }
      const root = path.join(app.getAppPath(), "dist");
      const shellRoot = path.join(app.getAppPath(), "electron");
      const shellFiles = new Set(["tabs.html", "tabs.css", "tabs.mjs"]);
      const index = await serveBundle(root, { method: "HEAD", url: APP_URL });
      if (!index.ok) throw new Error("Missing desktop bundle");
      editorSession = session.fromPartition("persist:harness-desktop");
      editorSession.setPermissionCheckHandler(() => false);
      editorSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
      editorSession.setDevicePermissionHandler(() => false);
      editorSession.protocol.handle(APP_SCHEME, (request) => {
        const pathname = new URL(request.url).pathname;
        const file = pathname.startsWith("/") ? pathname.slice(1) : "";
        return serveBundle(shellFiles.has(file) ? shellRoot : root, request);
      });
      editorSession.on("will-download", saveEditorDownload);
      printService = createPrintService({
        printSession: session.fromPartition("harness-print", { cache: false }),
        createView: (webPreferences) => new WebContentsView({ webPreferences }),
        withNativeDialog: desktopNativeDialog,
        showSaveDialog: (window, options) =>
          desktopNativeDialog(window, (win) => dialog.showSaveDialog(win, options)),
      });
      productionService = createProductionService({
        fileService,
        showSaveDialog: (window, options) =>
          desktopNativeDialog(window, (win) => dialog.showSaveDialog(win, options)),
        renderPdf: (window, request) => printService.renderProductionPdf(window, request),
        buildTrustedReleaseReports,
      });
      menuService.install(undefined);
      libraryService = createLibraryService({
        locations: libraryLocations({
          packaged: app.isPackaged,
          platform: process.platform,
          appPath: app.getAppPath(),
          execPath: process.execPath,
          resourcesPath: process.resourcesPath,
          documents: app.getPath("documents"),
        }),
        readLibrary: readLibraryFile,
        decisionFile: path.join(app.getPath("userData"), "library-conflicts.json"),
        confirmConflict: confirmLibraryConflict,
        onChanged: publishLibraries,
      });
      await libraryService.start();
      manifestStore = createTabsManifestStore(path.join(app.getPath("userData"), "desktop-tabs.json"));
      recoveryService = createRecoveryService({
        directory: path.join(app.getPath("userData"), "recovery"),
      });
      await createMainWindow();
      app.on("activate", () => {
        if (!desktop || desktop.window.isDestroyed()) void createMainWindow().catch(reportStartupFailure);
      });
    })
    .catch(reportStartupFailure);
}

if (smokeMode) {
  startApplication();
} else if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (app.isReady() && manifestStore) void createMainWindow().catch(reportStartupFailure);
  });
  startApplication();
}
