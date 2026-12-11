const fs = require("fs"),
  vm = require("vm"),
  assert = require("assert/strict"),
  path = require("path");

const os = require("node:os");
const src = (name) => fs.readFileSync(name, "utf8");
let dir, chromeHandle;
async function start(chrome = false) {
  const handlers = {},
    frame = {},
    window = {},
    storage = new Map();
  let ready;
  const electron = {
    app: {
      getPath: () => dir,
      on() {},
      requestSingleInstanceLock: () => true,
      whenReady: () => ({ then: (f) => (ready = f()) }),
    },
    Menu: { buildFromTemplate() {}, setApplicationMenu() {} },
    dialog: { showOpenDialog: async () => ({ filePaths: [dir] }) },
    BrowserWindow: class {
      webContents = { mainFrame: frame };
      on() {}
      loadURL(url) {
        frame.url = url;
      }
    },
    ipcMain: { handle: (key, f) => (handlers[key] = f) },
    ipcRenderer: {
      invoke: (k, ...args) => handlers[k]({ senderFrame: frame }, ...args),
    },
    contextBridge: { exposeInMainWorld: (k, v) => (window[k] = v) },
  };
  const indexedDB = {
    open() {
      const request = {
        result: {
          transaction() {
            const tx = {
              objectStore: () => ({
                get(k) {
                  const r = {
                    result:
                      k === "folderHandle"
                        ? chromeHandle
                        : structuredClone(storage.get(k)),
                  };
                  queueMicrotask(() => r.onsuccess());
                  return r;
                },
                put(v, k) {
                  if (k === "folderHandle") chromeHandle = v;
                  else storage.set(k, structuredClone(v));
                  queueMicrotask(() => tx.oncomplete());
                },
              }),
            };
            return tx;
          },
        },
      };
      queueMicrotask(() => request.onsuccess());
      return request;
    },
  };
  const ctx = vm.createContext({
    window,
    indexedDB,
    require: (n) => (n === "electron" ? electron : require(n)),
    __dirname: path.resolve("platforms/desktop"),
    process: { platform: process.platform },
    DOMException,
    console,
    TextEncoder,
    TextDecoder,
    crypto,
    atob,
    Blob,
    Response,
    CompressionStream,
    DecompressionStream,
    structuredClone,
    navigator: {},
    localStorage: {
      getItem: (k) => storage.get(k),
      setItem: (k, v) => storage.set(k, v),
    },
    sessionStorage: {
      getItem: (k) => storage.get(k),
      setItem: (k, v) => storage.set(k, v),
      removeItem: (k) => storage.delete(k),
    },
  });
  if (chrome)
    window.showDirectoryPicker = async () => ({
      name: "mock Chrome folder",
      queryPermission: async () => "granted",
      async getFileHandle(name, { create = false } = {}) {
        const file = path.join(dir, name);
        if (!create && !fs.existsSync(file))
          throw new DOMException("missing", "NotFoundError");
        return {
          getFile: async () => new Blob([fs.readFileSync(file)]),
          createWritable: async () => ({
            write: async (data) =>
              fs.writeFileSync(
                file,
                data instanceof Blob
                  ? Buffer.from(await data.arrayBuffer())
                  : data,
              ),
            close: async () => {},
          }),
        };
      },
    });
  const files = chrome
    ? []
    : ["platforms/desktop/main.js", "platforms/desktop/preload.js"];
  for (const name of [...files, "src/folder.js", "src/browser-db.js"]) {
    vm.runInContext(
      name === "src/folder.js" ? src(name) : "{" + src(name) + "}",
      ctx,
    );
    await ready;
    Object.assign(ctx, window);
  }
  const db = window.AARTHA_DB;
  await db.api("/api/status");
  return db;
}
async function check(chrome, demo) {
  chromeHandle = null;
  let db = await start(chrome);
  const user = {
    username: "demo",
    password: crypto.randomUUID(),
    company_name: "DEMO · Sunrise Tech Store",
  };
  await db.chooseFolder();
  await db.api("/api/setup", "POST", user);
  assert.equal(
    (await db.api("/api/bootstrap")).company.name,
    user.company_name,
  );
  await require("../demo/seed.cjs")(db);
  const file = await db.createBackupFile();
  const backup = fs.readFileSync(path.join(dir, file.split(" ")[0]));
  await db.api("/api/logout", "POST");
  db = await start(chrome);
  await db.api("/api/login", "POST", user);
  assert.equal((await db.api("/api/bootstrap")).data.customers.length, 1);
  await db.api("/api/customers", "POST", { name: "Temporary" });
  await db.api("/api/restore", "POST", {
    file_base64: backup.toString("base64"),
  });
  await db.api("/api/login", "POST", user);
  assert.equal((await db.api("/api/bootstrap")).data.customers.length, 1);

  assert.equal((await db.api("/api/bootstrap")).data.products.length, 3);
  if (demo) {
    fs.mkdirSync("dist", { recursive: true });
    const out = fs.mkdtempSync("dist/demo-");
    fs.cpSync(dir, out, {
      recursive: true,
      filter: (f) => path.basename(f) !== "workspace-path.json",
    });
    console.log(
      "Open this fictional data folder in a clean profile:",
      out,
      "Login:",
      user.username,
      user.password,
    );
  }
  console.log(
    chrome ? "Chrome" : "Desktop",
    "PASS setup, purchase, sale, backup, restart, login and restore",
  );
}
(async () => {
  const demo = process.argv.includes("--demo");
  for (const chrome of demo ? [false] : [false, true]) {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "aartha-check-"));
    try {
      await check(chrome, demo);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
})();
