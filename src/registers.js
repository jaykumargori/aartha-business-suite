// Page renderers supply their existing escaped cell markup. Only the active
// register is indexed, and only the current page is mounted in the document.
const Registers = (() => {
  const collator = new Intl.Collator("en-IN", {
    numeric: true,
    sensitivity: "base",
  });
  const action = (name) => !name || /^(actions?|profile)$/i.test(name);
  const numeric = (name) =>
    /^(line amount|unit cost|line cost|interest|paid principal|paid interest|available stock|purchase cost|selling rate|total|received|paid|balance|outstanding|amount|principal|rate|emi|quantity|qty|invested|current value.*|interest rate|accrued interest|returns|realised g\/l|cost|salary|sum insured|premium|opening balance|debits|credits|closing (dr|cr)|gst rate|taxable.*|[cis]gst|total gst|debit total|stock lines|ledgers|parties|stock|vouchers|duplicates|open jobs|ready|overdue|before|after)$/i.test(
      name,
    );
  let actionId = 0;
  // Keep single shortcuts and mixed controls (e.g. task status) inline.
  function groupActions(cell, label) {
    const buttons = Array.from(cell.children);
    if (buttons.length < 2 || !buttons.every((el) => el.matches("button")))
      return;
    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "btn sm reg-trigger";
    trigger.textContent = "⋮ Actions";
    trigger.setAttribute("aria-label", "Actions for " + label);
    const popup = document.createElement("div");
    popup.popover = "auto";
    popup.className = "reg-popup";
    popup.setAttribute("role", "group");
    popup.setAttribute("aria-label", trigger.getAttribute("aria-label"));
    popup.append(...buttons);
    const anchor = "--reg-action-" + ++actionId;
    trigger.style.anchorName = anchor;
    popup.style.positionAnchor = anchor;
    trigger.popoverTargetElement = popup;
    popup.onclick = (event) => {
      if (event.target.closest("button")) popup.hidePopover();
    };
    cell.replaceChildren(trigger, popup);
  }
  function list(
    title,
    filter,
    headers,
    rows,
    empty = "No records yet.",
    actions = "",
  ) {
    return { title, filter, headers, rows, empty, actions };
  }
  // A tab may host a custom control panel alongside standard data registers.
  function panel(title, count, mount) {
    return { title, count, mount };
  }
  function page(before, lists, after = "") {
    return { before, lists, after };
  }
  function index(list) {
    if (list.records) return list.records;
    const { headers, rows, filter } = list,
      col = headers.indexOf(filter);
    const body = document.createElement("tbody"),
      records = [];
    for (let start = 0; start < rows.length; start += 250) {
      body.innerHTML = rows.slice(start, start + 250).join("");
      for (const tr of body.rows) {
        const values = Array.from(tr.cells, (td, j) =>
          action(headers[j])
            ? ""
            : Array.from(td.childNodes, (n) => n.textContent)
                .join(" ")
                .trim(),
        );
        records.push({
          html: rows[records.length],
          values,
          sortValues: tr.querySelector("[data-sort-value]")
            ? Array.from(
                tr.cells,
                (cell, j) => cell.dataset.sortValue ?? values[j],
              )
            : values,
          facet: tr.dataset.filter || values[col] || "—",
          search: values.join(" ").toLowerCase(),
        });
      }
    }
    list.records = records;
    return records;
  }
  function key(text, header) {
    if (!text || text === "—") return null;
    if (numeric(header)) {
      const value = parseFloat(text.replace(/[₹,]/g, "").trim());
      if (Number.isFinite(value)) return value;
    }
    return text;
  }
  function csv(list, records) {
    const quote = (x) => {
      if (/^\s*[=+@-]/.test(x) && !/^-\d+(?:\.\d+)?$/.test(x)) x = "'" + x;
      return '"' + x.replaceAll('"', '""') + '"';
    };
    const line = (values) =>
      values
        .filter((_, i) => !action(list.headers[i]))
        .map(quote)
        .join(",");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob(
        [
          "\ufeff" +
            [line(list.headers), ...records.map((r) => line(r.values))].join(
              "\r\n",
            ),
        ],
        { type: "text/csv;charset=utf-8" },
      ),
    );
    a.download = "AARTHA-" + list.title.replaceAll("/", "-") + ".csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  function render(container, view) {
    if (typeof view === "string") {
      container.innerHTML = view;
      return;
    }
    const { before, lists, after } = view;
    const scope = JSON.stringify([
      S.boot.active_company_id,
      S.boot.user.id,
      S.page,
      S.settingsSection,
      S.period,
    ]);
    const last = container.querySelector(".registers")?.registerState;
    const state = last?.scope === scope ? last : { scope, active: 0, tabs: [] };
    container.innerHTML =
      before + '<section class="card registers"></section>' + after;
    const host = container.querySelector(".registers");
    host.registerState = state;
    const find = (q) => host.querySelector(q);
    const nested = Boolean(container.closest("dialog"));
    const canExport = () =>
      !nested && window.AARTHA_ACCESS?.canPerform(S.page, "export") === true;
    function open(i) {
      state.active = i;
      const list = lists[i],
        { title, headers, actions } = list;
      const s = (state.tabs[i] ??= {
        page: 1,
        size: 10,
        sort: -1,
        dir: 1,
        hidden: new Set(),
        query: "",
        filter: "",
        fromDate: "",
        toDate: "",
      });
      if (s.fromDate === undefined) s.fromDate = "";
      if (s.toDate === undefined) s.toDate = "";
      const titles = lists
        .map(
          (item, k) =>
            `<button type="button" data-tab="${k}" aria-pressed="${i === k}">${esc(item.title)}${item.mount && item.count == null ? "" : ` <span>${item.count ?? item.rows.length}</span>`}</button>`,
        )
        .join("");
      host.innerHTML = `<div class="reg-tabs" role="group" aria-label="Registers">${lists.length > 1 ? titles : `<h3>${esc(title)} <span>${list.count ?? list.rows.length}</span></h3>`}</div>
<div class="reg-content"></div>`;
      find(".reg-tabs").onclick = (event) => {
        const tab = event.target.closest("[data-tab]");
        if (!tab) return;
        open(Number(tab.dataset.tab));
        find("[aria-pressed=true]").focus({ preventScroll: true });
      };
      host.onclick = host.onkeydown = null;
      const content = find(".reg-content");
      if (list.mount) {
        list.mount(content, s);
        return;
      }
      const data = index(list);
      const options = [...new Set(data.map((r) => r.facet))].sort(
        collator.compare,
      );
      if (!options.includes(s.filter)) s.filter = "";
      const dateIndex = headers.findIndex((h) => /^Date$/i.test(h));
      const day = (value) => {
        const text = String(value ?? "").trim();
        if (!text || text === "—") return "";
        if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
        const parsed = Date.parse(text);
        return Number.isNaN(parsed)
          ? ""
          : new Date(parsed).toISOString().slice(0, 10);
      };
      const dateFilter =
        dateIndex >= 0
          ? `<label class="reg-date">From <input type="date" data-date-from aria-label="Register date from" value="${esc(s.fromDate)}"></label><label class="reg-date">To <input type="date" data-date-to aria-label="Register date to" value="${esc(s.toDate)}"></label>`
          : "";
      const fields = headers
        .map((h, j) =>
          action(h)
            ? ""
            : `<label><input type="checkbox" data-field="${j}" ${j === 0 ? "disabled" : ""} ${s.hidden.has(j) ? "" : "checked"}> ${esc(h)}</label>`,
        )
        .join("");
      content.innerHTML = `${list.summary || (list.summaryFor ? '<div class="reg-summary"></div>' : "")}
    <div class="reg-tools">
    <input type="search" aria-label="Search ${esc(title)}" placeholder="Search all columns" value="${esc(s.query)}">
    <select aria-label="Filter by ${esc(list.filter)}"><option value="">All · ${esc(list.filter)}</option>${options.map((v) => `<option value="${esc(v)}">${esc(v)}</option>`).join("")}</select>
    ${dateFilter}
    <button class="btn sm" data-clear>Clear filters</button>
    <div class="reg-actions">${actions}<details><summary class="btn">Columns ⌄</summary><div class="reg-fields">${fields}</div></details>
    ${canExport() ? '<button class="btn" data-export title="Export all matching rows and data columns">Export CSV ↓</button>' : ""}</div></div>
    <div class="table-wrap" tabindex="0" role="region" aria-label="${esc(title)}"><table class="data-table"><thead></thead><tbody></tbody></table></div>
    <div class="reg-pager"><span role="status"></span><label>Rows <select aria-label="Rows per page">${[5, 10, 25, 50, 100].map((n) => `<option>${n}</option>`).join("")}</select></label><div></div></div>`;
      const search = find("input[type=search]"),
        filter = find(".reg-tools select"),
        fromInput = find("[data-date-from]"),
        toInput = find("[data-date-to]"),
        size = find(".reg-pager select"),
        wrap = find(".table-wrap"),
        pager = find(".reg-pager div"),
        download = find("[data-export]");
      size.value = s.size;
      filter.value = s.filter;
      let results;
      function refresh(reset = true) {
        if (reset) s.page = 1;
        const query = s.query.trim().toLowerCase(),
          from = s.fromDate || "",
          to = s.toDate || "";
        results = data.filter((r) => {
          if (s.filter && r.facet !== s.filter) return false;
          if (query && !r.search.includes(query)) return false;
          if (from || to) {
            const date = day(r.values[dateIndex]);
            if (!date) return false;
            if (from && date < from) return false;
            if (to && date > to) return false;
          }
          return true;
        });
        if (list.summaryFor) {
          const host = find(".reg-summary");
          if (host) host.innerHTML = list.summaryFor(results);
        }
        const j = s.sort;
        if (j >= 0) {
          for (const r of results) r.key = key(r.sortValues[j], headers[j]);
          results.sort(({ key: a }, { key: b }) => {
            if (a === null || b === null)
              return Number(a === null) - Number(b === null);
            return (
              s.dir *
              (typeof a === "number" && typeof b === "number"
                ? a - b
                : collator.compare(a, b))
            );
          });
        }
        find("[data-clear]").hidden = !(
          s.query ||
          s.filter ||
          s.fromDate ||
          s.toDate
        );
        if (download) download.disabled = !results.length;
        draw();
      }
      function draw() {
        const n = results.length,
          pages = Math.max(1, Math.ceil(n / s.size));
        s.page = Math.min(pages, Math.max(1, s.page));
        const start = (s.page - 1) * s.size,
          visible = results.slice(start, start + s.size);
        wrap.scrollTop = 0;
        find("thead").innerHTML =
          "<tr>" +
          headers
            .map((h, j) => {
              if (action(h)) return "<th>Actions</th>";
              const sorted = s.sort === j;
              return `<th aria-sort="${sorted ? (s.dir > 0 ? "ascending" : "descending") : "none"}"><button data-sort="${j}">${esc(h)} <span aria-hidden="true">${sorted ? (s.dir > 0 ? "↑" : "↓") : "↕"}</span></button></th>`;
            })
            .join("") +
          "</tr>";
        const body = find("tbody");
        body.innerHTML = visible.map((r) => r.html).join("");
        for (const row of find("table").rows) {
          for (const td of row.cells) {
            const header = headers[td.cellIndex];
            if (
              td.cellIndex === 0 &&
              /^(Invoice|AARTHA Bill|Quote No\.|Job No\.)$/i.test(header)
            )
              td.classList.add("reg-id");
            if (/^(Customer|Vendor)$/i.test(header))
              td.classList.add("reg-party");
            if (action(header)) {
              td.classList.add("reg-commands");
              if (row.parentElement === body)
                groupActions(td, row.cells[0].textContent);
            }
            td.hidden = s.hidden.has(td.cellIndex);
            if (numeric(headers[td.cellIndex])) td.classList.add("reg-number");
            if (
              headers[td.cellIndex] === "Available stock" &&
              row.dataset.filter &&
              row.dataset.filter !== "Service"
            ) {
              const badge = document.createElement("span");
              badge.className = "pill reg-stock";
              badge.textContent =
                td.textContent +
                (row.dataset.filter === "In stock"
                  ? ""
                  : " · " + row.dataset.filter);
              td.replaceChildren(badge);
            }
          }
          if (!nested && S.page !== "settings" && row.parentElement === body) {
            row.tabIndex = 0;
            row.setAttribute(
              "aria-label",
              "View details for " + row.cells[0].textContent,
            );
          }
        }
        if (!n)
          body.innerHTML = `<tr><td class="reg-empty" colspan="${headers.length}">${data.length ? "No matches. Try another search or clear the filters." : esc(list.empty)}</td></tr>`;
        find("[role=status]").textContent =
          `${n ? start + 1 : 0}–${start + visible.length} of ${n} records`;
        const button = (p, label, aria) =>
          `<button data-page="${p}" aria-label="${aria || "Page " + p}" ${p < 1 || p > pages ? "disabled" : ""} ${!aria && p === s.page ? 'aria-current="page"' : ""}>${label}</button>`;
        const first = Math.max(1, Math.min(s.page - 1, pages - 2));
        pager.innerHTML = `<span>Page ${s.page} of ${pages}</span>${button(s.page === 1 ? 0 : 1, "«", "First page")}${button(s.page - 1, "‹", "Previous page")}${Array.from({ length: Math.min(3, pages) }, (_, k) => button(first + k, first + k)).join("")}${button(s.page + 1, "›", "Next page")}${button(s.page === pages ? pages + 1 : pages, "»", "Last page")}`;
      }
      search.oninput = () => {
        s.query = search.value;
        refresh();
      };
      filter.onchange = () => {
        s.filter = filter.value;
        refresh();
      };
      if (fromInput)
        fromInput.onchange = () => {
          s.fromDate = fromInput.value;
          if (s.fromDate && s.toDate && s.fromDate > s.toDate) {
            s.toDate = toInput.value = s.fromDate;
          }
          refresh();
        };
      if (toInput)
        toInput.onchange = () => {
          s.toDate = toInput.value;
          if (s.fromDate && s.toDate && s.toDate < s.fromDate) {
            s.fromDate = fromInput.value = s.toDate;
          }
          refresh();
        };
      size.onchange = () => {
        s.size = Number(size.value);
        s.page = 1;
        draw();
      };
      find("[data-clear]").onclick = () => {
        s.query = search.value = s.filter = filter.value = "";
        s.fromDate = s.toDate = "";
        if (fromInput) fromInput.value = "";
        if (toInput) toInput.value = "";
        refresh();
        search.focus();
      };
      if (download)
        download.onclick = () => {
          if (canExport()) csv(list, results);
        };
      find(".reg-fields").onchange = ({ target }) => {
        const j = Number(target.dataset.field);
        if (target.checked) s.hidden.delete(j);
        else s.hidden.add(j);
        draw();
      };
      const menu = find("details");
      menu.onfocusout = (e) => {
        if (!menu.contains(e.relatedTarget) && e.relatedTarget)
          menu.open = false;
      };
      host.onkeydown = (e) => {
        if (e.key === "Escape" && menu.open) {
          e.preventDefault();
          menu.open = false;
          find("summary").focus();
        }
        if (e.key === "Enter" && e.target.matches("tbody tr"))
          details(e.target);
      };
      function details(row) {
        const values = Array.from(row.cells, (td, j) => {
          const content = td.querySelector(".reg-popup") || td;
          return `<div><dt>${esc(headers[j] || "Actions")}</dt><dd>${content.innerHTML}</dd></div>`;
        }).join("");
        modal(esc(title), `<dl class="reg-record">${values}</dl>`, "", true);
      }
      host.onclick = (e) => {
        if (!menu.contains(e.target)) menu.open = false;
        const button = e.target.closest("button");
        if (button) {
          const { sort, page } = button.dataset;
          if (sort !== undefined) {
            s.dir = s.sort === +sort ? -s.dir : 1;
            s.sort = +sort;
            refresh();
            find(`[data-sort="${sort}"]`).focus({ preventScroll: true });
          } else if (page !== undefined) {
            s.page = +page;
            draw();
            find("[aria-current=page]").focus({ preventScroll: true });
          }
          return;
        }
        if (
          e.target.closest("input,select,label,a,summary") ||
          getSelection()?.toString()
        )
          return;
        const row = e.target.closest("tbody tr[tabindex]");
        if (row) details(row);
      };
      refresh(false);
    }
    open(state.active);
  }
  return { page, list, panel, render };
})();
