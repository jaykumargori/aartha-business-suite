const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs/promises"),
  os = require("node:os"),
  path = require("node:path"),
  crypto = require("node:crypto");
const {
  newer,
  setup,
  download,
  snapshot,
  checkCopy,
  digest,
  parseManifest,
} = require("../platforms/desktop/updates");
const { next, collect } = require("../scripts/release.cjs");
const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519");
const installer = Buffer.from("sample installer");
const asset = { size: installer.length, sha256: digest(installer) };
const manifest = {
  version: "1.4.1",
  releases: [{ version: "1.4.1", sha: "a".repeat(40) }],
  assets: {
    "AARTHA-Windows-x64.exe": asset,
    "AARTHA-macOS-x64.dmg": asset,
    "AARTHA-macOS-arm64.dmg": asset,
  },
};
const payload = JSON.stringify(manifest),
  signature = crypto
    .sign(null, Buffer.from(payload), privateKey)
    .toString("base64");
async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "aartha-test-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const dir = path.join(root, "records");
  await fs.mkdir(dir);
  const data = {
    schema: "aartha-browser-db",
    company: { name: "Sample" },
    users: [],
    sales: [{ total: 123 }],
  };
  const files = {
    "AARTHA_DATA.json": data,
    "AARTHA_COMPANY_2.json": { ...data, company: { name: "Second" } },
    "AARTHA_LICENSE.json": {
      schema: "aartha-license-file",
      installation_id: "example",
    },
    "AARTHA_COMPANIES.json": {
      schema: "aartha-company-registry",
      active_company_id: "a",
      companies: [
        { id: "a", data_file: "AARTHA_DATA.json" },
        { id: "b", data_file: "AARTHA_COMPANY_2.json" },
      ],
    },
  };
  for (const [name, value] of Object.entries(files))
    await fs.writeFile(path.join(dir, name), JSON.stringify(value));
  await fs.writeFile(
    path.join(root, "workspace-path.json"),
    JSON.stringify(dir),
  );
  return {
    root,
    dir,
    active: { name: "AARTHA_DATA.json", hash: digest(JSON.stringify(data)) },
  };
}
test("semantic increments and rollback rejection", () => {
  assert.equal(next("1.4.9", "fix: display"), "1.4.10");
  assert.equal(next("1.4.9", "feat(ui): field"), "1.5.0");
  assert.equal(next("1.4.9", "feat!: breaking"), "2.0.0");
  assert.ok(newer("1.4.10", "1.4.9"));
  assert.ok(!newer("1.4.1", "1.4.1"));
  assert.ok(!newer("1.4.1", "1.5.1"));
  assert.throws(() => newer("latest", "1.5.1"));
  assert.ok(newer("1.6.6", "1.3.0-internal.1"));
  assert.ok(newer("1.3.0", "1.3.0-internal.1"));
  assert.ok(!newer("1.2.9", "1.3.0-internal.1"));
  assert.throws(() => newer("1.6.6-internal.1", "1.3.0"));
  assert.throws(() => newer("1.6.6", "1.3.0-../x"));
});
test("reject tampered or untrusted manifests and corrupt or truncated installers", async (t) => {
  const { root } = await fixture(t);
  assert.deepEqual(
    parseManifest(JSON.stringify({ payload, signature }), publicKey),
    manifest,
  );
  assert.throws(() =>
    parseManifest(
      JSON.stringify({ payload: payload + " ", signature }),
      publicKey,
    ),
  );
  assert.throws(() =>
    parseManifest(
      JSON.stringify({ payload, signature }),
      crypto.generateKeyPairSync("ed25519").publicKey,
    ),
  );
  for (const s of ["short", "sample installeX", "too long to be an installer"])
    await assert.rejects(
      download(new Response(s), path.join(root, crypto.randomUUID()), asset),
    );
});
test("fail closed on unsaved work, missing companies and modified copies", async (t) => {
  const { dir, root, active } = await fixture(t);
  const dest = path.join(root, "copy");
  const hashes = await snapshot(dir, dest, active);
  assert.equal(Object.keys(hashes).length, 4);
  await fs.writeFile(path.join(dest, active.name), "bad");
  await assert.rejects(checkCopy(dest, hashes));
  await assert.rejects(
    snapshot(dir, path.join(root, "stale"), { ...active, hash: "stale" }),
  );
  await fs.unlink(path.join(dir, "AARTHA_COMPANY_2.json"));
  await assert.rejects(snapshot(dir, path.join(root, "missing"), active));
  await assert.rejects(snapshot(dir, path.join(root, "another"), active));
});
for (const [platformName, architecture, installed = "1.4.0"] of [
  ["win32", "x64"],
  ["win32", "x64", "1.3.0-internal.1"],
  ["darwin", "arm64"],
  ["darwin", "x64"],
])
  test(
    platformName +
      " " +
      architecture +
      " from " +
      installed +
      " cancel, hand off verified files and guard next startup",
    async (t) => {
      const { dir, root, active } = await fixture(t);
      let confirm = 0,
        opened = 0,
        locked = false,
        stopped = false;
      const ipc = {};
      const opts = {
        platformName,
        architecture,
        publicKey,
        app: { getPath: () => root, getVersion: () => installed, quit() {} },
        session: {
          fromPartition: () => ({
            on() {},
            setPermissionRequestHandler() {},
            setPermissionCheckHandler() {},
            fetch: async (url) =>
              new Response(
                url.endsWith(".json")
                  ? JSON.stringify({ payload, signature })
                  : installer,
              ),
          }),
        },
        dialog: {
          showMessageBox: async () => ({ response: confirm }),
          showErrorBox() {
            stopped = true;
          },
        },
        shell: {
          async openPath(file) {
            assert.ok(locked);
            assert.deepEqual(await fs.readFile(file), installer);
            opened++;
            return "";
          },
        },
        launchInstaller: async (file) => {
          assert.equal(platformName, "win32");
          assert.ok(locked);
          assert.deepEqual(await fs.readFile(file), installer);
          opened++;
        },
        windowFor: () => ({ webContents: { send() {} } }),
        workspace: () => dir,
        lock: (v) => (locked = v),
        guarded: (name, fn) => (ipc[name] = fn),
      };
      assert.equal(await setup(opts), true);
      const offer = await ipc["updates:check"]();
      assert.equal(offer.version, manifest.version);
      assert.equal(
        offer.platform,
        platformName === "win32"
          ? "AARTHA-Windows-x64.exe"
          : `AARTHA-macOS-${architecture}.dmg`,
      );
      assert.equal(await ipc["updates:install"](offer.version, active), false);
      assert.equal(opened, 0);
      confirm = 1;
      await assert.rejects(ipc["updates:install"]("9.0.0", active));
      await assert.rejects(
        ipc["updates:install"](offer.version, { ...active, hash: "conflict" }),
      );
      assert.equal(locked, false);
      assert.equal(opened, 0);
      if (platformName === "win32") {
        const file = path.join(root, "update.json");
        opts.dialog.showOpenDialog = async () => ({ filePaths: [file] });
        await fs.writeFile(file, JSON.stringify({ payload, signature }));
        assert.ok((await ipc["updates:choose"]()).local);
        await assert.rejects(
          ipc["updates:install"](offer.version, active),
          /beside/,
        );
        const exe = path.join(root, offer.platform);
        await fs.writeFile(exe, Buffer.alloc(installer.length));
        await assert.rejects(
          ipc["updates:install"](offer.version, active),
          /verification failed/,
        );
        assert.equal(opened, 0);
        await fs.writeFile(exe, installer);
      }
      assert.equal(await ipc["updates:install"](offer.version, active), true);
      assert.equal(opened, 1);
      assert.equal(
        digest(await fs.readFile(path.join(dir, active.name))),
        active.hash,
      );
      if (platformName === "darwin") {
        await fs.writeFile(path.join(dir, active.name), "modified");
        assert.equal(await setup(opts), false);
        assert.equal(stopped, true);
        assert.equal(
          await fs.readFile(path.join(dir, active.name), "utf8"),
          "modified",
        );
      } else assert.equal(await setup(opts), true);
    },
  );

test("CI stamps all clients and signs the same release with a matching key", async (t) => {
  const { execFileSync } = require("node:child_process");
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "aartha-release-"));
  t.after(() => fs.rm(tmp, { recursive: true, force: true }));
  const run = (command, ...args) =>
    execFileSync(command, args, {
      cwd: tmp,
      encoding: "utf8",
      env: {
        ...process.env,
        UPDATE_KEY: privateKey
          .export({ type: "pkcs8", format: "der" })
          .toString("base64"),
      },
    }).trim();
  const git = (...args) => run("git", ...args);
  const commit = (...args) =>
    git(
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.com",
      "commit",
      "--allow-empty",
      "-m",
      ...args,
    );
  git("init", "-q");
  commit("baseline");
  const write = (file, content) => fs.writeFile(path.join(tmp, file), content);
  await write(
    "release.cjs",
    (
      await fs.readFile(require.resolve("../scripts/release.cjs"), "utf8")
    ).replace(
      /const baseline = "[a-f0-9]{40}"/,
      'const baseline = "' + git("rev-parse", "HEAD") + '"',
    ),
  );
  for (const dir of [
    "platforms/chrome-extension",
    "platforms/desktop",
    "src",
    "packages",
  ])
    await fs.mkdir(path.join(tmp, dir), { recursive: true });
  const files = [
    "package.json",
    "package-lock.json",
    "platforms/chrome-extension/manifest.json",
  ];
  for (const name of [...files, "src/index.html"])
    await fs.copyFile(path.join(__dirname, "..", name), path.join(tmp, name));
  commit("feat: software updates");
  assert.equal(run(process.execPath, "release.cjs"), "1.4.0");
  commit("Merge pull request #22 from test", "-m", "fix: Preserve totals");
  assert.equal(run(process.execPath, "release.cjs"), "1.4.1");
  const read = async (name) => fs.readFile(path.join(tmp, name), "utf8");
  for (const name of files)
    assert.equal(JSON.parse(await read(name)).version, "1.4.1");
  await write(
    "platforms/desktop/update-public.pub",
    publicKey.export({ format: "pem", type: "spki" }),
  );
  for (const name of [...Object.keys(manifest.assets), "AARTHA-Chrome.zip"])
    await write("packages/" + name, installer);
  assert.equal(run(process.execPath, "release.cjs", "sign"), "1.4.1");
  const info = parseManifest(await read("packages/update.json"), publicKey);
  assert.equal(info.releases[0].sha, git("rev-parse", "HEAD"));
  assert.deepEqual(info.releases[0].notes, [
    { kind: "Fixed", text: "Preserve totals" },
  ]);
  assert.deepEqual(info.assets["AARTHA-Chrome.zip"], asset);
  assert.match(await read("notes.md"), /Preserve totals/);
  assert.ok(
    (await read("src/release.js")).includes(JSON.stringify(info.releases)),
  );
});

test("Windows and Chrome can be released before the Mac apps", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "aartha-test-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const add = (name) => fs.writeFile(path.join(root, name), name);
  await add("AARTHA-Chrome.zip");
  assert.throws(() => collect(root), /AARTHA-Windows-x64\.exe/);
  await add("AARTHA-Windows-x64.exe");
  const first = collect(root);
  assert.deepEqual(Object.keys(first), [
    "AARTHA-Windows-x64.exe",
    "AARTHA-Chrome.zip",
  ]);
  await add("AARTHA-macOS-arm64.dmg");
  assert.throws(() => collect(root), /AARTHA-macOS-x64\.dmg/);
  await add("AARTHA-macOS-x64.dmg");
  const all = collect(root);
  assert.equal(Object.keys(all).length, 4);
  assert.deepEqual(
    all["AARTHA-Windows-x64.exe"],
    first["AARTHA-Windows-x64.exe"],
  );
});
