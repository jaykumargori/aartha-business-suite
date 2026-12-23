/* Repeatable AARTHA local-mode performance benchmark.
   Usage:
     node tests/perf.cjs --invoices=0,5000,25000,100000
     node tests/perf.cjs --invoices=25000 --compare-rev=98c9017
   Each scenario runs in an isolated Node process with the same fs-backed mock
   folder and IndexedDB adapter used by tests/check.cjs. */
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path"),
  vm = require("node:vm"),
  crypto = require("node:crypto"),
  { performance } = require("node:perf_hooks"),
  { spawnSync, execFileSync } = require("node:child_process");

const PASSWORD = "Perf-Pass-12345";
const SALT = "00112233445566778899aabbccddeeff";

function arg(name, fallback) {
  const hit = process.argv.find((a) => a === "--" + name || a.startsWith("--" + name + "="));
  if (!hit) return fallback;
  if (hit === "--" + name) return true;
  return hit.slice(name.length + 3);
}
function median(values) {
  const s = [...values].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
}
function round(n, d = 2) {
  const p = 10 ** d;
  return Math.round(Number(n || 0) * p) / p;
}
function makeDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}
function folderHandle(dir, name = "Perf Data Folder") {
  return {
    name,
    queryPermission: async () => "granted",
    async getFileHandle(file, { create = false } = {}) {
      const full = path.join(dir, file);
      if (!create && !fs.existsSync(full))
        throw new DOMException("File not found", "NotFoundError");
      return {
        getFile: async () => ({
          text: async () => fs.readFileSync(full, "utf8"),
        }),
        createWritable: async () => {
          let data = null;
          return {
            write: async (value) => {
              data = value instanceof Blob ? Buffer.from(await value.arrayBuffer()) : value;
            },
            close: async () => {
              fs.writeFileSync(full, data);
            },
            abort: async () => {},
          };
        },
      };
    },
  };
}
function makeStorage() {
  const databases = new Map();
  function records(name) {
    if (!databases.has(name)) databases.set(name, new Map());
    return databases.get(name);
  }
  const indexedDB = {
    open(name) {
      const store = records(name);
      const request = {
        result: {
          objectStoreNames: { contains: () => true },
          transaction() {
            const tx = {
              oncomplete: null,
              onerror: null,
              onabort: null,
              objectStore() {
                return {
                  get(k) {
                    const r = { result: structuredClone(store.get(k)) };
                    queueMicrotask(() => r.onsuccess && r.onsuccess());
                    return r;
                  },
                  put(v, k) {
                    store.set(k, structuredClone(v));
                    queueMicrotask(() => tx.oncomplete && tx.oncomplete());
                  },
                  delete(k) {
                    store.delete(k);
                    queueMicrotask(() => tx.oncomplete && tx.oncomplete());
                  },
                  getAll() {
                    const r = { result: [...store.values()].map((v) => structuredClone(v)) };
                    queueMicrotask(() => r.onsuccess && r.onsuccess());
                    return r;
                  },
                  getAllKeys() {
                    const r = { result: [...store.keys()] };
                    queueMicrotask(() => r.onsuccess && r.onsuccess());
                    return r;
                  },
                };
              },
            };
            return tx;
          },
        },
      };
      queueMicrotask(() => request.onsuccess && request.onsuccess());
      return request;
    },
  };
  return { indexedDB };
}
function sourceFor(srcDir) {
  return {
    folder: fs.readFileSync(path.join(srcDir, "folder.js"), "utf8"),
    db: fs.readFileSync(path.join(srcDir, "browser-db.js"), "utf8"),
  };
}
function createContext(srcDir, dir, handle, folderMode = true) {
  const handlers = {};
  const window = {};
  const storage = new Map();
  const { indexedDB } = makeStorage();
  const ctx = vm.createContext({
    window,
    indexedDB,
    navigator: {},
    location: { protocol: "file:", hostname: "", origin: "null", reload() {} },
    console,
    TextEncoder,
    TextDecoder,
    crypto: crypto.webcrypto,
    atob,
    btoa,
    Blob,
    Response,
    CompressionStream,
    DecompressionStream,
    structuredClone,
    DOMException,
    URL: { createObjectURL: () => "blob:bench", revokeObjectURL: () => {} },
    setTimeout,
    clearTimeout,
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    },
    sessionStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    },
    document: { createElement: () => ({ click() {} }) },
  });
  // The Chrome adapter restores folderHandle through IDB. Keep the fs-backed
  // handle outside structured clone just like tests/check.cjs does.
  const getHandle = () => (folderMode ? handle : null);
  const origIndexedDB = ctx.indexedDB;
  ctx.indexedDB = {
    open(name) {
      const req = origIndexedDB.open(name);
      const result = req.result;
      const origTransaction = result.transaction.bind(result);
      result.transaction = (stores, mode) => {
        const tx = origTransaction(stores, mode);
        const origObjectStore = tx.objectStore.bind(tx);
        tx.objectStore = (storeName) => {
          const s = origObjectStore(storeName);
          const origGet = s.get.bind(s);
          s.get = (k) => {
            if (k === "folderHandle") {
              const r = { result: getHandle() };
              queueMicrotask(() => r.onsuccess && r.onsuccess());
              return r;
            }
            return origGet(k);
          };
          return s;
        };
        return tx;
      };
      return req;
    },
  };
  window.indexedDB = ctx.indexedDB;
  window.localStorage = ctx.localStorage;
  window.sessionStorage = ctx.sessionStorage;
  const src = sourceFor(srcDir);
  vm.runInContext(src.folder, ctx, { filename: "folder.js" });
  vm.runInContext("{" + src.db + "}", ctx, { filename: "browser-db.js" });
  Object.assign(ctx, window);
  return { db: window.AARTHA_DB, ctx, window, indexedDB: ctx.indexedDB };
}

async function freshTemplate(srcDir) {
  const empty = makeDir("aartha-perf-fresh-");
  const { db, window } = createContext(srcDir, empty, folderHandle(empty), false);
  await db.api("/api/status");
  const state = structuredClone(db.getState());
  fs.rmSync(empty, { recursive: true, force: true });
  return state;
}
function passwordHash() {
  return crypto.pbkdf2Sync(PASSWORD, Buffer.from(SALT, "hex"), 210000, 32, "sha256").toString("hex");
}
function dateFor(i, total) {
  const start = Date.UTC(2025, 3, 1);
  const span = 730;
  const day = total <= 0 ? 0 : Math.floor((i / Math.max(1, total - 1)) * (span - 1));
  return new Date(start + day * 86400000).toISOString().slice(0, 10);
}
async function generateDataset(srcDir, outDir, invoices) {
  fs.mkdirSync(outDir, { recursive: true });
  const state = await freshTemplate(srcDir);
  state.revision = 1000;
  state.updated_at = new Date(Date.now() - 3600000).toISOString();
  state.company = {
    id: 1,
    name: "Perf Company",
    gstin: "27ABCDE1234F1Z5",
    phone: "9999999999",
    email: "perf@example.invalid",
    address: "Benchmark address, Mumbai",
    state: "Maharashtra",
    currency: "INR",
  };
  state.users = [
    {
      id: 1,
      username: "admin",
      password_hash: passwordHash(),
      salt: SALT,
      role: "Owner",
      display_name: "Perf Owner",
      active: 1,
      created_at: "2025-04-01T00:00:00.000Z",
    },
  ];
  const customers = [], vendors = [], products = [];
  const customerCount = 500, vendorCount = 200, productCount = 100;
  for (let i = 0; i < customerCount; i++)
    customers.push({
      id: i + 1,
      name: `Customer ${i + 1}`,
      phone: `98${String(10000000 + i).slice(-8)}`,
      email: `customer${i + 1}@example.invalid`,
      gstin: `27ABCDE${String(1000 + i).slice(-4)}F1Z${i % 10}`,
      address: `Address ${i + 1}, Mumbai`,
      state: "Maharashtra",
      opening_balance: 0,
      opening_side: "Dr",
      created_at: "2025-04-01T00:00:00.000Z",
    });
  for (let i = 0; i < vendorCount; i++)
    vendors.push({
      id: i + 1,
      name: `Vendor ${i + 1}`,
      phone: `97${String(10000000 + i).slice(-8)}`,
      email: `vendor${i + 1}@example.invalid`,
      gstin: `27VWXYZ${String(1000 + i).slice(-4)}F1Z${i % 10}`,
      address: `Vendor Address ${i + 1}, Pune`,
      state: "Maharashtra",
      opening_balance: 0,
      opening_side: "Cr",
      created_at: "2025-04-01T00:00:00.000Z",
    });
  for (let i = 0; i < productCount; i++)
    products.push({
      id: i + 1,
      name: `Product ${i + 1}`,
      kind: "product",
      hsn: `HSN${1000 + i}`,
      unit: "Nos",
      gst_percent: 18,
      rate: 100 + (i % 50) * 10,
      purchase_rate: 80 + (i % 50) * 8,
      stock: 5000 + i,
      serial_tracked: false,
      reorder_level: 10,
      created_at: "2025-04-01T00:00:00.000Z",
    });
  const sales = [], saleItems = [], journalEntries = [], journalLines = [];
  let lineId = 1;
  for (let i = 0; i < invoices; i++) {
    const id = i + 1;
    const date = dateFor(i, invoices);
    const product = products[i % productCount];
    const qty = 1 + (i % 3 === 0 ? 1 : 0);
    const rate = product.rate + (i % 7) * 5;
    const taxable = Math.round(qty * rate * 100) / 100;
    const gst = i % 5 === 0 ? 0 : 18;
    const tax = Math.round(taxable * gst) / 100;
    const cgst = Math.round((tax / 2) * 100) / 100;
    const sgst = Math.round((tax - cgst) * 100) / 100;
    const total = Math.round((taxable + tax) * 100) / 100;
    const mode = i % 3;
    const received = mode === 0 ? total : mode === 1 ? Math.round((total / 2) * 100) / 100 : 0;
    const balance = Math.round((total - received) * 100) / 100;
    const billType = gst ? "GST" : "Non-GST";
    const invoiceNo = `INV-${String(id).padStart(6, "0")}`;
    sales.push({
      id,
      invoice_no: invoiceNo,
      bill_date: date,
      customer_id: (i % customerCount) + 1,
      customer_gstin: customers[i % customerCount].gstin,
      customer_state: "Maharashtra",
      bill_type: billType,
      place_of_supply_state: "Maharashtra",
      tax_mode: gst ? "INTRA" : "UNKNOWN",
      subtotal: taxable,
      tax,
      cgst,
      sgst,
      igst: 0,
      total,
      received,
      balance,
      status: balance <= 0.009 ? "Paid" : received > 0 ? "Part-paid" : "Unpaid",
      outward_challan_id: null,
      due_date: date,
      notes: "",
      created_at: `${date}T10:00:00.000Z`,
    });
    saleItems.push({
      sale_id: id,
      product_id: product.id,
      description: product.name,
      kind: "product",
      hsn: product.hsn,
      unit: "Nos",
      qty,
      rate,
      discount: 0,
      gst_percent: gst,
      taxable,
      tax,
      cgst,
      sgst,
      igst: 0,
      amount: total,
      serials: [],
    });
    journalEntries.push({
      id,
      entry_date: date,
      reference: invoiceNo,
      narration: `Sales invoice ${invoiceNo}`,
      created_at: `${date}T10:00:00.000Z`,
    });
    journalLines.push({ id: lineId++, entry_id: id, account_id: 3, debit: total, credit: 0 });
    journalLines.push({ id: lineId++, entry_id: id, account_id: 10, debit: 0, credit: taxable });
    if (gst) {
      journalLines.push({ id: lineId++, entry_id: id, account_id: 13, debit: 0, credit: cgst });
      journalLines.push({ id: lineId++, entry_id: id, account_id: 14, debit: 0, credit: sgst });
    }
  }
  state.customers = customers;
  state.vendors = vendors;
  state.products = products;
  state.sales = sales;
  state.sale_items = saleItems;
  state.journal_entries = journalEntries;
  state.journal_lines = journalLines;
  fs.writeFileSync(path.join(outDir, "AARTHA_DATA.json"), JSON.stringify(state, null, 2));
  fs.writeFileSync(
    path.join(outDir, "AARTHA_COMPANIES.json"),
    JSON.stringify({
      schema: "aartha-company-registry",
      format_version: 1,
      active_company_id: "company-1",
      updated_at: state.updated_at,
      companies: [
        {
          id: "company-1",
          name: "Perf Company",
          data_file: "AARTHA_DATA.json",
          created_at: "2025-04-01T00:00:00.000Z",
        },
      ],
    }),
  );
  fs.writeFileSync(
    path.join(outDir, "AARTHA_LICENSE.json"),
    JSON.stringify({
      schema: "aartha-license-file",
      format_version: 1,
      product: "AARTHA",
      installation_id: "bench-installation",
      activation: null,
      trial_started_at: new Date().toISOString(),
      consumed_license_ids: [],
      legacy_record: null,
      company_name: "Perf Company",
      company_gstin: "27ABCDE1234F1Z5",
      updated_at: state.updated_at,
    }),
  );
  return {
    invoices,
    input_bytes: fs.statSync(path.join(outDir, "AARTHA_DATA.json")).size,
  };
}

async function worker(srcDir, templateDir, invoices) {
  const dir = makeDir("aartha-perf-run-");
  for (const name of ["AARTHA_DATA.json", "AARTHA_COMPANIES.json", "AARTHA_LICENSE.json"])
    fs.copyFileSync(path.join(templateDir, name), path.join(dir, name));
  const handle = folderHandle(dir);
  const t0 = performance.now();
  const { db } = createContext(srcDir, dir, handle, true);
  await db.api("/api/status");
  const startup_ms = performance.now() - t0;
  const loginStart = performance.now();
  await db.api("/api/login", "POST", { username: "admin", password: PASSWORD });
  const login_ms = performance.now() - loginStart;
  const bootStart = performance.now();
  const boot = await db.api("/api/bootstrap");
  const bootstrap_ms = performance.now() - bootStart;
  const warm = [];
  for (let i = 0; i < 3; i++) {
    const s = performance.now();
    await db.api("/api/bootstrap");
    warm.push(performance.now() - s);
  }
  const saveTimes = [];
  for (let i = 0; i < 5; i++) {
    const s = performance.now();
    await db.api("/api/sales", "POST", {
      customer_id: (i % 500) + 1,
      date: "2026-12-20",
      bill_type: "GST",
      items: [{ product_id: (i % 100) + 1, qty: 1, rate: 100, gst_percent: 18 }],
      payments: [],
    });
    saveTimes.push(performance.now() - s);
  }
  const backupStart = performance.now();
  const backup = await db.backupBlob();
  const backup_ms = performance.now() - backupStart;
  const snapshotStart = performance.now();
  await db.saveRecoverySnapshot("bench", true);
  const recovery_snapshot_ms = performance.now() - snapshotStart;
  const outputBytes = fs.statSync(path.join(dir, "AARTHA_DATA.json")).size;
  if (global.gc) global.gc();
  await new Promise((r) => setTimeout(r, 20));
  if (global.gc) global.gc();
  const mem = process.memoryUsage();
  fs.rmSync(dir, { recursive: true, force: true });
  return {
    invoices,
    input_bytes: fs.statSync(path.join(templateDir, "AARTHA_DATA.json")).size,
    output_bytes_after_saves: outputBytes,
    backup_bytes: backup.bytes,
    startup_ms: round(startup_ms),
    login_ms: round(login_ms),
    bootstrap_ms: round(bootstrap_ms),
    bootstrap_warm_ms: round(median(warm)),
    save_ms: round(median(saveTimes)),
    save_all_ms: saveTimes.map((x) => round(x)),
    backup_ms: round(backup_ms),
    recovery_snapshot_ms: round(recovery_snapshot_ms),
    heap_used_mb: round(mem.heapUsed / 1048576),
    rss_mb: round(mem.rss / 1048576),
    sales_rows: boot.data.sales.length,
  };
}

function extractRev(rev, dir) {
  fs.mkdirSync(dir, { recursive: true });
  for (const name of ["browser-db.js", "folder.js", "app.js", "registers.js"]) {
    const text = execFileSync("git", ["show", `${rev}:src/${name}`], { encoding: "utf8" });
    fs.writeFileSync(path.join(dir, name), text);
  }
  return dir;
}
function runWorker(srcDir, templateDir, invoices) {
  const result = spawnSync(
    process.execPath,
    ["--expose-gc", __filename, "--worker", "--src-dir=" + srcDir, "--template=" + templateDir, "--invoices=" + invoices],
    { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
  );
  if (result.status !== 0) throw new Error((result.stderr || "") + (result.stdout || ""));
  const line = result.stdout.split(/\r?\n/).find((x) => x.startsWith("PERF_JSON:"));
  if (!line) throw new Error("Benchmark worker produced no result: " + result.stdout + result.stderr);
  return JSON.parse(line.slice(10));
}

async function main() {
  if (arg("worker")) {
    const res = await worker(arg("src-dir", path.resolve("src")), arg("template"), Number(arg("invoices", 0)));
    console.log("PERF_JSON:" + JSON.stringify(res));
    return;
  }
  if (arg("generate")) {
    const info = await generateDataset(arg("src-dir", path.resolve("src")), arg("dir"), Number(arg("invoices", 0)));
    return;
  }
  const sizes = String(arg("invoices", "0,5000,25000,100000"))
    .split(",")
    .map((x) => Number(x.trim()))
    .filter((x) => Number.isFinite(x) && x >= 0);
  const root = arg("root") || makeDir("aartha-perf-");
  const currentSrc = path.resolve(arg("src-dir", "src"));
  let baselineSrc = null;
  const compareRev = arg("compare-rev", "");
  if (compareRev) baselineSrc = extractRev(compareRev, path.join(root, "baseline-src"));
  if (arg("baseline-dir")) baselineSrc = path.resolve(arg("baseline-dir"));
  const baselineLabel = compareRev ? compareRev : baselineSrc ? "baseline" : "";
  const rows = [];
  for (const size of sizes) {
    const template = path.join(root, "template-" + size);
    const generated = spawnSync(
      process.execPath,
      [__filename, "--generate", "--src-dir=" + currentSrc, "--dir=" + template, "--invoices=" + size],
      { encoding: "utf8" },
    );
    if (generated.status !== 0) throw new Error(generated.stderr || generated.stdout);
    if (baselineSrc) {
      const base = runWorker(baselineSrc, template, size);
      rows.push({ variant: baselineLabel, ...base });
    }
    const current = runWorker(currentSrc, template, size);
    rows.push({ variant: "optimized", ...current });
    console.log(JSON.stringify(rows.at(-1)));
  }
  const cols = [
    ["variant", "Variant"],
    ["invoices", "Invoices"],
    ["input_bytes", "Input MB"],
    ["output_bytes_after_saves", "Saved MB"],
    ["startup_ms", "Startup ms"],
    ["bootstrap_ms", "Bootstrap ms"],
    ["bootstrap_warm_ms", "Bootstrap warm ms"],
    ["save_ms", "Save median ms"],
    ["backup_ms", "Backup ms"],
    ["recovery_snapshot_ms", "Snapshot ms"],
    ["heap_used_mb", "JS heap MB"],
    ["rss_mb", "RSS MB"],
  ];
  console.log("\n| " + cols.map((x) => x[1]).join(" | ") + " |");
  console.log("| " + cols.map(() => "---").join(" | ") + " |");
  for (const row of rows) {
    console.log(
      "| " +
        cols
          .map(([k]) => {
            if (/bytes/.test(k)) return round(row[k] / 1048576);
            return row[k];
          })
          .join(" | ") +
        " |",
    );
  }
  if (arg("json")) fs.writeFileSync(arg("json"), JSON.stringify({ root, rows }, null, 2));
  if (!arg("keep-root")) fs.rmSync(root, { recursive: true, force: true });
}
main().catch((e) => {
  console.error(e.stack || e);
  process.exit(1);
});
