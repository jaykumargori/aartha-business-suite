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
let win, folder;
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
    if (wc === win?.webContents && url === home) return; // permit reloading the local lock screen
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
    let drive;
    guarded("drive", (message) => {
      drive ??= require("./google.js").desktopDrive(require("electron"));
      return drive(message);
    });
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
        return null;
      }
      if (pick)
        await fs.writeFile(config, JSON.stringify(dir), { mode: 0o600 });
      folder = { dir, id: randomUUID() };
      return { id: folder.id, name: path.basename(dir) };
    });
    // Each destination uses a capability stored in this device profile. Never accept an arbitrary renderer path.
    const locationFile = (id) => {
      if (typeof id !== "string" || !/^[a-f0-9-]{36}$/.test(id))
        throw Error("Invalid backup destination.");
      return path.join(app.getPath("userData"), "destination-" + id + ".json");
    };
    guarded("destination", async (kind) => {
      if (!folder || !["drive", "local"].includes(kind))
        throw Error("Choose a workspace first.");
      const answer = await dialog.showOpenDialog(win, {
        title:
          kind === "drive"
            ? "Choose a Google Drive for desktop backup folder"
            : "Choose a separate backup folder",
        properties: ["openDirectory", "createDirectory"],
      });
      if (answer.canceled) return null;
      const dir = await fs.realpath(answer.filePaths[0]);
      if (path.relative(folder.dir, dir) === "")
        throw Error("Choose a folder separate from the live workspace.");
      const id = randomUUID();
      await fs.writeFile(
        locationFile(id),
        JSON.stringify({ dir, source: folder.dir }),
        { flag: "wx", mode: 0o600 },
      );
      return { id, name: path.basename(dir) };
    });
    guarded("copy", async (id, name, text) => {
      if (
        !folder ||
        typeof name !== "string" ||
        !/^AARTHA_(Auto|Backup|Safety)_[0-9TZ-]+\.aartha$/.test(name) ||
        typeof text !== "string" ||
        JSON.parse(text).format !== "aartha-vault-v1"
      )
        throw Error("Expected an encrypted backup.");
      const { dir, source } = JSON.parse(
        await fs.readFile(locationFile(id), "utf8"),
      );
      if (
        source !== folder.dir ||
        (await fs.realpath(dir)) !== dir ||
        dir === source
      )
        throw Error("Reconnect backup folder.");
      const target = path.join(dir, name);
      const stat = await fs.lstat(target).catch((e) => {
        if (e.code !== "ENOENT") throw e;
      });
      if (stat && !stat.isFile()) throw Error("Unexpected destination file.");
      if (!stat) {
        const tmp = target + "." + randomUUID() + ".tmp";
        await fs.writeFile(tmp, text, { flag: "wx", mode: 0o600, flush: true });
        await fs.rename(tmp, target);
      }
      if ((await fs.readFile(target, "utf8")) !== text)
        throw Error("Copy failed verification.");
      return true;
    });
    guarded("lock", async (id, token, acquire) => {
      if (!folder || folder.id !== id || !/^[a-f0-9-]{36}$/.test(token))
        throw Error("Invalid lock");
      const file = path.join(folder.dir, "AARTHA_LOCK.json");
      if (acquire) {
        try {
          await fs.writeFile(file, token, {
            flag: "wx",
            mode: 0o600,
            flush: true,
          });
          return true;
        } catch (e) {
          if (e.code === "EEXIST") return false;
          throw e;
        }
      }
      if ((await fs.readFile(file, "utf8")) === token) await fs.unlink(file);
    });
    guarded("record", async (id, name, data) => {
      if (
        !folder ||
        folder.id !== id ||
        typeof name !== "string" ||
        !/^AARTHA_(?:(?:DATA|COMPANIES|LICENSE|VAULT|LOCK|COMPANY_[a-zA-Z0-9_-]+)\.json|(?:Auto|Backup|Safety)_[0-9TZ-]+\.aartha(?:\.gz)?)$/.test(
          name,
        )
      )
        throw Error("Invalid workspace file");
      if (name === "AARTHA_LOCK.json" && data !== undefined)
        throw Error("Use lock handler");
      const target = path.join(folder.dir, name);
      const stat = await fs.lstat(target).catch((e) => {
        if (e.code !== "ENOENT") throw e;
      });
      if (stat && !stat.isFile()) throw Error("Expected a regular file");
      if (data === undefined) return stat ? fs.readFile(target, "utf8") : null;
      const tmp = target + "." + randomUUID() + ".tmp";
      await fs.writeFile(tmp, data, { flag: "wx", mode: 0o600, flush: true });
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
