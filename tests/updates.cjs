require("./browser-ui.cjs")("updates", async function () {
  try {
    const check = (v, name) => {
      if (!v) throw Error(name);
    };
    S.boot = {
      company: { name: "Test" },
      active_company_id: 1,
      user: { id: 1, role: "Owner" },
      data: {},
    };
    $("#authScreen").classList.add("hidden");
    $("#appShell").classList.remove("hidden");
    setPage("settings");
    $('[data-pref="updates"]').click();
    check(
      $("#updateHero").textContent.includes(window.AARTHA_RELEASE.version),
      "current version",
    );
    check($$(".reg-tabs button").length === 3, "tabs");
    for (let i = 0; i < 3; i++) {
      $('[data-tab="' + i + '"]').click();
      check($("#updatePanel").textContent.length > 0, "panel");
      check(
        $("#updates").scrollWidth <= $("#updates").clientWidth + 1,
        "overflow " + i,
      );
    }
    $('[data-tab="1"]').click();
    check($("#updatePanel").textContent.includes("Current"), "history");
    check(
      !document.querySelector('[data-update="install"]'),
      "no native installation in Chrome",
    );
    document.body.textContent = "PASS updates " + innerWidth;
  } catch (e) {
    document.body.textContent = "FAIL " + e.stack;
  }
});
require("./browser-ui.cjs")(
  "desktop-updates",
  async function () {
    try {
      const check = (v, name) => {
        if (!v) throw Error(name);
      };
      const click = async (name) => {
        document.querySelector('[data-update="' + name + '"]').click();
        await new Promise((r) => setTimeout(r, 10));
      };
      S.boot = {
        company: { name: "Sample" },
        active_company_id: 2,
        user: { id: 3, role: "Owner" },
        data: {},
      };
      $("#authScreen").classList.add("hidden");
      $("#appShell").classList.remove("hidden");
      setPage("settings");
      $('[data-pref="updates"]').click();
      await click("check");
      check($("#updateHero").textContent.includes("1.5.0"), "offer");
      check(
        $("#updatePanel").textContent.includes("Example change"),
        "changelog",
      );
      check(!$("#updatePanel img"), "unescaped notes");
      check(
        $("#updates").scrollWidth <= $("#updates").clientWidth + 1,
        "width",
      );
      check(
        $("#updateHero").textContent.includes("macOS · Intel"),
        "Intel installer label",
      );
      await click("later");
      check(!document.body.classList.contains("update-ready"), "reminder");
      let tried = "";
      window.AARTHA_DB.installDesktopUpdate = async (v) => {
        tried = v;
        return false;
      };
      await click("install");
      check(tried === "1.5.0" && !$("#appShell").inert, "cancel");
      S.boot.user.role = "Staff";
      renderPage();
      check(!$('[data-update="install"]'), "staff");
      $('[data-tab="2"]').click();
      check(
        !$('[data-update="backups"]') && !$('[data-update="login"]'),
        "staff preferences",
      );
      window.desktop.updates.check = async () => {
        throw Error("Offline");
      };
      await click("check");
      check($("#updateHero").textContent.includes("Offline"), "error");
      document.body.textContent = "PASS desktop-updates " + innerWidth;
    } catch (e) {
      document.body.textContent = "FAIL " + e.stack;
    }
  },
  function () {
    localStorage.removeItem("aartha-updates-v1");
    window.desktop = {
      folder: async () => null,
      updates: {
        check: async () => ({
          version: "1.5.0",
          size: 130000000,
          platform: "AARTHA-macOS-x64.dmg",
          releases: [
            {
              version: "1.5.0",
              date: "2026-12-13",
              notes: [{ kind: "New", text: "Example change <img>" }],
            },
          ],
        }),
      },
    };
  },
);
