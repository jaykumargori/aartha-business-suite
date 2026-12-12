// Runs in an isolated test profile only. No demo seed or production folder.
module.exports = async function exercise(phase, password) {
  const db = window.AARTHA_DB,
    owner = {
      username: "owner",
      password,
      state: "Gujarat",
      company_name: "Clean regression",
    };
  const check = (value, msg) => {
    if (!value) throw Error(msg);
  };
  const errors = [];
  window.addEventListener("error", (e) => errors.push(e.message));
  window.addEventListener("unhandledrejection", (e) =>
    errors.push(String(e.reason)),
  );
  const status = await db.api("/api/status");
  if (!phase) {
    check(status.setup_required, "Expected first launch");
    if (!window.desktop)
      window.showDirectoryPicker = () => navigator.storage.getDirectory();
    await db.chooseFolder();
    await db.api("/api/setup", "POST", owner);
    const blank = db.getState();
    for (const k of [
      "products",
      "customers",
      "vendors",
      "sales",
      "purchases",
      "journal_lines",
    ])
      check(!blank[k].length, "Not empty: " + k);
    await db.api("/api/products", "POST", {
      name: "QA item",
      hsn: "84713010",
      kind: "product",
      rate: 150,
      purchase_rate: 100,
      stock: 0,
    });
  } else {
    check(!status.setup_required, "Unexpected setup on restart");
    await db.api("/api/login", "POST", owner);
  }
  await loadApp();
  const verify = (n) => {
    const d = db.getState();
    check(
      d.sales.length === n && d.purchases.length === 1,
      "Wrong bill count " + d.sales.length,
    );
    check(
      new Set(d.sales.map((x) => x.invoice_no)).size === n,
      "Duplicate invoice",
    );
    check(
      d.products[0].stock === 10 - n,
      "Unexpected stock " + d.products[0].stock,
    );
    check(
      !document.querySelector("#appShell").classList.contains("hidden"),
      "Returned to login",
    );
    check(
      D().sales.length === n && D().purchases.length === 1,
      "Financial period lost bills",
    );
    check(!errors.length, errors.join("; "));
  };
  const bill = async (kind, number, qty, gst) => {
    const sale = kind === "sale",
      page = sale ? "sales" : "purchases";
    setPage(page);
    openTransaction(kind);
    const form = document.querySelector("#txForm");
    check(form, "Bill form missing");
    const change = (el, value) => {
      el.value = value;
      el.dispatchEvent(new Event("change", { bubbles: true }));
    };
    change(form.elements.bill_type, gst ? "GST" : "Non-GST");
    form.elements.docno.value = number;
    form.elements.new_party_name.value = "QA " + number;
    form.elements.new_party_state.value = "Gujarat";
    form.elements.place_of_supply_state.value = "Gujarat";
    if (!sale) form.elements.party_invoice.value = "SUP-1";
    change(
      form.querySelector(".line-product"),
      String(db.getState().products[0].id),
    );
    form.querySelector(".line-rate").value = sale ? 150 : 100;
    form.querySelector(".line-qty").value = qty;
    form.querySelector(".line-gst").value = gst ? 18 : 0;
    updateTotals();
    check(
      form.checkValidity(),
      "Invalid " + form.querySelector(":invalid")?.name,
    );
    const save = Array.from(document.querySelectorAll("button")).find(
      (el) =>
        el.textContent.trim() ===
        "Save " + (sale ? "Sales" : "Purchase") + " Bill",
    );
    check(save, "No save button");
    save.click();
    const until = Date.now() + 45000;
    while (
      !document.querySelector("#postBillPaymentForm") &&
      Date.now() < until
    ) {
      const problem = document.querySelector(".toast.error");
      if (problem) throw Error(problem.textContent);
      if (errors.length) throw Error(errors.join("; "));
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    check(
      document.querySelector("#postBillPaymentForm"),
      "No payment prompt: " + document.body.innerText.slice(-220),
    );
    skipBillPayment();
    check(S.page === page, "Thrown back from " + page + " to " + S.page);
    check(
      db
        .getState()
        [page].some((r) => (sale ? r.invoice_no : r.bill_no) === number),
      "Missing " + number,
    );
  };
  if (!phase) {
    await bill("purchase", "PUR-1", 10, false);
    await bill("sale", "INV-1", 1, false);
    verify(1);
    // Balanced historical ledger entries exceeding the old Math.max argument limit.
    const state = db.getState(),
      lines = state.journal_lines,
      base = lines.length;
    const pair = lines.slice(0, 2);
    check(pair.length === 2, "No posted journal");
    const start = lines.reduce((n, l) => Math.max(n, l.id), 0);
    for (let i = 0; i < 150000; i++)
      lines.push({
        ...pair[i % 2],
        id: start + i + 1,
        debit: i % 2 ? 0 : 1,
        credit: i % 2 ? 1 : 0,
      });
    await db.backupBlob();
    await loadApp();
    await bill("sale", "INV-2", 1, true);
    check(
      db.getState().journal_lines.length > base + 150000,
      "Large ledger lost",
    );
  } else {
    verify(phase + 1);
    await bill("sale", "INV-" + (phase + 2), 1, phase === 2);
  }
  verify(phase + 2);
  const lines = db.getState().journal_lines;
  check(
    lines.length > 150000 &&
      new Set(lines.map((x) => x.id)).size === lines.length,
    "Journal IDs missing or duplicated",
  );
  const balance = lines.reduce(
    (a, l) => a + Number(l.debit || 0) - Number(l.credit || 0),
    0,
  );
  check(Math.abs(balance) < 0.01, "Unbalanced journal " + balance);
  setPage("dashboard");
  check(D().recent_sales.length === phase + 2, "Recent invoices lost");
  return {
    phase,
    sales: phase + 2,
    purchases: 1,
    stock: db.getState().products[0].stock,
    lines: lines.length,
  };
};
