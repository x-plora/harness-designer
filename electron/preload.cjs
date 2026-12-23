const { contextBridge, ipcRenderer } = require("electron");

function subscribe(channel, callback) {
  const listener = (_event, ...args) => callback(...args);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

// The renderer receives only the explicitly mediated file operations.
if (process.isMainFrame) {
  const prefix = "--harness-tab-id=";
  const tabId = process.argv.find((argument) => argument.startsWith(prefix))?.slice(prefix.length);
  if (
    !tabId ||
    (tabId !== "main" && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(tabId))
  ) {
    throw new Error("Missing editor tab identity");
  }
  const languagePrefix = "--harness-system-languages=";
  const argument = process.argv
    .find((value) => value.startsWith(languagePrefix))
    ?.slice(languagePrefix.length);
  let preferredSystemLanguages = [];
  try {
    const parsed = JSON.parse(decodeURIComponent(argument ?? "[]"));
    if (Array.isArray(parsed)) preferredSystemLanguages = parsed.filter((value) => typeof value === "string");
  } catch {
    /* No system language list is available. The editor will fall back to English. */
  }
  const files = Object.freeze({
    pickOpen: () => ipcRenderer.invoke("harness:files:pickOpen"),
    pickSave: (name) => ipcRenderer.invoke("harness:files:pickSave", name),
    pickFolder: () => ipcRenderer.invoke("harness:files:pickFolder"),
    child: (folder, name, create) => ipcRenderer.invoke("harness:files:child", folder, name, create),
    read: (token) => ipcRenderer.invoke("harness:files:read", token),
    // Bytes travel as Uint8Array through Electron's structured-clone IPC.
    write: (token, bytes, revision) => ipcRenderer.invoke("harness:files:write", token, bytes, revision),
    sameEntry: (first, second) => ipcRenderer.invoke("harness:files:sameEntry", first, second),
    release: (token) => ipcRenderer.invoke("harness:files:release", token),
    protect: (token) => ipcRenderer.invoke("harness:files:protect", token),
    bind: (token, revision) => ipcRenderer.invoke("harness:files:bind", token, revision),
  });
  const tabs = Object.freeze({
    startup: () => ipcRenderer.invoke("harness:tabs:startup"),
    newTab: (kind) => ipcRenderer.invoke("harness:tabs:new", kind),
    open: () => ipcRenderer.invoke("harness:tabs:open"),
    updateState: (state) => ipcRenderer.invoke("harness:tabs:update-state", state),
    onActivate: (callback) => subscribe("harness:tabs:activate", callback),
    onPrepareClose: (callback) => subscribe("harness:tabs:prepare-close", callback),
    onCloseAborted: (callback) => subscribe("harness:tabs:close-aborted", callback),
    closeResult: (result) => ipcRenderer.invoke("harness:tabs:close-result", result),
  });
  const menus = Object.freeze({
    popup: (request) => ipcRenderer.invoke("harness:menus:popup", request),
    dismiss: (requestId) => ipcRenderer.invoke("harness:menus:dismiss", requestId),
    setApplicationMenu: (snapshot) => ipcRenderer.invoke("harness:menus:set-application-menu", snapshot),
    onAction: (callback) => subscribe("harness:menus:action", callback),
  });
  const popups = Object.freeze({
    prepare: (request) => ipcRenderer.invoke("harness:popups:prepare", request),
    show: (id) => ipcRenderer.invoke("harness:popups:show", id),
    focus: (id) => ipcRenderer.invoke("harness:popups:focus", id),
    setTitle: (id, title) => ipcRenderer.invoke("harness:popups:set-title", id, title),
    close: (id) => ipcRenderer.invoke("harness:popups:close", id),
    message: (request) => ipcRenderer.invoke("harness:popups:message", request),
    onCloseRequested: (callback) => subscribe("harness:popups:close-requested", callback),
    onClosed: (callback) => subscribe("harness:popups:closed", callback),
  });
  const print = Object.freeze({
    run: (request) => ipcRenderer.invoke("harness:print:run", request),
  });
  const libraries = Object.freeze({
    getSnapshot: () => ipcRenderer.invoke("harness:libraries:snapshot"),
    onChanged: (callback) => subscribe("harness:libraries:changed", callback),
  });
  const production = Object.freeze({
    exportReport: (request) => ipcRenderer.invoke("harness:production:export", request),
    browse: (projectId) => ipcRenderer.invoke("harness:production:browse", projectId),
    publish: (request) => ipcRenderer.invoke("harness:production:publish", request),
    openRevision: (token) => ipcRenderer.invoke("harness:production:open", token),
  });
  const recovery = Object.freeze({
    read: () => ipcRenderer.invoke("harness:recovery:read"),
    write: (text) => ipcRenderer.invoke("harness:recovery:write", text),
    remove: () => ipcRenderer.invoke("harness:recovery:remove"),
  });
  contextBridge.exposeInMainWorld(
    "harnessDesktop",
    Object.freeze({
      isDesktop: true,
      platform: process.platform,
      tabId,
      preferredSystemLanguages: Object.freeze(preferredSystemLanguages),
      files,
      tabs,
      menus,
      popups,
      print,
      libraries,
      production,
      recovery,
    }),
  );
}
