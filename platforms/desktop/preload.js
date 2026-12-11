const { ipcRenderer, contextBridge } = require("electron");
contextBridge.exposeInMainWorld("desktop", {
  folder: (pick) => ipcRenderer.invoke("folder", pick),
  lock: (id, token, acquire) => ipcRenderer.invoke("lock", id, token, acquire),
  record: (id, name, data) => ipcRenderer.invoke("record", id, name, data),
});
