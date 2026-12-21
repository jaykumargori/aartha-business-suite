const { ipcRenderer, contextBridge } = require("electron");
contextBridge.exposeInMainWorld("desktop", {
  folder: (pick) => ipcRenderer.invoke("folder", pick),
  record: (id, name, data) => ipcRenderer.invoke("record", id, name, data),
  license: {
    info: () => ipcRenderer.invoke("license:info"),
    status: () => ipcRenderer.invoke("license:status"),
    enroll: (code, extra) => ipcRenderer.invoke("license:enroll", code, extra),
    sync: (event, extra) =>
      ipcRenderer.invoke("license:sync", event, extra),
    onChanged: (fn) => {
      const listener = (_event, status) => fn(status);
      ipcRenderer.on("license:changed", listener);
      return () => ipcRenderer.removeListener("license:changed", listener);
    },
  },
});
