require("./browser-ui.cjs")("registers", async function () {
  try {
    const check = (ok, msg) => {
      if (!ok) throw Error(S.page + " " + msg);
    };
    const counts = {
      sales: 3,
      purchases: 3,
      quotations: 1,
      inventory: 5,
      service: 3,
      crm: 2,
      expenses: 1,
      loans: 1,
      investments: 2,
      accounts: 2,
      attendance: 3,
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
          p === "attendance" && i === 0
            ? $(".att-empty")
            : $(".reg-empty") && $(".registers [data-export]").disabled,
          "empty",
        );
        const el = $(".registers");
        check(
          el.scrollWidth <= el.clientWidth + 1,
          "overflow " + el.scrollWidth + " " + el.clientWidth,
        );
      }
    }
    for (const p of ["sales", "purchases"]) {
      data[p] = ["GST", "Non-GST", "Non-GST"].map((bill_type, i) => ({
        id: i + 1,
        bill_type,
        invoice_no: "SI-0008" + i,
        bill_no: "PB-0008" + i,
        bill_date: "2026-01-0" + (i + 1),
        total: i + 1,
        status: i === 2 ? "Cancelled" : "Open",
        balance: i === 0 ? 1 : 0,
      }));
      show(p);
      for (const [index, rows, total] of [
        [0, 3, 3],
        [1, 1, 1],
        [2, 2, 2],
      ]) {
        click('[data-tab="' + index + '"]');
        check($$(".registers tbody tr").length === rows, "tax register");
        check(
          $$(".bill-summary b")[1].textContent.includes(total + ".00"),
          "net totals",
        );
        check(
          newBillIsNonGST(p === "sales" ? "sale" : "purchase") ===
            (index === 2),
          "tax default",
        );
      }
      click('[data-tab="0"]');
      const wrap = $(".registers .table-wrap");
      const row = $(".registers tbody tr:last-child");
      const id = row.cells[0];
      const trigger = row.querySelector(".reg-trigger");
      check(id.offsetHeight <= 56 && id.offsetWidth >= 100, "compact bill ID");
      check(
        !$(".registers tbody tr:first-child .reg-trigger"),
        "direct history",
      );
      check(
        trigger.getBoundingClientRect().right <=
          wrap.getBoundingClientRect().right,
        "sticky actions",
      );
      trigger.click();
      const popup = row.querySelector(".reg-popup:popover-open");
      check(
        popup?.textContent.includes(p === "sales" ? "Receive" : "Pay"),
        "payment shortcut",
      );
      const bounds = popup.getBoundingClientRect();
      check(
        bounds.left > 0 &&
          bounds.bottom <= innerHeight &&
          Math.abs(bounds.right - trigger.getBoundingClientRect().right) < 2,
        "anchored menu",
      );
      popup.hidePopover();
      click('[data-tab="0"]');
      check($("[data-date-from]") && $("[data-date-to]"), "date filters");
      change("[data-date-from]", "2026-01-02");
      check($$(".registers tbody tr").length === 2, "date from filter");
      check(
        $$(".bill-summary b")[1].textContent.includes("2.00"),
        "date summary refreshes",
      );
      change("[data-date-to]", "2026-01-02");
      check($$(".registers tbody tr").length === 1, "date to filter");
      click("[data-clear]");
      check(
        $$(".registers tbody tr").length === 3 &&
          $("[data-date-from]").value === "" &&
          $("[data-date-to]").value === "",
        "clear date filters",
      );
      click('[data-tab="2"]');
      await openTransaction(p === "sales" ? "sale" : "purchase");
      check($("#billType").value === "Non-GST", "new bill uses selected tab");
      closeModal();
      data[p] = [];
    }
    S.boot.user.permissions.actions.service.edit = true;
    data.service_jobs = [
      { id: 1, status: "Received" },
      { id: 2, status: "Ready" },
      { id: 3, status: "Delivered" },
    ];
    show("service");
    check(
      $$(".registers tbody .btn.primary")
        .map((b) => b.textContent)
        .join(",") === "Mark delivered,Mark done",
      "job actions",
    );
    await Promise.resolve();
    $$(".registers tbody .btn.primary")[1].click();
    check(
      $("#confirmJobStatus")?.textContent === "Mark done",
      "job confirmation",
    );
    closeModal();
    data.service_jobs = [];
    S.boot.user.permissions.actions.tasks.edit = true;
    data.tasks = [
      { id: 1, title: "Due now", due_date: today() },
      { id: 2, title: "Late work", due_date: "2000-01-01" },
      { id: 3, title: "Closed", status: "Done" },
    ];
    show("dashboard");
    check(
      $$(".daily-row").length === 2 &&
        $(".daily-row").textContent.includes("Late work"),
      "daily order",
    );
    check(
      $(".daily-work").scrollWidth <= $(".daily-work").clientWidth + 1,
      "daily width",
    );
    rights.tasks = false;
    show("dashboard");
    check(
      !$(".daily-work") && !$(".quick-grid").textContent.includes("Add Task"),
      "disabled tasks",
    );
    rights.tasks = true;
    data.tasks = [];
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
    click('[data-sort="8"]');
    check(
      $(".registers tbody td").textContent.includes("Hidden"),
      "numeric asc",
    );
    click('[data-sort="8"]');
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
        if ($(".reg-empty") || $(".att-register")) continue;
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
    const customer360 = Array.from(document.querySelectorAll(".registers tbody button")).find((button) => button.textContent.trim() === "View 360°");
    check(!!customer360, "customer 360 action");
    customer360.click();
    check(document.querySelectorAll("dialog .reg-tabs button").length === 6, "customer tabs");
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
    data.employees = [
      { id: 5, name: "Asha", role: "Staff", phone: "9000000000", salary: 0 },
    ];
    data.attendance = [
      {
        id: 9,
        employee_id: 5,
        attendance_date: "2026-02-01",
        status: "Present",
        check_in: "09:00",
        check_out: "17:00",
        notes: "Old note",
      },
    ];
    show("attendance");
    click('[data-tab="2"]');
    const editAttendance = $(".registers tbody .btn");
    check(editAttendance && editAttendance.textContent === "Edit", "edit attendance");
    editAttendance.click();
    await Promise.resolve();
    check(
      $("#drawerTitle").textContent.includes("Edit attendance") &&
        $("[name=status]").value === "Present" &&
        $("[name=date]").value === "2026-02-01" &&
        $("[name=notes]").value === "Old note",
      "attendance prefilled",
    );
    let attendanceSaved;
    window.api = async (url, method, payload) => {
      attendanceSaved = { url, method, data: payload };
      return { ok: true };
    };
    window.loadApp = async () => {};
    $("[name=status]").value = "Half Day";
    $("[name=notes]").value = "Updated note";
    await submitSimple("attendance");
    check(
      attendanceSaved?.url === "/api/attendance/9" &&
        attendanceSaved.method === "PATCH" &&
        attendanceSaved.data.status === "Half Day" &&
        attendanceSaved.data.notes === "Updated note" &&
        attendanceSaved.data.original_date === "2026-02-01",
      "attendance edit saved",
    );
    data.service_jobs = [
      {
        id: 7,
        job_no: "JOB-00007",
        job_date: "2026-02-01",
        customer_id: 1,
        customer_name: "Example",
        customer_phone: "9999999999",
        device: "Laptop",
        brand_model: "Model X",
        complaint: "No power",
        status: "Received",
        estimate: 1000,
        received: 100,
      },
    ];
    updateJob(7);
    check(
      $("#drawerTitle").textContent.includes("JOB-00007") &&
        $("[name=customer_name]").value === "Example" &&
        $("[name=device]").value === "Laptop" &&
        $("[name=brand_model]").value === "Model X" &&
        $("[name=complaint]").value === "No power" &&
        $("[name=estimate]").value === "1000",
      "job edit prefilled",
    );
    let jobSaved;
    window.api = async (url, method, payload) => {
      jobSaved = { url, method, data: payload };
      return { ok: true };
    };
    $("[name=device]").value = "Desktop";
    $("[name=complaint]").value = "Updated complaint";
    await submitJobUpdate(7);
    check(
      jobSaved?.url === "/api/service-jobs/7" &&
        jobSaved.method === "PATCH" &&
        jobSaved.data.device === "Desktop" &&
        jobSaved.data.complaint === "Updated complaint",
      "job edit saved",
    );
    document.body.textContent = "PASS registers " + innerWidth;
  } catch (e) {
    document.body.textContent = "FAIL " + e.stack;
  }
});
