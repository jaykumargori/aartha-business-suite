// Run from the repository root with CHROME_PATH set outside macOS.
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path"),
  { execFileSync } = require("node:child_process");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aartha-cards-"));
async function checkCards() {
  try {
    const check = (condition, message) => {
      if (!condition) throw Error(message);
    };
    S.boot = {
      company: {
        name: "Test",
        state: "Maharashtra",
        upi_id: "sample",
        invoice_footer: "Footer",
      },
      data: { users: [] },
      user: { role: "Owner" },
    };
    $("#authScreen").classList.add("hidden");
    $("#appShell").classList.remove("hidden");
    let saved;
    window.api = async (url, method, data) => {
      check(url === "/api/company" && method === "POST", "unexpected request");
      saved = data;
      Object.assign(S.boot.company, data);
    };
    window.loadApp = async () => {};
    setPage("settings");
    const keys = $$(".pref-card").map((b) => b.dataset.pref);
    check(keys.length === 10, "owner cards");
    for (const key of keys) {
      const button = document.querySelector('[data-pref="' + key + '"]');
      check(button.scrollWidth <= button.clientWidth + 1, key + " overflow");
      button.click();
      check($(".pref-detail .card"), key + " detail");
      if (key === "corrections")
        check($("#adminDeleteRecord option"), "record selector");
      const edit = {
        profile: ["name", "Updated"],
        invoices: ["invoice_footer", "New footer"],
        payments: ["upi_id", "new"],
      }[key];
      if (edit) {
        const [name, value] = edit,
          form = $("#companyForm");
        form.elements[name].value = value;
        saved = null;
        form.requestSubmit();
        await new Promise((r) => setTimeout(r, 10));
        check(saved?.[name] === value, key + " save");
        check(
          !("company_logo_data" in saved || "payment_qr_data" in saved),
          "image overwritten",
        );
        check(!$(".pref-detail"), "save navigation");
      } else $(".pref-detail [data-pref]").click();
    }
    check(
      S.boot.company.name === "Updated" &&
        S.boot.company.invoice_footer === "New footer" &&
        S.boot.company.upi_id === "new",
      "independent edits",
    );
    const search = $("#prefSearch");
    search.value = "ifsc";
    search.dispatchEvent(new Event("input", { bubbles: true }));
    check(
      $$(".pref-card").length === 1 &&
        $(".pref-card").dataset.pref === "payments",
      "search",
    );
    S.boot.user.role = "Staff";
    setPage("settings");
    check(
      $$(".pref-card").length === 8 &&
        !$('[data-pref="reset"],[data-pref="corrections"]'),
      "staff access",
    );
    document.body.textContent = "PASS settings " + innerWidth;
  } catch (e) {
    document.body.textContent = "FAIL " + e.stack;
  }
}
try {
  const temp = path.join(dir, "ui");
  fs.cpSync("src", temp, { recursive: true });
  const replace = (file, a, b) => {
    const f = path.join(temp, file);
    fs.writeFileSync(f, fs.readFileSync(f, "utf8").replace(a, b));
  };
  replace("app.js", /^init\(\);/m, "");
  replace("index.html", "</body>", '<script src="./check.js"></script></body>');
  fs.writeFileSync(
    path.join(temp, "check.js"),
    "(" + checkCards.toString() + ")()",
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
        "--virtual-time-budget=1000",
        "--dump-dom",
        require("node:url").pathToFileURL(path.join(temp, "index.html")).href,
      ],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 20000 },
    );
    if (!html.includes("PASS settings")) throw Error(html.slice(-500));
    console.log(html.match(/PASS settings \d+/)[0]);
  }
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
