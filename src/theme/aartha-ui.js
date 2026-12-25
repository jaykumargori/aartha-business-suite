/* AARTHA shared interface pieces: icons, KPI cards and the dashboard block.
   Edit only in aartha-business-suite/src/theme, then run scripts/sync-theme.cjs.
   Plain script: usable from a <script> tag and from a bundler import. */
(function () {
  "use strict";
  // Lucide icon shapes, by page name.
  const ICONS = {
    "dashboard": "<rect width=\"7\" height=\"9\" x=\"3\" y=\"3\" rx=\"1\"/><rect width=\"7\" height=\"5\" x=\"14\" y=\"3\" rx=\"1\"/><rect width=\"7\" height=\"9\" x=\"14\" y=\"12\" rx=\"1\"/><rect width=\"7\" height=\"5\" x=\"3\" y=\"16\" rx=\"1\"/>",
    "sales": "<path d=\"M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z\"/><path d=\"M14 2v5a1 1 0 0 0 1 1h5\"/><path d=\"M10 9H8\"/><path d=\"M16 13H8\"/><path d=\"M16 17H8\"/>",
    "quotations": "<rect width=\"8\" height=\"4\" x=\"8\" y=\"2\" rx=\"1\" ry=\"1\"/><path d=\"M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2\"/><path d=\"M12 11h4\"/><path d=\"M12 16h4\"/><path d=\"M8 11h.01\"/><path d=\"M8 16h.01\"/>",
    "purchases": "<path d=\"M16 10a4 4 0 0 1-8 0\"/><path d=\"M3.103 6.034h17.794\"/><path d=\"M3.4 5.467a2 2 0 0 0-.4 1.2V20a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6.667a2 2 0 0 0-.4-1.2l-2-2.667A2 2 0 0 0 17 2H7a2 2 0 0 0-1.6.8z\"/>",
    "purchase": "<path d=\"M16 10a4 4 0 0 1-8 0\"/><path d=\"M3.103 6.034h17.794\"/><path d=\"M3.4 5.467a2 2 0 0 0-.4 1.2V20a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6.667a2 2 0 0 0-.4-1.2l-2-2.667A2 2 0 0 0 17 2H7a2 2 0 0 0-1.6.8z\"/>",
    "dispatch": "<path d=\"M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2\"/><path d=\"M15 18H9\"/><path d=\"M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-3.48-4.35A1 1 0 0 0 17.52 8H14\"/><circle cx=\"17\" cy=\"18\" r=\"2\"/><circle cx=\"7\" cy=\"18\" r=\"2\"/>",
    "inventory": "<path d=\"M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z\"/><path d=\"M12 22V12\"/><polyline points=\"3.29 7 12 12 20.71 7\"/><path d=\"m7.5 4.27 9 5.15\"/>",
    "stock": "<path d=\"M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z\"/><path d=\"M12 22V12\"/><polyline points=\"3.29 7 12 12 20.71 7\"/><path d=\"m7.5 4.27 9 5.15\"/>",
    "service": "<path d=\"M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.106-3.105c.32-.322.863-.22.983.218a6 6 0 0 1-8.259 7.057l-7.91 7.91a1 1 0 0 1-2.999-3l7.91-7.91a6 6 0 0 1 7.057-8.259c.438.12.54.662.219.984z\"/>",
    "maintenance": "<path d=\"M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.106-3.105c.32-.322.863-.22.983.218a6 6 0 0 1-8.259 7.057l-7.91 7.91a1 1 0 0 1-2.999-3l7.91-7.91a6 6 0 0 1 7.057-8.259c.438.12.54.662.219.984z\"/>",
    "quality": "<path d=\"M14 2v6a2 2 0 0 0 .245.96l5.51 10.08A2 2 0 0 1 18 22H6a2 2 0 0 1-1.755-2.96l5.51-10.08A2 2 0 0 0 10 8V2\"/><path d=\"M6.453 15h11.094\"/><path d=\"M8.5 2h7\"/>",
    "mill": "<path d=\"M12 16h.01\"/><path d=\"M16 16h.01\"/><path d=\"M3 19a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8.5a.5.5 0 0 0-.769-.422l-4.462 2.844A.5.5 0 0 1 15 10.5v-2a.5.5 0 0 0-.769-.422L9.77 10.922A.5.5 0 0 1 9 10.5V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2z\"/><path d=\"M8 16h.01\"/>",
    "masters": "<path d=\"M10 5H3\"/><path d=\"M12 19H3\"/><path d=\"M14 3v4\"/><path d=\"M16 17v4\"/><path d=\"M21 12h-9\"/><path d=\"M21 19h-5\"/><path d=\"M21 5h-7\"/><path d=\"M8 10v4\"/><path d=\"M8 12H3\"/>",
    "crm": "<path d=\"M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2\"/><path d=\"M16 3.128a4 4 0 0 1 0 7.744\"/><path d=\"M22 21v-2a4 4 0 0 0-3-3.87\"/><circle cx=\"9\" cy=\"7\" r=\"4\"/>",
    "customers": "<path d=\"M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2\"/><path d=\"M16 3.128a4 4 0 0 1 0 7.744\"/><path d=\"M22 21v-2a4 4 0 0 0-3-3.87\"/><circle cx=\"9\" cy=\"7\" r=\"4\"/>",
    "leads": "<circle cx=\"12\" cy=\"12\" r=\"10\"/><circle cx=\"12\" cy=\"12\" r=\"6\"/><circle cx=\"12\" cy=\"12\" r=\"2\"/>",
    "bookings": "<path d=\"M8 2v3\"/><path d=\"M16 2v3\"/><rect x=\"3\" y=\"3\" width=\"18\" height=\"18\" rx=\"2\"/><path d=\"M3 9h18\"/><path d=\"m9 15 2 2 4-4\"/>",
    "payments": "<path d=\"m14 20-8-8h4c5.333 0 5.333-8 0-8\"/><path d=\"M6 4h12\"/><path d=\"M6 8h12\"/>",
    "units": "<path d=\"M10 12h4\"/><path d=\"M10 8h4\"/><path d=\"M14 21v-3a2 2 0 0 0-4 0v3\"/><path d=\"M6 10H4a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-2\"/><path d=\"M6 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16\"/>",
    "projects": "<path d=\"M14.106 5.553a2 2 0 0 0 1.788 0l3.659-1.83A1 1 0 0 1 21 4.619v12.764a1 1 0 0 1-.553.894l-4.553 2.277a2 2 0 0 1-1.788 0l-4.212-2.106a2 2 0 0 0-1.788 0l-3.659 1.83A1 1 0 0 1 3 19.381V6.618a1 1 0 0 1 .553-.894l4.553-2.277a2 2 0 0 1 1.788 0z\"/><path d=\"M15 5.764v15\"/><path d=\"M9 3.236v15\"/>",
    "construction": "<path d=\"M10 10V5a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v5\"/><path d=\"M14 6a6 6 0 0 1 6 6v3\"/><path d=\"M4 15v-3a6 6 0 0 1 6-6\"/><rect x=\"2\" y=\"15\" width=\"20\" height=\"4\" rx=\"1\"/>",
    "expenses": "<path d=\"M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1\"/><path d=\"M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4\"/>",
    "vehicles": "<path d=\"M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2\"/><path d=\"M15 18H9\"/><path d=\"M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-3.48-4.35A1 1 0 0 0 17.52 8H14\"/><circle cx=\"17\" cy=\"18\" r=\"2\"/><circle cx=\"7\" cy=\"18\" r=\"2\"/>",
    "loans": "<path d=\"M16 2v3\"/><path d=\"M17 15.5v1.7l1 .625\"/><path d=\"M21 8.936V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h3.935\"/><path d=\"M3 9h9.873\"/><path d=\"M8 2v3\"/><circle cx=\"17\" cy=\"17\" r=\"5\"/>",
    "investments": "<path d=\"M16 7h6v6\"/><path d=\"m22 7-8.5 8.5-5-5L2 17\"/>",
    "accounts": "<path d=\"M12 5v16\"/><path d=\"M20.001 19A2 2 0 0 0 22 17V5a2 2 0 0 0-1.999-2L16 3.002A5 5 0 0 0 12 5a5 5 0 0 0-4-2H4a2 2 0 0 0-2 2v12a2 2 0 0 0 1.999 2H8a5 5 0 0 1 4 2 5 5 0 0 1 4-2z\"/>",
    "attendance": "<path d=\"M13 19a4 4 0 0 0-8 0\"/><path d=\"M16 10h2\"/><path d=\"M16 14h2\"/><circle cx=\"9\" cy=\"12\" r=\"3\"/><rect x=\"2\" y=\"5\" width=\"20\" height=\"14\" rx=\"2\"/>",
    "employees": "<path d=\"M13 19a4 4 0 0 0-8 0\"/><path d=\"M16 10h2\"/><path d=\"M16 14h2\"/><circle cx=\"9\" cy=\"12\" r=\"3\"/><rect x=\"2\" y=\"5\" width=\"20\" height=\"14\" rx=\"2\"/>",
    "tasks": "<path d=\"M13 5h8\"/><path d=\"M13 12h8\"/><path d=\"M13 19h8\"/><path d=\"m3 17 2 2 4-4\"/><path d=\"m3 7 2 2 4-4\"/>",
    "insurance": "<path d=\"M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z\"/><path d=\"m9 12 2 2 4-4\"/>",
    "mediclaim": "<path d=\"M2 9.5a5.5 5.5 0 0 1 9.591-3.676.56.56 0 0 0 .818 0A5.49 5.49 0 0 1 22 9.5c0 2.29-1.5 4-3 5.5l-5.492 5.313a2 2 0 0 1-3 .019L5 15c-1.5-1.5-3-3.2-3-5.5\"/><path d=\"M3.22 13H9.5l.5-1 2 4.5 2-7 1.5 3.5h5.27\"/>",
    "reports": "<path d=\"M3 3v16a2 2 0 0 0 2 2h16\"/><path d=\"M18 17V9\"/><path d=\"M13 17V5\"/><path d=\"M8 17v-3\"/>",
    "plant position": "<path d=\"m12 14 4-4\"/><path d=\"M3.34 19a10 10 0 1 1 17.32 0\"/>",
    "data": "<path d=\"m3 16 4 4 4-4\"/><path d=\"M7 20V4\"/><path d=\"m21 8-4-4-4 4\"/><path d=\"M17 4v16\"/>",
    "settings": "<path d=\"M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915\"/><circle cx=\"12\" cy=\"12\" r=\"3\"/>",
    "users": "<path d=\"M10 15H6a4 4 0 0 0-4 4v2\"/><path d=\"m14.305 16.53.923-.382\"/><path d=\"m15.228 13.852-.923-.383\"/><path d=\"m16.852 12.228-.383-.923\"/><path d=\"m16.852 17.772-.383.924\"/><path d=\"m19.148 12.228.383-.923\"/><path d=\"m19.53 18.696-.382-.924\"/><path d=\"m20.772 13.852.924-.383\"/><path d=\"m20.772 16.148.924.383\"/><circle cx=\"18\" cy=\"15\" r=\"3\"/><circle cx=\"9\" cy=\"7\" r=\"4\"/>",
    "clients": "<path d=\"M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2\"/><path d=\"M16 3.128a4 4 0 0 1 0 7.744\"/><path d=\"M22 21v-2a4 4 0 0 0-3-3.87\"/><circle cx=\"9\" cy=\"7\" r=\"4\"/>",
    "activity": "<path d=\"M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2\"/>",
    "insight": "<path d=\"M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z\"/><path d=\"M20 2v4\"/><path d=\"M22 4h-4\"/><circle cx=\"4\" cy=\"20\" r=\"2\"/>",
    "logout": "<path d=\"m16 17 5-5-5-5\"/><path d=\"M21 12H9\"/><path d=\"M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4\"/>",
    "search": "<path d=\"m21 21-4.34-4.34\"/><circle cx=\"11\" cy=\"11\" r=\"8\"/>",
    "menu": "<path d=\"M4 5h16\"/><path d=\"M4 12h16\"/><path d=\"M4 19h16\"/>",
    "sidebar": "<rect width=\"18\" height=\"18\" x=\"3\" y=\"3\" rx=\"2\"/><path d=\"M9 3v18\"/>",
    "backup": "<path d=\"M12 15V3\"/><path d=\"M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4\"/><path d=\"m7 10 5 5 5-5\"/>"
  };
  const esc = (value) =>
    String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const TONES = ["blue", "teal", "amber", "red", "neutral"];
  const tone = (value) => (TONES.includes(value) ? value : "neutral");
  const icon = (name) => {
    const shape = ICONS[String(name).toLowerCase()];
    return shape
      ? `<svg class="ax-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${shape}</svg>`
      : "";
  };
  const badge = (text, kind = "teal") => `<span class="ax-badge tone-${tone(kind)}">${esc(text)}</span>`;

  /* items: [{label, value, note, tone, negative}] */
  const kpis = (items) =>
    `<div class="stat-grid">${items
      .map(
        (k) =>
          `<div class="card stat-card"><div class="stat-label">${esc(k.label)}</div><div class="stat-value${k.negative ? " negative" : ""}">${esc(k.value)}</div><div class="stat-foot tone-${tone(k.tone)}">${esc(k.note)}</div></div>`,
      )
      .join("")}</div>`;

  /* columns: ["Invoice", ...]; rows: arrays of text, or {text, tone} for a status label.
     mono: column numbers shown in the number font. */
  const table = ({ title, columns, rows, mono = [], empty = "Nothing here yet.", action }) =>
    `<section class="card ax-table-card"><div class="ax-card-head"><h3>${esc(title)}</h3>${action ? `<button type="button" class="ax-link" data-ax-go="${esc(action.go)}">${esc(action.label)}</button>` : ""}</div>${
      rows.length
        ? `<div class="table-wrap"><table class="data-table ax-table"><thead><tr>${columns.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead><tbody>${rows
            .map(
              (row) =>
                `<tr>${row
                  .map((cell, i) => {
                    const status = cell && typeof cell === "object";
                    return `<td data-label="${esc(columns[i])}"${mono.includes(i) ? ' class="ax-mono"' : ""}>${status ? badge(cell.text, cell.tone) : esc(cell === "" || cell == null ? "—" : cell)}</td>`;
                  })
                  .join("")}</tr>`,
            )
            .join("")}</tbody></table></div>`
        : `<p class="empty">${esc(empty)}</p>`
    }</section>`;

  /* labels: ["Jul", ...]; series: [{name, values}] (one or two); format: number -> text. */
  let chartId = 0;
  const COLORS = ["var(--primary-blue)", "var(--teal)"];
  const chart = ({ title, labels, series, format = String }) => {
    const id = "ax-chart-" + ++chartId;
    const number = (n) => (Number.isFinite(Number(n)) ? Number(n) : 0);
    const all = series.flatMap((s) => s.values.map(number));
    const top = Math.max(1, ...all) * 1.12,
      low = Math.min(0, ...all);
    const x = (i) => (600 * (i + 0.5)) / labels.length;
    const y = (v) => 150 - (140 * (number(v) - low)) / (top - low);
    const path = (values) =>
      values
        .map((v, i) => {
          if (!i) return `M${x(0)} ${y(v).toFixed(1)}`;
          const middle = (x(i - 1) + x(i)) / 2;
          return `C${middle} ${y(values[i - 1]).toFixed(1)} ${middle} ${y(v).toFixed(1)} ${x(i)} ${y(v).toFixed(1)}`;
        })
        .join("");
    const summary = series.map((s) => `${s.name}: ${labels.map((l, i) => `${l} ${format(number(s.values[i]))}`).join(", ")}`).join(". ");
    return `<section class="card ax-chart"><div class="ax-card-head"><h3>${esc(title)}</h3><div class="ax-legend">${series
      .map((s, i) => `<span><i style="background:${COLORS[i]}"></i>${esc(s.name)}</span>`)
      .join("")}</div></div><div class="ax-plot"><svg viewBox="0 0 600 150" preserveAspectRatio="none" role="img" aria-label="${esc(summary)}"><defs>${series
      .map((s, i) => `<linearGradient id="${id}-${i}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:${COLORS[i]};stop-opacity:.24"/><stop offset="1" style="stop-color:${COLORS[i]};stop-opacity:0"/></linearGradient>`)
      .join("")}</defs>${[40, 77, 113].map((line) => `<path class="ax-grid" d="M0 ${line}H600"/>`).join("")}${series
      .map((s, i) => `<path d="${path(s.values)}L${x(labels.length - 1)} 150L${x(0)} 150Z" fill="url(#${id}-${i})"/><path class="ax-line" d="${path(s.values)}" style="stroke:${COLORS[i]}"/>`)
      .join("")}</svg><div class="ax-points">${labels
      .map((label, i) => `<button type="button" class="ax-point" aria-label="${esc(label + ": " + series.map((s) => s.name + " " + format(number(s.values[i]))).join(", "))}"><span class="ax-tip"><b>${esc(label)}</b>${series.map((s) => `<span>${esc(s.name)} ${esc(format(number(s.values[i])))}</span>`).join("")}</span></button>`)
      .join("")}</div></div><div class="ax-labels">${labels.map((l) => `<span>${esc(l)}</span>`).join("")}</div></section>`;
  };
  const note = (lines) => `<aside class="ax-note">${icon("insight")}<div>${lines.map((l) => `<p>${esc(l)}</p>`).join("")}</div></aside>`;

  /* The dashboard every edition opens with: cards, latest records, trend and a note. */
  const dashboard = (d) => `<div class="ax-dashboard">${kpis(d.kpis)}${table(d.table)}<div class="ax-bottom">${chart(d.chart)}${note(d.note)}</div></div>`;

  /* The last `count` months up to a YYYY-MM-DD date: [{key: "2026-12", label: "Dec"}] */
  const months = (date, count = 6) => {
    const [year, month] = String(date).split("-").map(Number);
    return Array.from({ length: count }, (_, i) => {
      const at = new Date(Date.UTC(year, month - count + i, 1));
      return { key: at.toISOString().slice(0, 7), label: at.toLocaleString("en-IN", { month: "short", timeZone: "UTC" }) };
    });
  };
  /* Sidebar: any [data-ax-collapse] button shrinks it to icons or opens it again.
     The choice is remembered on this device. Phones always use the full menu. */
  const collapseButton = () => `<button type="button" class="ax-collapse" data-ax-collapse title="Shrink or expand the sidebar" aria-label="Shrink or expand the sidebar">${icon("sidebar")}</button>`;
  if (typeof document !== "undefined") {
    const KEY = "aartha:sidebar";
    const root = document.documentElement;
    try {
      root.classList.toggle("ax-rail", localStorage.getItem(KEY) === "small");
    } catch {}
    document.addEventListener("click", (event) => {
      if (!event.target.closest?.("[data-ax-collapse]")) return;
      const small = root.classList.toggle("ax-rail");
      try {
        localStorage.setItem(KEY, small ? "small" : "full");
      } catch {}
    });
    // Names appear on hover while only icons show.
    document.addEventListener("mouseover", (event) => {
      const item = event.target.closest?.(".sidebar .nav-item");
      if (item) item.title = root.classList.contains("ax-rail") ? item.textContent.trim() : "";
    });
  }
  globalThis.AARTHA_UI = { collapseButton, icon, badge, kpis, table, chart, note, dashboard, months };
})();
