// Run from the repository root with CHROME_PATH set outside macOS.
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path"),
  { execFileSync } = require("node:child_process");
module.exports = function runUI(name, test, setup) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aartha-ui-"));

  try {
    const temp = path.join(dir, "ui");
    fs.cpSync(process.env.AARTHA_UI_SOURCE || "src", temp, { recursive: true });
    if (setup)
      fs.appendFileSync(
        path.join(temp, "release.js"),
        "\n(" + setup.toString() + ")();",
      );
    const replace = (file, a, b) => {
      const f = path.join(temp, file);
      fs.writeFileSync(f, fs.readFileSync(f, "utf8").replace(a, b));
    };
    replace("app.js", /^init\(\);/m, "");
    replace(
      "index.html",
      "</body>",
      '<script src="./check.js"></script></body>',
    );
    fs.writeFileSync(
      path.join(temp, "check.js"),
      "(" + test.toString() + ")()",
    );
    for (const w of [1440, 960, 500]) {
      const html = execFileSync(
        process.env.CHROME_PATH ||
          "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        [
          "--headless",
          "--disable-background-networking",
          "--no-first-run",
          "--user-data-dir=" + path.join(dir, "profile"),
          "--window-size=" + w + ",900",
          "--virtual-time-budget=5000",
          "--dump-dom",
          require("node:url").pathToFileURL(path.join(temp, "index.html")).href,
        ],
        { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 20000 },
      );
      if (!html.includes("PASS " + name + " " + w))
        throw Error(html.slice(-900));
      console.log("PASS", name, w);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};
