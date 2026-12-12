const { app, dialog } = require("electron");
const path = require("node:path");
const run = require("./returning-login.cjs");
const { QA_ROOT, QA_PASS, QA_PHASE } = process.env;
if (!QA_ROOT || !QA_PASS) throw Error("Use the clean restart launcher");
app.setPath("userData", path.join(QA_ROOT, "profile"));
let picks = 0;
dialog.showOpenDialog = async () => {
  picks++;
  return {
    filePaths: [path.join(QA_ROOT, QA_PHASE === "2" ? "empty" : "company")],
    canceled: false,
  };
};
const fail = (e) => {
  console.error(e);
  app.exit(1);
};
setTimeout(() => fail("Timed out"), 150000);
app.on("render-process-gone", (_, wc, details) => fail(details.reason));
app.on("browser-window-created", (_, win) => {
  let loaded = false;
  win.on("unresponsive", () => fail("unresponsive"));
  win.webContents.on("did-finish-load", async () => {
    if (loaded) return fail("Unplanned reload");
    loaded = true;
    try {
      const result = await win.webContents.executeJavaScript(
        "(" +
          run.toString() +
          ")(" +
          Number(QA_PHASE) +
          "," +
          JSON.stringify(QA_PASS) +
          ")",
      );
      if (picks !== [2, 0, 1, 1][Number(QA_PHASE)])
        throw Error("Unexpected folder selection");
      console.log(process.platform, "PASS", result);
      app.exit(0);
    } catch (e) {
      fail(e);
    }
  });
});
require("../platforms/desktop/main.js");
