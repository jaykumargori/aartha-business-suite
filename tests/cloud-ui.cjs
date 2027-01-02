// Cloud Mode UI test: cloud auth screens and cloud-aware settings panels.
function setupCloudMock() {
  try {
    Object.defineProperty(navigator, "locks", {
      value: undefined,
      configurable: true,
    });
  } catch {}
  localStorage.setItem("aartha:storage-mode", "cloud");
  localStorage.setItem("aartha:cloud-origin", "https://aarthabusinesssuite.com");
  const account = {
    id: "acc_1",
    email: "cloud@test.com",
    name: "Cloud Owner",
    client_name: "Demo Client",
    role: "owner",
  };
  const workspace = {
    id: "ws_1",
    client_id: "client_1",
    name: "Demo Client",
    active_company_id: "",
    revision: 1,
  };
  const companies = [];
  window.__seedCloudCompany = () => {
    companies.push({
      id: "company-1",
      name: "Cloud Demo Co",
      revision: 1,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      data: {
        company: {
          id: 1,
          name: "Cloud Demo Co",
          gstin: "",
          phone: "",
          email: "",
          address: "",
          state: "Maharashtra",
          currency: "INR",
        },
        customers: [{ id: 1, name: "Acme Traders" }],
      },
    });
    workspace.active_company_id = "company-1";
  };
  localStorage.removeItem("aartha:cloud-connection");
  const json = (body, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  window.fetch = async (input, options = {}) => {
    const url = new URL(String(input), location.href);
    const path = url.pathname.replace(/^.*\/api\/cloud/, "");
    const method = String(options.method || "GET").toUpperCase();
    const body = options.body ? JSON.parse(options.body) : {};
    const headers = options.headers || {};
    const auth = headers.Authorization || headers.authorization || "";
    const meta = () => companies.map(({ data, ...row }) => row);
    if (path === "/auth/login" && method === "POST")
      return json({ ok: true, token: "tok_ui", account, workspace });
    if (path === "/auth/logout" && method === "POST") return json({ ok: true });
    if (path === "/auth/setup" && method === "POST")
      return json({ ok: true, token: "tok_ui", account, workspace, companies: [] }, 201);
    if (!/^Bearer\s+tok_ui$/.test(auth))
      return json({ error: "Sign in to your AARTHA Cloud workspace." }, 401);
    if (path === "/auth/me" || (path === "/workspace" && method === "GET"))
      return json({
        account,
        workspace,
        companies: meta(),
        license_state: "active",
      });
    if (path === "/auth/verify" && method === "POST")
      return body.password === "CloudPass123"
        ? json({ ok: true })
        : json({ error: "Cloud account password is incorrect." }, 403);
    if (path === "/companies" && method === "GET")
      return json({ companies: meta(), active_company_id: workspace.active_company_id });
    const match = path.match(/^\/companies\/([^/]+)$/);
    if (match && method === "GET") {
      const row = companies.find((c) => c.id === decodeURIComponent(match[1]));
      return row ? json({ company: row }) : json({ error: "Company not found." }, 404);
    }
    return json({ error: "Not found." }, 404);
  };
}

async function checkCloudUI() {
  try {
    const check = (condition, message) => {
      if (!condition) throw Error(message);
    };
    await bootAuth();
    check(
      $("#authCard").textContent.includes("Sign in to AARTHA Cloud"),
      "cloud login screen",
    );
    check(
      $("#authModeSwitch").textContent === "Use local workspace",
      "cloud mode switch label",
    );
    check(
      $("#authFootText").textContent.includes("Business data is saved to your AARTHA Cloud account"),
      "cloud footer text",
    );
    $("#showCloudSetupBtn").click();
    check(
      $("#authCard").textContent.includes("Set up your AARTHA Cloud workspace") &&
        $("#cloudSetupForm"),
      "cloud setup screen",
    );
    $("#showCloudLoginBtn").click();
    check($("#cloudLoginForm"), "back to cloud login");
    await api("/api/cloud/login", "POST", {
      email: "cloud@test.com",
      password: "CloudPass123",
    });
    await loadApp();
    check(S.boot.cloud.account.email === "cloud@test.com", "cloud bootstrap account");
    check(S.boot.license.state === "active", "cloud license active");
    check($("#sideStorageLabel").textContent === "AARTHA Cloud workspace", "cloud storage label");
    check($("#liveIndicator").textContent.includes("AARTHA Cloud"), "cloud live indicator");
    check(S.boot.companies.length === 1 && S.boot.companies[0].id === "company-1", "pending first company");
    setPage("settings");
    check($$(".pref-card").length === 12, "cloud owner still has 12 settings cards");
    document.querySelector('[data-pref="folder"]').click();
    check(
      $(".pref-detail").textContent.includes("AARTHA Cloud workspace") &&
        $(".pref-detail").textContent.includes("To bring everything from a computer"),
      "empty cloud workspace explains the move",
    );
    $(".pref-detail [data-pref]").click();
    document.querySelector('[data-pref="license"]').click();
    check(
      $(".pref-detail").textContent.includes("Cloud workspace license") &&
        $(".pref-detail").textContent.includes("Cloud license active"),
      "cloud license panel",
    );
    $(".pref-detail [data-pref]").click();
    document.querySelector('[data-pref="companies"]').click();
    check(
      $(".pref-detail").textContent.includes("CLOUD COMPANY WORKSPACES") &&
        $(".pref-detail").textContent.includes("Create new company"),
      "cloud company manager",
    );
    window.__seedCloudCompany();
    await window.AARTHA_DB.cloudRefresh();
    await loadApp();
    check(S.boot.company.name === "Cloud Demo Co", "cloud company loaded");
    check(
      S.boot.data.customers.some((c) => c.name === "Acme Traders"),
      "cloud customer loaded",
    );
    // Cloud makes no recovery backup, so its delete messages must not promise one.
    const openText = (open) => {
      open();
      const text = $("#modalRoot").textContent.replace(/\s+/g, " ");
      closeModal();
      return text;
    };
    const cloudInfo = S.boot.cloud;
    let party = openText(() => deleteParty("customer", 1));
    check(
      party.includes("AARTHA Cloud does not create a recovery backup") &&
        !party.includes("A recovery backup will be created first"),
      "cloud party delete says no backup is made",
    );
    let company = openText(openCompanyDeletion);
    check(
      company.includes("No backup is created.") &&
        !company.includes("Back up and delete") &&
        !company.includes("A verified .aartha backup will remain"),
      "cloud company delete says no backup is made",
    );
    S.boot.cloud = null;
    party = openText(() => deleteParty("customer", 1));
    company = openText(openCompanyDeletion);
    S.boot.cloud = cloudInfo;
    check(
      party.includes("A recovery backup will be created first") &&
        company.includes("Back up and delete"),
      "local delete messages keep their backup promise",
    );
    setPage("settings");
    document.querySelector('[data-pref="folder"]').click();
    check(
      !$(".pref-detail").textContent.includes("To bring everything from a computer"),
      "move hint hidden once cloud company exists",
    );
    await logout();
    check(
      $("#authCard").textContent.includes("Sign in to AARTHA Cloud"),
      "cloud logout returns to cloud login",
    );
    check(!localStorage.getItem("aartha:cloud-connection"), "cloud token cleared on logout");
    document.body.textContent = "PASS cloud-ui " + innerWidth;
  } catch (e) {
    document.body.textContent = "FAIL " + e.stack;
  }
}

require("./browser-ui.cjs")("cloud-ui", checkCloudUI, setupCloudMock);
