import { app, BaseWindow, dialog, ipcMain, protocol, session, WebContentsView } from "electron";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createFileService, FILE_CHANNEL_PREFIX, FILE_OPERATIONS } from "./files.mjs";
import { APP_SCHEME, APP_URL, serveBundle } from "./protocol.mjs";

protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

let mainWindow;
let editorSession;
const fileOwners = new Map();
const jsonFilters = [{ name: "Harness drawing", extensions: ["json"] }];

function ownerWindow(owner) {
  const win = fileOwners.get(owner)?.window;
  if (!win || win.isDestroyed()) throw new Error("Editor window is closed");
  return win;
}

const fileService = createFileService({
  async pickOpen(owner) {
    const result = await dialog.showOpenDialog(ownerWindow(owner), {
      properties: ["openFile"],
      filters: jsonFilters,
    });
    return result.canceled ? null : (result.filePaths[0] ?? null);
  },
  async pickSave(owner, name) {
    const result = await dialog.showSaveDialog(ownerWindow(owner), {
      defaultPath: name,
      filters: jsonFilters,
      properties: ["showOverwriteConfirmation"],
    });
    return result.canceled ? null : result.filePath || null;
  },
  async pickFolder(owner) {
    const result = await dialog.showOpenDialog(ownerWindow(owner), { properties: ["openDirectory"] });
    return result.canceled ? null : (result.filePaths[0] ?? null);
  },
});

function trustedFileSender(event) {
  const owner = fileOwners.get(event.sender.id);
  if (!owner || owner.contents !== event.sender || event.sender.isDestroyed()) return false;
  try {
    const frame = event.senderFrame;
    if (!frame || frame !== event.sender.mainFrame) return false;
    const url = new URL(frame.url);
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

for (const operation of FILE_OPERATIONS) {
  ipcMain.handle(FILE_CHANNEL_PREFIX + operation, (event, ...args) => {
    if (!trustedFileSender(event)) {
      return { ok: false, code: "invalid", message: "Invalid file operation." };
    }
    return fileService.invoke(event.sender.id, operation, ...args);
  });
}

function protectContents(contents) {
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-navigate", (event) => event.preventDefault());
  contents.on("will-frame-navigate", (event) => {
    // The existing print command creates an off-screen srcdoc iframe.
    if (event.isMainFrame || (event.url !== "about:blank" && event.url !== "about:srcdoc")) {
      event.preventDefault();
    }
  });
  contents.on("will-redirect", (event) => event.preventDefault());
  contents.on("will-attach-webview", (event) => event.preventDefault());
}

async function createMainWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.focus();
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
  const editor = new WebContentsView({
    webPreferences: {
      session: editorSession,
      preload: fileURLToPath(new URL("./preload.cjs", import.meta.url)),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      webSecurity: true,
      webviewTag: false,
    },
  });
  mainWindow = win;
  protectContents(editor.webContents);
  const contentsId = editor.webContents.id;
  fileOwners.set(contentsId, { contents: editor.webContents, window: win });
  fileService.registerOwner(contentsId);
  editor.webContents.once("destroyed", () => {
    fileOwners.delete(contentsId);
    fileService.revokeOwner(contentsId);
  });
  win.contentView.addChildView(editor);
  const resize = () => {
    const { width, height } = win.getContentBounds();
    editor.setBounds({ x: 0, y: 0, width, height });
  };
  win.on("resize", resize);
  win.on("closed", () => {
    if (!editor.webContents.isDestroyed()) editor.webContents.close({ waitForBeforeUnload: false });
    if (mainWindow === win) mainWindow = undefined;
  });
  resize();
  try {
    await editor.webContents.loadURL(APP_URL);
  } catch (error) {
    if (!win.isDestroyed()) throw error;
    return;
  }
  if (!win.isDestroyed()) {
    win.show();
    editor.webContents.focus();
  }
}

function reportStartupFailure(error) {
  console.error("[harness desktop] startup failed", error);
  dialog.showErrorBox("Harness Designer", "The desktop editor could not open its bundled application.");
  app.quit();
}

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("before-quit", (event) => {
  if (!fileService.hasPendingWrites) return;
  event.preventDefault();
  void fileService.drain().then(() => app.quit());
});

void app
  .whenReady()
  .then(async () => {
    const root = path.join(app.getAppPath(), "dist");
    const index = await serveBundle(root, { method: "HEAD", url: APP_URL });
    if (!index.ok) throw new Error("Missing desktop bundle");
    editorSession = session.fromPartition("persist:harness-desktop");
    editorSession.setPermissionCheckHandler(() => false);
    editorSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    editorSession.setDevicePermissionHandler(() => false);
    editorSession.protocol.handle(APP_SCHEME, (request) => serveBundle(root, request));
    await createMainWindow();
    app.on("activate", () => {
      if (!mainWindow || mainWindow.isDestroyed()) void createMainWindow().catch(reportStartupFailure);
    });
  })
  .catch(reportStartupFailure);
