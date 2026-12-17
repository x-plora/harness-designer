const { contextBridge } = require("electron");

// This marker is data only. Main-process capabilities will have a dedicated
// bridge when the desktop file workflow is introduced.
if (process.isMainFrame) {
  contextBridge.exposeInMainWorld(
    "harnessDesktop",
    Object.freeze({ isDesktop: true, platform: process.platform, tabId: "main" }),
  );
}
