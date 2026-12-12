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
  installed() {
    desktop(process.env.AARTHA_TEST_ASAR);
  },
  mac() {
    desktop("dist/mac-arm64/AARTHA.app/Contents/Resources/app.asar");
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
    "platforms/desktop/google.js",
    "platforms/desktop/preload.js",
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
  : ["chrome", "mac", "windows"]) {
  targets[target]();
  console.log(
    target,
    "matches all",
    files.length,
    "shared files and its platform entry points",
  );
}
