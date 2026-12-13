(() => {
  const { version, releases } = window.AARTHA_RELEASE;
  const desktop = window.desktop?.updates;
  const releasesUrl =
    "https://github.com/jaykumargori/aartha-business-suite/releases/latest";
  const link =
    '<a href="' +
    releasesUrl +
    '" target="_blank" rel="noopener noreferrer">View releases on GitHub ↗</a>';
  const icon =
    '<svg viewBox="0 0 88 88" width="86" height="86" aria-hidden="true"><defs><linearGradient id="up" x2="1" y2="1"><stop stop-color="#3d9cfa"/><stop offset="1" stop-color="#1555ae"/></linearGradient></defs><rect width="88" height="88" rx="24" fill="#e3efff"/><circle cx="44" cy="44" r="32" fill="url(#up)"/><path d="M44 60V28M30 42l14-14 14 14" fill="none" stroke="white" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const key = "aartha-updates-v1";
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem(key)) || {};
  } catch {}
  const save = () => {
    try {
      localStorage.setItem(key, JSON.stringify(saved));
    } catch {
      toast("Update preferences could not be saved.", true);
    }
  };
  const date = (d) =>
    new Date(d).toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
  if (!Array.isArray(saved.history)) saved.history = [];
  if (saved.history[0]?.version !== version) {
    saved.history.unshift({ version, when: Date.now() });
    saved.history.length = Math.min(50, saved.history.length);
    saved.remind = 0;
    save();
  }
  let offer = null,
    busy = "",
    error = "",
    checked = false;
  const later = () =>
    saved.remind > Date.now() && saved.deferred === offer?.version;
  const button = (action, text, primary = false) =>
    `<button class="btn ${primary ? "primary" : ""}" data-update="${action}" ${busy ? "disabled" : ""}>${text}</button>`;
  function refresh() {
    document.body.classList.toggle("update-ready", !!offer && !later());
    if (document.getElementById("updates")) renderPage();
  }
  function changelog(el) {
    const entries = [...(offer?.releases || []), ...releases].filter(
      (r, i, a) => a.findIndex((x) => x.version === r.version) === i,
    );
    el.innerHTML =
      entries
        .map(
          (r, i) =>
            `<details ${i ? "" : "open"}><summary class="flexu"><b>Version ${esc(r.version)}</b>${r.version === version ? '<span class="utag green">Installed</span>' : offer?.version === r.version ? '<span class="utag">Available</span>' : ""}<time>${esc(date(r.date + "T12:00:00"))}</time></summary>${r.notes.map((n) => `<div class="update-change"><span class="utag ${n.kind === "New" ? "green" : n.kind === "Fixed" ? "purple" : ""}">${esc(n.kind)}</span><b>${esc(n.text)}</b></div>`).join("")}</details>`,
        )
        .join("") || "<p>Release notes will appear in a packaged release.</p>";
  }
  function panel(title, render) {
    return Registers.panel(title, null, (el) => {
      el.id = "updatePanel";
      render(el);
    });
  }
  function history(el) {
    el.innerHTML = saved.history
      .map(
        (r, i) =>
          `<div class="flexu splitu update-pref"><div><b>Version ${esc(r.version)}</b><p class="dim">First opened on this device · ${esc(date(r.when))}</p></div><span class="utag green">${i ? "Previous" : "Current"}</span></div>`,
      )
      .join("");
  }
  function preferences(el) {
    if (desktop && !window.AARTHA_ACCESS.isAdmin()) {
      el.textContent = "Only administrators can manage update preferences.";
      return;
    }
    el.innerHTML = desktop
      ? `<label class="flexu splitu update-pref"><div><b>Check automatically</b><p class="dim">Check on startup. You decide when to install.</p></div><input type="checkbox" ${saved.auto === false ? "" : "checked"}></label>
 <div class="flexu splitu update-pref"><div><b>Update from files</b><p class="dim">Place update.json and the installer in the same folder, then select update.json.</p></div>${button("choose", "Choose update file")}</div>
 <div class="flexu splitu update-pref"><div><b>Private release access</b><p class="dim">Sign in to GitHub with repository access, then check again.</p></div><div class="flexu">${button("login", "Sign in")}${button("logout", "Sign out of GitHub")}</div></div>
 <div class="flexu splitu update-pref"><div><b>Recovery copies</b><p class="dim">Stored locally outside the application. Keep this folder private.</p></div>${button("backups", "Open folder")}</div>`
      : "<p>Chrome manages extension installation. For an unpacked copy, keep the same folder and extension ID.</p>";
    const auto = el.querySelector("input");
    if (auto)
      auto.onchange = () => {
        saved.auto = auto.checked;
        save();
      };
  }
  function page() {
    const status =
      busy ||
      (error
        ? "Check required"
        : offer
          ? later()
            ? "Reminder set for tomorrow"
            : "Update available"
          : checked
            ? "Up to date"
            : "Installed version");
    const action =
      offer && window.AARTHA_ACCESS.isAdmin()
        ? `<div class="flexu">${later() ? "" : button("later", "Remind me later")}${button("install", offer.local ? "Verify & install" : "Download & install", true)}</div>`
        : "";
    const platform = offer
      ? (offer.platform.endsWith(".dmg")
          ? offer.platform.endsWith("-x64.dmg")
            ? "macOS · Intel"
            : "macOS · Apple Silicon"
          : "Windows · x64") +
        " · " +
        (offer.size / 1048576).toFixed(1) +
        " MB · Restart required"
      : desktop
        ? "Desktop edition"
        : "Chrome extension";
    const help = desktop
      ? "Before installation, AARTHA checks a recovery copy of all companies in this folder. " +
        (window.AARTHA_ACCESS.isAdmin()
          ? ""
          : "Ask an administrator to install updates.")
      : "Back up your data before replacing an unpacked extension. Extract the ZIP into the same folder, then reload in chrome://extensions. Do not uninstall.";
    const before = `<div class="pref-detail" id="updates"><button class="btn" data-pref="">← All settings</button>${pageHead("SYSTEM", "Software updates", "", desktop ? `<span id="updateInfo">${saved.last ? "Last checked · " + esc(new Date(saved.last).toLocaleString()) : ""}</span>${button("check", "Check for updates")}` : link)}
 <section id="updateHero"><div id="updateCore" class="flexu">${icon}<div class="copy" aria-live="polite"><div class="flag ${checked && !offer && !error ? "current" : ""}">${esc(status)}</div><h2>AARTHA ${esc(version)}${offer ? ' <span class="update-version">→</span> ' + esc(offer.version) : ""}</h2><p class="dim">${platform}</p>
 ${error ? `<p class="update-error">${esc(error)}</p>${window.AARTHA_ACCESS.isAdmin() ? button("login", "Sign in to GitHub") : ""}` : ""}</div>${action}</div><div class="flexu" id="updateSafety">${help}</div></section>`;
    return Registers.page(
      before,
      [
        panel("Changelog", changelog),
        panel("Installation history", history),
        panel("Preferences", preferences),
      ],
      "</div>",
    );
  }
  async function check() {
    if (busy) return;
    busy = "Checking…";
    error = "";
    refresh();
    try {
      offer = await desktop.check();
      saved.last = Date.now();
      checked = true;
      save();
    } catch (e) {
      offer = null;
      error = e.message;
    } finally {
      busy = "";
      refresh();
    }
  }
  document.addEventListener("click", async (e) => {
    const target = e.target.closest("[data-update]");
    if (!target || !desktop || busy || !document.getElementById("updates"))
      return;
    try {
      const action = target.dataset.update;
      if (action === "check") return check();
      if (action === "later") {
        saved.remind = Date.now() + 86400000;
        saved.deferred = offer.version;
        save();
        refresh();
      }
      if (!window.AARTHA_ACCESS.isAdmin()) return;
      if (action === "choose") {
        const selected = await desktop.choose();
        if (selected) {
          offer = selected;
          error = "";
          refresh();
        }
      }
      if (action === "login") await desktop.login();
      if (action === "logout") {
        await desktop.logout();
        offer = null;
        checked = false;
        error = "";
        refresh();
        toast("Signed out of the update service.");
      }
      if (action === "backups") await desktop.backups();
      if (action === "install" && offer) {
        busy = "Waiting for confirmation…";
        refresh();
        document.getElementById("appShell").inert = true;
        const ok = await window.AARTHA_DB.installDesktopUpdate(offer.version);
        if (!ok) {
          document.getElementById("appShell").inert = false;
          busy = "";
          refresh();
        }
      }
    } catch (err) {
      document.getElementById("appShell").inert = false;
      busy = "";
      refresh();
      toast(err.message, true);
    }
  });
  desktop?.onProgress?.((message) => {
    if (busy) {
      busy = message;
      refresh();
    }
  });
  window.AARTHA_UPDATES = { page };
  if (desktop && saved.auto !== false)
    window.addEventListener("load", check, { once: true });
})();
