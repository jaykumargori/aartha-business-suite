// Run in Chrome for Testing on a disposable CI runner, using real extension storage.
// The folder picker is replaced by Chrome's origin-private filesystem.
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");
const puppeteer = require("puppeteer");
const exercise = require("./returning-login.cjs");
async function main() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "aartha-chrome-qa-"));
  const password = crypto.randomUUID();
  let pageUrl;
  for (let phase = 0; phase < 4; phase++) {
    const browser = await puppeteer.launch({
      headless: false,
      dumpio: true,
      userDataDir: profile,
      // Register the unpacked folder at startup. Do not reinstall it by CDP over a restored tab.
      enableExtensions: true,
      args: ["--load-extension=" + path.resolve("dist/extension")],
      pipe: true,
      protocolTimeout: 180000,
    });
    try {
      console.log("launch", phase, await browser.version());
      browser.on("targetdestroyed", (t) =>
        console.log("closed", t.type(), t.url().slice(0, 75)),
      );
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
      page.on("console", (msg) =>
        console.log("app", msg.type(), msg.text().slice(0, 140)),
      );
      await page.goto(pageUrl);
      await page.waitForFunction(
        () =>
          window.AARTHA_DB &&
          document.querySelector("#authCard h1") &&
          !document
            .querySelector("#authCard")
            .innerText.includes("Opening your workspace"),
      );
      console.log("auth screen", phase, await page.title());
      const result = await page.evaluate(exercise, phase, password);
      if (phase === 2)
        await page.evaluate(async () => {
          // Simulate a lost permission grant without deleting any workspace files.
          await new Promise((resolve, reject) => {
            const request = indexedDB.open("AARTHA_CHROME_LOCAL");
            request.onerror = () => reject(request.error);
            request.onsuccess = () => {
              const tx = request.result.transaction("records", "readwrite");
              tx.objectStore("records").delete("folderHandle");
              tx.oncomplete = () => {
                request.result.close();
                resolve();
              };
              tx.onabort = () => reject(tx.error);
            };
          });
        });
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
