const { ipcRenderer, contextBridge } = require("electron");
contextBridge.exposeInMainWorld("desktop", {
  folder: (pick) => ipcRenderer.invoke("folder", pick),
  useFolder: (id) => ipcRenderer.invoke("use-folder", id),
  record: (id, name, data) => ipcRenderer.invoke("record", id, name, data),
});
