const fs = require("node:fs");
const assert = require("node:assert/strict");
const path = require("node:path");
const asar = require("@electron/asar");
const Zip = require("adm-zip");
const { version, main } = require("../package.json");
const files = fs
  .readdirSync("src", { recursive: true })
  .filter((name) => fs.statSync(path.join("src", name)).isFile())
  .map((name) => name.split(path.sep).join("/"));
const targets = {
  chrome() {
    const zip = new Zip("dist/AARTHA-" + version + "-chrome.zip");
    for (const name of [...files, "manifest.json", "service-worker.js"]) {
      const base = files.includes(name) ? "src" : "platforms/chrome-extension";
      assert.deepEqual(
        zip.readFile(name),
        fs.readFileSync(path.join(base, name)),
        name,
      );
    }
  },
  mac() {
    desktop("dist/mac-arm64/AARTHA.app/Contents/Resources/app.asar");
  },
  "mac-intel"() {
    const { execFileSync } = require("node:child_process");
    const run = (cmd, ...args) =>
      execFileSync(cmd, args, { encoding: "utf8" }).trim();
    const root = "dist/mac/AARTHA.app/Contents";
    desktop(root + "/Resources/app.asar");
    const minimum = run(
      "plutil",
      "-extract",
      "LSMinimumSystemVersion",
      "raw",
      root + "/Info.plist",
    );
    assert.match(minimum, /^12\.0(\.0)?$/, "Intel app must support Monterey");
    for (const file of [
      "MacOS/AARTHA",
      "Frameworks/Electron Framework.framework/Versions/A/Electron Framework",
    ]) {
      const binary = root + "/" + file;
      assert.equal(run("lipo", "-archs", binary), "x86_64");
      assert.match(
        run("otool", "-l", binary),
        /minos\s+12\.0(?:\.0)?\s/,
        "Intel binary must support Monterey",
      );
    }
    console.log("Verified Intel x86_64 and macOS", minimum);
  },
  windows() {
    desktop("dist/win-unpacked/resources/app.asar");
  },
};
function desktop(file) {
  const pkg = JSON.parse(asar.extractFile(file, "package.json"));
  assert.equal(pkg.main, main);
  assert.equal(pkg.version, version);
  for (const name of [
    ...files.map((f) => "src/" + f),
    main,
    "platforms/desktop/preload.js",
    "platforms/desktop/updates.js",
    "platforms/desktop/update-public.pub",
  ]) {
    assert.deepEqual(
      asar.extractFile(file, path.normalize(name)),
      fs.readFileSync(name),
      name,
    );
  }
}
for (const target of process.argv.length > 2
  ? process.argv.slice(2)
  : Object.keys(targets)) {
  targets[target]();
  console.log(
    target,
    "matches all",
    files.length,
    "shared files and its platform entry points",
  );
}
