const { contextBridge, ipcRenderer } = require("electron");

// The renderer receives only the explicitly mediated file operations.
if (process.isMainFrame) {
  const files = Object.freeze({
    pickOpen: () => ipcRenderer.invoke("harness:files:pickOpen"),
    pickSave: (name) => ipcRenderer.invoke("harness:files:pickSave", name),
    pickFolder: () => ipcRenderer.invoke("harness:files:pickFolder"),
    child: (folder, name, create) => ipcRenderer.invoke("harness:files:child", folder, name, create),
    read: (token) => ipcRenderer.invoke("harness:files:read", token),
    write: (token, text, revision) => ipcRenderer.invoke("harness:files:write", token, text, revision),
    sameEntry: (first, second) => ipcRenderer.invoke("harness:files:sameEntry", first, second),
    release: (token) => ipcRenderer.invoke("harness:files:release", token),
    protect: (token) => ipcRenderer.invoke("harness:files:protect", token),
    bind: (token, revision) => ipcRenderer.invoke("harness:files:bind", token, revision),
  });
  contextBridge.exposeInMainWorld(
    "harnessDesktop",
    Object.freeze({ isDesktop: true, platform: process.platform, tabId: "main", files }),
  );
}
