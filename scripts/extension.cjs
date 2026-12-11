const fs = require("node:fs");
const path = require("node:path");
const { version } = require("../package.json");
const out = "dist/extension";
if (require("../platforms/chrome-extension/manifest.json").version !== version)
  throw Error("Manifest version mismatch");
fs.rmSync(out, { recursive: true, force: true });
fs.cpSync("src", out, { recursive: true });
fs.cpSync("platforms/chrome-extension", out, { recursive: true });
const zip = new (require("adm-zip"))();
zip.addLocalFolder(out);
zip.writeZip(path.resolve("dist", "AARTHA-" + version + "-chrome.zip"));
