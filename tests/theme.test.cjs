// The shared theme is edited only in aartha-business-suite/src/theme (see scripts/sync-theme.cjs there).
const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path"),
  { createHash } = require("node:crypto");
const vm = require("node:vm");
const folder = path.join(__dirname, "../src/theme");
test("shared theme copy is complete and unchanged", () => {
  const expected = JSON.parse(fs.readFileSync(path.join(folder, "theme.json"), "utf8"));
  assert.ok(Object.keys(expected).length >= 5);
  for (const [file, hash] of Object.entries(expected))
    assert.equal(createHash("sha256").update(fs.readFileSync(path.join(folder, file))).digest("hex"), hash, file + " differs. Edit it in Business Suite and run scripts/sync-theme.cjs");
});
test("dashboard text is escaped and months are in order", () => {
  vm.runInThisContext(fs.readFileSync(path.join(folder, "aartha-ui.js"), "utf8"));
  const UI = globalThis.AARTHA_UI;
  const bad = '<img src=x onerror="alert(1)">';
  const html = UI.dashboard({
    kpis: [{ label: bad, value: bad, note: bad, tone: bad }],
    table: { title: bad, columns: [bad], rows: [[bad], [{ text: bad, tone: bad }]], action: { label: bad, go: bad } },
    chart: { title: bad, labels: [bad, "Dec"], series: [{ name: bad, values: [1, NaN] }] },
    note: [bad],
  });
  assert.ok(!html.includes("<img") && !html.includes("NaN"));
  assert.deepEqual(UI.months("2027-02-15", 3).map((m) => m.key), ["2026-12", "2027-01", "2027-02"]);
});
