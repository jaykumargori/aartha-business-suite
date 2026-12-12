require("./browser-ui.cjs")("registers", async function () {
  try {
    const check = (ok, msg) => {
      if (!ok) throw Error(S.page + " " + msg);
    };
    const counts = {
      sales: 1,
      purchases: 1,
      quotations: 1,
      inventory: 5,
      service: 3,
      crm: 2,
      expenses: 1,
      loans: 1,
      investments: 2,
      accounts: 2,
      attendance: 2,
      tasks: 1,
      insurance: 1,
      mediclaim: 1,
      reports: 2,
      data: 2,
    };
    const rights = Object.fromEntries(
      Object.keys(counts).map((k) => [k, true]),
    );
    const data = Object.fromEntries(
      "sales purchases quotations products service_jobs customers vendors expenses loans investments accounts journal_entries employees attendance tasks policies"
        .split(" ")
        .map((k) => [k, []]),
    );
    S.boot = {
      company: { name: "Test" },
      user: {
        role: "Owner",
        id: 1,
        permissions: {
          modules: rights,
          actions: Object.fromEntries(
            Object.keys(rights).map((k) => [k, { export: true }]),
          ),
        },
      },
      metrics: {},
      data,
    };
    $("#authScreen").classList.add("hidden");
    $("#appShell").classList.remove("hidden");
    const click = (q) => $(".registers " + q).click();
    const change = (q, v, type = "change") => {
      const el = $(".registers " + q);
      el.value = v;
      el.dispatchEvent(new Event(type, { bubbles: true }));
    };
    const search = (v) => change("[type=search]", v, "input");
    const show = (p) => {
      S.page = p;
      renderPage();
    };
    for (const [p, n] of Object.entries(counts)) {
      show(p);
      check(
        $$(".registers").length === 1 && $$(".reg-tabs>*").length === n,
        "registers",
      );
      for (let i = 0; i < n; i++) {
        if (n > 1) click('[data-tab="' + i + '"]');
        check(
          $(".reg-empty") && $(".registers [data-export]").disabled,
          "empty",
        );
        const el = $(".registers");
        check(
          el.scrollWidth <= el.clientWidth + 1,
          "overflow " + el.scrollWidth + " " + el.clientWidth,
        );
      }
    }
    data.products = Array.from({ length: 312 }, (_, i) => ({
      id: i,
      name: "Part " + i,
      kind: "product",
      stock: i,
      reorder_level: 5,
      rate: i === 0 ? 100000 : 312 - i,
    }));
    data.products[311].name = "Hidden <part> & sample";
    show("inventory");
    check($$(".registers tbody tr").length === 10, "initial rows");
    click('[aria-label="Last page"]');
    check($(".reg-pager").textContent.includes("311–312 of 312"), "last page");
    click('[data-tab="1"]');
    check($(".reg-actions").textContent.includes("Inward"), "actions");
    click('[data-tab="0"]');
    check($$(".registers tbody tr").length === 2, "tab state");
    search("hidden <part>");
    check(
      $$(".registers tbody tr").length === 1 && !$(".registers part"),
      "search all",
    );
    click("[data-clear]");
    change(".reg-tools select", "Low stock");
    check($$(".registers tbody tr").length === 5, "low stock");
    click("[data-clear]");
    click('[data-sort="7"]');
    check(
      $(".registers tbody td").textContent.includes("Hidden"),
      "numeric asc",
    );
    click('[data-sort="7"]');
    check($(".registers tbody td").textContent === "Part 0", "numeric desc");
    click('[data-field="2"]');
    check($(".registers th:nth-child(3)").hidden, "columns");
    change(".reg-pager select", "25");
    check($$(".registers tbody tr").length === 25, "page size");
    let csv;
    const create = URL.createObjectURL;
    URL.createObjectURL = (blob) => {
      csv = blob;
      return create(blob);
    };
    const save = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      check(this.download.endsWith(".csv"), "CSV filename");
    };
    click("[data-export]");
    HTMLAnchorElement.prototype.click = save;
    URL.createObjectURL = create;
    const exported = await csv.text();
    check(
      exported.split("\r\n").length === 313 &&
        exported.includes("Hidden <part> & sample"),
      "CSV beyond current page",
    );
    click("tbody td");
    check(
      $("dialog .reg-record").textContent.includes("HSN / SAC"),
      "drawer hidden fields",
    );
    closeModal();
    data.journal_entries = Array.from({ length: 340 }, (_, i) => ({
      id: i,
      narration: "Journal " + i,
    }));
    show("accounts");
    click('[data-tab="1"]');
    search("Journal 339");
    check(
      $(".registers tbody").textContent.includes("Journal 339"),
      "full journal",
    );
    renderPage();
    check($(".reg-tools input").value === "Journal 339", "refresh state");
    S.boot.user.permissions.actions.tasks.export = false;
    data.tasks = [{ title: "Example", status: "Open", id: 3 }];
    show("tasks");
    check(!$(".registers [data-export]"), "export permission");
    let updated;
    window.updateTask = (id, status) => {
      updated = [id, status];
    };
    await Promise.resolve();
    change("tbody select", "Done");
    check(updated?.join() === "3,Done", "task action");
    const party = { name: "Example", id: 1 };
    const row = {
      id: 1,
      customer_id: 1,
      vendor_id: 1,
      invoice_no: "INV-1",
      bill_no: "PUR-1",
      status: "Unpaid",
      total: 89,
      balance: 89,
      bill_type: "GST",
      technician: "Test",
    };
    for (const k of "customers vendors".split(" ")) data[k] = [party];
    for (const k of "sales purchases quotations expenses accounts employees loans investments attendance service_jobs loan_schedule investment_flows service_job_parts serials inventory_adjustments stock_movements challans policies tally_imported_vouchers tally_import_log payments sale_items purchase_items".split(
      " ",
    ))
      data[k] = [row];
    data.policies.push({ ...row, policy_type: "Mediclaim" });
    for (const [p, n] of Object.entries(counts)) {
      show(p);
      for (let i = 0; i < n; i++) {
        if (n > 1) click('[data-tab="' + i + '"]');
        if ($(".reg-empty")) continue;
        check(
          $$(".registers tbody tr:first-child td").length ===
            $$(".registers th").length,
          "cells " + i,
        );
        click('[data-sort="0"]');
      }
    }
    show("crm");
    await Promise.resolve();
    click("tbody button");
    check($$("dialog .reg-tabs button").length === 6, "customer tabs");
    $('dialog [data-tab="5"]').click();
    check(
      $("dialog [aria-pressed=true]").textContent.includes("Payments"),
      "customer payments",
    );
    check(!$("dialog [data-export]"), "nested export");
    viewParty360("vendor", 1);
    check($$("dialog .reg-tabs button").length === 4, "vendor tabs");
    viewLoan(1);
    check(
      $("dialog .reg-tabs").textContent.includes("Instalments"),
      "schedule",
    );
    viewServiceJob(1);
    check(
      $("dialog .reg-tabs").textContent.includes("Parts consumed"),
      "parts",
    );
    openBillHistory("sale", 1);
    check(
      $("dialog .reg-tabs").textContent.includes("Changes"),
      "audit history",
    );
    document.body.textContent = "PASS registers " + innerWidth;
  } catch (e) {
    document.body.textContent = "FAIL " + e.stack;
  }
});
