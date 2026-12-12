const {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  shell,
  Menu,
} = require("electron");
const fs = require("node:fs/promises"),
  path = require("node:path"),
  { randomUUID } = require("node:crypto");
const { pathToFileURL } = require("node:url");
const home = pathToFileURL(path.join(__dirname, "../../src/index.html")).href;
let win, folder, candidate;
function external(url) {
  const u = new URL(url);
  if (
    u.protocol === "mailto:" ||
    (u.protocol === "https:" && u.hostname === "wa.me")
  )
    shell.openExternal(url);
}
function guarded(name, fn) {
  ipcMain.handle(name, (event, ...args) => {
    if (
      event.senderFrame !== win.webContents.mainFrame ||
      event.senderFrame.url !== home
    )
      throw Error("Invalid window");
    return fn(...args);
  });
}
app.on("web-contents-created", (_, wc) => {
  wc.on("will-navigate", (event, url) => {
    event.preventDefault();
    external(url);
  });
  wc.setWindowOpenHandler(({ url }) => {
    if (url === "about:blank" && wc === win?.webContents)
      return {
        action: "allow",
        overrideBrowserWindowOptions: {
          webPreferences: {
            sandbox: true,
            contextIsolation: true,
            nodeIntegration: false,
            preload: undefined,
          },
        },
      };
    external(url);
    return { action: "deny" };
  });
});
if (!app.requestSingleInstanceLock()) app.quit();
else
  app.whenReady().then(async () => {
    const config = path.join(app.getPath("userData"), "workspace-path.json");
    guarded("folder", async (pick) => {
      let dir;
      if (pick) {
        const result = await dialog.showOpenDialog(win, {
          title: "Select an AARTHA data folder",
          properties: ["openDirectory", "createDirectory"],
        });
        if (result.canceled) return null;
        dir = result.filePaths[0];
      } else {
        try {
          dir = JSON.parse(await fs.readFile(config, "utf8"));
        } catch {
          return null;
        }
      }
      try {
        dir = await fs.realpath(dir);
        await fs.access(dir, 6);
      } catch {
        if (!pick) return { unavailable: true };
        throw Error("The selected folder is unavailable.");
      }
      if (pick === "inspect") {
        candidate = { dir, id: randomUUID() };
        return { id: candidate.id, name: path.basename(dir) };
      }
      if (pick)
        await fs.writeFile(config, JSON.stringify(dir), { mode: 0o600 });
      folder = { dir, id: randomUUID() };
      return { id: folder.id, name: path.basename(dir) };
    });
    guarded("use-folder", async (id) => {
      if (!candidate || candidate.id !== id)
        throw Error("Reselect the folder.");
      const selected = candidate;
      await fs.writeFile(config, JSON.stringify(selected.dir), { mode: 0o600 });
      folder = selected;
      candidate = null;
    });
    guarded("record", async (id, name, data) => {
      const source =
        data === undefined && candidate?.id === id ? candidate : folder;
      if (
        !source ||
        source.id !== id ||
        typeof name !== "string" ||
        !/^AARTHA_(?:(?:DATA|COMPANIES|LICENSE|COMPANY_[a-zA-Z0-9_-]+)\.json|(?:Auto|Backup)_[0-9TZ-]+\.aartha(?:\.gz)?)$/.test(
          name,
        )
      )
        throw Error("Invalid workspace file");
      const target = path.join(source.dir, name);
      const stat = await fs.lstat(target).catch((e) => {
        if (e.code !== "ENOENT") throw e;
      });
      if (stat && !stat.isFile()) throw Error("Expected a regular file");
      if (data === undefined) return stat ? fs.readFile(target, "utf8") : null;
      const tmp = target + "." + randomUUID() + ".tmp";
      await fs.writeFile(tmp, data, { flag: "wx", mode: 0o600 });
      await fs.rename(tmp, target);
    });
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([
        ...(process.platform === "darwin" ? [{ role: "appMenu" }] : []),
        {
          label: "File",
          submenu: [
            {
              label: "Print…",
              accelerator: "CmdOrCtrl+P",
              click: () =>
                BrowserWindow.getFocusedWindow()?.webContents.print(),
            },
            { role: "close" },
          ],
        },
        { role: "editMenu" },
        { role: "viewMenu" },
        { role: "windowMenu" },
      ]),
    );
    win = new BrowserWindow({
      width: 1400,
      height: 900,
      webPreferences: {
        preload: path.join(__dirname, "preload.js"),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    app.on("second-instance", () => win.focus());
    win.on("closed", () => app.quit());
    await win.loadURL(home);
  });
