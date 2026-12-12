// Pass only an encrypted .aartha file to the chosen transport. No Google credentials needed here.
const { fixture } = require("./check.cjs");
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os"),
  assert = require("node:assert/strict");
const sha = (b) =>
  require("node:crypto").createHash("sha256").update(b).digest("hex");
const [mode, root, download] = process.argv.slice(2);
(async () => {
  if (mode === "prepare") {
    const work = fs.mkdtempSync(path.join(os.tmpdir(), "aartha-transport-"));
    const pass = crypto.randomUUID();
    const u = {
      username: "fictional",
      password: crypto.randomUUID(),
      company_name: "AARTHA Drive verification • fictional",
    };
    const db = await fixture(work, pass);
    await db.chooseFolder();
    await db.api("/api/setup", "POST", u);
    await require("../demo/seed.cjs")(db);
    const file = path.join(work, (await db.createBackupFile()).split(" ")[0]);
    const content = fs.readFileSync(file);
    assert.equal(JSON.parse(content).format, "aartha-vault-v1");
    assert(!content.includes(u.company_name));
    const hash = sha(content);
    fs.writeFileSync(
      path.join(work, "test-only.json"),
      JSON.stringify({ pass, u, hash, records: db.getState() }),
      { mode: 0o600, flag: "wx" },
    );
    console.log(JSON.stringify({ work, file, hash, bytes: content.length }));
  } else if (mode === "restore") {
    const { pass, u, hash, records } = JSON.parse(
      fs.readFileSync(path.join(root, "test-only.json")),
    );
    const downloaded = fs.readFileSync(download);
    assert.equal(sha(downloaded), hash);
    for (const chrome of [false, true]) {
      const destination = fs.mkdtempSync(path.join(root, "clean-"));
      const db = await fixture(destination, pass, chrome);
      await db.chooseFolder();
      await db.api("/api/setup", "POST", {
        ...u,
        company_name: "Temporary target",
      });
      await db.api("/api/restore", "POST", {
        file_base64: downloaded.toString("base64"),
      });
      await db.api("/api/login", "POST", u);
      const current = JSON.parse(JSON.stringify(db.getState()));
      for (const key of Object.keys(records))
        if (!["commit_history", "revision", "updated_at"].includes(key))
          assert.deepEqual(current[key], records[key], key);
      assert(
        fs.readdirSync(destination).some((f) => f.startsWith("AARTHA_Safety_")),
      );
      console.log(
        chrome ? "Chrome adapter" : "Desktop adapter",
        "PASS restored all business tables and login",
        hash,
        current.sales.length,
        current.purchases.length,
        current.products.length,
      );
    }
  } else
    throw Error(
      "Specify prepare or restore <temporary test dir> <downloaded backup>",
    );
})();
