require("./browser-ui.cjs")("drawers", async function checkDrawers() {
  try {
    function check(ok, message) {
      if (!ok) throw Error(message);
    }
    const party = { id: 1, name: "Sample", state: "Maharashtra" };
    const item = { product_id: 1, qty: 2, rate: 100, gst_percent: 18 };
    const bill = {
      id: 1,
      customer_id: 1,
      vendor_id: 1,
      invoice_no: "S1",
      bill_no: "P1",
      bill_type: "GST",
      total: 236,
      balance: 236,
    };
    S.boot = {
      company: { name: "Temporary", state: "Maharashtra" },
      user: { role: "Owner" },
      data: {
        customers: [party],
        vendors: [party],
        employees: [],
        accounts: [],
        quotations: [],
        products: [
          {
            id: 1,
            kind: "product",
            name: "Widget",
            stock: 10,
            rate: 100,
            purchase_rate: 100,
            gst_percent: 18,
          },
        ],
        sales: [bill],
        purchases: [bill],
        sale_items: [{ ...item, sale_id: 1 }],
        purchase_items: [{ ...item, purchase_id: 1 }],
        challans: [],
      },
    };
    $("#authScreen").classList.add("hidden");
    $("#appShell").classList.remove("hidden");
    const opener = $("#backupTop");
    async function finishExit() {
      const dialog = $("#modalBackdrop");
      if (!dialog) {
        check(
          matchMedia("(prefers-reduced-motion: reduce)").matches,
          "missing exit motion",
        );
        return;
      }
      const panel = dialog.querySelector(".modal");
      const slide = panel
        .getAnimations()
        .find((a) => a.animationName === "drawer-enter");
      check(panel.inert && slide?.playbackRate === -1, "exit motion");
      const left = panel.getBoundingClientRect().left;
      slide.currentTime /= 2;
      check(panel.getBoundingClientRect().left > left, "exit toward right");
      for (const a of dialog.getAnimations({ subtree: true }))
        if (a.playbackRate < 0) a.finish();
      await Promise.resolve();
      await Promise.resolve();
      check(!dialog.isConnected, "exit cleanup");
    }
    function layout(name) {
      const dialog = $("dialog:modal"),
        panel = $(".modal"),
        body = $(".modal-body");
      check(dialog && panel, name + " missing");
      check(
        dialog.scrollLeft === 0,
        name + " focus scrolled dialog horizontally",
      );
      const slide = panel
        .getAnimations()
        .find((a) => a.animationName === "drawer-enter");
      if (slide && slide.playState !== "finished") {
        slide.pause();
        slide.currentTime = 0;
        const start = panel.getBoundingClientRect().left;
        slide.currentTime = slide.effect.getTiming().duration / 2;
        const mid = panel.getBoundingClientRect().left;
        slide.finish();
        check(
          Math.abs(start - innerWidth) < 1 &&
            start > mid &&
            mid > panel.getBoundingClientRect().left,
          name + " slide direction",
        );
      }
      const r = panel.getBoundingClientRect();
      check(
        Math.abs(r.right - innerWidth) < 1 && r.height === innerHeight,
        name + " position " + JSON.stringify(r),
      );
      check(
        body.scrollWidth <= body.clientWidth + 1,
        name +
          " horizontal overflow " +
          body.scrollWidth +
          "/" +
          body.clientWidth,
      );
      const foot = $(".modal-foot");
      if (foot) {
        body.scrollTop = body.scrollHeight;
        check(
          foot.getBoundingClientRect().bottom <= innerHeight + 1 &&
            foot.scrollWidth <= foot.clientWidth + 1,
          name + " footer",
        );
      }
    }
    for (const kind of [
      "customer",
      "vendor",
      "product",
      "expense",
      "loan",
      "investment",
      "employee",
      "attendance",
      "task",
      "policy",
      "job",
      "quotation",
      "user",
    ]) {
      opener.focus();
      openSimple(kind);
      layout(kind);
      check($("#simpleForm"), kind + " missing form");
      $(".modal-close").click();
      await finishExit();
      check(
        !$("#modalBackdrop") && document.activeElement === opener,
        "restore focus " + kind,
      );
    }
    for (const open of [
      openManualJournal,
      openLedgerModal,
      () => openChallan("Outward"),
      () => openChallan("Inward"),
      () => openBillPaymentModal("sale", 1),
      openInventoryAdjustment,
      openFactoryReset,
    ]) {
      open();
      layout($("#drawerTitle").textContent);
      $("#modalBackdrop").dispatchEvent(
        new Event("cancel", { cancelable: true }),
      );
      await finishExit();
      check(!$("#modalBackdrop"), "escape");
    }
    function checkChoices(count) {
      const rows = $$(".drawer-choice");
      check(rows.length === count, "choice count");
      rows.forEach((row, i) => {
        const rect = row.getBoundingClientRect();
        check(
          row.clientWidth === row.scrollWidth &&
            (!i || rect.top > rows[i - 1].getBoundingClientRect().bottom),
          "choice spacing",
        );
      });
      return rows;
    }
    for (const [index, form] of ["#txForm", "#challanForm"].entries()) {
      openPurchaseWorkflowChoice();
      layout("purchase choices");
      const dialog = $("dialog:modal");
      checkChoices(2)[index].click();
      // The bill window reads the latest saved data before it opens.
      for (let i = 0; i < 100 && !$(form); i++) await new Promise((r) => setTimeout(r, 10));
      check(
        dialog === $("dialog:modal") && $(form),
        "purchase handoff " + form,
      );
      layout(form);
      $(".modal-foot .btn").click();
      await finishExit();
    }
    openShareDocument("sale", 1);
    layout("share choices");
    checkChoices(2);
    const backdrop = $("#modalBackdrop");
    backdrop.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    backdrop.click();
    check(
      $("#modalBackdrop") && $$(".drawer-choice").length === 2,
      "backdrop keeps bill/choices open",
    );
    $(".modal-close").click();
    await finishExit();
    check(!$("#modalBackdrop"), "close button closes choices");
    drawerChoices(
      "Sample",
      "Choose",
      ["invoice", "inward", "print"].map((icon) => ({
        icon,
        title: icon,
        description: "Sample action",
        select: () => {},
      })),
    );
    layout("three choices");
    checkChoices(3);
    closeModal();
    closeModal();
    openSimple("customer");
    await Promise.resolve();
    await Promise.resolve();
    check(
      $("#simpleForm") && !$(".modal").inert && $("#modalBackdrop #toastRoot"),
      "rapid reopen",
    );
    closeModal();
    let saved;
    window.api = async (url, method, data) => {
      if (url === "/api/bootstrap") return S.boot;
      saved = { url, method, data };
      return bill;
    };
    window.loadApp = async () => {};
    for (const kind of ["sale", "purchase"]) {
      await openTransaction(kind);
      layout(kind);
      const itemSearch = $(".line-item-search");
      itemSearch.value = "Wid";
      itemSearch.dispatchEvent(new Event("input", { bubbles: true }));
      check(
        itemSearch.value === "Wid" &&
          $(".line-search-note").textContent.includes("Wid") &&
          [...$(".line-product").options].filter((o) => o.value && !o.hidden)
            .length === 1,
        "item search keeps query and filters items",
      );
      itemSearch.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
      check($(".line-product").value === "1", "item search Enter selects");
      const partySearch = $("#partySearch");
      partySearch.value = "Sam";
      partySearch.dispatchEvent(new Event("input", { bubbles: true }));
      check(
        partySearch.value === "Sam" &&
          $("#partySearchStatus").textContent.includes("Sam"),
        "party search keeps typed query",
      );
      partySearch.value = "";
      partySearch.dispatchEvent(new Event("input", { bubbles: true }));
      const sel = $(".line-product");
      sel.value = 1;
      sel.dispatchEvent(new Event("change", { bubbles: true }));
      $(".line-qty").value = 2;
      $(".line-qty").dispatchEvent(new Event("input", { bubbles: true }));
      check($("#drawerTotal").textContent === currency(236), "GST total");
      check($(".line-amount").textContent === currency(236), "line amount");
      $("#billType").value = "Non-GST";
      $("#billType").dispatchEvent(new Event("change", { bubbles: true }));
      check($("#drawerTotal").textContent === currency(200), "non-GST total");
      addLine();
      check($$("#lineRows tr").length === 2, "add line");
      $$("#lineRows .line-remove")[1].click();
      check($$("#lineRows tr").length === 1, "remove line");
      await submitTransaction();
      check($("#partyDetails").open, "reveal required party");
      $("#newPartyName").value = "New party";
      await submitTransaction();
      check(
        saved.method === "POST" &&
          saved.data.items[0].qty === 2 &&
          saved.data[kind === "sale" ? "new_customer" : "new_vendor"].name ===
            "New party",
        "save",
      );
      check($("#postBillPaymentForm"), "payment handoff");
      closeModal();
      await openTransaction(kind, null, null, 1);
      layout(kind + " edit");
      check(
        $("#partySelect").value === "1" &&
          $("#drawerTotal").textContent === currency(236),
        "existing bill",
      );
      const reason = $("[name=edit_reason]");
      check(reason.required && !reason.checkValidity(), "correction reason");
      reason.value = "Correction";
      await submitTransaction();
      await finishExit();
      check(
        saved.method === "PUT" &&
          saved.data.edit_reason === "Correction" &&
          !$("#modalBackdrop"),
        "edit",
      );
    }
    await openTransaction("sale");
    const partySearch = $("#partySearch");
    partySearch.value = "Sam";
    partySearch.dispatchEvent(new Event("input", { bubbles: true }));
    partySearch.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
    check($("#partySelect").value === "1", "party search Enter selects");
    closeModal();
    document.body.textContent = "PASS drawers " + innerWidth;
  } catch (e) {
    document.body.textContent = "FAIL " + e.stack;
  }
});
