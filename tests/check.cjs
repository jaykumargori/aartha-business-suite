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
      removeEntry: async name=>fs.unlinkSync(path.join(dir,name)),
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
  for (const name of ["src/browser-db.js", "src/app.js", "src/registers.js", "src/accounting-extension.js", "src/users-permissions.js"]) {
    new vm.Script(src(name), { filename: name });
  }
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
  if (!chrome) {
    const {snapshot,digest} = require("../platforms/desktop/updates");
    await snapshot(dir,path.join(dir,"test-recovery"),{
      name:"AARTHA_DATA.json",hash:digest(JSON.stringify(db.getState()))
    });
    fs.rmSync(path.join(dir,"test-recovery"),{recursive:true});
  }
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

  // Company module activation, role permissions, per-user overrides and audit history.
  const access = await db.api("/api/access-control");
  const config = access.config;
  const existingPolicy = await db.api("/api/policies", "POST", {
    policy_type: "Mediclaim",
    policy_name: "Preserved Mediclaim Test",
    sum_insured: 500000,
    premium: 12000,
  });
  config.modules.mediclaim = false;
  config.roles.staff.expenses.view = true;
  config.roles.staff.expenses.export = false;
  assert.equal((await db.api("/api/bootstrap")).user.permissions.actions.expenses.export, true);
  config.roles.staff.expenses.create = true;
  await db.api("/api/access-control", "POST", { config, reason: "Test module configuration" });
  const hiddenModuleBoot = await db.api("/api/bootstrap");
  assert.equal(hiddenModuleBoot.data.policies.some((x) => x.id === existingPolicy.id), false);
  config.modules.mediclaim = true;
  await db.api("/api/access-control", "POST", { config, reason: "Verify module data retention" });
  const restoredModuleBoot = await db.api("/api/bootstrap");
  assert.equal(restoredModuleBoot.data.policies.some((x) => x.id === existingPolicy.id), true);
  config.modules.mediclaim = false;
  await db.api("/api/access-control", "POST", { config, reason: "Restore disabled module test state" });
  await assert.rejects(
    db.api("/api/policies", "POST", { policy_type: "Mediclaim", policy_name: "Blocked test" }),
    /Access denied/,
  );
  const staff = { username: "staff-test", password: "Staff-Pass-12345" };
  const created = await db.api("/api/users", "POST", {
    ...staff,
    display_name: "Test Staff",
    reason: "New team member",
    role: "Staff",
  });
  await db.api("/api/logout", "POST");
  await db.api("/api/login", "POST", staff);
  await assert.rejects(db.api("/api/companies","DELETE",{}), /Owner or Admin/);
  let staffBoot = await db.api("/api/bootstrap");
  assert.equal(staffBoot.user.permissions.modules.expenses, true);
  assert.equal(staffBoot.user.permissions.actions.expenses.export, false);
  assert.equal(staffBoot.user.permissions.modules.mediclaim, false);
  assert.equal(staffBoot.metrics.sales_count, 0);
  assert.equal(staffBoot.metrics.purchase_count, 0);
  assert.equal(staffBoot.metrics.receivables, 0);
  assert.equal(staffBoot.metrics.payables, 0);
  assert.equal(staffBoot.metrics.cash_bank, 0);
  assert.equal(staffBoot.data.recent_sales.length, 0);
  assert.equal(staffBoot.data.recent_purchases.length, 0);
  assert.ok(staffBoot.data.accounts.every((x) => x.opening_balance === 0 && x.closing_balance === 0));
  assert.equal(staffBoot.data.journal_entries.length, 0);
  assert.equal(staffBoot.data.journal_lines.length, 0);
  await db.api("/api/expenses", "POST", {
    amount: 100,
    paid: 100,
    category: "Testing",
    description: "Permission test",
    method: "Cash",
    account: "Cash",
  });
  await assert.rejects(db.api("/api/access-control"), /Owner or Admin/);
  await db.api("/api/logout", "POST");
  await db.api("/api/login", "POST", user);
  await db.api("/api/users/" + created.id, "PATCH", {
    permission_overrides: { expenses: { create: "deny" } },
    reason: "Test per-user restriction",
  });
  await db.api("/api/logout", "POST");
  await db.api("/api/login", "POST", staff);
  await assert.rejects(
    db.api("/api/expenses", "POST", { amount: 50, paid: 50, category: "Testing" }),
    /Access denied/,
  );
  await db.api("/api/logout", "POST");
  await db.api("/api/login", "POST", user);
  const accessAudit = await db.api("/api/access-control");
  assert.ok(accessAudit.audit.some((x) => x.action === "USER_CREATED" && x.reason === "New team member"));
  assert.ok(accessAudit.audit.some((x) => x.action === "USER_UPDATED"));
  if (!demo) {
    const job = await db.api("/api/service-jobs", "POST", {
      customer_name: "Test job",
      customer_phone: "9999998888",
      device: "Laptop",
    });
    const endpoint = "/api/service-jobs/" + job.id;
    await db.api(endpoint, "PATCH", {
      status: "Ready",
      expected_status: "Received",
    });
    await assert.rejects(
      db.api(endpoint, "PATCH", {
        status: "Delivered",
        expected_status: "Received",
      }),
      /status changed/,
    );
    await db.api(endpoint, "PATCH", {
      status: "Delivered",
      expected_status: "Ready",
    });
    assert.equal(db.getState().service_job_events.at(-1).status, "Delivered");
    const initial = await db.api("/api/bootstrap");
    const other = await db.api("/api/companies", "POST", {
      name: "Temporary company",
    });
    const deletion = {
      company_id: other.active_company_id,
      confirmation: "Temporary company",
    };
    await assert.rejects(
      db.api("/api/companies", "DELETE", deletion),
      /inactive/,
    );
    assert.equal(
      (await db.api("/api/bootstrap")).user.permissions.modules.mediclaim,
      true,
    );
    await db.api("/api/companies/switch", "POST", {
      company_id: initial.active_company_id,
    });
    assert.equal(
      (await db.api("/api/bootstrap")).user.permissions.modules.mediclaim,
      false,
    );
    await assert.rejects(
      db.api("/api/companies", "DELETE", {
        ...deletion,
        confirmation: "Wrong",
      }),
      /exact/,
    );
    const filename = (await db.api("/api/companies")).companies.find(
      (c) => c.id === deletion.company_id,
    ).data_file;
    const raw = fs.readFileSync(path.join(dir, filename));
    const registryPath = path.join(dir, "AARTHA_COMPANIES.json");
    const originalRegistry = fs.readFileSync(registryPath);
    const changed = JSON.parse(originalRegistry);
    changed.companies.pop();
    fs.writeFileSync(registryPath, JSON.stringify(changed));
    await assert.rejects(
      db.api("/api/companies", "DELETE", deletion),
      /list changed/,
    );
    assert.deepEqual(fs.readFileSync(path.join(dir, filename)), raw);
    fs.writeFileSync(registryPath, originalRegistry);
    const result = await db.api("/api/companies", "DELETE", deletion);
    assert.deepEqual(fs.readFileSync(path.join(dir, result.backup)), raw);
    assert.ok(!fs.existsSync(path.join(dir, filename)));
    db = await start(chrome);
    await db.api("/api/login", "POST", user);
    const after = await db.api("/api/bootstrap");
    assert.equal(after.companies.length, 1);
    assert.equal(after.data.service_jobs.at(-1).status, "Delivered");
    assert.equal(after.company.name, user.company_name);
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
