// Deterministic local-time boundaries and offline Drive retry without a real account.
const assert = require("node:assert/strict");
const fs = require("node:fs"),
  vm = require("node:vm");
const context = vm.createContext({
  window: {},
  navigator: {},
  crypto,
  TextEncoder,
  TextDecoder,
  btoa,
  atob,
});
const { Protection, Vault } = vm.runInContext(
  fs.readFileSync("src/vault.js", "utf8") +
    "\n" +
    fs.readFileSync("src/protection.js", "utf8") +
    "\n;({Protection,Vault})",
  context,
);
const t = (day, h, m) => new Date(2026, 11, day, h, m, 0);
const daily = { mode: "daily", time: "18:05", since: +t(10, 10, 0), last: 0 };
assert(!Protection.due(daily, t(10, 18, 4)));
assert(Protection.due(daily, t(10, 18, 5)));
assert(Protection.due(daily, t(13, 7, 0)));
assert(!Protection.due({ ...daily, last: +t(13, 7, 0) }, t(13, 7, 5)));
assert(Protection.due({ ...daily, last: +t(13, 7, 0) }, t(13, 18, 6)));
const hourly = { ...daily, mode: "hourly", time: "00:45" };
assert(!Protection.due(hourly, t(10, 10, 44)));
assert(Protection.due(hourly, t(10, 10, 45)));
assert(!Protection.due({ ...hourly, last: +t(10, 10, 45) }, t(10, 11, 44)));
assert(Protection.due({ ...hourly, last: +t(10, 10, 45) }, t(10, 11, 45)));
assert(!Protection.due({ ...daily, mode: "change" }, t(14, 22, 0)));
assert(!Protection.due({ ...daily, mode: "quarter" }, t(10, 10, 14)));
assert(Protection.due({ ...daily, mode: "quarter" }, t(10, 10, 15)));
function folder() {
  const files = new Map();
  return {
    name: "mock",
    files,
    queryPermission: async () => "granted",
    removeEntry: async (name) => files.delete(name),
    isSameEntry: async (other) => other.files === files,
    async getFileHandle(name, { create = false } = {}) {
      if (!create && !files.has(name)) {
        const err = Error("missing");
        err.name = "NotFoundError";
        throw err;
      }
      return {
        getFile: async () => ({ text: async () => files.get(name) }),
        createWritable: async () => ({
          write: async (text) => files.set(name, text),
          close: async () => {},
        }),
      };
    },
  };
}
(async () => {
  const home = folder(),
    drive = folder(),
    local = folder(),
    settings = new Map();
  const vault = await Vault.open(home, async () => crypto.randomUUID());
  const connect = (company) =>
    Protection.forCompany(
      vault,
      company,
      async (k) => settings.get(k),
      async (k, v) => settings.set(k, v),
    );
  const plan = connect("first");
  await assert.rejects(plan.destination("drive", home), /separate/);
  assert.deepEqual(Object.keys((await plan.preferences()).targets), []);
  await plan.configure({ mode: "daily", time: "20:40", idle: 10 });
  await plan.destination("drive", drive);
  await plan.destination("local", local);
  const name = "AARTHA_Auto_123.aartha",
    text = await vault.seal("backup", "confidential");
  await vault.backup(name, text);
  drive.queryPermission = async () => "denied";
  const pending = await plan.distribute({ name, revision: 1 });
  assert.equal(pending.targets.drive.pending.length, 1);
  assert.equal(drive.files.size, 0);
  assert.equal(local.files.get(name), text);
  const restarted = connect("first");
  assert.equal((await restarted.preferences()).time, "20:40");
  drive.queryPermission = async () => "granted";
  const after = await restarted.distribute();
  assert.equal(after.targets.drive.pending.length, 0);
  assert.equal(drive.files.get(name), text);
  assert(!text.includes("confidential"));
  assert.equal(
    await vault.unseal("backup", drive.files.get(name)),
    "confidential",
  );
  assert.equal(
    Object.keys((await connect("second").preferences()).targets).length,
    0,
  );
  await restarted.destination("drive", null);
  assert.equal((await restarted.preferences()).targets.drive, undefined);
  const history = [{ operation: "sale", revision: 1 }];
  await restarted.checkpoint(history);
  const proof = await restarted.receipt(history);
  history.push({ operation: "purchase", revision: 2 });
  assert((await restarted.verify(history, proof)).verified);
  await assert.rejects(restarted.verify([], proof), /mismatch/);
  await assert.rejects(connect("second").verify(history, proof), /damaged/);
  console.log(
    "PASS schedule boundaries, catch-up, per-company consent, offline queue, retry after restart, verified encrypted copies and audit continuity",
  );
})();
