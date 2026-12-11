const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const { version } = require("../package.json");
const app = "dist/mac-arm64/AARTHA.app";
const output = `dist/AARTHA-${version}-arm64.dmg`;
const stage = fs.mkdtempSync("dist/image-");
try {
  execFileSync("codesign", ["--force", "--deep", "--sign", "-", app]);
  execFileSync("codesign", ["--verify", "--deep", "--strict", app]);
  execFileSync("ditto", [app, stage + "/AARTHA.app"]);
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
  fs.rmSync(stage, { recursive: true });
}
