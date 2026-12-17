const { contextBridge, ipcRenderer } = require("electron");

if (process.isMainFrame) {
  contextBridge.exposeInMainWorld(
    "harnessTabs",
    Object.freeze({
      getState: () => ipcRenderer.invoke("harness:tabs-shell:get-state"),
      onState: (callback) => {
        const listener = (_event, state) => callback(state);
        ipcRenderer.on("harness:tabs-shell:state", listener);
        return () => ipcRenderer.removeListener("harness:tabs-shell:state", listener);
      },
      activate: (id) => ipcRenderer.invoke("harness:tabs-shell:activate", id),
      newTab: () => ipcRenderer.invoke("harness:tabs-shell:new"),
      closeTab: (id) => ipcRenderer.invoke("harness:tabs-shell:close", id),
    }),
  );
}
