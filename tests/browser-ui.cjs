// Run from the repository root with CHROME_PATH set outside macOS.
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path"),
  { spawn } = require("node:child_process");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function launchChrome(chromePath, dir) {
  const child = spawn(
    chromePath,
    [
      "--headless",
      "--disable-background-networking",
      "--no-first-run",
      "--remote-debugging-port=0",
      "--user-data-dir=" + path.join(dir, "profile"),
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "pipe"] },
  );
  const endpoint = new Promise((resolve, reject) => {
    let buffer = "";
    const timer = setTimeout(
      () => reject(Error("Chrome did not expose a DevTools endpoint.")),
      20000,
    );
    child.stderr.on("data", (chunk) => {
      buffer += chunk;
      const match = buffer.match(/DevTools listening on (ws:\/\/\S+)/);
      if (!match) return;
      clearTimeout(timer);
      resolve(match[1]);
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      reject(Error("Chrome exited before DevTools was ready: " + code));
    });
  });
  return { child, endpoint };
}

module.exports = function runUI(name, test, setup, phoneWidths) {
  (async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aartha-ui-"));
    let chrome = null,
      ws = null;
    try {
      const temp = path.join(dir, "ui");
      fs.cpSync(process.env.AARTHA_UI_SOURCE || "src", temp, {
        recursive: true,
      });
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
      // Only tests/cloud-license.cjs is about the license. Never ask the live server here.
      replace("browser-db.js", "async function getLicenseStatus(){", "async function getLicenseStatus(){if(!cloudRequested())return {state:'active',label:'Active'};");
      replace(
        "index.html",
        "</body>",
        '<script src="./check.js"></script></body>',
      );
      fs.writeFileSync(
        path.join(temp, "check.js"),
        "(" + test.toString() + ")()",
      );

      const started = launchChrome(
        process.env.CHROME_PATH ||
          "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        dir,
      );
      chrome = started.child;
      const wsUrl = await started.endpoint;
      ws = new WebSocket(wsUrl);
      await new Promise((resolve, reject) => {
        ws.addEventListener("open", resolve, { once: true });
        ws.addEventListener("error", reject, { once: true });
      });
      let nextId = 0;
      const pending = new Map();
      ws.addEventListener("message", (event) => {
        const message = JSON.parse(String(event.data));
        if (!message.id || !pending.has(message.id)) return;
        const { resolve, reject } = pending.get(message.id);
        pending.delete(message.id);
        if (message.error) reject(Error(message.error.message));
        else resolve(message.result);
      });
      const send = (method, params = {}, sessionId) =>
        new Promise((resolve, reject) => {
          const id = ++nextId;
          pending.set(id, { resolve, reject });
          ws.send(
            JSON.stringify({
              id,
              method,
              params,
              ...(sessionId ? { sessionId } : {}),
            }),
          );
        });

      const url = require("node:url").pathToFileURL(
        path.join(temp, "index.html"),
      ).href;
      for (const w of phoneWidths || [1440, 960, 500]) {
        const { targetId } = await send("Target.createTarget", {
          url: "about:blank",
        });
        try {
          const { sessionId } = await send("Target.attachToTarget", {
            targetId,
            flatten: true,
          });
          await send(
            "Emulation.setDeviceMetricsOverride",
            { width: w, height: 900, deviceScaleFactor: 1, mobile: !!phoneWidths },
            sessionId,
          );
          if (phoneWidths)
            await send("Emulation.setTouchEmulationEnabled", { enabled: true }, sessionId);
          await send("Page.navigate", { url }, sessionId);
          const deadline = Date.now() + 20000;
          let result = "";
          while (Date.now() < deadline) {
            const evaluation = await send(
              "Runtime.evaluate",
              {
                expression:
                  '(() => { const b = document.body; const t = b ? b.textContent : ""; return /^(PASS|FAIL) /.test(t) ? t : ""; })()',
                returnByValue: true,
              },
              sessionId,
            ).catch(() => null);
            const value = evaluation?.result?.value || "";
            if (value.startsWith("PASS ")) {
              result = value;
              break;
            }
            if (value.startsWith("FAIL ")) throw Error(value);
            await sleep(25);
          }
          if (!result) {
            const evaluation = await send(
              "Runtime.evaluate",
              {
                expression: "document.documentElement.outerHTML",
                returnByValue: true,
              },
              sessionId,
            ).catch(() => null);
            throw Error((evaluation?.result?.value || "").slice(-900));
          }
          if (!result.includes("PASS " + name + " " + w))
            throw Error(result.slice(-900));
          console.log("PASS", name, w);
        } finally {
          await send("Target.closeTarget", { targetId }).catch(() => {});
        }
      }
    } finally {
      try {
        ws?.close();
      } catch {}
      try {
        chrome?.kill();
      } catch {}
      if (chrome && chrome.exitCode === null && chrome.signalCode === null) {
        await Promise.race([
          new Promise((resolve) => chrome.once("exit", resolve)),
          sleep(2000),
        ]);
      }
      try {
        fs.rmSync(dir, {
          recursive: true,
          force: true,
          maxRetries: 5,
          retryDelay: 100,
        });
      } catch {}
    }
  })().catch((error) => {
    console.error(error.stack || error);
    process.exitCode = 1;
  });
};
