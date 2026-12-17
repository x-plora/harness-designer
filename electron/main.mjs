import { app, BaseWindow, dialog, protocol, session, WebContentsView } from "electron";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { APP_SCHEME, APP_URL, serveBundle } from "./protocol.mjs";

protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

let mainWindow;
let editorSession;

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
