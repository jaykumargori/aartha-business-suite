const { ipcRenderer, contextBridge } = require("electron");
contextBridge.exposeInMainWorld("desktop", {
  folder: (pick) => ipcRenderer.invoke("folder", pick),
  record: (id, name, data) => ipcRenderer.invoke("record", id, name, data),
});
