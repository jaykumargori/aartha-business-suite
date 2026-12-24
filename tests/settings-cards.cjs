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
      companies: [
        { id: "a", active: true, name: "Test" },
        { id: "b", active: false, name: "Second" },
      ],
      user: { role: "Owner" },
    };
    $("#authScreen").classList.add("hidden");
    $("#appShell").classList.remove("hidden");
    let saved;
    window.api = async (url, method, data) => {
      if (url === "/api/access-control")
        return {
          config: { modules: {} },
          users: [],
          audit: Array.from({ length: 121 }, (_, i) => ({
            action: "Change " + i,
          })),
        };
      check(url === "/api/company" && method === "POST", "unexpected request");
      saved = data;
      Object.assign(S.boot.company, data);
    };
    window.loadApp = async () => {};
    setPage("settings");
    const keys = $$(".pref-card").map((b) => b.dataset.pref);
    check(keys.length === 12 && keys.includes("access"), "owner cards");
    for (const key of keys) {
      const button = document.querySelector('[data-pref="' + key + '"]');
      check(button.scrollWidth <= button.clientWidth + 1, key + " overflow");
      button.click();
      check($(".pref-detail .card"), key + " detail");
      if (key === "companies") {
        openCompanyDeletion();
        check(
          $("#deleteTarget").options.length === 2 &&
            $("#deleteConfirmed").disabled,
          "only inactive companies",
        );
        $("#deleteTarget").value = "b";
        $("#deleteConfirmation").value = "Second";
        $("#deleteConfirmation").dispatchEvent(
          new Event("input", { bubbles: true }),
        );
        check(!$("#deleteConfirmed").disabled, "confirmed company");
        closeModal();
      }
      if (key === "modules") {
        await new Promise((resolve) => setTimeout(resolve, 10));
        check(
          $$('[role="switch"][data-module]').length === 16,
          "company switches",
        );
        $('[data-module="tasks"]').click();
        check(!$(".access-pending").hidden, "review module changes");
        $('[data-access="discard"]').click();
      }
      if (key === "access") {
        await new Promise((resolve) => setTimeout(resolve, 10));
        check($$(".reg-tabs button").length === 4, "access tabs");
        $('[data-tab="3"]').click();
        check(
          $(".reg-pager").textContent.includes("of 121 records"),
          "full audit history",
        );
      }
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
        $(".pref-card").dataset.pref === "payments" &&
        search.value === "ifsc",
      "search keeps typed query",
    );
    search.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
    check(
      S.settingsSection === "payments" && $(".pref-detail .card"),
      "Enter opens first matching setting",
    );
    $(".pref-detail [data-pref]").click();
    S.boot.user.role = "Staff";
    setPage("settings");
    check(
      $$(".pref-card").length === 8 &&
        !$(
          '[data-pref="modules"],[data-pref="reset"],[data-pref="corrections"],[data-pref="access"]',
        ),
      "staff access",
    );
    document.body.textContent = "PASS settings " + innerWidth;
  } catch (e) {
    document.body.textContent = "FAIL " + e.stack;
  }
}
require("./browser-ui.cjs")("settings", checkCards);
