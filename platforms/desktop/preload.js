const { ipcRenderer, contextBridge } = require("electron");
contextBridge.exposeInMainWorld("desktop", {
  updates: {
    onProgress: (fn) => {
      ipcRenderer.on("updates:progress", (_event, message) => fn(message));
    },
    check: () => ipcRenderer.invoke("updates:check"),
    choose: () => ipcRenderer.invoke("updates:choose"),
    login: () => ipcRenderer.invoke("updates:login"),
    logout: () => ipcRenderer.invoke("updates:logout"),
    backups: () => ipcRenderer.invoke("updates:backups"),
    install: (version, active) =>
      ipcRenderer.invoke("updates:install", version, active),
  },
  folder: (pick) => ipcRenderer.invoke("folder", pick),
  removeVerifiedCompany: (id, file, backup) =>
    ipcRenderer.invoke("removeVerifiedCompany", id, file, backup),
  record: (id, name, data) => ipcRenderer.invoke("record", id, name, data),
});
