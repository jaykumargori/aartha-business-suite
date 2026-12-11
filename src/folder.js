async function desktopFolder(pick) {
  const chosen = await desktop.folder(pick);
  if (!chosen) return null;
  return {
    name: chosen.name,
    acquire: (token) => desktop.lock(chosen.id, token, true),
    release: (token) => desktop.lock(chosen.id, token, false),
    queryPermission: async () => "granted",
    async getFileHandle(name) {
      const read = async () => {
        const value = await desktop.record(chosen.id, name);
        if (value === null)
          throw new DOMException("File not found", "NotFoundError");
        return value;
      };
      return {
        getFile: async () => ({ text: read }),
        createWritable: async () => {
          let data;
          return {
            write: async (value) => {
              data =
                value instanceof Blob
                  ? new Uint8Array(await value.arrayBuffer())
                  : value;
            },
            close: () => desktop.record(chosen.id, name, data),
            abort: async () => {},
          };
        },
      };
    },
  };
}

// Chrome persists a structured-cloneable handle. Electron persists the path in main.
const workspaceFolder = window.desktop
  ? {
      restore: () => desktopFolder(false),
      pick: () => desktopFolder(true),
      remember: async () => {},
    }
  : {
      restore: (get) => get("folderHandle"),
      pick() {
        if (!window.showDirectoryPicker)
          throw new Error(
            "Update Chrome and open the installed AARTHA extension to select a folder.",
          );
        return window.showDirectoryPicker({
          id: "aartha-data-folder",
          mode: "readwrite",
        });
      },
      remember: (put, handle) => put("folderHandle", handle),
    };
