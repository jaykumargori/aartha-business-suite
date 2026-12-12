// Run in Chrome for Testing on a disposable CI runner, using real extension storage.
// The folder picker is replaced by Chrome's origin-private filesystem.
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");
const puppeteer = require("puppeteer");
const exercise = require("./clean-billing.cjs");
async function main() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "aartha-chrome-qa-"));
  const password = crypto.randomUUID();
  let pageUrl;
  for (let phase = 0; phase < 3; phase++) {
    const browser = await puppeteer.launch({
      headless: false,
      dumpio: true,
      userDataDir: profile,
      enableExtensions: [path.resolve("dist/extension")],
      pipe: true,
      protocolTimeout: 180000,
    });
    try {
      if (!pageUrl) {
        const worker = await browser.waitForTarget(
          (t) =>
            t.type() === "service_worker" &&
            t.url().endsWith("/service-worker.js"),
        );
        pageUrl = new URL("index.html", worker.url()).href;
      }
      const page = await browser.newPage();
      const errors = [];
      page.on("error", (e) => errors.push(e.message));
      page.on("pageerror", (e) => errors.push(e.message));
      let loads = 0;
      page.on("load", () => loads++);
      await page.goto(pageUrl);
      const result = await page.evaluate(exercise, phase, password);
      if (errors.length || loads !== 1)
        throw Error(JSON.stringify({ errors, loads }));
      console.log(await browser.version(), "extension PASS", result);
    } finally {
      await browser.close();
    }
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
