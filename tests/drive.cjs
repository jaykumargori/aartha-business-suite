const assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");
const { fixture } = require("./check.cjs");
const createDrive = require("../src/drive.js");
async function test(chrome) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aartha-google-"));
  try {
    let offline = true,
      account = "1",
      content,
      file,
      calls = 0;
    const drive = createDrive(
      { token: async () => "dummy", clear: async () => {} },
      async (url, init) => {
        calls++;
        assert.equal(init.headers.Authorization, "Bearer dummy");
        const u = new URL(url);
        assert.equal(u.origin, "https://www.googleapis.com");
        if (u.pathname.endsWith("/about"))
          return Response.json({
            user: { permissionId: account, emailAddress: "test@example.com" },
          });
        if (offline) throw Error("offline");
        if (u.pathname.startsWith("/upload")) {
          const [, meta, data] = init.body
            .split("\r\n\r\n")
            .map((t) => t.split("\r\n--")[0]);
          content = data;
          file = {
            ...JSON.parse(meta),
            id: "test",
            ownedByMe: true,
            shared: false,
            size: data.length,
            sha256Checksum: require("node:crypto")
              .createHash("sha256")
              .update(data)
              .digest("hex"),
          };
          return Response.json(file);
        }
        if (u.searchParams.has("alt")) return new Response(content);
        if (u.pathname.endsWith("/test")) return Response.json(file);
        return Response.json({ files: file ? [file] : [] });
      },
    );
    const db = await fixture(dir, crypto.randomUUID(), chrome, drive);
    const owner = {
      username: "fictional",
      password: crypto.randomUUID(),
      company_name: "Fictional test company",
    };
    await db.chooseFolder();
    await db.api("/api/setup", "POST", owner);
    await db.createBackupFile();
    assert.equal(calls, 0);
    const action = db.backups.drive;
    await action("connect");
    await db.createBackupFile();
    await action("retry");
    const status = async () => (await db.backups.status()).cloud;
    assert.match((await status()).error, /offline/);
    assert.equal((await status()).pending.length, 1);
    offline = false;
    account = "2";
    await action("retry");
    assert.match((await status()).error, /account changed/);
    assert(!file);
    account = "1";
    await action("retry");
    assert.equal((await status()).pending.length, 0);
    assert(!content.includes(owner.company_name));
    assert.equal(content, fs.readFileSync(path.join(dir, file.name), "utf8"));
    assert.equal((await action("list"))[0].id, "test");
    await assert.rejects(
      drive({ op: "upload", name: file.name, text: "{}", account }),
      /encrypted/,
    );
    file.shared = true;
    await assert.rejects(action("download", "test"), /private/);
    file.shared = false;
    const saved = file.sha256Checksum;
    file.sha256Checksum = "bad";
    await assert.rejects(action("download", "test"), /checksum/);
    file.sha256Checksum = saved;
    await action("download", "test");
    await db.api("/api/login", "POST", owner);
    assert(fs.readdirSync(dir).some((f) => f.startsWith("AARTHA_Safety_")));
    await action("disconnect");
    assert.equal(await status(), null);
    console.log(
      chrome ? "Chrome" : "Desktop",
      "PASS simulated Drive opt-in, offline retry, account binding, checksum, restore and disconnect",
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
test(false).then(() => test(true));
