const fs = require("fs"),
  vm = require("vm"),
  assert = require("assert/strict"),
  path = require("path");

const os = require("node:os");
const src = (name) => fs.readFileSync(name, "utf8");
let dir,
  chromeHandle,
  passphrase,
  corruptRead = false,
  failSafety = false;
async function start(chrome = false, password = passphrase, drive) {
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
      invoke: (k, ...args) => {
        if (
          failSafety &&
          k === "record" &&
          args[1]?.startsWith("AARTHA_Safety_") &&
          args[2] !== undefined
        )
          throw Error("Simulated disk full");
        const result = handlers[k]({ senderFrame: frame }, ...args);
        if (
          corruptRead &&
          k === "record" &&
          args[1]?.startsWith("AARTHA_Safety_") &&
          args[2] === undefined
        )
          return result.then((text) => (text === null ? null : "truncated"));
        return result;
      },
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
    btoa,
    ask: async () => password,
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
      removeEntry: async (name) => fs.unlinkSync(path.join(dir, name)),
      queryPermission: async () => "granted",
      async getFileHandle(name, { create = false } = {}) {
        const file = path.join(dir, name);
        if (failSafety && create && name.startsWith("AARTHA_Safety_"))
          throw Error("Simulated disk full");
        if (!create && !fs.existsSync(file))
          throw new DOMException("missing", "NotFoundError");
        return {
          getFile: async () =>
            new Blob([
              corruptRead && name.startsWith("AARTHA_Safety_")
                ? "truncated"
                : fs.readFileSync(file),
            ]),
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
  vm.runInContext(
    src("src/vault.js") +
      ";const openVault=Vault.open;Vault.open=h=>openVault(h,ask)",
    ctx,
  );
  vm.runInContext(
    src("src/protection.js") + ";window.Protection=Protection",
    ctx,
  );
  for (const name of [...files, "src/folder.js", "src/browser-db.js"]) {
    vm.runInContext(
      name === "src/folder.js" ? src(name) : "{" + src(name) + "}",
      ctx,
    );
    await ready;
    Object.assign(ctx, window);
  }
  if (drive) {
    if (chrome)
      ctx.chrome = {
        runtime: {
          sendMessage: async (message) => ({
            value: await drive(message.drive),
          }),
        },
      };
    else handlers.drive = (_event, message) => drive(message);
  }
  const db = window.AARTHA_DB;
  await db.api("/api/status");
  return db;
}
async function check(chrome, demo) {
  chromeHandle = null;
  passphrase = crypto.randomUUID();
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
  const ownerCode = await db.backups.recoveryCode(passphrase, user.password);
  assert(ownerCode.startsWith("AARTHA-R1-"));
  await assert.rejects(
    db.backups.recoveryCode("Incorrect", user.password),
    /does not match/,
  );
  await assert.rejects(
    db.backups.recoveryCode(passphrase, "Wrong"),
    /does not match/,
  );
  const proof = await db.backups.receipt();
  assert((await db.backups.check(proof)).verified);
  const history = db.getState().commit_history;
  const first = history[0].operation;
  history[0].operation = "synthetic mismatch";
  await assert.rejects(db.backups.check(proof), /mismatch/);
  history[0].operation = first;
  const before = fs.readFileSync(path.join(dir, "AARTHA_DATA.json"), "utf8");
  const revision = db.getState().revision;
  const file = await db.createBackupFile();
  assert.equal(db.getState().revision, revision);
  assert.equal(
    fs.readFileSync(path.join(dir, "AARTHA_DATA.json"), "utf8"),
    before,
  );
  for (const name of fs.readdirSync(dir)) {
    const content = fs.readFileSync(path.join(dir, name), "utf8");
    for (const text of [
      user.company_name,
      passphrase,
      user.password,
      "Demo Customer A",
    ])
      assert(!content.includes(text), name);
  }
  const backup = fs.readFileSync(path.join(dir, file.split(" ")[0]));
  await db.api("/api/logout", "POST");
  await assert.rejects(db.api("/api/login", "POST", user), /Reconnect/);
  assert.equal(db.getState().users.length, 0);
  db = await start(chrome, ownerCode);
  await db.api("/api/login", "POST", user);
  assert.equal((await db.api("/api/bootstrap")).data.customers.length, 1);
  await db.api("/api/customers", "POST", { name: "Temporary" });
  const live = () =>
    fs.readFileSync(path.join(dir, "AARTHA_DATA.json"), "utf8");
  assert((await db.backups.check(proof)).verified);
  const saved = live();
  const restore = (bytes) =>
    db.api("/api/restore", "POST", { file_base64: bytes.toString("base64") });
  const damaged = JSON.parse(backup);
  damaged.data = (damaged.data[0] === "X" ? "Y" : "X") + damaged.data.slice(1);
  await assert.rejects(
    restore(Buffer.from(JSON.stringify(damaged))),
    /damaged/,
  );
  const badInvoice = structuredClone(db.getState());
  badInvoice.sales[0].total += 1;
  await assert.rejects(
    restore(Buffer.from(JSON.stringify(badInvoice))),
    /Bill total/,
  );
  const badJournal = structuredClone(db.getState());
  badJournal.journal_lines[0].debit += 0.01;
  await assert.rejects(
    restore(Buffer.from(JSON.stringify(badJournal))),
    /journal/i,
  );
  assert.equal(live(), saved);
  const lock = path.join(dir, "AARTHA_LOCK.json");
  fs.writeFileSync(lock, "other-session");
  await assert.rejects(
    db.api("/api/customers", "POST", { name: "Rejected" }),
    /locked/,
  );
  assert.equal(fs.readFileSync(lock, "utf8"), "other-session");
  fs.unlinkSync(lock);
  const reset = {
    confirmation: "RESET",
    backup_confirmed: true,
    password: user.password,
  };
  await db.api("/api/factory-reset/backup", "POST");
  failSafety = true;
  try {
    await assert.rejects(restore(backup), /disk full/);
    for (const route of ["/api/factory-reset", "/api/complete-reset"])
      await assert.rejects(db.api(route, "POST", reset), /disk full/);
  } finally {
    failSafety = false;
  }
  assert.equal(live(), saved);
  assert.equal(db.getState().customers.length, 2);
  corruptRead = true;
  try {
    await assert.rejects(restore(backup), /Disk verification failed/);
  } finally {
    corruptRead = false;
  }
  assert.equal(live(), saved);
  assert.equal(db.getState().customers.length, 2);
  await db.api("/api/restore", "POST", {
    file_base64: backup.toString("base64"),
  });
  await db.api("/api/login", "POST", user);
  assert.equal((await db.api("/api/bootstrap")).data.customers.length, 1);

  assert.equal((await db.api("/api/bootstrap")).data.products.length, 3);
  const safety = fs
    .readdirSync(dir)
    .find((name) => name.startsWith("AARTHA_Safety_"));
  assert.equal(
    (await db.parseBackupBytes(fs.readFileSync(path.join(dir, safety))))
      .customers.length,
    2,
  );
  const report = await db.api("/api/integrity");
  assert(report.history.some((r) => r.operation === "POST /api/sales"));
  assert(report.history.some((r) => r.operation === "POST /api/restore"));
  assert(report.journals > 0);
  if (!demo) {
    await assert.rejects(start(chrome, crypto.randomUUID()), /passphrase/);
    const other = await start(chrome);
    await other.api("/api/login", "POST", user);
    await db.api("/api/customers", "POST", { name: "Winning write" });
    const committed = live();
    await assert.rejects(
      other.writeAutomaticBackupToFolder(),
      /changed elsewhere/,
    );
    await assert.rejects(
      other.api("/api/customers", "POST", { name: "Stale write" }),
      /changed elsewhere/,
    );
    assert.equal(live(), committed);
    const auto = await db.writeAutomaticBackupToFolder();
    assert.equal(
      (await db.parseBackupBytes(fs.readFileSync(path.join(dir, auto.name))))
        .customers.length,
      2,
    );
    for (const route of ["/api/factory-reset", "/api/complete-reset"]) {
      await db.api("/api/factory-reset/backup", "POST");
      await db.api(route, "POST", reset);
      assert.equal(db.getState().customers.length, 0);
      await restore(backup);
      await db.api("/api/login", "POST", user);
    }
    const original = structuredClone(db.getState());
    await db.api("/api/companies", "POST", { name: "Second Company" });
    assert.equal(db.getState().customers.length, 0);
    await db.api("/api/companies/switch", "POST", { company_id: "company-1" });
    assert.equal(db.getState().customers.length, 1);
    const legacy = path.join(dir, "legacy");
    fs.mkdirSync(legacy);
    const parent = dir;
    dir = legacy;
    chromeHandle = null;
    try {
      fs.writeFileSync(
        path.join(dir, "AARTHA_DATA.json"),
        JSON.stringify(original),
      );
      const upgraded = await start(chrome);
      await upgraded.chooseFolder();
      await upgraded.api("/api/login", "POST", user);
      assert.equal(upgraded.getState().products.length, 3);
      assert.equal(JSON.parse(live()).format, "aartha-vault-v1");
      const first = fs
        .readdirSync(dir)
        .find((f) => f.startsWith("AARTHA_Backup_"));
      assert.equal(
        (
          await upgraded.parseBackupBytes(
            fs.readFileSync(path.join(dir, first)),
          )
        ).products.length,
        3,
      );
      await upgraded.api("/api/restore", "POST", {
        file_base64: backup.toString("base64"),
      });
    } finally {
      dir = parent;
    }
    console.log(
      "PASS encryption, corruption rejection, journal checks, failed safety writes, audit, contention, resets, multiple companies and migration",
    );
  }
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
      "Workspace passphrase",
      passphrase,
    );
  }
  console.log(
    chrome ? "Chrome" : "Desktop",
    "PASS setup, purchase, sale, backup, restart, login and restore",
  );
}
module.exports.fixture = async (directory, pass, chrome = false, drive) => {
  dir = directory;
  chromeHandle = null;
  passphrase = pass;
  return start(chrome, pass, drive);
};
if (require.main === module)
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
