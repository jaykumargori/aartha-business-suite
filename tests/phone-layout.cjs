// Every page and the main forms must fit phone screens, with long names and amounts.
require("./browser-ui.cjs")("phone-layout", async function () {
  try {
    const check = (ok, message) => {
      if (!ok) throw Error(message);
    };
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const long = "Shree Mahalakshmi Electronics & Mobile Accessories Private Limited";
    const day = today();
    const rows = (make) => Array.from({ length: 12 }, (_, i) => ({ id: i + 1, ...make(i + 1) }));
    const party = (i) => ({ name: long + " " + i, phone: "9876543210", email: "accounts.department@example-company.in", gstin: "24ABCDE1234F1Z5", state: "Gujarat", balance: 1234567.89 });
    const bill = (i) => ({ customer_id: 1, vendor_id: 1, invoice_no: "SI-2026-27-" + i, bill_no: "PI-2026-27-" + i, bill_type: "GST", bill_date: day, date: day, due_date: day, status: "Part paid", customer_name: long, vendor_name: long, taxable: 1000000, total: 1234567.89, paid: 100, balance: 1234467.89 });
    const names = "customers vendors products sales sale_items purchases purchase_items payments serials stock_movements quotations quotation_items expenses loans loan_schedule loan_payments investments investment_flows employees attendance tasks policies service_jobs service_job_events service_job_parts accounts account_groups journal_entries journal_lines inventory_adjustments challans users audit_logs reminder_actions tally_import_log tally_imported_vouchers recent_sales recent_purchases".split(" ");
    const data = Object.fromEntries(names.map((name) => [name, []]));
    Object.assign(data, {
      customers: rows(party), vendors: rows(party), sales: rows(bill), purchases: rows(bill), recent_sales: rows(bill), recent_purchases: rows(bill),
      products: rows((i) => ({ name: long + " " + i, kind: "product", stock: 10, rate: 99999.99, purchase_rate: 88888.88, gst_percent: 18, hsn: "85171300", unit: "Nos" })),
      sale_items: [{ id: 1, sale_id: 1, product_id: 1, qty: 1, rate: 100, gst_percent: 18 }],
      expenses: rows(() => ({ date: day, category: "Office rent and maintenance", amount: 123456.78, notes: long })),
      employees: rows((i) => ({ name: long + i, role: "Technician", phone: "9876543210", salary: 25000, status: "Active" })),
      attendance: rows((i) => ({ employee_id: i, attendance_date: day, status: "Present", check_in: "09:00", check_out: "18:00" })),
      tasks: rows((i) => ({ title: "Call " + long, due_date: day, status: "Open", priority: "High" })),
      service_jobs: rows((i) => ({ job_no: "JOB-0000" + i, job_date: day, customer_id: 1, customer_name: long, customer_phone: "9876543210", device: "Laptop", brand_model: "Dell Inspiron 15 3520", complaint: "No power", status: "Received", estimate: 12000, received: 1000 })),
    });
    const modules = window.AARTHA_DB.effectiveAccess ? "sales purchases quotations inventory service crm expenses loans investments accounts attendance tasks insurance mediclaim reports data".split(" ") : [];
    const allow = Object.fromEntries("view create edit delete approve print export".split(" ").map((a) => [a, true]));
    S.boot = {
      company: { name: long, state: "Gujarat" },
      companies: [{ id: "a", name: long, active: true }, { id: "b", name: "Second" }],
      active_company_id: "a",
      data,
      metrics: { cash_bank: 12345678.9, receivables: 12345678.9, payables: 12345678.9 },
      data_folder: "C:\\Users\\Shop\\Documents\\AARTHA Data",
      license: { state: "active", label: "Active" },
      user: { id: 1, username: "owner", display_name: "Owner", role: "Owner", permissions: { modules: Object.fromEntries(modules.map((m) => [m, true])), actions: Object.fromEntries(modules.map((m) => [m, allow])) } },
    };
    window.loadApp = async () => {};
    $("#authScreen").classList.add("hidden");
    $("#appShell").classList.remove("hidden");
    S.period = { type: "all" };
    syncFinancialPeriodUI();

    // Visible elements beyond the screen edge, unless a scrolling box holds them.
    const outside = (root) => {
      const width = document.documentElement.clientWidth;
      for (const el of root.querySelectorAll("*")) {
        const box = el.getBoundingClientRect();
        if (!box.width || !box.height || (box.right <= width + 1 && box.left >= -1) || el.closest("#sidebar,#toastRoot,option")) continue;
        let holder = el.parentElement;
        while (holder && !/auto|scroll|hidden|clip/.test(getComputedStyle(holder).overflowX)) holder = holder.parentElement;
        if (!holder || holder === document.body || holder === document.documentElement) return `${el.tagName}.${el.className} ${Math.round(box.left)}-${Math.round(box.right)}`;
      }
      return "";
    };
    const fits = (what, root = document.body) => {
      check(document.documentElement.scrollWidth <= innerWidth, what + " scrolls sideways: " + document.documentElement.scrollWidth);
      check(!outside(root), what + ": " + outside(root));
    };
    const bar = $(".topbar");
    const inBar = (what) => {
      const outer = bar.getBoundingClientRect();
      const boxes = [...bar.querySelectorAll(".mobile-menu,.breadcrumb,.financial-period-control,.global-search-wrap,.icon-button,.logout-top")].map((el) => [el.className, el.getBoundingClientRect()]);
      for (const [name, box] of boxes) check(box.width > 30 && box.top >= outer.top && box.bottom <= outer.bottom, what + " bar: " + name);
      for (const [i, [a, x]] of boxes.entries())
        for (const [b, y] of boxes.slice(i + 1)) check(x.right <= y.left + 1 || y.right <= x.left + 1 || x.bottom <= y.top + 1 || y.bottom <= x.top + 1, `${what} bar: ${a} covers ${b}`);
    };
    for (const page of ["dashboard", ...modules, "settings"]) {
      setPage(page);
      fits(page);
      inBar(page);
    }
    check($(".global-search-input").offsetWidth >= 120, "search is usable");
    S.period = { type: "custom", start: day, end: day };
    syncFinancialPeriodUI();
    $("#financialPeriodDates").classList.remove("hidden");
    fits("custom period");
    inBar("custom period");
    $("#financialPeriodDates").classList.add("hidden");
    for (const key of $$(".pref-card").map((card) => card.dataset.pref).filter((key) => key !== "access")) {
      setPage("settings");
      document.querySelector(`[data-pref="${key}"]`).click();
      fits("setting " + key);
    }
    for (const kind of ["sale", "purchase"]) {
      await openTransaction(kind);
      fits(kind + " form", $("#modalBackdrop"));
      const small = [...$("#modalBackdrop").querySelectorAll("input:not([type=checkbox]),select,textarea")].find((el) => el.offsetHeight && parseFloat(getComputedStyle(el).fontSize) < 16);
      check(!small, kind + " form would zoom on iPhone: " + small?.name);
      closeModal();
    }
    // The menu opens over the page, and a tap beside it only closes it.
    setPage("sales");
    $("#mobileMenu").click();
    await wait(300);
    check($("#sidebar").getBoundingClientRect().left === 0, "menu opens");
    let reached = false;
    $("#content").addEventListener("click", () => (reached = true));
    $("#content").click();
    check(!$("#sidebar").classList.contains("open") && !reached, "tap beside the menu closes it");
    $("#mobileMenu").click();
    document.querySelector('.nav-item[data-page="crm"]').click();
    check(S.page === "crm" && !$("#sidebar").classList.contains("open"), "menu navigates");
    document.body.textContent = "PASS phone-layout " + innerWidth;
  } catch (error) {
    document.body.textContent = "FAIL " + error.stack;
  }
}, null, [412, 390, 360, 320]);
