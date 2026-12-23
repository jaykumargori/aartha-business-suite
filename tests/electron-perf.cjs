/* Repeatable Electron desktop-mode performance benchmark.
   Usage (from the repository root):
     node tests/electron-perf.cjs --root="/Volumes/Crucial SSD/aartha-build-tmp/electron-perf-tmp" \
       --invoices=0,5000,25000,100000 --compare-rev=98c9017 \
       --json="/Volumes/Crucial SSD/aartha-build-tmp/aartha-electron-perf.json"
   Each scenario launches the real Electron main/preload/renderer stack in an
   isolated userData directory and fixture workspace, then reports startup,
   bootstrap, page switch, save, backup/snapshot latency and main/renderer/GPU/
   utility process memory. Use the same command on Windows, Intel macOS and
   Apple Silicon; Electron must be installed via npm on that platform.
   Add --pages-only to measure startup/load/page switches without saves,
   backup and recovery snapshots. Add --pages=sales,dashboard to skip a slow
   page while comparing a baseline. */
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync, execFileSync } = require("node:child_process");

const MAIN_DRIVER = path.join(__dirname, "electron-perf-main.cjs");
const NODE_PERF = path.join(__dirname, "perf.cjs");

function arg(name, fallback) {
  const hit = process.argv.find((a) => a === "--" + name || a.startsWith("--" + name + "="));
  if (!hit) return fallback;
  if (hit === "--" + name) return true;
  return hit.slice(name.length + 3);
}
function round(n, d = 2) {
  const p = 10 ** d;
  return Math.round(Number(n || 0) * p) / p;
}
function makeDir(root, prefix) {
  fs.mkdirSync(root, { recursive: true });
  return fs.mkdtempSync(path.join(root, prefix));
}
function electronBinary() {
  try {
    return require(path.join(__dirname, "..", "node_modules", "electron"));
  } catch (e) {
    throw new Error(
      "Electron is not installed in this worktree. Run `npm ci` (or `npm install`) first. " + e.message,
    );
  }
}
function extractRev(rev, dir) {
  fs.mkdirSync(dir, { recursive: true });
  const archive = execFileSync("git", ["archive", rev], {
    cwd: path.join(__dirname, ".."),
    maxBuffer: 256 * 1024 * 1024,
  });
  const untar = spawnSync("tar", ["-x", "-C", dir], { input: archive });
  if (untar.status !== 0) throw new Error("Could not extract baseline " + rev + ": " + untar.stderr);
  return dir;
}
function copyFixture(templateDir, dir) {
  fs.mkdirSync(dir, { recursive: true });
  for (const name of ["AARTHA_DATA.json", "AARTHA_COMPANIES.json", "AARTHA_LICENSE.json"])
    fs.copyFileSync(path.join(templateDir, name), path.join(dir, name));
}

function runScenario({ appDir, variant, templateDir, invoices, inputBytes, root, pages, timeoutMs, pagesTimeoutMs, pagesOnly }) {
  const runDir = makeDir(root, "run-");
  const workspaceDir = path.join(runDir, "workspace");
  const userDataDir = path.join(runDir, "user-data");
  const outFile = path.join(runDir, "result.json");
  copyFixture(templateDir, workspaceDir);
  const started = Date.now();
  const child = spawnSync(
    electronBinary(),
    [
      MAIN_DRIVER,
      "--app-dir=" + appDir,
      "--workspace=" + workspaceDir,
      "--user-data=" + userDataDir,
      "--invoices=" + invoices,
      "--input-bytes=" + inputBytes,
      "--pages=" + pages,
      "--pages-timeout-ms=" + pagesTimeoutMs,
      ...(pagesOnly ? ["--pages-only"] : []),
      "--out=" + outFile,
    ],
    {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      timeout: timeoutMs,
      env: { ...process.env, ELECTRON_ENABLE_LOGGING: "0" },
    },
  );
  let result = null;
  try {
    if (fs.existsSync(outFile)) result = JSON.parse(fs.readFileSync(outFile, "utf8"));
  } catch {}
  if (!result) {
    const line = String(child.stdout || "")
      .split(/\r?\n/)
      .find((x) => x.startsWith("ELECTRON_PERF_JSON:"));
    if (line) {
      try {
        result = JSON.parse(line.slice("ELECTRON_PERF_JSON:".length));
      } catch {}
    }
  }
  const stderr = String(child.stderr || "").trim();
  const stdout = String(child.stdout || "").trim();
  // Always remove the per-run workspace and userData (large fixtures).
  fs.rmSync(runDir, { recursive: true, force: true });
  if (!result || result.error) {
    throw new Error(
      `Electron benchmark failed for ${variant} / ${invoices} invoices:\n` +
        (result?.error ? result.error + "\n" : "") +
        (child.error ? child.error.message + "\n" : "") +
        (stderr ? stderr.slice(-4000) + "\n" : "") +
        (stdout ? stdout.slice(-4000) : "") +
        `\nstatus=${child.status} signal=${child.signal} elapsed_ms=${Date.now() - started}`,
    );
  }
  return { variant, ...result };
}

function pageTime(row, page) {
  return row.page_switch_ms?.[page]?.frame_ms ?? null;
}
function pageSync(row, page) {
  return row.page_switch_ms?.[page]?.sync_ms ?? null;
}

function main() {
  const sizes = String(arg("invoices", "0,5000,25000,100000"))
    .split(",")
    .map((x) => Number(x.trim()))
    .filter((x) => Number.isFinite(x) && x >= 0);
  const root = path.resolve(arg("root", fs.mkdtempSync(path.join(os.tmpdir(), "aartha-eperf-"))));
  fs.mkdirSync(root, { recursive: true });
  const appDir = path.resolve(arg("app-dir", path.join(__dirname, "..")));
  const pages = String(arg("pages", "sales,reports,inventory,settings,dashboard"));
  const timeoutMs = Number(arg("timeout-ms", 1200000));
  const pagesTimeoutMs = Number(arg("pages-timeout-ms", 900000));
  const pagesOnly = Boolean(arg("pages-only", false));
  let baselineDir = arg("baseline-dir", "");
  const compareRev = arg("compare-rev", "");
  const onlyVariant = arg("variant", "");
  if (baselineDir) baselineDir = path.resolve(baselineDir);
  else if (compareRev)
    baselineDir = extractRev(String(compareRev), path.join(root, "baseline-app"));
  const baselineLabel = baselineDir ? String(compareRev || "baseline") : "";

  const rows = [];
  for (const size of sizes) {
    const templateDir = path.join(root, "template-" + size);
    const generated = spawnSync(
      process.execPath,
      [NODE_PERF, "--generate", "--src-dir=" + appDir + "/src", "--dir=" + templateDir, "--invoices=" + size],
      { encoding: "utf8", timeout: 300000 },
    );
    if (generated.status !== 0)
      throw new Error("Fixture generation failed: " + (generated.stderr || generated.stdout));
    const inputBytes = fs.statSync(path.join(templateDir, "AARTHA_DATA.json")).size;
    const variants = [];
    if (baselineDir && onlyVariant !== "optimized")
      variants.push({ appDir: baselineDir, variant: baselineLabel });
    if (onlyVariant !== "baseline") variants.push({ appDir, variant: "optimized" });
    for (const v of variants) {
      const row = runScenario({
        appDir: v.appDir,
        variant: v.variant,
        templateDir,
        invoices: size,
        inputBytes,
        root,
        pages,
        timeoutMs,
        pagesTimeoutMs,
        pagesOnly,
      });
      rows.push(row);
      console.log(JSON.stringify(row));
    }
    // Reclaim the large fixture before the next size.
    fs.rmSync(templateDir, { recursive: true, force: true });
    // Persist completed rows after every size so a slow later size cannot lose
    // earlier measurements.
    const jsonOut = arg("json", "");
    if (jsonOut) {
      fs.mkdirSync(path.dirname(path.resolve(jsonOut)), { recursive: true });
      fs.writeFileSync(path.resolve(jsonOut), JSON.stringify(rows, null, 2));
    }
  }

  const perfCols = [
    ["variant", "Variant"],
    ["invoices", "Invoices"],
    ["input_mb", "Input MB"],
    ["startup_ms", "Startup ms"],
    ["app_load_ms", "App load ms"],
    ["pages_sales_ms", "Sales page ms"],
    ["pages_reports_ms", "Reports page ms"],
    ["save_ms", "Save ms"],
    ["save_reload_ms", "Save + UI ms"],
    ["backup_ms", "Backup ms"],
    ["recovery_snapshot_ms", "Snapshot ms"],
  ];
  const memCols = [
    ["variant", "Variant"],
    ["invoices", "Invoices"],
    ["out_mb", "Saved MB"],
    ["main_mb", "Main MB"],
    ["renderer_mb", "Renderer MB"],
    ["gpu_mb", "GPU MB"],
    ["utility_mb", "Utility MB"],
    ["renderer_js_heap_used_mb", "JS heap MB"],
    ["renderer_peak_mb", "Renderer peak MB"],
    ["total_peak_mb", "Total peak MB"],
  ];
  const perfValue = (row, key) => {
    if (key === "input_mb") return round(row.input_bytes / 1048576);
    if (key === "startup_ms") return row.startup?.window_loaded_ms ?? "";
    if (key === "pages_sales_ms") return pageTime(row, "sales") ?? "";
    if (key === "pages_reports_ms") return pageTime(row, "reports") ?? "";
    return row[key] ?? "";
  };
  const memValue = (row, key) => {
    const m = row.memory?.final || {};
    if (key === "out_mb") return round((row.output_bytes_after_saves || 0) / 1048576);
    if (key === "main_mb") return m.main_mb ?? "";
    if (key === "renderer_mb") return m.renderer_mb ?? "";
    if (key === "gpu_mb") return m.gpu_mb ?? "";
    if (key === "utility_mb") return m.utility_mb ?? "";
    if (key === "renderer_js_heap_used_mb") return m.renderer_js_heap_used_mb ?? "";
    if (key === "renderer_peak_mb") return m.renderer_peak_mb ?? "";
    if (key === "total_peak_mb") return m.total_peak_mb ?? "";
    return row[key] ?? "";
  };
  const printTable = (cols, valueFn) => {
    console.log("\n| " + cols.map((x) => x[1]).join(" | ") + " |");
    console.log("| " + cols.map(() => "---").join(" | ") + " |");
    for (const row of rows)
      console.log(
        "| " +
          cols
            .map(([k]) => {
              const v = valueFn(row, k);
              return v === null || v === undefined ? "" : v;
            })
            .join(" | ") +
          " |",
      );
  };
  printTable(perfCols, perfValue);
  printTable(memCols, memValue);
  console.log(
    "\nMemory phases are in the JSON output (after_boot, after_load, after_pages, after_saves, after_backup, after_snapshot, final).",
  );
  console.log(
    "Working set/peak values come from Electron app.getAppMetrics(); startup_ms is process start to renderer did-finish-load.",
  );
}

main();
