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
  fs
    .readFileSync(name, "utf8")
    .replace(/(LICENSE_PUBLIC_KEY_SPKI=')[^']+/, "$1" + issuerSpki)
    .replace(/(CENTRAL_LICENSE=\{.*?spki:')[^']+/, "$1" + issuerSpki);

// Stands in for the license server. Nothing in this file reaches the real one.
const service = { online: true, trials: new Map(), installs: new Map(), status: "active", calls: [] };
let clock = 0;
const DAY = 86400000,
  nowMs = () => Date.now() + clock;
async function licenseServer(url, { body, headers }) {
  const request = JSON.parse(body),
    path = String(url).split("/license")[1];
  service.calls.push(path);
  if (!service.online) throw Error("offline");
  const lease = (extra) => {
    const at = new Date(nowMs()).toISOString();
    const payload = { product: request.product, installation_id: request.installation_id, status: service.status, issued_at: at, server_time: at, valid_until: new Date(nowMs() + 2 * DAY).toISOString(), ...extra };
    const signature = crypto2.sign("sha256", Buffer.from(JSON.stringify(payload)), { key: issuer.privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url");
    return { schema: "aartha-cloud-lease", key_id: "AARTHA-CLOUD-P256-01", payload, signature };
  };
  const answer = (value, status = 200) => ({ ok: status < 400, status, json: async () => value });
  if (path === "/trial") {
    assert.match(request.device_hash, /^[0-9a-f]{64}$/);
    if (!service.trials.has(request.device_hash)) service.trials.set(request.device_hash, nowMs() + 7 * DAY);
    const ends = service.trials.get(request.device_hash);
    if (nowMs() >= ends) return answer({ error: "The free trial on this computer has ended.", trial_ended: true }, 403);
    const expires_at = new Date(ends).toISOString();
    return answer({ lease: lease({ plan_type: "trial", expires_at, valid_until: expires_at }) });
  }
  if (path === "/enroll") {
    if (request.code !== "AAR-GOOD-CODE-0001") return answer({ error: "This activation code is invalid or has been replaced." }, 403);
    service.installs.set(request.installation_id, "token-" + service.installs.size);
  } else if (!service.installs.has(request.installation_id) || headers.Authorization !== "Bearer " + service.installs.get(request.installation_id)) {
    return answer({ error: "Installation is not registered or token is invalid." }, 401);
  }
  return answer({ device_token: service.installs.get(request.installation_id), lease: lease({ plan_type: "enterprise", client_name: "Test Client", expires_at: null }) });
}
function signedKey(installation_id, license_id, expires_at, key = issuer.privateKey) {
  const payload = { product: "AARTHA", installation_id, license_id, edition_code: "office", edition_name: "Office", expires_at };
  const signature = crypto2
    .sign("sha256", Buffer.from(JSON.stringify(payload)), { key, dsaEncoding: "ieee-p1363" })
    .toString("base64");
  const key_id = fs.readFileSync("src/browser-db.js", "utf8").match(/LICENSE_KEY_ID='([^']+)'/)[1];
  return { schema: "aartha-signed-license", key_id, payload, signature };
}
let dir;

const browserFolder = (root) => ({
  name: "Folder",
  queryPermission: async () => "granted",
  async getFileHandle(name, { create = false } = {}) {
    const file = path.join(root, name);
    if (!create && !fs.existsSync(file)) throw new DOMException("missing", "NotFoundError");
    return {
      getFile: async () => new Blob([fs.readFileSync(file)]),
      createWritable: async () => ({ write: async (data) => fs.writeFileSync(file, data), close: async () => {} }),
    };
  },
});

async function start({ desktop = true } = {}) {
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
                  if (k !== "folderHandle") storage.set(k, structuredClone(v));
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
    require: (n) => {
      if (n === "electron") return electron;
      const real = require(n);
      if (!real.createCloudLicenseManager) return real;
      const test = { publicKeySpki: issuerSpki, fetch: licenseServer, now: nowMs, deviceId: "TEST-COMPUTER" };
      return { ...real, createCloudLicenseManager: (options) => real.createCloudLicenseManager({ ...options, ...test }) };
    },
    fetch: licenseServer,
    AbortSignal,
    Date: class extends Date {
      constructor(...args) {
        super(...(args.length ? args : [nowMs()]));
      }
      static now() {
        return nowMs();
      }
    },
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
  if (!desktop) window.showDirectoryPicker = async () => browserFolder(dir);
  for (const name of [
    ...(desktop ? ["platforms/desktop/main.js", "platforms/desktop/preload.js"] : []),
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
    assert.equal(statusBefore.enrolled, false);
    assert.equal(statusBefore.state, "trial");
    await db.api("/api/logout", "POST");

    // Central license state lives in the desktop userData folder, not AARTHA_LICENSE.json.
    const statePath = path.join(dir, "aartha-cloud-license.json");
    const state = JSON.parse(fs.readFileSync(statePath, "utf8"));
    state.device_token = "device-token-test";
    state.lease = null;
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
  await checkTrial();
  await checkBrowser();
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
      for (const computer of service.trials.keys()) service.trials.set(computer, 0);
      fs.rmSync(path.join(dir, "aartha-cloud-license.json"));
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

const user = { username: "owner", password: "Owner-Pass-12345", company_name: "Test Company" };
const canSave = (db) => db.api("/api/customers", "POST", { name: "C" + Math.random() }).then(() => true, (error) => (assert.match(error.message, /read-only/), false));
const reset = () => {
  clock = 0;
  Object.assign(service, { online: true, status: "active", trials: new Map(), installs: new Map(), calls: [] });
};

// The trial cannot be restarted from this computer, and nothing works without one.
async function checkTrial() {
  reset();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "aartha-trial-"));
  const licenseFile = path.join(dir, "AARTHA_LICENSE.json"),
    stateFile = path.join(dir, "aartha-cloud-license.json");
  try {
    service.online = false;
    let db = await start();
    await db.chooseFolder();
    await db.api("/api/setup", "POST", user);
    assert.equal(await canSave(db), false, "no trial without the server");
    assert.match((await db.api("/api/license/status")).reason, /Connect to the internet/);
    service.online = true;
    assert.equal((await db.api("/api/license/central/sync", "POST", {})).state, "trial");
    assert.equal(await canSave(db), true);
    service.online = false;
    const again = async () => {
      db = await start();
      await db.api("/api/login", "POST", user);
      return canSave(db);
    };
    clock = 6 * DAY;
    assert.equal(await again(), true, "the trial works offline once started");
    clock = 8 * DAY;
    assert.equal(await again(), false);
    service.online = true;
    // Edit the old date, then delete every license file.
    fs.writeFileSync(licenseFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(licenseFile)), trial_started_at: new Date(nowMs()).toISOString() }));
    assert.equal(await again(), false, "editing the date does nothing");
    fs.rmSync(stateFile);
    fs.rmSync(licenseFile);
    assert.equal(await again(), false, "deleting the files does nothing");
    assert.equal((await db.api("/api/license/status")).state, "trial-expired");
    // A trial record copied from elsewhere or written by hand is not accepted.
    const state = JSON.parse(fs.readFileSync(stateFile));
    state.lease = { schema: "aartha-cloud-lease", key_id: "AARTHA-CLOUD-P256-01", signature: "AAAA", payload: { product: "business-suite", plan_type: "trial", status: "active", installation_id: state.installation_id, expires_at: "2999-01-01", valid_until: "2999-01-01" } };
    fs.writeFileSync(stateFile, JSON.stringify(state));
    assert.equal(await again(), false, "a made-up trial is refused");
    delete state.lease;
    fs.writeFileSync(stateFile, JSON.stringify(state));
    db = await start();
    await db.api("/api/login", "POST", user);
    await assert.rejects(db.api("/api/license/central/enroll", "POST", { code: "AAR-WRON-GCOD-0001" }), /invalid/);
    assert.equal((await db.api("/api/license/central/enroll", "POST", { code: "AAR-GOOD-CODE-0001" })).state, "active");
    assert.equal(await canSave(db), true);
    const backup = await db.createBackupFile();
    assert.match(backup, /AARTHA_Backup_/);
    console.log("PASS trial starts on the server and cannot be restarted");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// Chrome and the web app: an activation code is needed, and it is checked.
async function checkBrowser() {
  reset();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "aartha-browser-"));
  const file = path.join(dir, "AARTHA_LICENSE.json");
  try {
    const db = await start({ desktop: false });
    await db.chooseFolder();
    await db.api("/api/setup", "POST", user);
    const status = () => db.api("/api/license/status");
    assert.equal((await status()).state, "unlicensed");
    assert.equal(await canSave(db), false);
    assert.deepEqual(service.calls, [], "browsers do not ask for a trial");
    await assert.rejects(db.api("/api/license/central/enroll", "POST", { code: "AAR-WRON-GCOD-0001" }), /invalid/);
    assert.equal((await db.api("/api/license/central/enroll", "POST", { code: "AAR-GOOD-CODE-0001" })).state, "active");
    assert.equal(await canSave(db), true);
    const record = JSON.parse(fs.readFileSync(file));
    // Changing any signed value breaks the signature.
    fs.writeFileSync(file, JSON.stringify({ ...record, central: { ...record.central, lease: { ...record.central.lease, payload: { ...record.central.lease.payload, valid_until: "2999-01-01" } } } }));
    await db.chooseFolder();
    assert.equal((await status()).state, "invalid");
    fs.writeFileSync(file, JSON.stringify(record));
    await db.chooseFolder();
    service.online = false;
    clock = 3 * DAY;
    assert.equal((await status()).state, "offline-expired");
    clock = -DAY;
    assert.equal((await status()).state, "clock_tampered");
    clock = 3 * DAY;
    service.online = true;
    await db.api("/api/license/central/sync", "POST", {});
    assert.equal((await status()).state, "active");
    service.status = "suspended";
    await db.api("/api/license/central/sync", "POST", {});
    assert.equal((await status()).state, "suspended");
    await db.api("/api/login", "POST", user);
    assert.equal(await canSave(db), false);
    service.status = "active";
    service.installs.clear();
    await assert.rejects(db.api("/api/license/central/sync", "POST", {}), /not registered/);
    assert.equal((await status()).state, "revoked", "removing it in superadmin locks it");
    console.log("PASS browser workspaces need a valid activation");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
