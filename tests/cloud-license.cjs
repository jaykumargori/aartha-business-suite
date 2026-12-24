// Central license overlay test for the Business Suite desktop runtime.
// Verifies that a locally cached enrolled/revoked state is enforced through
// the existing renderer mutation gate without touching company data.
const fs = require("fs"),
  vm = require("vm"),
  assert = require("assert/strict"),
  path = require("path"),
  os = require("node:os");

const crypto2 = require("node:crypto");

// Test-only issuer key, swapped in for the real public key.
const issuer = crypto2.generateKeyPairSync("ec", { namedCurve: "P-256" });
const issuerSpki = issuer.publicKey.export({ type: "spki", format: "der" }).toString("base64");
const src = (name) =>
  fs.readFileSync(name, "utf8").replace(/(LICENSE_PUBLIC_KEY_SPKI=')[^']+/, "$1" + issuerSpki);
function signedKey(installation_id, license_id, expires_at, key = issuer.privateKey) {
  const payload = { product: "AARTHA", installation_id, license_id, edition_code: "office", edition_name: "Office", expires_at };
  const signature = crypto2
    .sign("sha256", Buffer.from(JSON.stringify(payload)), { key, dsaEncoding: "ieee-p1363" })
    .toString("base64");
  const key_id = fs.readFileSync("src/browser-db.js", "utf8").match(/LICENSE_KEY_ID='([^']+)'/)[1];
  return { schema: "aartha-signed-license", key_id, payload, signature };
}
let dir;

async function start() {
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
                    result: k === "folderHandle" ? null : structuredClone(storage.get(k)),
                  };
                  queueMicrotask(() => r.onsuccess());
                  return r;
                },
                put(v, k) {
                  storage.set(k, structuredClone(v));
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
  for (const name of ["src/browser-db.js", "src/app.js", "src/accounting-extension.js", "src/users-permissions.js"]) {
    new vm.Script(src(name), { filename: name });
  }
  for (const name of [
    "platforms/desktop/main.js",
    "platforms/desktop/preload.js",
    "src/folder.js",
    "src/browser-db.js",
  ]) {
    vm.runInContext(name === "src/folder.js" ? src(name) : "{" + src(name) + "}", ctx);
    await ready;
    Object.assign(ctx, window);
  }
  const db = window.AARTHA_DB;
  await db.api("/api/status");
  return db;
}

(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "aartha-cloud-bs-"));
  try {
    let db = await start();
    await db.chooseFolder();
    const user = {
      username: "owner",
      password: "Owner-Pass-12345",
      company_name: "Test Company",
    };
    await db.api("/api/setup", "POST", user);
    await db.api("/api/customers", "POST", { name: "Existing Customer" });
    const statusBefore = await db.api("/api/license/status");
    assert.equal(statusBefore.enrolled, undefined);
    assert.notEqual(statusBefore.source, "central");
    await db.api("/api/logout", "POST");

    // Central license state lives in the desktop userData folder, not AARTHA_LICENSE.json.
    const statePath = path.join(dir, "aartha-cloud-license.json");
    const state = JSON.parse(fs.readFileSync(statePath, "utf8"));
    state.device_token = "device-token-test";
    state.access_revoked = "This installation is no longer authorized by the license server.";
    fs.writeFileSync(statePath, JSON.stringify(state));
    const legacyLicense = fs.readFileSync(path.join(dir, "AARTHA_LICENSE.json"), "utf8");
    assert.equal(legacyLicense.includes("device-token-test"), false);
    assert.equal(legacyLicense.includes("aartha-cloud-lease"), false);

    db = await start();
    // Signing in remains possible on a locked installation so data can be viewed/exported.
    await db.api("/api/login", "POST", user);
    const boot = await db.api("/api/bootstrap");
    assert.equal(boot.license.source, "central");
    assert.equal(boot.license.enrolled, true);
    assert.equal(boot.license.locked, true);
    assert.equal(boot.license.state, "revoked");
    assert.equal(boot.company.name, "Test Company");
    assert.equal(boot.data.customers.some((x) => x.name === "Existing Customer"), true);

    const status = await db.api("/api/license/status");
    assert.equal(status.locked, true);

    // Mutations are blocked while the central license is locked.
    await assert.rejects(
      db.api("/api/customers", "POST", { name: "Blocked Customer" }),
      /read-only/i,
    );
    await assert.rejects(
      db.api("/api/company", "POST", { name: "Hacked" }),
      /read-only/i,
    );

    // Read-only access and backups stay available; existing data is untouched.
    const after = await db.api("/api/bootstrap");
    assert.equal(after.data.customers.some((x) => x.name === "Blocked Customer"), false);
    assert.equal(after.company.name, "Test Company");
    const file = await db.createBackupFile();
    assert.match(file, /AARTHA_Backup_/);
    assert.equal(fs.readFileSync(path.join(dir, "AARTHA_DATA.json"), "utf8").includes("Blocked Customer"), false);
    console.log("PASS central license lock, metadata isolation and read-only access");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  await checkReactivation();
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

// An expired pre-superadmin installation can be reactivated before signing in.
async function checkReactivation() {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "aartha-reactivate-"));
  const day = 86400000,
    iso = (offset) => new Date(Date.now() + offset * day).toISOString();
  try {
    let db = await start();
    await db.chooseFolder();
    const user = { username: "owner", password: "Owner-Pass-12345", company_name: "Test Company" };
    await db.api("/api/setup", "POST", user);
    const activate = (license) => db.api("/api/license/activate", "POST", { license });
    const id = (await db.api("/api/status")).license.installation_id;
    await db.api("/api/logout", "POST");
    // A working installation still needs an administrator.
    await assert.rejects(activate(signedKey(id, "L1", iso(30))), /Administrator login/);

    const file = path.join(dir, "AARTHA_LICENSE.json");
    for (const activation of [null, signedKey(id, "OLD", iso(-1))]) {
      const record = JSON.parse(fs.readFileSync(file, "utf8"));
      fs.writeFileSync(file, JSON.stringify({ ...record, activation, consumed_license_ids: ["OLD"], trial_started_at: iso(-30) }));
      const before = fs.readFileSync(path.join(dir, "AARTHA_DATA.json"), "utf8");
      db = await start();
      const locked = (await db.api("/api/status")).license;
      assert.equal(locked.state, activation ? "expired" : "trial-expired");
      assert.equal(locked.installation_id, id);
      await assert.rejects(activate(signedKey("another-installation", "L2", iso(30))), /different AARTHA installation/);
      await assert.rejects(activate(signedKey(id, "L2", iso(-1))), /expired/);
      await assert.rejects(
        activate(signedKey(id, "L2", iso(30), crypto2.generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey)),
        /signature/,
      );
      await assert.rejects(activate(signedKey(id, "OLD", iso(30))), /already been activated/);
      assert.equal((await db.api("/api/status")).license.locked ?? true, true);
      const next = activation ? "NEW2" : "NEW1";
      assert.equal((await activate(signedKey(id, next, iso(30)))).state, "active");
      assert.equal(fs.readFileSync(path.join(dir, "AARTHA_DATA.json"), "utf8"), before);
      // Activation does not sign anyone in, and survives a restart.
      await assert.rejects(db.api("/api/bootstrap"), /sign in/i);
      db = await start();
      await db.api("/api/login", "POST", user);
      await db.api("/api/customers", "POST", { name: "After " + next });
      await db.api("/api/logout", "POST");
    }
    console.log("PASS expired installation reactivates before sign-in");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
