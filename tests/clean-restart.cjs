const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path"),
  { spawnSync } = require("node:child_process");
const QA_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "aartha-qa-")),
  QA_PASS = crypto.randomUUID();
for (const dir of ["profile", "company"]) fs.mkdirSync(path.join(QA_ROOT, dir));
try {
  for (let phase = 0; phase < 3; phase++) {
    const result = spawnSync(
      require("electron"),
      ["tests/clean-electron.cjs"],
      {
        stdio: "inherit",
        timeout: 165000,
        env: { ...process.env, QA_ROOT, QA_PASS, QA_PHASE: String(phase) },
      },
    );
    if (result.status !== 0)
      throw result.error || Error("Failed phase " + phase);
  }
} finally {
  fs.rmSync(QA_ROOT, { recursive: true, force: true, maxRetries: 5 });
}
