// Only Node built-ins run in the signing job. No npm install or lifecycle scripts.
const fs = require("node:fs"),
  crypto = require("node:crypto"),
  { execFileSync } = require("node:child_process");
const baseline = "ab12de3d6ec9183e0407e83b6d80078950091edf";
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const json = (path) => JSON.parse(fs.readFileSync(path, "utf8"));
function next(version, title) {
  const [a, b, c] = version.split(".").map(Number);
  if (/^(BREAKING CHANGE:|\w+(\([^)]+\))?!:)/i.test(title))
    return [a + 1, 0, 0].join(".");
  if (/^feat(\([^)]+\))?:/i.test(title)) return [a, b + 1, 0].join(".");
  return [a, b, c + 1].join(".");
}
function generate() {
  const commits = git(
    "log",
    "--first-parent",
    "--reverse",
    "--format=%H%x00%cs%x00%s%x00%b%x1e",
    baseline + "..HEAD",
  )
    .split("\x1e")
    .filter((v) => v.trim());
  if (!commits.length)
    throw Error("Expected a commit after the release baseline");
  let version = "1.3.0";
  const releases = commits
    .map((line, i) => {
      const [sha, date, subject, body] = line.trim().split("\0");
      const title =
        (/^Merge pull request /.test(subject) && body?.trim().split("\n")[0]) ||
        subject;
      version = i ? next(version, title) : "1.4.0";
      const kind =
        !i || /^feat[(!:]/i.test(title)
          ? "New"
          : /^fix[(!:]/i.test(title)
            ? "Fixed"
            : "Improved";
      const notes = i
        ? [
            {
              kind,
              text: title.replace(/^\w+(\([^)]+\))?!?:\s*/, "").slice(0, 240),
            },
          ]
        : [
            {
              kind: "New",
              text: "Check for desktop updates and read release notes in Settings.",
            },
            {
              kind: "Improved",
              text: "Verify the installer and back up all registered local companies before opening it.",
            },
          ];
      return { sha, date, version, notes };
    })
    .reverse();
  releases.push({
    version: "1.3.0",
    date: git("show", "-s", "--format=%cs", baseline),
    sha: baseline,
    notes: [
      {
        kind: "Improved",
        text: "Manage users and permissions with tabs and review changes before saving.",
      },
    ],
  });
  releases.length = Math.min(30, releases.length);
  if (version.split(".").some((v) => Number(v) > 65535))
    throw Error("Version exceeds platform limits");
  return { version, releases };
}
function stamp(info) {
  const { version } = info;
  for (const file of [
    "package.json",
    "package-lock.json",
    "platforms/chrome-extension/manifest.json",
  ]) {
    const meta = json(file);
    meta.version = version;
    if (file === "package-lock.json") meta.packages[""].version = version;
    fs.writeFileSync(file, JSON.stringify(meta, null, 2) + "\n");
  }
  fs.writeFileSync(
    "src/release.js",
    "window.AARTHA_RELEASE = " + JSON.stringify(info) + ";\n",
  );
  fs.writeFileSync(
    "src/index.html",
    fs
      .readFileSync("src/index.html", "utf8")
      .replaceAll(
        /Offline Edition \d+\.\d+\.\d+( · Final Validation Candidate)?/g,
        "Offline Edition " + version,
      ),
  );
}
const macs = ["AARTHA-macOS-arm64.dmg", "AARTHA-macOS-x64.dmg"];
// Windows and Chrome are always required. The Mac apps join later, always both together.
function collect(folder) {
  const assets = {};
  const withMac = macs.some((name) => fs.existsSync(folder + "/" + name));
  for (const name of [
    ...(withMac ? macs : []),
    "AARTHA-Windows-x64.exe",
    "AARTHA-Chrome.zip",
  ]) {
    const bytes = fs.readFileSync(folder + "/" + name);
    if (!bytes.length) throw Error("Empty release file: " + name);
    assets[name] = {
      size: bytes.length,
      sha256: crypto.createHash("sha256").update(bytes).digest("hex"),
    };
  }
  return assets;
}
function sign(info) {
  const assets = collect("packages");
  const payload = JSON.stringify({ ...info, assets });
  const privateKey = crypto.createPrivateKey({
    key: Buffer.from(process.env.UPDATE_KEY, "base64"),
    type: "pkcs8",
    format: "der",
  });
  const signature = crypto.sign(null, Buffer.from(payload), privateKey);
  if (
    !crypto.verify(
      null,
      Buffer.from(payload),
      fs.readFileSync("platforms/desktop/update-public.pub"),
      signature,
    )
  )
    throw Error("Update signing key mismatch");
  fs.writeFileSync(
    "packages/update.json",
    JSON.stringify({ payload, signature: signature.toString("base64") }),
  );
  fs.writeFileSync(
    "notes.md",
    info.releases[0].notes
      .map((n) => "- **" + n.kind + "** " + n.text.replace(/[<>@]/g, ""))
      .join("\n") +
      (assets[macs[0]]
        ? ""
        : "\n\nThe Mac installers are still being built and will be added here.") +
      "\n\nInternal release for macOS (Apple Silicon 13+ or Intel 12+, ad hoc signed), Windows x64 (unsigned) and Chrome (load unpacked). The app uses update.json for verification.\n",
  );
}
if (require.main === module) {
  const info = generate();
  if (process.argv[2] === "sign") sign(info);
  else stamp(info);
  console.log(info.version);
}
module.exports = { next, stamp, generate, collect };
