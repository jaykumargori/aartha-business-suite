const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path"),
  { spawnSync } = require("node:child_process");
const QA_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "aartha-qa-")),
  QA_PASS = crypto.randomUUID();
for (const dir of ["profile", "company", "empty"])
  fs.mkdirSync(path.join(QA_ROOT, dir));
const snapshot = () =>
  Object.fromEntries(
    fs.readdirSync(path.join(QA_ROOT, "company")).map((name) => {
      const file = path.join(QA_ROOT, "company", name);
      return [
        name,
        [
          fs.statSync(file).mtimeMs,
          require("node:crypto")
            .createHash("sha256")
            .update(fs.readFileSync(file))
            .digest("hex"),
        ],
      ];
    }),
  );
let initial;
try {
  for (let phase = 0; phase < 4; phase++) {
    if (phase === 3)
      fs.renameSync(
        path.join(QA_ROOT, "profile", "workspace-path.json"),
        path.join(QA_ROOT, "saved-path.json"),
      );
    const result = spawnSync(
      require("electron"),
      ["tests/clean-electron.cjs"],
      {
        stdio: "inherit",
        timeout: 165000,
        env: { ...process.env, QA_ROOT, QA_PASS, QA_PHASE: String(phase) },
      },
    );
    if (phase === 0) initial = snapshot();
    else require("node:assert/strict").deepEqual(snapshot(), initial);
    if (fs.readdirSync(path.join(QA_ROOT, "empty")).length)
      throw Error("Unexpected file in empty folder");
    if (result.status !== 0)
      throw result.error || Error("Failed phase " + phase);
  }
} finally {
  fs.rmSync(QA_ROOT, { recursive: true, force: true, maxRetries: 5 });
}
