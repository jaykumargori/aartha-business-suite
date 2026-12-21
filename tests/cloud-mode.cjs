// Client Cloud Mode tests. Runs the browser database adapter in a VM against
// an in-memory fake of the AARTHA Cloud API contract.
const fs = require("node:fs"),
  vm = require("node:vm"),
  assert = require("node:assert/strict"),
  path = require("node:path"),
  { webcrypto } = require("node:crypto");

const root = path.resolve(__dirname, "..");
const read = (name) => fs.readFileSync(path.join(root, name), "utf8");
const now = () => new Date().toISOString();

function makeServer() {
  const server = {
    calls: [],
    codes: { "CLD-TEST-CODE-0001": { used: false } },
    accounts: [],
    sessions: new Map(),
    workspace: { id: "ws_test", client_id: "client_1", name: "Test Client", active_company_id: "", revision: 1, created_at: now(), updated_at: now() },
    companies: new Map(),
    licenseState: "active",
    tokenSeq: 0,
  };
  const accountView = (a) => ({
    id: a.id,
    email: a.email,
    name: a.name,
    client_id: "client_1",
    client_name: "Test Client",
    workspace_id: server.workspace.id,
    workspace_name: server.workspace.name,
    role: a.role || "owner",
  });
  const workspaceView = () => ({ ...server.workspace });
  const companyMeta = (c) => ({ id: c.id, name: c.name, revision: c.revision, created_at: c.created_at, updated_at: c.updated_at });
  const companies = () => [...server.companies.values()].map(companyMeta);
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const auth = (headers) => {
    const m = String(headers.authorization || headers.Authorization || "").match(/^Bearer\s+(.+)$/);
    if (!m || !server.sessions.has(m[1])) return null;
    return server.sessions.get(m[1]);
  };
  server.seedSession = (token, email = "cloud@test.com") => {
    let acc = server.accounts.find((a) => a.email === email);
    if (!acc) {
      acc = { id: "acc_seed", email, name: "Seed User", password: "SeedPassword123", role: "owner" };
      server.accounts.push(acc);
    }
    server.sessions.set(token, acc);
    return acc;
  };
  server.fetch = async (input, options = {}) => {
    const url = new URL(String(input), "https://aarthabusinesssuite.com");
    const method = String(options.method || "GET").toUpperCase();
    const prefix = "/api/cloud";
    if (!url.pathname.startsWith(prefix)) throw new Error("Unexpected fetch URL: " + input);
    const route = url.pathname.slice(prefix.length) || "/";
    const headers = options.headers || {};
    const body = options.body ? JSON.parse(options.body) : {};
    server.calls.push({ method, route, url: url.toString(), auth: !!headers.Authorization });
    if (route === "/auth/setup" && method === "POST") {
      const codeRow = server.codes[String(body.code || "").trim()];
      if (!codeRow || codeRow.used) return json({ error: "This cloud access code is invalid or has been used." }, 403);
      if (server.licenseState !== "active") return json({ error: "The Business Suite license is not active for Cloud storage." }, 403);
      if (server.accounts.some((a) => a.email === String(body.email || "").trim().toLowerCase())) return json({ error: "A cloud account already exists for this email." }, 409);
      codeRow.used = true;
      const acc = { id: "acc_1", email: String(body.email || "").trim().toLowerCase(), name: String(body.name || ""), password: String(body.password || ""), role: "owner" };
      server.accounts.push(acc);
      const token = "tok_" + ++server.tokenSeq;
      server.sessions.set(token, acc);
      return json({ ok: true, token, account: accountView(acc), workspace: workspaceView(), companies: companies() }, 201);
    }
    if (route === "/auth/login" && method === "POST") {
      const acc = server.accounts.find((a) => a.email === String(body.email || "").trim().toLowerCase() && a.password === String(body.password || ""));
      if (!acc) return json({ error: "Email or password is incorrect." }, 401);
      const token = "tok_" + ++server.tokenSeq;
      server.sessions.set(token, acc);
      return json({ ok: true, token, account: accountView(acc), workspace: workspaceView() });
    }
    if (route === "/auth/logout" && method === "POST") {
      const m = String(headers.Authorization || "").match(/^Bearer\s+(.+)$/);
      if (m) server.sessions.delete(m[1]);
      return json({ ok: true });
    }
    const acc = auth(headers);
    if (!acc) return json({ error: "Sign in to your AARTHA Cloud workspace." }, 401);
    if (route === "/auth/me" && method === "GET") return json({ account: accountView(acc), workspace: workspaceView(), companies: companies(), license_state: server.licenseState });
    if (route === "/workspace" && method === "GET") return json({ account: accountView(acc), workspace: workspaceView(), companies: companies(), license_state: server.licenseState });
    if (route === "/auth/verify" && method === "POST") return body.password === acc.password ? json({ ok: true }) : json({ error: "Cloud account password is incorrect." }, 403);
    if (route === "/workspace" && method === "PUT") {
      if (server.licenseState !== "active") return json({ error: "The Business Suite license is " + server.licenseState + ". Cloud data is read-only until the license is active again." }, 403);
      const id = String(body.active_company_id || "");
      if (!server.companies.has(id)) return json({ error: "Company not found in this workspace." }, 404);
      server.workspace.active_company_id = id;
      server.workspace.revision++;
      server.workspace.updated_at = now();
      return json({ ok: true, workspace: workspaceView() });
    }
    const match = route.match(/^\/companies\/([^/]+)$/);
    if (match) {
      const id = decodeURIComponent(match[1]);
      if (method === "GET") {
        const row = server.companies.get(id);
        if (!row) return json({ error: "Company not found." }, 404);
        return json({ company: { ...companyMeta(row), data: row.data } });
      }
      if (method === "PUT") {
        if (server.licenseState !== "active") return json({ error: "The Business Suite license is " + server.licenseState + ". Cloud data is read-only until the license is active again." }, 403);
        if (!body.data || typeof body.data !== "object" || Array.isArray(body.data)) return json({ error: "Company data must be a JavaScript object." }, 400);
        const base = body.base_revision === undefined || body.base_revision === null ? 0 : Number(body.base_revision);
        const existing = server.companies.get(id);
        if (existing && existing.revision !== base) return json({ error: "This company was changed on another device. Refresh the workspace and try again.", code: "revision_conflict", revision: existing.revision, updated_at: existing.updated_at }, 409);
        if (!existing && base > 0) return json({ error: "Company not found in this workspace.", code: "revision_conflict" }, 404);
        const name = String(body.name || existing?.name || "Company");
        const revision = existing ? existing.revision + 1 : 1;
        const row = { id, name, revision, data: structuredClone(body.data), created_at: existing?.created_at || now(), updated_at: now() };
        server.companies.set(id, row);
        if (!server.workspace.active_company_id || server.workspace.active_company_id === id) {
          server.workspace.active_company_id = id;
          server.workspace.revision++;
        }
        return json({ ok: true, company: companyMeta(row) }, existing ? 200 : 201);
      }
      if (method === "DELETE") {
        if (server.licenseState !== "active") return json({ error: "The Business Suite license is " + server.licenseState + ". Cloud data is read-only until the license is active again." }, 403);
        if (!server.companies.has(id)) return json({ error: "Company not found." }, 404);
        if (server.workspace.active_company_id === id) return json({ error: "Switch to another company before deleting the active company." }, 400);
        if (server.companies.size <= 1) return json({ error: "At least one company is required." }, 400);
        server.companies.delete(id);
        server.workspace.revision++;
        server.workspace.updated_at = now();
        return json({ ok: true });
      }
    }
    return json({ error: "Not found." }, 404);
  };
  return server;
}

async function createContext({ server, mode = "local", token = "", localWorkspace = null, localSession = null, location = null }) {
  const idbStore = new Map();
  if (localWorkspace) idbStore.set("workspace", structuredClone(localWorkspace));
  const localStore = new Map();
  if (mode) localStore.set("aartha:storage-mode", mode);
  if (token) localStore.set("aartha:cloud-connection", JSON.stringify({ token }));
  const sessionStore = new Map();
  if (localSession) sessionStore.set("aartha-session", String(localSession));
  const window = {
    events: [],
    dispatchEvent(event) { this.events.push(event.type); return true; },
    addEventListener() {},
  };
  const indexedDB = {
    open() {
      const request = {
        result: {
          transaction() {
            const tx = {
              objectStore: () => ({
                get(k) {
                  const r = { result: structuredClone(idbStore.get(k)) };
                  queueMicrotask(() => r.onsuccess && r.onsuccess());
                  return r;
                },
                put(v, k) {
                  idbStore.set(k, structuredClone(v));
                  queueMicrotask(() => tx.oncomplete && tx.oncomplete());
                },
              }),
            };
            return tx;
          },
        },
      };
      queueMicrotask(() => request.onsuccess && request.onsuccess());
      return request;
    },
  };
  const ctx = vm.createContext({
    window,
    indexedDB,
    CustomEvent: class CustomEvent { constructor(type) { this.type = type; } },
    DOMException,
    console,
    TextEncoder,
    TextDecoder,
    crypto: webcrypto,
    atob,
    Blob,
    Response,
    CompressionStream,
    DecompressionStream,
    structuredClone,
    URL,
    fetch: (...args) => server.fetch(...args),
    navigator: {},
    URL: { createObjectURL: () => "blob:test", revokeObjectURL: () => {} },
    document: { createElement: () => ({ click() {}, set href(v) {}, set download(v) {} }) },
    location: location || { protocol: "file:", hostname: "", origin: "null", reload() {} },
    setTimeout,
    clearTimeout,
    localStorage: {
      getItem: (k) => (localStore.has(k) ? localStore.get(k) : null),
      setItem: (k, v) => localStore.set(k, String(v)),
      removeItem: (k) => localStore.delete(k),
    },
    sessionStorage: {
      getItem: (k) => (sessionStore.has(k) ? sessionStore.get(k) : null),
      setItem: (k, v) => sessionStore.set(k, String(v)),
      removeItem: (k) => sessionStore.delete(k),
    },
  });
  vm.runInContext(read("src/folder.js"), ctx, { filename: "src/folder.js" });
  vm.runInContext("{" + read("src/browser-db.js") + "}", ctx, { filename: "src/browser-db.js" });
  return { db: window.AARTHA_DB, window, localStore, idbStore };
}

async function run() {
  assert.equal(typeof fetch, "function", "Node fetch is required");

  // 1. Local mode regression: no cloud fetch, normal local setup status.
  {
    const server = makeServer();
    const { db } = await createContext({ server, mode: "local" });
    const status = await db.api("/api/status");
    assert.equal(status.cloud_mode, undefined, "local status must not report cloud mode");
    assert.equal(status.setup_required, true, "empty local workspace requires setup");
    assert.equal(server.calls.length, 0, "local mode must not call cloud API");
    assert.equal(db.isCloudMode(), false, "local mode flag");
  }

  // 2. Cloud mode: signed out -> setup -> save -> reload -> conflict -> read-only -> companies -> logout -> login.
  {
    const server = makeServer();
    const { db, window, localStore } = await createContext({ server, mode: "cloud" });
    const signedOut = await db.api("/api/status");
    assert.equal(signedOut.cloud_mode, true);
    assert.equal(signedOut.cloud_authenticated, false);
    await assert.rejects(() => db.api("/api/bootstrap"), /sign in/i);

    const setup = await db.api("/api/cloud/setup", "POST", { code: "CLD-TEST-CODE-0001", email: "cloud@test.com", name: "Cloud User", password: "CloudPass123" });
    assert.equal(setup.ok, true);
    assert.equal(setup.license_state, "active");
    assert.ok(localStore.get("aartha:cloud-connection"), "cloud token stored");
    assert.equal(server.calls[0].url.startsWith("https://aarthabusinesssuite.com/api/cloud/"), true, "desktop/offline origins use production cloud API");
    assert.equal(setup.workspace.name, "Test Client");

    const boot1 = await db.api("/api/bootstrap");
    assert.equal(boot1.cloud.account.email, "cloud@test.com");
    assert.equal(boot1.user.username, "cloud@test.com");
    assert.equal(boot1.user.role, "Owner");
    assert.equal(boot1.license.state, "active");
    assert.equal(boot1.companies.length, 1, "empty cloud workspace exposes a pending first company");
    assert.equal(boot1.companies[0].id, "company-1");

    await db.api("/api/company", "POST", { name: "Cloud Co", state: "Maharashtra" });
    let row = server.companies.get("company-1");
    assert.ok(row, "first save creates cloud company");
    assert.equal(row.revision, 1);
    assert.equal(row.name, "Cloud Co");
    assert.equal(row.data.company.name, "Cloud Co");
    assert.equal(server.workspace.active_company_id, "company-1");

    await db.api("/api/customers", "POST", { name: "Acme" });
    row = server.companies.get("company-1");
    assert.equal(row.revision, 2);
    assert.equal(row.data.customers.some((c) => c.name === "Acme"), true);

    const reloaded = await db.api("/api/bootstrap");
    assert.equal(reloaded.company.name, "Cloud Co");
    assert.equal(reloaded.data.customers.some((c) => c.name === "Acme"), true);
    assert.equal(reloaded.companies.find((c) => c.id === "company-1").revision, 2);

    // Simulate another device saving a newer revision, then attempt a local mutation.
    const remote = server.companies.get("company-1");
    remote.revision = 3;
    remote.data.customers.push({ id: 999, name: "Remote Customer" });
    remote.updated_at = now();
    await assert.rejects(() => db.api("/api/customers", "POST", { name: "Local After Remote" }), /another device/i);
    assert.equal(window.events.includes("aartha-cloud-conflict"), true, "conflict event dispatched");
    const afterConflict = await db.api("/api/bootstrap");
    assert.equal(afterConflict.data.customers.some((c) => c.name === "Remote Customer"), true, "latest server snapshot adopted");
    assert.equal(afterConflict.data.customers.some((c) => c.name === "Local After Remote"), false, "conflicting local write was not silently overwritten");
    assert.equal(server.companies.get("company-1").revision, 3, "server revision untouched by conflict");

    // Read-only licence: reads and backups remain available, writes blocked client-side.
    server.licenseState = "suspended";
    await db.api("/api/cloud/refresh", "POST", {});
    const readOnlyBoot = await db.api("/api/bootstrap");
    assert.equal(readOnlyBoot.license.state, "suspended");
    assert.equal(readOnlyBoot.license.locked, true);
    assert.equal(readOnlyBoot.data.customers.length >= 1, true, "cloud reads available while suspended");
    const writesBefore = [...server.calls].filter((c) => c.method !== "GET").length;
    await assert.rejects(() => db.api("/api/customers", "POST", { name: "Blocked Customer" }), /read-only/i);
    await assert.rejects(() => db.api("/api/restore", "POST", { file_base64: "e30=" }), /read-only/i);
    assert.equal([...server.calls].filter((c) => c.method !== "GET").length, writesBefore, "no cloud write sent while read-only");
    const backup = await db.backupBlob();
    assert.equal(backup.bytes > 0, true, "backup still available when read-only");
    const parsed = await db.parseBackupBytes(new Uint8Array(await backup.blob.arrayBuffer()));
    assert.equal(parsed.schema, "aartha-browser-db");
    assert.equal(parsed.company.name, "Cloud Co");

    server.licenseState = "active";
    await db.api("/api/cloud/refresh", "POST", {});

    // Multi-company: create, switch, delete inactive, block deleting active.
    await db.api("/api/companies", "POST", { name: "Second Co", gstin: "27ABCDE1234F1Z5" });
    let companies = await db.api("/api/companies");
    assert.equal(companies.companies.length, 2);
    const second = companies.companies.find((c) => c.name === "Second Co");
    assert.ok(second && second.active, "new company becomes active");
    assert.equal(companies.active_company_id, second.id);
    assert.equal(server.workspace.active_company_id, second.id, "workspace active company synced to cloud");
    await assert.rejects(() => db.api("/api/companies", "DELETE", { company_id: second.id, confirmation: "Second Co" }), /another company/i);
    await db.api("/api/companies/switch", "POST", { company_id: "company-1" });
    const switched = await db.api("/api/bootstrap");
    assert.equal(switched.active_company_id, "company-1");
    assert.equal(switched.company.name, "Cloud Co");
    assert.equal(server.workspace.active_company_id, "company-1");
    const deleted = await db.api("/api/companies", "DELETE", { company_id: second.id, confirmation: "Second Co" });
    assert.equal(deleted.cloud, true);
    companies = await db.api("/api/companies");
    assert.equal(companies.companies.length, 1);

    // Logout clears token and blocks bootstrap; login restores the saved workspace.
    await db.api("/api/cloud/logout", "POST", {});
    assert.equal(localStore.get("aartha:cloud-connection"), undefined, "cloud token cleared on logout");
    const afterLogout = await db.api("/api/status");
    assert.equal(afterLogout.cloud_authenticated, false);
    await assert.rejects(() => db.api("/api/bootstrap"), /sign in/i);
    const login = await db.api("/api/cloud/login", "POST", { email: "cloud@test.com", password: "CloudPass123" });
    assert.equal(login.ok, true);
    const afterLogin = await db.api("/api/bootstrap");
    assert.equal(afterLogin.company.name, "Cloud Co");
    assert.equal(afterLogin.data.customers.some((c) => c.name === "Remote Customer"), true);

    // Restoring a local backup into Cloud strips local logins/licenses and keeps cloud auth working.
    const restoreBase64 = Buffer.from(await backup.blob.arrayBuffer()).toString("base64");
    await db.api("/api/restore", "POST", { file_base64: restoreBase64 });
    const restoredBoot = await db.api("/api/bootstrap");
    assert.equal(restoredBoot.company.name, "Cloud Co");
    assert.equal(restoredBoot.user.role, "Owner");
    assert.equal(restoredBoot.data.users.length, 0, "cloud workspace never exposes local login accounts");
    assert.equal(server.companies.get("company-1").data.users.length, 0, "restored cloud snapshot has no local credentials");

    // Factory reset verifies the cloud account password and keeps cloud auth working.
    const backupForReset = await db.api("/api/factory-reset/backup", "POST", {});
    assert.equal(backupForReset.ok, true);
    await assert.rejects(
      () => db.api("/api/factory-reset", "POST", { password: "WrongPassword", confirmation: "RESET", backup_confirmed: true }),
      /password is incorrect/i,
    );
    const resetResult = await db.api("/api/factory-reset", "POST", { password: "CloudPass123", confirmation: "RESET", backup_confirmed: true });
    assert.equal(resetResult.ok, true);
    const resetBoot = await db.api("/api/bootstrap");
    assert.equal(resetBoot.user.role, "Owner", "cloud owner remains signed in after reset");
    assert.equal(resetBoot.data.customers.length, 0, "reset cleared business records");
    assert.equal(resetBoot.company.name, "Cloud Co", "reset kept company identity");
    await assert.rejects(() => db.api("/api/complete-reset", "POST", {}), /not available/i);
    await assert.rejects(() => db.api("/api/cloud/migrate-local", "POST", {}), /already has a company/i);


    await db.api("/api/cloud/logout", "POST", {});
  }

  // 3. Local-to-cloud migration uploads the local snapshot without changing local storage.
  {
    const server = makeServer();
    server.workspace.name = "Migration Client";
    server.seedSession("tok_seed");
    const localWorkspace = {
      schema: "aartha-browser-db",
      version: 2,
      revision: 4,
      updated_at: now(),
      company: { id: 1, name: "Local Co", gstin: "", phone: "", email: "", address: "", state: "Delhi", currency: "INR" },
      users: [{ id: 1, username: "admin", password_hash: "hash", salt: "salt", role: "Owner", display_name: "Local Owner", active: 1 }],
      customers: [{ id: 1, name: "Local Customer" }],
    };
    const { db, localStore, idbStore } = await createContext({ server, mode: "cloud", token: "tok_seed", localWorkspace, localSession: 1 });
    const before = await db.api("/api/bootstrap");
    assert.equal(before.cloud.account.email, "cloud@test.com");
    assert.equal(before.companies.length, 1);
    assert.equal(server.companies.size, 0);
    const migrated = await db.api("/api/cloud/migrate-local", "POST", {});
    assert.equal(migrated.ok, true);
    assert.equal(migrated.company_name, "Local Co");
    const after = await db.api("/api/bootstrap");
    assert.equal(after.company.name, "Local Co");
    assert.equal(after.data.customers.some((c) => c.name === "Local Customer"), true);
    assert.equal(after.companies[0].name, "Local Co");
    assert.equal(server.companies.size, 1);
    assert.equal(after.data.users.length, 0, "uploaded cloud snapshot excludes local logins");
    const uploaded = server.companies.get(migrated.company_id);
    assert.equal(uploaded.data.users.length, 0, "stored cloud snapshot has no local password hashes");
    assert.equal(uploaded.data.customers.some((c) => c.name === "Local Customer"), true);
    await assert.rejects(() => db.api("/api/cloud/migrate-local", "POST", {}), /already has a company/i);
    assert.equal(idbStore.get("workspace").company.name, "Local Co", "local IndexedDB workspace left intact");
    assert.equal(idbStore.get("workspace").revision, 4, "local workspace revision unchanged");
    assert.equal(localStore.get("aartha:storage-mode"), "cloud");
    assert.equal(JSON.parse(localStore.get("aartha:cloud-connection")).token, "tok_seed");
  }

  // 4. Expired session on boot clears the token and reports signed out.
  {
    const server = makeServer();
    const { db, localStore } = await createContext({ server, mode: "cloud", token: "tok_expired" });
    const status = await db.api("/api/status");
    assert.equal(status.cloud_mode, true);
    assert.equal(status.cloud_authenticated, false);
    assert.match(status.cloud.connection_error, /sign in/i);
    assert.equal(localStore.get("aartha:cloud-connection"), undefined);
  }

  // 5. Cloud member accounts map to Manager, not local Admin; local credentials stay hidden.
  {
    const server = makeServer();
    const acc = server.seedSession("tok_member", "member@test.com");
    acc.role = "member";
    server.companies.set("company-1", {
      id: "company-1",
      name: "Member Co",
      revision: 1,
      created_at: now(),
      updated_at: now(),
      data: {
        company: { id: 1, name: "Member Co", currency: "INR" },
        users: [{ id: 1, username: "localadmin", password_hash: "hash", salt: "salt", role: "Owner", active: 1 }],
        customers: [{ id: 1, name: "Visible Customer" }],
      },
    });
    server.workspace.active_company_id = "company-1";
    const { db } = await createContext({ server, mode: "cloud", token: "tok_member" });
    const boot = await db.api("/api/bootstrap");
    assert.equal(boot.user.role, "Manager");
    assert.equal(boot.user.cloud_role, "member");
    assert.equal(boot.data.users.length, 0, "local users are not exposed to cloud members");
    assert.equal(boot.data.customers.some((c) => c.name === "Visible Customer"), true);
    assert.equal(boot.user.permissions.actions.sales.create, true);
    assert.equal(boot.user.permissions.actions.sales.delete, false);
    assert.equal(server.companies.get("company-1").data.users.length, 1, "server-side snapshot untouched by client sanitize");
    await assert.rejects(
      () => db.api("/api/customers", "POST", { name: "No Delete Role" }).then(() => db.api("/api/companies", "POST", { name: "Blocked" })),
      /Administrator login required/i,
    );
    await db.api("/api/cloud/logout", "POST", {});
  }

  // 6. Switching modes clears the cloud session and returns to the untouched local mode.
  {
    const server = makeServer();
    server.seedSession("tok_switch");
    const { db, localStore } = await createContext({ server, mode: "cloud", token: "tok_switch" });
    assert.equal((await db.api("/api/status")).cloud_mode, true);
    await db.useLocalMode();
    assert.equal(localStore.get("aartha:storage-mode"), "local", "explicit local choice stored");
    assert.equal(localStore.get("aartha:cloud-connection"), undefined, "cloud token cleared when leaving cloud");
    const localStatus = await db.api("/api/status");
    assert.equal(localStatus.cloud_mode, undefined);
    assert.equal(localStatus.setup_required, true);
    db.useCloudMode();
    assert.equal(localStore.get("aartha:storage-mode"), "cloud");
    assert.equal((await db.api("/api/status")).cloud_authenticated, false);
  }

  // 7. Web app on the AARTHA domain defaults to Cloud; desktop and extension default to Local.
  {
    const server = makeServer();
    const web = await createContext({
      server,
      mode: null,
      location: { protocol: "https:", hostname: "aarthabusinesssuite.com", origin: "https://aarthabusinesssuite.com", reload() {} },
    });
    assert.equal(web.db.isCloudMode(), true, "web app defaults to Cloud on the AARTHA domain");
    const webStatus = await web.db.api("/api/status");
    assert.equal(webStatus.cloud_mode, true);
    assert.equal(webStatus.cloud_authenticated, false);
    assert.equal(webStatus.setup_required, false);
    await web.db.useLocalMode();
    assert.equal(web.localStore.get("aartha:storage-mode"), "local", "choosing Local on the web stays Local after reload");
    assert.equal(web.db.isCloudMode(), false);
    const localStatus = await web.db.api("/api/status");
    assert.equal(localStatus.cloud_mode, undefined);
    assert.equal(localStatus.setup_required, true);
    web.db.useCloudMode();
    assert.equal(web.localStore.get("aartha:storage-mode"), "cloud");

    const sub = await createContext({
      server,
      mode: null,
      location: { protocol: "https:", hostname: "app.aarthabusinesssuite.com", origin: "https://app.aarthabusinesssuite.com", reload() {} },
    });
    assert.equal(sub.db.isCloudMode(), true, "subdomain defaults to Cloud");

    const ext = await createContext({
      server,
      mode: null,
      location: { protocol: "chrome-extension:", hostname: "abcdef", origin: "chrome-extension://abcdef", reload() {} },
    });
    assert.equal(ext.db.isCloudMode(), false, "Chrome extension defaults to Local");
    assert.equal((await ext.db.api("/api/status")).cloud_mode, undefined);

    const desktop = await createContext({
      server,
      mode: null,
      location: { protocol: "file:", hostname: "", origin: "null", reload() {} },
    });
    assert.equal(desktop.db.isCloudMode(), false, "Desktop app defaults to Local");
    assert.equal((await desktop.db.api("/api/status")).cloud_mode, undefined);
  }

  console.log("PASS cloud mode client adapter (setup, save/reload, conflict, read-only, companies, logout/login, migration, restore, reset, member role, mode switch, default mode per platform)");
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
