require("./browser-ui.cjs")("access", async function () {
  try {
    const check = (ok, label) => {
      if (!ok) throw Error(label);
    };
    const keys = [
      "sales",
      "purchases",
      "service",
      "inventory",
      "reports",
      "crm",
      "loans",
      "expenses",
      "insurance",
      "mediclaim",
      "tasks",
      "attendance",
      "investments",
      "accounts",
      "data",
      "quotations",
    ];
    const modules = Object.fromEntries(keys.map((k) => [k, true]));
    const staff = Object.fromEntries(keys.map((k) => [k, { view: true }]));
    const state = {
      config: { modules, roles: { manager: structuredClone(staff), staff } },
      users: [
        {
          id: 1,
          role: "Owner",
          display_name: "Jaykumar Gori",
          username: "owner",
          active: 1,
        },
        {
          id: 2,
          role: "Staff",
          display_name: "Riya Shah",
          username: "riya",
          active: 1,
          permission_overrides: { sales: { view: "deny" } },
        },
        {
          id: 3,
          role: "Admin",
          display_name: "Amit Patel",
          username: "amit",
          active: 1,
        },
        {
          id: 4,
          role: "Manager",
          display_name: "Neha Joshi",
          username: "neha",
          active: 0,
        },
      ],
      audit: [],
    };
    S.boot = {
      company: { name: "Test" },
      active_company_id: "demo",
      user: { id: 1, role: "Owner", permissions: { modules } },
      data: {},
    };
    const writes = [];
    window.api = async (path, method = "GET", body) => {
      if (method === "GET") return structuredClone(state);
      writes.push({ path, body });
      if (body.config) state.config = structuredClone(body.config);
      if (method === "PATCH") Object.assign(state.users[1], body);
      return {};
    };
    window.loadApp = async () => renderPage();
    $("#authScreen").classList.add("hidden");
    $("#appShell").classList.remove("hidden");
    const wait = () => new Promise((r) => setTimeout(r, 10));
    const tab = (i) => $('[data-tab="' + i + '"]').click();
    const act = (k) => $('[data-access="' + k + '"]').click();
    const change = (el, v) => {
      el.value = v;
      el.dispatchEvent(new Event("change", { bubbles: true }));
    };
    setPage("settings");
    $('[data-pref="access"]').click();
    await wait();
    check($$(".stat-card").length === 4, "KPI cards");
    check(!$(".access-pending").getClientRects().length, "pending hidden");
    check(
      !$('[data-member="1"]') && $('[data-member="3"]'),
      "owner protection",
    );
    check(
      $(".access-page tbody").textContent.includes("15 / 16"),
      "effective access",
    );
    for (let i = 0; i < 4; i++) {
      tab(i);
      check(
        $(".access-page").scrollWidth <= $(".access-page").clientWidth + 1,
        "overflow " + i,
      );
    }
    tab(1);
    check($$(".access-tiles input").length === 16, "modules");
    $('[data-module="sales"]').click();
    tab(2);
    check($('[data-module="sales"]').disabled, "module lock");
    $('[data-module="inventory"][data-permission="edit"]').click();
    tab(1);
    check(!$('[data-module="sales"]').checked, "preserve draft");
    act("review");
    check(
      $("#accessReview").textContent.includes("2 accounts affected"),
      "impact",
    );
    check(writes.length === 0, "no write before confirmation");
    $("#accessReview").elements.reason.value = "Limit access";
    $("#accessReview").requestSubmit();
    await wait();
    check(
      writes.length === 1 &&
        !state.config.modules.sales &&
        state.config.roles.manager.inventory.edit,
      "role save",
    );
    $('[data-all="true"]').click();
    act("discard");
    check(!$('[data-module="sales"]').checked, "discard");
    tab(0);
    $('[data-member="2"]').click();
    const form = $("#memberForm");
    change(
      form.querySelector('[data-key="inventory"][data-right="view"]'),
      "deny",
    );
    form.requestSubmit();
    check(
      $("#memberReview").textContent.includes("Inventory"),
      "override review",
    );
    $("#memberBack").click();
    form.requestSubmit();
    form.elements.reason.value = "Change duties";
    form.requestSubmit();
    await wait();
    check(
      writes[1].path === "/api/users/2" &&
        writes[1].body.permission_overrides.inventory.view === "deny",
      "member save",
    );
    act("add");
    const add = $("#memberForm");
    add.elements.display_name.value = "New staff";
    add.elements.username.value = "newuser";
    add.elements.password.value = "Sample-only-123";
    add.requestSubmit();
    check(
      !$("#memberReview").textContent.includes("Sample-only-123"),
      "password hidden",
    );
    add.elements.reason.value = "New starter";
    add.requestSubmit();
    await wait();
    check(
      writes[2].path === "/api/users" && writes[2].body.role === "Staff",
      "create",
    );
    S.boot.user.role = "Admin";
    S.boot.user.id = 3;
    renderPage();
    await wait();
    check(!$('[data-member="3"]'), "admin protection");
    S.boot.user.role = "Staff";
    renderPage();
    check(!$(".access-page"), "restricted");
    document.body.textContent = "PASS access " + innerWidth;
  } catch (e) {
    document.body.textContent = "FAIL " + e.stack;
  }
});
