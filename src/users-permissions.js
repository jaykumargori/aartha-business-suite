/* AARTHA Users & Permissions — company module controls, role templates and audit trail. */
(function () {
  "use strict";
  const modules = [
    {
      key: "sales",
      label: "Sales",
      desc: "Invoices, receipts and customer sales",
    },
    {
      key: "purchases",
      label: "Purchase",
      desc: "Vendor bills and supplier payments",
    },
    {
      key: "service",
      label: "Service Centre",
      desc: "Service jobs, repairs and parts",
    },
    {
      key: "expenses",
      label: "Expenses",
      desc: "Business expenses and payments",
    },
    {
      key: "mediclaim",
      label: "Mediclaim",
      desc: "Mediclaim policies and renewals",
    },
    {
      key: "investments",
      label: "Investments",
      desc: "Investments, returns and capital",
    },
    {
      key: "inventory",
      label: "Inventory",
      desc: "Products, stock, serials and adjustments",
    },
    {
      key: "quotations",
      label: "Quotations",
      desc: "Estimates and quotations",
    },
    {
      key: "loans",
      label: "EMI / Loans",
      desc: "Loan schedules and repayments",
    },
    {
      key: "attendance",
      label: "Attendance & Team",
      desc: "Employees and attendance",
    },
    { key: "tasks", label: "Tasks", desc: "Assigned work and reminders" },
    {
      key: "insurance",
      label: "Insurance",
      desc: "Insurance policies and renewals",
    },
    {
      key: "accounts",
      label: "Accounts & Cashbook",
      desc: "Ledgers, journals and cashbook",
    },
    {
      key: "crm",
      label: "Customers & Vendors",
      desc: "Party masters and contact details",
    },
    {
      key: "reports",
      label: "Reports",
      desc: "Business and financial reports",
    },
    {
      key: "data",
      label: "Data Exchange",
      desc: "Tally import/export and CSV exchange",
    },
  ];
  const actions = window.AARTHA_DB.accessActions;
  const actionLabels = {
    view: "View",
    create: "Create",
    edit: "Edit",
    delete: "Delete",
    approve: "Approve",
    print: "Print",
    export: "Export",
  };
  const roles = window.AARTHA_DB.accessRoles.filter(
    (role) => !["Owner", "Admin"].includes(role),
  );
  const pageModules = Object.fromEntries(modules.map(({ key }) => [key, key]));
  const $ = (s) => document.querySelector(s);
  const isAdmin = () =>
    ["owner", "admin"].includes(String(S.boot?.user?.role || "").toLowerCase());
  function canView(key) {
    return S.boot?.user?.permissions?.modules?.[key] === true;
  }
  function canPerform(key, action) {
    return S.boot?.user?.permissions?.actions?.[key]?.[action] === true;
  }
  const lower = (s) => String(s || "").toLowerCase();
  const owner = () => lower(S.boot.user.role) === "owner";
  const inAccess = () =>
    S.page === "settings" &&
    ["access", "users", "modules"].includes(S.settingsSection) &&
    isAdmin();
  const scope = () =>
    JSON.stringify([
      S.boot?.active_company_id,
      S.boot?.user?.id,
      S.boot?.user?.role,
    ]);
  const options = (values, value) =>
    values
      .map((x) => `<option ${x === value ? "selected" : ""}>${esc(x)}</option>`)
      .join("");
  const can = (cfg, u, k, a = "view") =>
    !!u.active && window.AARTHA_DB.effectiveAccess(cfg, u, k, a);
  const exceptions = (u) =>
    Object.values(u.permission_overrides || {}).reduce(
      (sum, mod) => sum + Object.keys(mod).length,
      0,
    );
  const modEnabled = (cfg, k) => cfg.modules[k] !== false;
  let session;

  async function load(current) {
    if (current.loading) return;
    current.loading = true;
    current.error = false;
    try {
      const data = await api("/api/access-control");
      if (session !== current || !inAccess() || scope() !== current.scope)
        return;
      current.base = data.config;
      current.draft = structuredClone(data.config);
      current.users = data.users || [];
      current.audit = data.audit || [];
    } catch (e) {
      current.error = true;
      toast(e.message, true);
    } finally {
      current.loading = false;
      if (current === session && inAccess() && scope() === current.scope)
        renderPage();
    }
  }

  function configChanges(base, draft) {
    const changes = [];
    for (const { key, label } of modules) {
      if (modEnabled(base, key) !== modEnabled(draft, key))
        changes.push(
          `${modEnabled(draft, key) ? "Enable" : "Disable"} ${label} for everyone`,
        );
      for (const role of roles) {
        const r = lower(role);
        for (const a of actions) {
          const v = draft.roles?.[r]?.[key]?.[a];
          if (v !== base.roles?.[r]?.[key]?.[a])
            changes.push(
              `${role} · ${label} · ${v ? "Allow" : "Deny"} ${lower(actionLabels[a])}`,
            );
        }
      }
    }
    return changes;
  }
  function teamList(users, cfg) {
    const rows = users.map((u) => {
      const n = modules.filter((m) => can(cfg, u, m.key)).length;
      const protectedRole =
        lower(u.role) === "owner" || (lower(u.role) === "admin" && !owner());
      return `<tr><td><div class="member-id" data-initials="${esc(initials(u.display_name || u.username))}"><strong>${esc(u.display_name || u.username)}</strong><small>@${esc(u.username)}${S.boot.cloud ? " · " + esc(u.email || "No email, cannot sign in") : ""}</small></div></td><td>${esc(u.role)}</td><td data-sort-value="${n}"><meter min="0" max="${modules.length}" value="${n}"></meter>${n} / ${modules.length}</td><td><span class="pill ${u.active ? "paid" : ""}">${u.active ? "Active" : "Inactive"}</span></td><td>${protectedRole ? '<span class="muted">Protected</span>' : `<button class="link-button" data-member="${esc(u.id)}">Manage ›</button>`}</td></tr>`;
    });
    return Registers.list(
      "Team members",
      "Status",
      ["Member", "Role", "Modules", "Status", "Actions"],
      rows,
      "Add a team member to get started.",
    );
  }
  function activityList(audit) {
    const labels = {
      USER_CREATED: "Member added",
      USER_UPDATED: "Member updated",
      MODULES_AND_ROLE_PERMISSIONS_UPDATED: "Access settings updated",
    };
    return Registers.list(
      "Activity log",
      "Change",
      ["Change", "Changed by", "Date & time", "Reason"],
      audit.map((a) => {
        const at = a.changed_at || a.event_at || a.created_at;
        return `<tr><td>${esc(labels[a.action] || a.action || "Change")}<small>${esc(a.after?.display_name || a.after?.username || "")}</small></td><td>${esc(a.changed_by || a.created_by || a.actor || "Unknown")}</td><td data-sort-value="${esc(at)}">${esc(at ? new Date(at).toLocaleString("en-IN") : "—")}</td><td class="access-reason">${esc(a.reason || a.details || "—")}</td></tr>`;
      }),
      "No activity recorded yet.",
      '<button class="btn sm" data-access="refresh">Refresh log</button>',
    );
  }
  function accessPage() {
    const back = '<button class="btn" data-pref="">← All settings</button>';
    if (!isAdmin())
      return (
        '<div class="pref-detail">' +
        back +
        '<div class="card panel">Only the Owner or an Admin can manage access.</div></div>'
      );
    if (!session || session.scope !== scope()) {
      session = { scope: scope() };
      load(session);
    }
    const { users, base, draft, audit, error } = session;
    if (!draft)
      return `<div class="pref-detail">${back}<div class="card panel" role="status">${error ? '<button class="btn" data-access="refresh">Retry loading permissions</button>' : "Loading permissions…"}</div></div>`;
    const count = modules.filter((m) => modEnabled(draft, m.key)).length;
    const modulesOnly = S.settingsSection === "modules";
    const moduleTab = Registers.panel("Modules", count, (el, state) =>
      controls(el, state, false),
    );
    const before = modulesOnly
      ? `<div class="pref-detail access-page">${back}${pageHead("COMPANY CONFIGURATION", "Company modules", esc(S.boot.company.name) + " · " + count + " of " + modules.length + " enabled")}`
      : `<div class="pref-detail access-page">${back}${pageHead("COMPANY CONFIGURATION", "Users & Permissions", "Manage team accounts, company modules and role permissions.", `<button class="btn primary" data-access="add">＋ Add member</button>`)}
 <div class="stat-grid">${stat("Active members", users.filter((u) => u.active).length, `${users.length} team accounts`, "◎")}${stat("Enabled modules", `${count} / ${modules.length}`, "Company-wide availability", "▦")}${stat("Role templates", roles.length, "Customisable roles", "◇")}${stat(
   "Individual exceptions",
   users.reduce((n, u) => n + exceptions(u), 0),
   "Allow or deny overrides",
   "☷",
 )}</div>`;
    return Registers.page(
      before,
      modulesOnly
        ? [moduleTab]
        : [
            teamList(users, draft),
            moduleTab,
            Registers.panel("Role permissions", roles.length, (el, state) =>
              controls(el, state, true),
            ),
            activityList(audit),
          ],
      `<div class="access-pending" hidden><strong role="status"></strong><button class="btn" data-access="discard">Discard</button><button class="btn primary" data-access="review">Review changes →</button></div></div>`,
    );
  }
  function pending() {
    const bar = $(".access-pending");
    if (!bar) return;
    const n = configChanges(session.base, session.draft).length;
    bar.hidden = !n;
    bar.querySelector("strong").textContent =
      `${n} unsaved ${n === 1 ? "change" : "changes"} · Previewing access`;
  }
  function controls(el, state, isRole) {
    const { draft, users } = session;
    state.role ??= roles[0];
    el.innerHTML = `<div class="reg-tools"><input type="search" placeholder="Search modules" aria-label="Search modules" value="${esc(state.query)}">${isRole ? `<label>Role &nbsp;<select aria-label="Role template">${options(roles, state.role)}</select></label>` : `<select aria-label="Module status"><option value="">All modules</option>${options(["Enabled", "Disabled"], state.filter)}</select><div class="reg-actions"><button class="btn sm" data-all="true">Enable all</button><button class="btn sm" data-all="false">Disable all</button></div>`}</div><p class="access-note"></p><div class="access-results"></div>`;
    const area = el.querySelector(".access-results");
    function draw() {
      const shown = modules.filter(
        (m) =>
          `${m.label} ${m.desc}`
            .toLowerCase()
            .includes(lower(state.query.trim())) &&
          (isRole ||
            !state.filter ||
            modEnabled(draft, m.key) === (state.filter === "Enabled")),
      );
      const n = users.filter((u) => lower(u.role) === lower(state.role)).length;
      el.querySelector(".access-note").textContent = isRole
        ? `${n} ${n === 1 ? "member uses" : "members use"} this role. Individual exceptions take precedence. Disabled modules keep their settings.`
        : "Turning off a module hides it for everyone and keeps existing records. Bulk actions apply to all modules.";
      area.innerHTML = !shown.length
        ? '<p class="access-note">No matches. Try another search or filter.</p>'
        : isRole
          ? roleMatrix(shown, draft, state.role)
          : `<div class="access-tiles">${shown
              .map(({ key, label, desc }) => {
                const on = modEnabled(draft, key);
                return `<label><span><strong>${label}</strong><small>${desc}</small></span><span>${on ? "Enabled" : "Disabled"}</span><input type="checkbox" role="switch" aria-label="${label}" data-module="${key}" ${on ? "checked" : ""}></label>`;
              })
              .join("")}</div>`;
    }
    el.querySelector("input").oninput = (e) => {
      state.query = e.target.value;
      draw();
    };
    el.querySelector("select").onchange = (e) => {
      state[isRole ? "role" : "filter"] = e.target.value;
      draw();
    };
    el.querySelectorAll("[data-all]").forEach(
      (b) =>
        (b.onclick = () => {
          for (const m of modules)
            draft.modules[m.key] = b.dataset.all === "true";
          renderPage();
        }),
    );
    area.onchange = ({ target }) => {
      const { module, permission } = target.dataset;
      if (permission) {
        draft.roles[lower(state.role)][module][permission] = target.checked;
        pending();
      } else {
        draft.modules[module] = target.checked;
        renderPage();
        $(`[data-module="${module}"]`)?.focus({ preventScroll: true });
      }
    };
    draw();
  }
  function roleMatrix(shown, cfg, role) {
    return `<div class="table-wrap"><table class="data-table role-matrix"><thead><tr><th>Module</th>${actions.map((a) => `<th>${actionLabels[a]}</th>`).join("")}</tr></thead><tbody>${shown
      .map((m) => {
        const off = !modEnabled(cfg, m.key);
        return `<tr><td>${m.label} ${off ? '<span class="pill">Off</span>' : ""}</td>${actions.map((a) => `<td><input type="checkbox" aria-label="${role} ${m.label} ${a}" data-module="${m.key}" data-permission="${a}" ${off ? "disabled" : ""} ${cfg.roles?.[lower(role)]?.[m.key]?.[a] ? "checked" : ""}></td>`).join("")}</tr>`;
      })
      .join("")}</tbody></table></div>`;
  }

  const cancel =
    '<button type="button" class="btn" onclick="closeModal()">Cancel</button>';
  function reviewList(lines) {
    return `<ul class="access-changes">${lines.map((text) => `<li>${esc(text)}</li>`).join("")}</ul>`;
  }
  function affected(u, from, to, next = u) {
    return modules.some((m) =>
      actions.some((a) => can(from, u, m.key, a) !== can(to, next, m.key, a)),
    );
  }
  async function persist(path, method, payload, config = false) {
    const current = session;
    if (!current || !inAccess() || current.scope !== scope() || current.saving)
      return;
    current.saving = true;
    const button = $("#modalBackdrop [type=submit]");
    button.disabled = true;
    try {
      const result = await api(path, method, payload);
      if (current !== session) return;
      closeModal();
      if (config) {
        current.base = result.config || structuredClone(payload.config);
        current.draft = structuredClone(current.base);
      }
      toast(config ? "Access settings saved." : "Member saved.");
      try {
        const r = await api("/api/access-control");
        if (current !== session) return;
        current.users = r.users;
        current.audit = r.audit;
      } catch (e) {
        toast("Saved. Refresh the activity log to reload members.", true);
      }
      if (current === session) await loadApp();
    } catch (e) {
      toast(e.message, true);
    } finally {
      button.disabled = false;
      current.saving = false;
    }
  }
  function review() {
    const { base, draft, users } = session;
    const lines = configChanges(base, draft);
    const people = users.filter((u) => affected(u, base, draft));
    modal(
      "Review access changes",
      `<form id="accessReview">
 <div class="info-strip"><b>${people.length} ${people.length === 1 ? "account" : "accounts"} affected</b><p>${people.map((u) => esc(u.display_name || u.username)).join(", ")}</p></div>
 ${reviewList(lines)}
 ${field("Reason for change", "reason", "text", "", 'required pattern=".*\\S.*" maxlength="250" placeholder="Recorded in the activity log"')}</form>`,
      `${cancel}<button type="submit" form="accessReview" class="btn primary">Apply changes</button>`,
      true,
    );
    $("#accessReview").onsubmit = (e) => {
      e.preventDefault();
      persist(
        "/api/access-control",
        "POST",
        { config: draft, reason: e.target.elements.reason.value.trim() },
        true,
      );
    };
  }
  function memberDrawer(u) {
    const { base } = session;
    if (
      u &&
      (lower(u.role) === "owner" || (lower(u.role) === "admin" && !owner()))
    )
      return;
    const overrides = structuredClone(u?.permission_overrides || {});
    const roleChoices = owner() ? [...roles, "Admin"] : roles;
    const title = u ? "Manage member" : "Add team member";
    modal(
      title,
      `<form id="memberForm"><div id="memberFields">
 <div class="form-grid">
 ${field("Display name", "display_name", "text", u?.display_name || "", 'required maxlength="100" autocomplete="off"')}
 ${field("Username", "username", "text", u?.username || "", 'required minlength="3" autocomplete="off"')}
 ${S.boot.cloud ? field("Email (used to sign in)", "email", "email", u?.email || "", `${u && !u.email ? "" : "required"} autocomplete="off"`) : ""}
 ${selectField(
   "Role",
   "role",
   roleChoices.map((r) => [r, r]),
   u?.role || "Staff",
 )}
 ${field(u ? "New password (optional)" : "Temporary password", "password", "password", "", `${u ? "" : "required"} minlength="10" autocomplete="new-password" placeholder="At least 10 characters"`)}
 </div>
 ${
   u
     ? `<label class="access-active"><input type="checkbox" name="active" ${u.active ? "checked" : ""}> Active account</label>
 <div class="form-section">Individual permissions</div>
 <div id="exceptions"></div>`
     : '<p class="module-note">The new member starts with the selected role. You can add individual exceptions from Manage.</p>'
 }
 </div><div id="memberReview" hidden></div></form>`,
      `${cancel}<button type="button" class="btn" id="memberBack" hidden>Back</button><button class="btn primary" type="submit" form="memberForm" id="memberNext">Review changes</button>`,
    );
    const form = $("#memberForm"),
      fields = $("#memberFields"),
      summary = $("#memberReview"),
      back = $("#memberBack"),
      next = $("#memberNext");
    function exceptionsPanel() {
      const role = form.elements.role.value;
      if (role === "Admin") {
        $("#exceptions").innerHTML =
          '<p class="info-strip">Admins have full access to enabled modules. Individual exceptions do not apply.</p>';
        return;
      }
      $("#exceptions").innerHTML =
        `<p class="module-note">Use the saved role default or choose an exception. Disabled modules stay unavailable.</p>${modules
          .map(
            (m) =>
              `<details class="access-exception"><summary>${m.label}<span class="pill"></span></summary>${actions
                .map((a) => {
                  const v = overrides[m.key]?.[a];
                  const value = v === true ? "allow" : v === false ? "deny" : v;
                  const inherit = base.roles[lower(role)]?.[m.key]?.[a];
                  return `<label>${actionLabels[a]}<select data-key="${m.key}" data-right="${a}" aria-label="${m.label} ${a}"><option value="inherit">Use role · ${inherit ? "Allowed" : "Denied"}</option><option value="allow" ${value === "allow" ? "selected" : ""}>Allow</option><option value="deny" ${value === "deny" ? "selected" : ""}>Deny</option></select></label>`;
                })
                .join("")}</details>`,
          )
          .join("")}`;
      function badges() {
        $("#exceptions")
          .querySelectorAll("details")
          .forEach((el, i) => {
            const m = modules[i],
              n = Object.keys(overrides[m.key] || {}).length;
            el.querySelector("span").textContent = !modEnabled(base, m.key)
              ? "Module off"
              : n
                ? `${n} custom`
                : "Role default";
          });
      }
      badges();
      $("#exceptions").onchange = ({ target }) => {
        const { key, right } = target.dataset;
        overrides[key] ??= {};
        if (target.value === "inherit") delete overrides[key][right];
        else overrides[key][right] = target.value;
        if (!Object.keys(overrides[key]).length) delete overrides[key];
        badges();
      };
    }
    if (u) {
      form.elements.role.onchange = exceptionsPanel;
      exceptionsPanel();
    }
    back.onclick = () => {
      summary.innerHTML = "";
      summary.hidden = back.hidden = true;
      fields.hidden = false;
      next.textContent = "Review changes";
    };
    form.onsubmit = (e) => {
      e.preventDefault();
      const input = Object.fromEntries(new FormData(form));
      const payload = {
        display_name: input.display_name.trim(),
        username: input.username.trim().toLowerCase(),
        role: input.role,
      };
      if (!payload.display_name || payload.username.length < 3)
        return toast(
          "Enter a name and a username of at least 3 characters.",
          true,
        );
      if (S.boot.cloud && input.email.trim()) payload.email = input.email.trim().toLowerCase();
      if (input.password) payload.password = input.password;
      if (u)
        Object.assign(payload, {
          active: form.elements.active.checked,
          permission_overrides: overrides,
        });
      if (!summary.hidden) {
        payload.reason = input.reason.trim();
        persist(
          u ? `/api/users/${u.id}` : "/api/users",
          u ? "PATCH" : "POST",
          payload,
        );
        return;
      }
      const changes = [];
      if (!u)
        changes.push(
          `Create ${payload.display_name} (@${payload.username}) as ${payload.role}`,
        );
      else {
        for (const [key, label] of Object.entries({
          display_name: "Name",
          username: "Username",
          email: "Email",
          role: "Role",
        })) {
          if (payload[key] !== undefined && u[key] !== payload[key])
            changes.push(`${label} · ${u[key] || "none"} → ${payload[key]}`);
        }
        if (!!u.active !== payload.active)
          changes.push(
            payload.active ? "Activate account" : "Deactivate account",
          );
        if (payload.password) changes.push("Replace password");
        for (const m of modules)
          for (const a of actions) {
            const v = overrides[m.key]?.[a];
            if (v !== u.permission_overrides?.[m.key]?.[a])
              changes.push(
                `${m.label} · ${actionLabels[a]} → ${v || "Use role"}`,
              );
          }
      }
      if (!changes.length) return toast("No member changes to save.");
      fields.hidden = true;
      summary.hidden = back.hidden = false;
      next.textContent = u ? "Save member" : "Create member";
      summary.innerHTML = `<h3>${esc(payload.display_name)}</h3>${reviewList(changes)}${field("Reason for change", "reason", "text", "", 'required pattern=".*\\S.*" maxlength="250" placeholder="Recorded in the activity log"')}`;
      form.elements.reason.id = "memberReason";
      summary.querySelector("label").htmlFor = "memberReason";
      form.elements.reason.focus();
    };
  }
  async function refreshLog() {
    const current = session;
    if (!current.base) return load(current);
    try {
      const r = await api("/api/access-control");
      if (session === current && inAccess()) {
        current.audit = r.audit;
        renderPage();
      }
    } catch (e) {
      toast(e.message, true);
    }
  }
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-access],[data-member]");
    if (!b || !inAccess() || !session || session.saving) return;
    if (b.hasAttribute("data-member")) {
      const u = session.users.find(
        (x) => String(x.id) === b.dataset.member,
      );
      if (u) memberDrawer(u);
      return;
    }
    switch (b.dataset.access) {
      case "add":
        memberDrawer();
        break;
      case "refresh":
        refreshLog();
        break;
      case "review":
        review();
        break;
      case "discard":
        session.draft = structuredClone(session.base);
        renderPage();
        break;
    }
  });

  function applyNavigationAccess() {
    const nav = $("#nav");
    if (!nav || !S.boot) return;
    nav.querySelectorAll(".nav-item").forEach((b) => {
      const mod = pageModules[b.dataset.page];
      b.hidden = !!mod && !canView(mod);
    });
    nav.querySelectorAll(".nav-label").forEach((label) => {
      let next = label.nextElementSibling,
        visible = false;
      while (next && !next.classList.contains("nav-label")) {
        if (next.classList.contains("nav-item") && !next.hidden) visible = true;
        next = next.nextElementSibling;
      }
      label.hidden = !visible;
    });
  }
  const originalRenderPage = window.renderPage;
  if (originalRenderPage)
    window.renderPage = function () {
      const mod = pageModules[S.page];
      if (mod && !canView(mod)) {
        S.page = "dashboard";
        if (typeof toast === "function")
          toast(
            "This module is disabled or not assigned to your account.",
            true,
          );
      }
      if (!inAccess()) session = null;
      const result = originalRenderPage.apply(this, arguments);
      if (inAccess()) pending();
      applyNavigationAccess();
      return result;
    };
  const originalLoadApp = window.loadApp;
  if (originalLoadApp)
    window.loadApp = async function () {
      const result = await originalLoadApp.apply(this, arguments);
      applyNavigationAccess();
      return result;
    };
  document.addEventListener(
    "click",
    function (e) {
      const el = e.target.closest("button,[role=button],a");
      if (el) {
        const mod = pageModules[S.page],
          signal = (
            (el.textContent || "") +
            " " +
            (el.getAttribute("aria-label") || "") +
            " " +
            (el.getAttribute("title") || "") +
            " " +
            (el.getAttribute("onclick") || "")
          ).toLowerCase();
        let action = "";
        if (/\bapprove\b|approval_status/.test(signal)) action = "approve";
        else if (/\bexport\b|\bcsv\b|tally.*export/.test(signal))
          action = "export";
        else if (/\bprint\b|\bpdf\b/.test(signal)) action = "print";
        if (mod && action && !canPerform(mod, action)) {
          e.preventDefault();
          e.stopImmediatePropagation();
          if (typeof toast === "function")
            toast(
              "Your " +
                action +
                " permission is not enabled for " +
                (modules.find((m) => m.key === mod)?.label || mod) +
                ".",
              true,
            );
          return;
        }
      }
    },
    true,
  );
  window.AARTHA_ACCESS = {
    isAdmin,
    canView,
    canPerform,
    applyNavigationAccess,
    page: accessPage,
  };
})();
