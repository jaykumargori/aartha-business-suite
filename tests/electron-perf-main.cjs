/* Electron main-process benchmark driver.
   Loaded by tests/electron-perf.cjs with the Electron binary. It launches the
   real desktop entry point with isolated userData and a fixture workspace,
   drives the real renderer (login, bootstrap, page switches, saves, backup and
   recovery snapshot), and samples Electron process memory (main, renderer,
   GPU, utility) after each phase. */
const { app } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

function parseArgs(argv) {
  const out = {};
  for (const arg of argv) {
    if (!arg.startsWith("--")) continue;
    const eq = arg.indexOf("=");
    if (eq === -1) out[arg.slice(2)] = true;
    else out[arg.slice(2, eq)] = arg.slice(eq + 1);
  }
  return out;
}
const args = parseArgs(process.argv.slice(2));
const appDir = path.resolve(args["app-dir"] || path.join(__dirname, ".."));
const workspaceDir = path.resolve(args.workspace);
const userDataDir = path.resolve(args["user-data"]);
const outFile = args.out ? path.resolve(args.out) : "";
const pages = String(args.pages || "sales,reports,inventory,settings,dashboard")
  .split(",")
  .map((x) => x.trim())
  .filter(Boolean);
const PASSWORD = "Perf-Pass-12345";
const INVOICES = Number(args.invoices || 0);

fs.mkdirSync(userDataDir, { recursive: true });
// The real main process reads its workspace path from userData on startup.
fs.writeFileSync(
  path.join(userDataDir, "workspace-path.json"),
  JSON.stringify(workspaceDir),
);
// Keep every process (license state, Chromium cache, IndexedDB) away from the
// user's real AARTHA data while still using the production main/preload code.
app.setPath("userData", userDataDir);
app.setPath("appData", path.join(userDataDir, "appData"));
app.commandLine.appendSwitch("js-flags", "--expose-gc");
app.commandLine.appendSwitch("enable-precise-memory-info");
// The app renders large registers as HTML strings; unpermitted inline handlers
// make Chromium print one CSP warning per row when piped to stderr, which
// throttles the harness (and is absent in packaged GUI launches). Suppress
// Chromium's stderr logger so measurements reflect renderer work.
app.commandLine.appendSwitch("disable-logging");
app.commandLine.appendSwitch("log-level", "3");
const TRACE = Boolean(args.trace);
function trace(name) {
  if (TRACE) console.error("[perf] " + name + " " + (Date.now() - scriptStart) + "ms");
}

function round(n, d = 2) {
  const p = 10 ** d;
  return Math.round(Number(n || 0) * p) / p;
}
function median(values) {
  const s = [...values].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
}
function groupType(metricType) {
  const t = String(metricType || "").toLowerCase();
  if (t === "browser") return "main";
  if (t === "tab") return "renderer";
  if (t === "gpu") return "gpu";
  if (t === "utility") return "utility";
  return "other";
}
function summarizeMetrics(metrics) {
  const grouped = { main_mb: 0, renderer_mb: 0, gpu_mb: 0, utility_mb: 0, other_mb: 0 };
  const peaks = { main_peak_mb: 0, renderer_peak_mb: 0, gpu_peak_mb: 0, utility_peak_mb: 0, other_peak_mb: 0 };
  const processes = [];
  for (const m of metrics) {
    const key = groupType(m.type);
    const mem = m.memory || {};
    const ws = Number(mem.workingSetSize || 0) / 1024;
    const pk = Number(mem.peakWorkingSetSize || 0) / 1024;
    grouped[`${key}_mb`] += ws;
    peaks[`${key}_peak_mb`] += pk;
    processes.push({
      pid: m.pid,
      type: m.type,
      service_name: m.serviceName || m.name || "",
      working_set_mb: round(ws),
      peak_working_set_mb: round(pk),
    });
  }
  for (const k of Object.keys(grouped)) grouped[k] = round(grouped[k]);
  for (const k of Object.keys(peaks)) peaks[k] = round(peaks[k]);
  const total_mb = round(
    grouped.main_mb + grouped.renderer_mb + grouped.gpu_mb + grouped.utility_mb + grouped.other_mb,
  );
  const total_peak_mb = round(
    peaks.main_peak_mb +
      peaks.renderer_peak_mb +
      peaks.gpu_peak_mb +
      peaks.utility_peak_mb +
      peaks.other_peak_mb,
  );
  return { ...grouped, total_mb, ...peaks, total_peak_mb, processes };
}

function writeResult(result, exitCode = 0) {
  const text = JSON.stringify(result);
  if (outFile) {
    try {
      fs.mkdirSync(path.dirname(outFile), { recursive: true });
      fs.writeFileSync(outFile, text);
    } catch {}
  }
  console.log("ELECTRON_PERF_JSON:" + text);
  // Hard-exit after the main process flushes the marker; helper processes may
  // keep Electron's event loop alive briefly otherwise.
  setImmediate(() => app.exit(exitCode));
}

const scriptStart = Date.now();
let win = null;
let didLoadResolve;
const didLoad = new Promise((resolve) => (didLoadResolve = resolve));
let readyMs = 0;
app.whenReady().then(() => {
  readyMs = process.uptime() * 1000;
});
app.on("browser-window-created", (_event, created) => {
  if (win) return;
  win = created;
  created.webContents.once("did-finish-load", () => {
    didLoadResolve({ loaded_ms: process.uptime() * 1000, from_script_ms: Date.now() - scriptStart });
  });
});

// Load the actual production desktop entry (baseline or optimized worktree).
require(path.join(appDir, "platforms/desktop/main.js"));

function evalInRenderer(code, timeoutMs = 180000) {
  return Promise.race([
    win.webContents.executeJavaScript(
      `(async () => { ${code} })()`,
      true,
    ),
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error("Renderer evaluation timed out")), timeoutMs),
    ),
  ]);
}

async function collectMemory() {
  let jsHeap = null;
  try {
    jsHeap = await evalInRenderer(
      `const m = performance.memory; return m ? { used_mb: m.usedJSHeapSize / 1048576, total_mb: m.totalJSHeapSize / 1048576, limit_mb: m.jsHeapSizeLimit / 1048576 } : null;`,
      15000,
    );
  } catch {}
  const summary = summarizeMetrics(app.getAppMetrics());
  return {
    ...summary,
    renderer_js_heap_used_mb: jsHeap ? round(jsHeap.used_mb) : null,
    renderer_js_heap_total_mb: jsHeap ? round(jsHeap.total_mb) : null,
  };
}

async function run() {
  trace("waiting for window load");
  const loaded = await didLoad;
  trace("window loaded");
  const boot = await evalInRenderer(`
    const started = performance.now();
    while (!window.AARTHA_DB || !window.loadApp) {
      if (performance.now() - started > 30000) throw new Error("AARTHA renderer did not initialise");
      await new Promise(r => setTimeout(r, 25));
    }
    while (!document.querySelector("#loginForm") && !document.querySelector("#appShell:not(.hidden)")) {
      if (performance.now() - started > 30000) throw new Error("AARTHA auth screen did not appear");
      await new Promise(r => setTimeout(r, 25));
    }
    return { ready_wait_ms: performance.now() - started };
  `, 45000);
  const nav = await evalInRenderer(`
    const e = performance.getEntriesByType("navigation")[0];
    return e ? { dcl_ms: e.domContentLoadedEventEnd, load_ms: e.loadEventEnd, response_ms: e.responseEnd } : null;
  `, 10000);
  const memory = {};
  memory.after_boot = await collectMemory();
  trace("boot memory sampled");

  const login = await evalInRenderer(`
    const t0 = performance.now();
    await window.AARTHA_DB.api("/api/login", "POST", { username: "admin", password: ${JSON.stringify(PASSWORD)} });
    const login_ms = performance.now() - t0;
    const t1 = performance.now();
    await window.loadApp();
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const app_load_ms = performance.now() - t1;
    const warm = [];
    for (let i = 0; i < 3; i++) {
      const s = performance.now();
      await window.AARTHA_DB.api("/api/bootstrap");
      warm.push(performance.now() - s);
    }
    return { login_ms, app_load_ms, bootstrap_warm_ms: warm };
  `, 120000);
  memory.after_load = await collectMemory();
  trace("login/load complete");

  const pageResult = await evalInRenderer(`
    const pages = ${JSON.stringify(pages)};
    const times = {};
    for (const page of pages) {
      const t0 = performance.now();
      window.setPage(page);
      document.body.offsetHeight;
      const sync_ms = performance.now() - t0;
      await new Promise(r => requestAnimationFrame(r));
      times[page] = { sync_ms, frame_ms: performance.now() - t0 };
    }
    return times;
  `, Number(args["pages-timeout-ms"] || 900000));
  memory.after_pages = await collectMemory();
  trace("pages complete");
  if (args["pages-only"]) {
    writeResult({
      invoices: INVOICES,
      input_bytes: Number(args["input-bytes"] || 0),
      app_dir: appDir,
      platform: process.platform,
      arch: process.arch,
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      startup: {
        main_ready_ms: round(readyMs),
        window_loaded_ms: round(loaded.loaded_ms),
        from_script_ms: round(loaded.from_script_ms),
        navigation: nav,
        auth_ready_wait_ms: round(boot.ready_wait_ms),
      },
      login_ms: round(login.login_ms),
      app_load_ms: round(login.app_load_ms),
      bootstrap_warm_ms: round(median(login.bootstrap_warm_ms)),
      page_switch_ms: Object.fromEntries(
        Object.entries(pageResult).map(([k, v]) => [
          k,
          { sync_ms: round(v.sync_ms), frame_ms: round(v.frame_ms) },
        ]),
      ),
      memory: { after_boot: memory.after_boot, after_load: memory.after_load, after_pages: memory.after_pages },
    });
    return;
  }

  const saves = await evalInRenderer(`
    const api = window.AARTHA_DB.api;
    const payload = i => ({
      customer_id: (i % 500) + 1,
      date: "2026-12-20",
      bill_type: "GST",
      items: [{ product_id: (i % 100) + 1, qty: 1, rate: 100, gst_percent: 18 }],
      payments: [],
    });
    const times = [];
    for (let i = 0; i < 5; i++) {
      const s = performance.now();
      await api("/api/sales", "POST", payload(i));
      times.push(performance.now() - s);
    }
    const t0 = performance.now();
    await api("/api/sales", "POST", payload(5));
    await window.loadApp();
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    return { save_all_ms: times, save_reload_ms: performance.now() - t0 };
  `, 180000);
  memory.after_saves = await collectMemory();
  trace("saves complete");

  const backup = await evalInRenderer(`
    const t0 = performance.now();
    const b = await window.AARTHA_DB.backupBlob();
    return { backup_ms: performance.now() - t0, backup_bytes: b.bytes };
  `, 240000);
  memory.after_backup = await collectMemory();
  trace("backup complete");

  const snapshot = await evalInRenderer(`
    const t0 = performance.now();
    const s = await window.AARTHA_DB.saveRecoverySnapshot("bench", true);
    return { recovery_snapshot_ms: performance.now() - t0, snapshot_bytes: s.bytes };
  `, 240000);
  memory.after_snapshot = await collectMemory();
  trace("snapshot complete");

  await evalInRenderer(`
    if (typeof window.gc === "function") {
      window.gc();
      await new Promise(r => setTimeout(r, 50));
      window.gc();
    }
    await new Promise(r => requestAnimationFrame(r));
    return true;
  `, 60000);
  memory.final = await collectMemory();
  trace("final memory sampled");

  const dataBytes = fs.statSync(path.join(workspaceDir, "AARTHA_DATA.json")).size;
  writeResult({
    invoices: INVOICES,
    input_bytes: Number(args["input-bytes"] || 0),
    output_bytes_after_saves: dataBytes,
    app_dir: appDir,
    platform: process.platform,
    arch: process.arch,
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    startup: {
      main_ready_ms: round(readyMs),
      window_loaded_ms: round(loaded.loaded_ms),
      from_script_ms: round(loaded.from_script_ms),
      navigation: nav,
      auth_ready_wait_ms: round(boot.ready_wait_ms),
    },
    login_ms: round(login.login_ms),
    app_load_ms: round(login.app_load_ms),
    bootstrap_warm_ms: round(median(login.bootstrap_warm_ms)),
    page_switch_ms: Object.fromEntries(
      Object.entries(pageResult).map(([k, v]) => [
        k,
        { sync_ms: round(v.sync_ms), frame_ms: round(v.frame_ms) },
      ]),
    ),
    save_ms: round(median(saves.save_all_ms)),
    save_all_ms: saves.save_all_ms.map((x) => round(x)),
    save_reload_ms: round(saves.save_reload_ms),
    backup_ms: round(backup.backup_ms),
    backup_bytes: backup.backup_bytes,
    recovery_snapshot_ms: round(snapshot.recovery_snapshot_ms),
    snapshot_bytes: snapshot.snapshot_bytes,
    memory,
  });
}

run().catch((error) => {
  console.error(error && error.stack ? error.stack : String(error));
  writeResult(
    {
      invoices: INVOICES,
      platform: process.platform,
      arch: process.arch,
      error: String(error && error.message ? error.message : error),
    },
    1,
  );
});
