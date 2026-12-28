// Keyboard entry on the real bill window, through the bridge that runs inline handlers, plus challan, job card and purchase prints.
require("./browser-ui.cjs")("bill-keys", async function () {
  try {
    const check = (ok, message) => {
      if (!ok) throw Error(message);
    };
    const errors = [];
    const showToast = window.toast;
    window.toast = (message, bad) => {
      if (bad) errors.push(message);
      showToast(message, bad);
    };
    window.addEventListener("error", (e) => errors.push(e.message));
    const product = (id, name, rate) => ({
      id,
      name,
      kind: "product",
      stock: 10,
      rate,
      purchase_rate: rate,
      gst_percent: 18,
      hsn: "8413",
      unit: "Nos",
    });
    const parties = ["Asha Stores", "Bharat Mart", "Bharat Tools"].map((name, i) => ({
      id: i + 1,
      name,
      state: "Gujarat",
    }));
    const bill = (id, bill_type) => ({
      id,
      bill_no: "PI-" + id,
      vendor_id: 1,
      bill_type,
      bill_date: "2026-12-26",
      subtotal: 100,
      cgst: 0,
      sgst: 0,
      igst: 0,
      total: 100,
      paid: 0,
      balance: 100,
      status: "Unpaid",
    });
    S.boot = {
      company: { name: "Temporary", state: "Gujarat" },
      user: { role: "Owner", id: 1, permissions: { modules: { purchases: true }, actions: { purchases: { print: true } } } },
      data: {
        customers: parties,
        vendors: parties,
        employees: [],
        accounts: [],
        quotations: [],
        sales: [],
        purchases: [bill(1, "GST"), bill(2, "Non-GST")],
        sale_items: [],
        purchase_items: [],
        challans: [
          { id: 1, challan_no: "OUT-1", direction: "Outward", party_id: 1, challan_date: "2026-12-26", items: [{ product_id: 2, qty: 3 }] },
          { id: 2, challan_no: "IN-1", direction: "Inward", party_id: 1, challan_date: "2026-12-26", items: [] },
        ],
        service_jobs: [{ id: 1, job_no: "JOB-1", customer_id: 1, work_performed: "Cleaned", parts_used: "Adapter", notes: "Tested" }],
        products: [product(1, "Pump A", 100), product(2, "Pump B", 200), product(3, "Pump C", 300), product(4, "Valve", 50)],
      },
    };
    let saved = null;
    window.api = async (url, method, body) => {
      if (url === "/api/bootstrap") return structuredClone(S.boot);
      saved = body;
      throw Error("stop after save");
    };
    $("#authScreen").classList.add("hidden");
    $("#appShell").classList.remove("hidden");

    const press = (key) =>
      document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    const type = (text) => {
      document.activeElement.value = text;
      document.activeElement.dispatchEvent(new Event("input", { bubbles: true }));
    };
    const row = (n) => $$("#lineRows tr")[n];
    const box = (n, name) => row(n).querySelector("." + name);
    const at = (n, name, message) => check(document.activeElement === box(n, name), message + ": " + document.activeElement.className);
    const items = () => $$("#lineRows tr").map((r) => r.querySelector(".line-product").value).join(" ");
    const clean = (message) => check(!errors.length, message + " showed: " + errors);

    // Customers and vendors share id numbers, so each bill must show names from its own list.
    {
      const saved = S.boot;
      const party = (id, name, gstin = "") => ({ id, name, gstin, phone: "", email: "", state: "Gujarat", address: "" });
      S.boot = structuredClone(saved);
      S.boot.data.customers = [party(1, "Anil"), party(2, "Bela"), party(3, "Bagchi", "24ABCDE1234F1Z5")];
      S.boot.data.vendors = [party(1, "Zed Traders"), party(2, "Guman Steel", "24ABCDE1234F1Z5"), party(3, "Guman Pipes"), party(4, "Only Vendor")];
      const names = () => [...$("#partySelect").options].slice(1).filter((o) => !o.hidden).map((o) => o.textContent).join("|");
      const change = (id, value) => {
        $(id).value = value;
        $(id).dispatchEvent(new Event("change", { bubbles: true }));
      };
      await openTransaction("purchase");
      change("#billType", "GST");
      check(names() === "Zed Traders|Guman Steel · 24ABCDE1234F1Z5|Guman Pipes|Only Vendor", "purchase lists vendors: " + names());
      $("#partySearch").focus();
      type("guman");
      check(names() === "Guman Steel · 24ABCDE1234F1Z5|Guman Pipes", "vendor search shows its matches: " + names());
      change("#billType", "Non-GST");
      type("");
      check(names() === "Zed Traders|Guman Steel|Guman Pipes|Only Vendor", "Non-GST search hides GSTIN: " + names());
      change("#partySelect", "2");
      check($("#newPartyName").readOnly, "chosen vendor details are locked");
      type("brand new vendor");
      check(!$("#partySelect").value && !$("#newPartyName").readOnly && !$("#newPartyName").closest(".field").hidden, "a new vendor can be added after a search with no match");
      closeModal();
      await openTransaction("sale");
      change("#billType", "GST");
      check(names() === "Anil|Bela|Bagchi · 24ABCDE1234F1Z5", "sale lists customers: " + names());
      closeModal();
      S.boot = saved;
    }

    for (const kind of ["sale", "purchase"]) {
      await openTransaction(kind);
      // Party search: arrows choose among the matches and Enter keeps the choice.
      $("[name=docno]").focus();
      press("Enter");
      check(document.activeElement.id === "partySearch", "bill number goes to party search");
      type("bharat");
      check($("#partySelect").options.length === 3, "party search renders only matching options");
      check([...$("#partySelect").options].some((o) => o.textContent.includes("Bharat Tools")), "matching vendor remains selectable");
      press("ArrowDown");
      press("ArrowDown");
      check($("#partySelect").value === "3", "arrow chooses party");
      press("Enter");
      check($("#partySelect").value === "3", "Enter keeps the party chosen by arrow");
      at(0, "line-item-search", "party goes to first line");

      // Item search: the highlighted item is the one billed.
      press("Enter");
      check(items() === "", "Enter on an empty search picks nothing");
      errors.length = 0;
      type("pump");
      press("ArrowDown");
      press("ArrowDown");
      press("ArrowDown");
      press("Enter");
      check(items() === "3", "Enter keeps the item chosen by arrow: " + items());
      at(0, "line-qty", "item goes to quantity");
      box(0, "line-item-search").focus();
      type("valve");
      press("Enter");
      check(items() === "4", "typing again takes the first match: " + items());

      // Enter walks along one line, then to a new one.
      for (const name of ["line-rate", "line-discount", "line-gst"]) {
        press("Enter");
        at(0, name, "Enter along line 1");
      }
      press("1");
      type("12");
      clean("typing in the GST box");
      press("Enter");
      check($$("#lineRows tr").length === 2, "Enter on GST adds a line");
      at(1, "line-item-search", "new line is ready");
      type("pump a");
      press("Enter");
      at(1, "line-qty", "second line quantity");
      press("Enter");
      at(1, "line-rate", "second line stays on the second line");
      type("999");
      check(box(0, "line-rate").value === "50" && box(1, "line-rate").value === "999", "only line 2 price changes");
      box(0, "line-gst").focus();
      press("Enter");
      at(1, "line-item-search", "GST goes to the existing next line");
      press("Enter");
      check(items() === "4 1", "Enter on a filled line keeps its item: " + items());

      // Non-GST hides the GST box, so Discount is last.
      $("#billType").value = "Non-GST";
      $("#billType").dispatchEvent(new Event("change", { bubbles: true }));
      box(1, "line-discount").focus();
      press("Enter");
      at(2, "line-item-search", "Non-GST discount goes to a new line");
      clean("bill entry");

      // The unused last line does not stop the save; a half-filled one does.
      type("pump");
      await submitTransaction();
      check(!saved, "half-filled line is not dropped");
      errors.length = 0;
      type("");
      await submitTransaction();
      check(saved?.items.length === 2 && saved.items[1].rate === 999, "blank last line is skipped");
      saved = null;
      errors.length = 0;
      closeModal();
    }

    // Goods from a challan stay locked.
    await openTransaction("sale", 1);
    box(0, "line-item-search").focus();
    press("ArrowDown");
    press("Enter");
    box(0, "line-gst").focus();
    press("Enter");
    check(items() === "2", "challan goods unchanged: " + items());
    clean("challan bill");
    closeModal();

    // Prints.
    const inward = shareDocHtml("challan", 2),
      outward = shareDocHtml("challan", 1);
    check(inward.includes("Goods inward record") && !inward.includes("Goods outward record"), "inward challan wording");
    check(outward.includes("Goods outward record") && !outward.includes("Goods inward record"), "outward challan wording");
    let printed = "";
    window.open = () => ({ document: { open() {}, close() {}, write: (html) => (printed += html) }, focus() {}, print() {} });
    printServiceJob(1);
    check(printed.includes("Cleaned\n\nAdapter\n\nTested"), "job card notes on separate lines");
    setPage("purchases");
    const buttons = $$("button").filter((b) => b.textContent.trim() === "Print");
    check(buttons.length === 2, "purchase print buttons: " + buttons.length);
    printed = "";
    buttons[0].click();
    check(printed.includes("PURCHASE BILL") && printed.includes("PI-2"), "purchase bill prints");
    clean("prints");
    document.body.textContent = "PASS bill-keys " + innerWidth;
  } catch (e) {
    document.body.textContent = "FAIL " + e.stack;
  }
});
