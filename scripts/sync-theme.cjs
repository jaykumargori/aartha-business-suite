// Copy the shared theme into the other AARTHA editions.
// Usage: node scripts/sync-theme.cjs [folder holding the other checkouts]
// Edit the theme only in src/theme. Each edition's tests check that its copy is unchanged.
const fs = require("node:fs"),
  path = require("node:path"),
  { createHash } = require("node:crypto");
const source = path.join(__dirname, "../src/theme");
const parent = path.resolve(process.argv[2] || path.join(__dirname, "../.."));
const targets = {
  "aartha-mill": "src/theme",
  "aartha-realty": "packages/aartha-core/src/theme",
  "aartha-cloud": "public/admin/theme",
};
const files = ["aartha-fonts.css", "aartha-theme.css", "aartha-ui.js", "aartha-mark.svg", "LICENSE-FONTS.txt"];
const hashes = Object.fromEntries(
  files.map((file) => [file, createHash("sha256").update(fs.readFileSync(path.join(source, file))).digest("hex")]),
);
fs.writeFileSync(path.join(source, "theme.json"), JSON.stringify(hashes, null, 2) + "\n");
for (const [name, folder] of Object.entries(targets)) {
  // Checkouts may drop the "aartha-" prefix.
  const root = [name, name.replace("aartha-", "")].map((n) => path.join(parent, n)).find((dir) => fs.existsSync(dir));
  if (!root) {
    console.log("Not found, skipped:", name);
    continue;
  }
  const target = path.join(root, folder);
  fs.mkdirSync(target, { recursive: true });
  for (const file of [...files, "theme.json"]) fs.copyFileSync(path.join(source, file), path.join(target, file));
  console.log("Updated", target);
}
