// Manual test only. The selected Google account receives one encrypted fictional backup.
// Run with Electron and pass the downloaded Desktop client JSON path as argv[2].
const { app, safeStorage, shell } = require("electron");
const { desktopDrive } = require("../platforms/desktop/google.js");
const { fixture } = require("./check.cjs");
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");
const assert = require("node:assert/strict");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "aartha-live-"));
app.setPath("userData", root);
async function test() {
  const client = path.resolve(process.argv[2]);
  const config = JSON.parse(fs.readFileSync(client, "utf8")).installed;
  assert(
    config?.project_id === "aartha-business-suite" && config.client_secret,
    "Expected AARTHA desktop credentials",
  );
  const options = {
    app,
    safeStorage,
    shell,
    dialog: { showOpenDialog: async () => ({ filePaths: [client] }) },
  };
  let drive = desktopDrive(options);
  const pass = crypto.randomUUID();
  const user = {
    username: "fictional",
    password: crypto.randomUUID(),
    company_name: "Fictional Drive verification",
  };
  async function start(chrome) {
    const dir = fs.mkdtempSync(path.join(root, "company-"));
    const db = await fixture(dir, pass, chrome, (message) => drive(message));
    await db.chooseFolder();
    await db.api("/api/setup", "POST", {
      ...user,
      company_name: chrome ? "Clean restore target" : user.company_name,
    });
    return { db, dir };
  }
  try {
    const { db, dir } = await start(false);
    await require("../demo/seed.cjs")(db);
    await db.backups.drive("connect");
    console.log("PASS AARTHA Google OAuth");
    const name = (await db.createBackupFile()).split(" ")[0];
    await db.backups.drive("retry");
    const { cloud } = await db.backups.status();
    if (cloud.error || cloud.pending.length)
      throw Error(cloud.error || "Pending upload");
    const text = fs.readFileSync(path.join(dir, name), "utf8");
    assert(!text.includes(user.company_name));
    console.log("PASS verified encrypted upload", name);
    drive = desktopDrive(options);
    const file = (await db.backups.drive("list")).find((f) => f.name === name);
    assert(file, "Uploaded backup missing from Drive list");
    const bytes = await drive({
      op: "download",
      id: file.id,
      account: cloud.account,
    });
    assert(bytes === text, "Downloaded backup differed from local copy");
    console.log("PASS token refresh, list and byte comparison", file.id);
    const records = JSON.parse(JSON.stringify(db.getState()));
    for (const chrome of [false, true]) {
      const target = chrome ? await start(true) : { db, dir };
      if (!chrome) {
        await db.api("/api/customers", "POST", {
          name: "To remove on restore",
        });
        await db.backups.drive("download", file.id);
      } else {
        await target.db.api("/api/restore", "POST", {
          file_base64: Buffer.from(bytes).toString("base64"),
        });
      }
      await target.db.api("/api/login", "POST", user);
      const restored = JSON.parse(JSON.stringify(target.db.getState()));
      for (const key of Object.keys(records))
        if (!["commit_history", "revision", "updated_at"].includes(key))
          assert.deepEqual(restored[key], records[key], key);
      assert(
        fs.readdirSync(target.dir).some((f) => f.startsWith("AARTHA_Safety_")),
      );
      console.log(
        "PASS",
        chrome ? "Chrome storage adapter" : "Desktop Drive restore",
        "login, safety backup and business records",
      );
    }
  } finally {
    await drive({ op: "disconnect" });
  }
}
app
  .whenReady()
  .then(test)
  .then(
    () => app.exit(0),
    (e) => {
      console.error(
        "Live test failed:",
        e.message.replace(/GOCSPX-\S+/g, "[redacted]"),
      );
      app.exit(1);
    },
  );
