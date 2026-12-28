const fs = require("node:fs/promises"),
  path = require("node:path"),
  crypto = require("node:crypto");
const { createReadStream, createWriteStream } = require("node:fs");
const { pipeline } = require("node:stream/promises");
const { Readable } = require("node:stream");
const { spawn } = require("node:child_process");
const repo = "https://github.com/jaykumargori/aartha-business-suite";
const dataName = /^AARTHA_(DATA|COMPANY_[a-zA-Z0-9_-]+)\.json$/;
const registry = "AARTHA_COMPANIES.json",
  license = "AARTHA_LICENSE.json";
const digest = (bytes) =>
  crypto.createHash("sha256").update(bytes).digest("hex");
// Published versions are always x.y.z. An installed test build may carry a
// suffix such as 1.3.0-internal.1, which ranks below the 1.3.0 release.
function newer(published, installed) {
  const [core, suffix] = installed.split(/-(.*)/s);
  if (
    ![published, core].every((v) => /^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(v)) ||
    (suffix !== undefined && !/^[0-9A-Za-z.-]{1,40}$/.test(suffix))
  )
    throw Error("Invalid update version");
  const rank = (v) => v.split(".").reduce((x, n) => x * 100000 + Number(n), 0);
  return (
    rank(published) > rank(core) ||
    (suffix !== undefined && rank(published) === rank(core))
  );
}
function parseManifest(raw, key) {
  const { payload, signature } = JSON.parse(raw);
  if (
    typeof payload !== "string" ||
    !crypto.verify(
      null,
      Buffer.from(payload),
      key,
      Buffer.from(signature, "base64"),
    )
  )
    throw Error("Invalid update signature");
  const m = JSON.parse(payload);
  if (
    !/^[0-9a-f]{40}$/.test(m.releases[0].sha) ||
    m.releases[0].version !== m.version
  )
    throw Error("Inconsistent release");
  return m;
}
async function regular(file) {
  if (!(await fs.lstat(file)).isFile()) throw Error("Expected a regular file");
  return fs.readFile(file);
}
async function write(file, data) {
  const h = await fs.open(file, "wx", 0o600);
  try {
    await h.writeFile(data);
    await h.sync();
  } finally {
    await h.close();
  }
}
async function checkCopy(dir, hashes) {
  for (const [name, hash] of Object.entries(hashes)) {
    if (!dataName.test(name) && ![registry, license].includes(name))
      throw Error("Invalid recovery file");
    if (digest(await regular(path.join(dir, name))) !== hash)
      throw Error("Workspace changed: " + name);
  }
}
async function snapshot(dir, dest, active) {
  const index = JSON.parse(await regular(path.join(dir, registry)));
  if (index.schema !== "aartha-company-registry" || !index.companies?.length)
    throw Error("Invalid company list");
  const names = new Set([
    registry,
    license,
    ...index.companies.map((c) => c.data_file),
    ...(await fs.readdir(dir)).filter((f) => dataName.test(f)),
  ]);
  const current = index.companies.find(
    (c) => c.id === index.active_company_id,
  )?.data_file;
  if (!current || current !== active.name || !dataName.test(current))
    throw Error("Reconnect your active company folder.");
  await fs.mkdir(dest, { mode: 0o700 });
  const hashes = {};
  for (const name of names) {
    if (!dataName.test(name) && ![registry, license].includes(name))
      throw Error("Invalid company path");
    const raw = await regular(path.join(dir, name)),
      obj = JSON.parse(raw);
    if (
      name === license &&
      (!obj.installation_id || obj.schema !== "aartha-license-file")
    )
      throw Error("Invalid licence file");
    if (name === registry && JSON.stringify(obj) !== JSON.stringify(index))
      throw Error("Company list changed");
    if (
      dataName.test(name) &&
      (obj.schema !== "aartha-browser-db" ||
        !Array.isArray(obj.users) ||
        !obj.company)
    )
      throw Error("Invalid company file: " + name);
    if (name === current && digest(JSON.stringify(obj)) !== active.hash)
      throw Error(
        "Unsaved or conflicting records. Reconnect the workspace before updating.",
      );
    hashes[name] = digest(raw);
    await write(path.join(dest, name), raw);
  }
  await checkCopy(dest, hashes);
  await checkCopy(dir, hashes);
  return hashes;
}
async function download(response, file, asset) {
  if (
    !response.ok ||
    !Number.isSafeInteger(asset.size) ||
    asset.size < 1 ||
    asset.size > 700 * 1024 * 1024
  )
    throw Error("Installer unavailable");
  let size = 0;
  await pipeline(
    Readable.fromWeb(response.body),
    async function* (stream) {
      for await (const bytes of stream) {
        size += bytes.length;
        if (size > asset.size) throw Error("Unexpected download size");
        yield bytes;
      }
    },
    createWriteStream(file, { flags: "wx", mode: 0o600 }),
  );
  const hash = crypto.createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  if (size !== asset.size || hash.digest("hex") !== asset.sha256)
    throw Error("Installer verification failed. Nothing was installed.");
}
function launchWindowsInstaller(file) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, [], { detached: true, stdio: "ignore", windowsHide: false });
    let settled = false;
    child.once("error", (error) => {
      if (settled) return;
      settled = true;
      reject(new Error("Windows could not start the AARTHA installer: " + error.message));
    });
    child.once("spawn", () => {
      if (settled) return;
      settled = true;
      child.unref();
      resolve();
    });
  });
}
async function setup({
  app,
  session,
  dialog,
  shell,
  BrowserWindow,
  guarded,
  windowFor,
  workspace,
  lock,
  publicKey,
  platformName = process.platform,
  architecture = process.arch,
  launchInstaller = launchWindowsInstaller,
}) {
  const root = path.join(app.getPath("userData"), "Updates");
  await fs.mkdir(root, { recursive: true, mode: 0o700 });
  const pending = path.join(root, "pending.json");
  const current = app.getVersion();
  const previous = await regular(pending).catch((e) => {
    if (e.code !== "ENOENT") throw e;
  });
  if (previous) {
    const { dir, hashes, backup } = JSON.parse(previous);
    if (
      !/^before-[0-9]+[0-9A-Za-z.-]*-[a-f0-9-]+$/.test(backup) ||
      !hashes?.[registry] ||
      !hashes[license]
    )
      throw Error("Invalid recovery marker");
    try {
      if (
        JSON.parse(
          await regular(
            path.join(app.getPath("userData"), "workspace-path.json"),
          ),
        ) !== dir
      )
        throw Error("Folder mismatch");
      await checkCopy(path.join(root, backup), hashes);
      await checkCopy(dir, hashes);
      await fs.rename(pending, path.join(root, backup, "recovery.json"));
    } catch {
      dialog.showErrorBox(
        "Workspace verification stopped",
        "The company files or recovery copy changed. AARTHA stopped before opening any records. Keep both copies and contact support. Recovery folder: " +
          root,
      );
      app.quit();
      return false;
    }
  }
  const platform =
    platformName === "darwin" && ["arm64", "x64"].includes(architecture)
      ? `AARTHA-macOS-${architecture}.dmg`
      : platformName === "win32" && architecture === "x64"
        ? "AARTHA-Windows-x64.exe"
        : null;
  const auth = session.fromPartition("persist:aartha-releases");
  auth.on("will-download", (event) => event.preventDefault());
  auth.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  auth.setPermissionCheckHandler(() => false);
  const fetchAsset = (target, ms) =>
    auth.fetch(repo + "/releases/" + target, {
      credentials: "include",
      cache: "no-store",
      signal: AbortSignal.timeout(ms),
    });
  const key =
    publicKey || (await fs.readFile(path.join(__dirname, "update-public.pub")));
  let offer,
    busy = false,
    login;
  guarded("updates:login", async () => {
    if (login) {
      login.focus();
      return;
    }
    login = new BrowserWindow({
      width: 580,
      height: 760,
      parent: windowFor(),
      webPreferences: {
        session: auth,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    login.on("closed", () => (login = null));
    login.webContents.on("will-navigate", (event, url) => {
      if (new URL(url).origin !== "https://github.com") event.preventDefault();
    });
    login.webContents.on("did-navigate", (_, url) => {
      if (url.startsWith(repo + "/releases")) login?.close();
    });
    await login.loadURL(
      "https://github.com/login?return_to=" +
        encodeURIComponent(repo + "/releases"),
    );
  });
  guarded("updates:logout", async () => {
    login?.close();
    offer = null;
    await auth.clearStorageData();
  });
  guarded("updates:backups", async () => {
    await shell.openPath(root);
  });
  guarded("updates:check", async () => {
    if (!platform)
      throw Error(
        "Updates require macOS Intel, macOS Apple Silicon or Windows x64.",
      );
    if (busy) throw Error("An update is already running.");
    offer = null;
    const res = await fetchAsset("latest/download/update.json", 25000);
    if (!res.ok || res.headers.get("content-type")?.includes("text/html"))
      throw Error(
        "Sign in with repository access and check again. The latest release must include a signed update.",
      );
    const bytes = Buffer.from(await res.arrayBuffer());
    return inspect(bytes);
  });
  guarded("updates:choose", async () => {
    if (!platform || busy) throw Error("Cannot open an update right now.");
    const result = await dialog.showOpenDialog(windowFor(), {
      title: "Choose update.json beside your AARTHA installer",
      properties: ["openFile"],
      filters: [{ name: "Signed update", extensions: ["json"] }],
    });
    if (result.canceled) return null;
    offer = null;
    const file = result.filePaths[0];
    if ((await fs.lstat(file)).size > 256000)
      throw Error("Update metadata too large.");
    const local = path.join(path.dirname(file), platform);
    const details = inspect(await regular(file), local);
    if (!details) throw Error("Choose a newer version of AARTHA.");
    return details;
  });
  function inspect(bytes, local) {
    if (bytes.length > 256000) throw Error("Update metadata too large.");
    const info = parseManifest(bytes, key);
    if (!newer(info.version, current)) return null;
    const asset = info.assets[platform];
    if (!asset && platform.endsWith(".dmg"))
      throw Error(
        `The Mac installer for version ${info.version} is still being prepared. Check again later.`,
      );
    if (!asset || !/^[a-f0-9]{64}$/.test(asset.sha256))
      throw Error("No verified installer for this device.");
    offer = { ...info, asset, local };
    return {
      version: info.version,
      releases: info.releases,
      size: asset.size,
      platform,
      local: !!local,
    };
  }
  guarded("updates:install", async (version, active) => {
    if (!offer || offer.version !== version || busy)
      throw Error("Check for updates again.");
    const chosen = offer;
    busy = true;
    let file,
      locked = false,
      marked = false;
    try {
      const { response } = await dialog.showMessageBox(windowFor(), {
        type: "question",
        buttons: [
          "Cancel",
          chosen.local
            ? "Verify and open installer"
            : "Download and open installer",
        ],
        defaultId: 0,
        cancelId: 0,
        message: "Update AARTHA to " + version + "?",
        detail:
          "Save all work and close other copies first. AARTHA will back up every registered company and quit. Finish installation in the system installer. On macOS, drag AARTHA to Applications and replace the previous app.",
      });
      if (response !== 1) return false;
      const progress = (text) =>
        windowFor().webContents.send("updates:progress", text);
      progress(
        chosen.local
          ? "Verifying installer…"
          : "Downloading and verifying the installer…",
      );
      const id = crypto.randomUUID();
      const temp = path.join(root, id);
      await fs.mkdir(temp, { mode: 0o700 });
      file = path.join(temp, platform);
      if (
        chosen.local &&
        !(await fs.lstat(chosen.local).catch(() => null))?.isFile()
      )
        throw Error("Place " + platform + " beside update.json and try again.");
      await download(
        chosen.local
          ? { ok: true, body: Readable.toWeb(createReadStream(chosen.local)) }
          : await fetchAsset(
              "download/main-" + chosen.releases[0].sha + "/" + platform,
              300000,
            ),
        file,
        chosen.asset,
      );
      progress("Creating and verifying your recovery copy…");
      const dir = workspace();
      if (!dir) throw Error("Reconnect your company folder.");
      const appRoot =
        platformName === "darwin"
          ? path.resolve(process.execPath, "../../..")
          : path.dirname(process.execPath);
      if (
        !path.relative(appRoot, dir).startsWith("..") &&
        !path.isAbsolute(path.relative(appRoot, dir))
      )
        throw Error(
          "Move the workspace outside the installation folder before updating.",
        );
      lock(true);
      locked = true;
      const backup = "before-" + current + "-" + id;
      const hashes = await snapshot(dir, path.join(root, backup), active);
      const marker = path.join(temp, "marker");
      await write(marker, JSON.stringify({ dir, backup, hashes, version }));
      await fs.rename(marker, pending);
      marked = true;
      progress("Opening the installer…");
      if (platformName === "win32") {
        await launchInstaller(file);
      } else {
        const error = await shell.openPath(file);
        if (error) throw Error(error);
      }
      app.quit();
      return true;
    } catch (e) {
      if (marked) {
        await fs.unlink(pending);
        marked = false;
      }
      if (file) await fs.unlink(file).catch(() => {});
      throw e;
    } finally {
      busy = false;
      if (locked && !marked) lock(false);
    }
  });
  return true;
}
module.exports = {
  setup,
  parseManifest,
  newer,
  download,
  snapshot,
  checkCopy,
  digest,
  launchWindowsInstaller,
};
