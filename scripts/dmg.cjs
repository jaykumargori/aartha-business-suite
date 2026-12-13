const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const { version } = require("../package.json");
const arch = process.argv[2] || "arm64";
if (!["arm64", "x64"].includes(arch)) throw Error("Invalid Mac architecture");
const app = (arch === "x64" ? "dist/mac" : "dist/mac-arm64") + "/AARTHA.app";
const output = `dist/AARTHA-${version}-${arch}.dmg`;
const stage = fs.mkdtempSync("dist/image-");
try {
  execFileSync("codesign", ["--force", "--deep", "--sign", "-", app]);
  execFileSync("codesign", ["--verify", "--deep", "--strict", app]);
  fs.renameSync(app, stage + "/AARTHA.app");
  fs.symlinkSync("/Applications", stage + "/Applications");
  execFileSync(
    "hdiutil",
    [
      "create",
      "-ov",
      "-volname",
      "AARTHA",
      "-srcfolder",
      stage,
      "-format",
      "UDZO",
      output,
    ],
    { stdio: "inherit" },
  );
  execFileSync("hdiutil", ["verify", output], { stdio: "inherit" });
} finally {
  if (fs.existsSync(stage + "/AARTHA.app"))
    fs.renameSync(stage + "/AARTHA.app", app);
  fs.rmSync(stage, { recursive: true });
}
