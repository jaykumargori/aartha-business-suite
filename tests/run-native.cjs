const { spawnSync } = require("node:child_process");
const run = spawnSync(require("electron"), ["tests/native.cjs"], {
  stdio: "inherit",
  timeout: 90000,
});
if (run.error) throw run.error;
process.exitCode = run.status ?? 1;
