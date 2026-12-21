const {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  shell,
  Menu,
  safeStorage,
} = require("electron");
const fs = require("node:fs/promises"),
  path = require("node:path"),
  { randomUUID } = require("node:crypto");
const { pathToFileURL } = require("node:url");
const { createCloudLicenseManager, createLicenseStateSealer } = require(path.join(
  __dirname,
  "cloud-license.js",
));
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
    const markerDir = path.join(app.getPath("appData"), ".aartha-license-guard");
    let sealer = null;
    if (app.isPackaged === true) {
      try {
        sealer = createLicenseStateSealer({ safeStorage, markerDir, product: "business-suite" });
      } catch {}
    }
    const license = createCloudLicenseManager({
      product: "business-suite",
      appVersion: "1.3.0",
      stateDir: app.getPath("userData"),
      edition: "Business Suite",
      sealer: sealer || undefined,
      markerDir: sealer ? markerDir : undefined,
    });
    const publishLicense = (result) => {
      try {
        const status = result?.status || result;
        if (win && !win.isDestroyed?.() && status)
          win.webContents?.send?.("license:changed", status);
      } catch {}
    };
    const cleanLicenseExtra = (extra) => ({
      local_config:
        extra && typeof extra.local_config === "object"
          ? extra.local_config
          : {},
    });
    guarded("license:info", () => license.getInfo());
    guarded("license:status", () => license.getStatus());
    guarded("license:enroll", async (code, extra) => {
      const result = await license.enroll(code, cleanLicenseExtra(extra));
      publishLicense(result);
      return result;
    });
    guarded("license:sync", async (event, extra) => {
      const result = await license.sync(event || "manual", cleanLicenseExtra(extra));
      publishLicense(result);
      return result;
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
    guarded("record", async (id, name, data) => {
      if (
        !folder ||
        folder.id !== id ||
        typeof name !== "string" ||
        !/^AARTHA_(?:(?:DATA|COMPANIES|LICENSE|COMPANY_[a-zA-Z0-9_-]+)\.json|(?:Auto|Backup)_[0-9TZ-]+\.aartha(?:\.gz)?)$/.test(
          name,
        )
      )
        throw Error("Invalid workspace file");
      const target = path.join(folder.dir, name);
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
    license
      .syncOnStartup()
      .then((result) => publishLicense(result))
      .catch(() => {});
    if (typeof setInterval === "function") {
      const licenseTimer = setInterval(() => {
        license
          .syncIfDue()
          .then((result) => {
            if (!result?.skipped) publishLicense(result);
          })
          .catch(() => {});
      }, 5 * 60 * 1000);
      licenseTimer?.unref?.();
      if (typeof app.on === "function")
        app.on("before-quit", () => clearInterval(licenseTimer));
    }
  });
