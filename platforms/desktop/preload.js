const { ipcRenderer, contextBridge } = require("electron");
contextBridge.exposeInMainWorld("desktop", {
  drive: (message) => ipcRenderer.invoke("drive", message),
  destination: (kind) => ipcRenderer.invoke("destination", kind),
  copy: (id, name, text) => ipcRenderer.invoke("copy", id, name, text),
  folder: (pick) => ipcRenderer.invoke("folder", pick),
  lock: (id, token, acquire) => ipcRenderer.invoke("lock", id, token, acquire),
  record: (id, name, data) => ipcRenderer.invoke("record", id, name, data),
});
