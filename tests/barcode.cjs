// Barcode scanning on the real bill window: a scanner types the code, then Enter.
require("./browser-ui.cjs")("barcode", async function () {
  try {
    const check = (ok, message) => {
      if (!ok) throw Error(message);
    };
    const thrown = [];
    window.addEventListener("error", (e) => thrown.push(e.message));
    const product = (id, name, barcode, more = {}) => ({
      id,
      name,
      barcode,
      kind: "product",
      stock: 10,
      rate: 100,
      purchase_rate: 80,
      gst_percent: 18,
      ...more,
    });
    const server = {
      company: { name: "Temporary", state: "Maharashtra" },
      user: { role: "Owner" },
      data: {
        customers: [],
        vendors: [],
        employees: [],
        accounts: [],
        quotations: [],
        sales: [],
        purchases: [],
        sale_items: [],
        purchase_items: [],
        challans: [],
        products: [
          product(1, "Pump", "890100"),
          product(2, "Valve", "890200"),
          product(3, "Motor", "890300", { serial_tracked: 1 }),
        ],
      },
    };
    S.boot = structuredClone(server);
    // Saved after this page last loaded its data.
    server.data.customers.push({ id: 5, name: "Just added customer" });
    server.data.vendors.push({ id: 6, name: "Just added vendor" });
    let offline = false;
    window.api = async (url, method, body) => {
      if (url === "/api/bootstrap") {
        if (offline) throw Error("offline");
        return structuredClone(server);
      }
      check(url === "/api/products" && method === "POST", "unexpected " + url);
      const id = server.data.products.length + 1;
      server.data.products.push(product(id, body.name, body.barcode));
      return { id };
    };
    window.loadApp = async () => {
      S.boot = structuredClone(server);
    };
    $("#authScreen").classList.add("hidden");
    $("#appShell").classList.remove("hidden");
    const enter = (text, input = document.activeElement) => {
      check(input.matches(".line-item-search"), "cursor is not ready for the next scan");
      input.value = text;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
      );
      check(!thrown.length, "script error: " + thrown);
    };
    const bill = () =>
      $$("#lineRows tr")
        .map((row) => row.querySelector(".line-product").value + "x" + row.querySelector(".line-qty").value)
        .join(" ");
    const is = (expected, message) => check(bill() === expected, message + ": " + bill());

    for (const [kind, party, rate] of [
      ["sale", "Just added customer", 100],
      ["purchase", "Just added vendor", 80],
    ]) {
      await openTransaction(kind);
      check($("#partySelect").textContent.includes(party), kind + " lists the new party");
      enter("890100", $(".line-item-search"));
      is("1x1", "first scan");
      enter("890100");
      is("1x2", "same item again");
      enter("890200");
      is("1x2 2x1", "second item keeps the first");
      enter("890100");
      is("1x3 2x1", "first item from another line");
      check($("#sumSubtotal").textContent === currency(rate * 4), "total follows scans");
      enter("890300");
      is("1x3 2x1 3x1", "serial item");
      check(document.activeElement.matches(".line-serial"), "serial entry focused");
      enter("890300", $(".line-item-search"));
      is("1x3 2x1 3x1", "serial item is not counted without a serial");
      addLine();
      enter("pump", $("#lineRows tr:last-child .line-item-search"));
      check(document.activeElement.matches(".line-qty"), "name search moves to quantity");
      enter("no such code", $(".line-item-search"));
      is("1x3 2x1 3x1 1x1", "unknown code changes nothing");
      closeModal();
    }

    await openTransaction("sale");
    enter("890100", $(".line-item-search"));
    toggleQuickProduct();
    $("[name=qp_name]").value = "Gasket";
    $("[name=qp_barcode]").value = " 890400 ";
    await quickCreateProduct();
    is("1x1 4x1", "quick create fills a new line");
    enter("890400", $(".line-item-search"));
    is("1x1 4x2", "new item can be scanned at once");
    closeModal();

    offline = true;
    await openTransaction("sale");
    check($("#txForm"), "bill opens with loaded data when refresh fails");
    closeModal();
    check(!thrown.length, "script error: " + thrown);
    document.body.textContent = "PASS barcode " + innerWidth;
  } catch (e) {
    document.body.textContent = "FAIL " + e.stack;
  }
});
