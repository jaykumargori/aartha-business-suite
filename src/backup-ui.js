// Shared owner controls. Selecting a destination explicitly opts this company in on this device.
let lockStarted = false,
  lastActivity = Date.now(),
  idleMinutes = 15;
function activity(e) {
  if (!e.isTrusted || lockStarted) return;
  if (expiredSession()) return;
  lastActivity = Date.now();
}
function expiredSession() {
  if (
    Date.now() - lastActivity >= idleMinutes * 60000 &&
    (S.boot || document.querySelector("#loginForm"))
  ) {
    lockWorkspace();
    return true;
  }
  return false;
}
for (const event of ["pointerdown", "keydown", "wheel", "touchstart"])
  document.addEventListener(event, activity, { capture: true, passive: true });
setInterval(expiredSession, 5000);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) expiredSession();
});
window.addEventListener("focus", expiredSession);
async function armWorkspaceLock() {
  try {
    idleMinutes = (await window.AARTHA_DB.backups.status()).idle;
  } catch {
    idleMinutes = 15;
  }
}
async function lockWorkspace() {
  if (lockStarted) return;
  lockStarted = true;
  const db = window.AARTHA_DB,
    signedIn = !!S.boot;
  S.boot = null;
  for (const dialog of document.querySelectorAll("dialog")) dialog.close();
  document.body.inert = true;
  document.body.style.visibility = "hidden";
  const end = () => {
    sessionStorage.removeItem("aartha-session");
    location.reload();
  };
  // Never leave an unlocked window waiting for an unavailable drive.
  const deadline = setTimeout(end, 10000);
  try {
    if (signedIn) {
      const results = await Promise.allSettled([
        db.writeAutomaticBackupToFolder(),
        db.saveRecoverySnapshot("logout", true),
      ]);
      if (
        results.some((r) => r.status === "rejected" || r.value?.saved === false)
      )
        sessionStorage.setItem("backup-warning", "1");
    }
    await db.api("/api/logout", "POST");
  } finally {
    clearTimeout(deadline);
    end();
  }
}
if (sessionStorage.getItem("backup-warning")) {
  sessionStorage.removeItem("backup-warning");
  toast(
    "The last logout backup or recovery snapshot could not be verified. Check your backup settings.",
    true,
  );
}
async function openBackupSettings() {
  const db = window.AARTHA_DB;
  try {
    const p = await db.backups.status();
    const stamp = (t) => (t ? esc(new Date(t).toLocaleString()) : "None yet");
    const options = (values, current) =>
      values
        .map(
          ([v, label]) =>
            `<option value="${v}" ${current === v ? "selected" : ""}>${label}</option>`,
        )
        .join("");
    const targetRow = (kind, label, help) => {
      const t = p.targets[kind];
      return `<section class="backup-target"><div><strong>${label}</strong><p>${help}</p>
    ${t ? `<b>${esc(t.name)}</b> · Last verified folder copy · ${stamp(t.last)}<p role="status">${t.pending.length} pending ${esc(t.error || "")}</p>` : "<small>Off</small>"}</div>
    <div class="actions"><button class="btn sm" data-pick="${kind}">${t ? "Change folder" : "Choose folder"}</button>
    ${t ? `<button class="btn sm" data-off="${kind}">Turn off</button>` : ""}</div></section>`;
    };
    const body = `<div class="backup-panel"><div class="info-strip"><strong>${esc(S.boot.company.name)}</strong> · This device<br>Last verified local backup · ${stamp(p.last)}</div>
  <form id="backupPlan">
   <div class="backup-fields">
    <label>Back up<select name="mode">${options(
      [
        ["quarter", "Every 15 minutes"],
        ["hourly", "Hourly"],
        ["daily", "Daily"],
        ["change", "After every saved change"],
      ],
      p.mode,
    )}</select></label>
    <label id="backupHour">Daily time<input type="time" name="clock" value="${esc(p.time)}"></label>
    <label id="backupMinute">Minute of each hour<input type="number" name="minute" min="0" max="59" step="1" value="${Number(p.time.slice(-2))}"></label>
    <label>Lock when idle<select name="idle">${options(
      [5, 10, 15, 30, 60].map((v) => [v, v + " minutes"]),
      p.idle,
    )}</select></label>
   </div>
   <p id="planNote"></p>
   <div class="actions"><button class="btn primary sm" type="submit">Save schedule</button><button type="button" class="btn sm" id="backupNow">Back up now</button></div>
  </form>
  ${targetRow("local", "Second local copy", "Choose a separate folder, preferably on an external drive.")}
  ${targetRow("drive", "Google Drive for desktop · folder", "Choose a private folder inside My Drive using Google Drive for desktop. Only encrypted backup files are copied. Check the Drive app for upload status.")}
  <section><strong>Google Drive · direct backup</strong>
  <p>Optional. After local verification, encrypted backups go to My Drive while AARTHA is unlocked. Keep your workspace passphrase or recovery key offline. Limit 20 MiB per file.</p>
  ${p.cloud ? `<p>${esc(p.cloud.email)} · ${p.cloud.pending.length} pending · Last verified upload ${stamp(p.cloud.last)}<br>${esc(p.cloud.error || "")}</p>` : ""}
  <div class="actions"><button class="btn sm" id="connectDrive">${p.cloud ? "Reconnect" : "Connect Google Drive"}</button>
  ${p.cloud ? '<button class="btn sm" id="retryDrive">Retry / refresh</button><button class="btn sm" id="listDrive">Restore from Drive</button><button class="btn sm" id="disconnectDrive">Disconnect</button>' : ""}</div>
  <div id="driveFiles"></div></section>
  <section><strong>Owner recovery key</strong><p>Keep this key offline and separate from all backups. Anyone with it can decrypt every company in the folder. You will still need your user login.</p><button class="btn sm" id="showRecovery">Reveal recovery key</button></section>
  <section><strong>Independent audit checkpoint</strong><p>Keep an encrypted receipt on another device to verify earlier history after a restore.</p><div class="actions"><button class="btn sm" id="saveReceipt">Export checkpoint</button><button class="btn sm" id="checkReceipt">Verify checkpoint</button><input hidden id="receiptFile" type="file" accept=".audit"></div></section></div>`;
    modal("Backup schedule & security", body);
    const form = $("#backupPlan"),
      fields = form.elements;
    function update() {
      const mode = fields.mode.value;
      $("#backupHour").hidden = mode !== "daily";
      $("#backupMinute").hidden = mode !== "hourly";
      fields.clock.disabled = mode !== "daily";
      fields.minute.disabled = mode !== "hourly";
      fields.minute.required = mode === "hourly";
      fields.clock.required = mode === "daily";
      $("#planNote").textContent =
        (mode === "change"
          ? "Each committed edit creates a full encrypted file. Monitor free space. "
          : "Times follow this device’s clock. A missed run catches up when you sign in. ") +
        "Runs for the active company while unlocked. Logout also creates a local backup.";
    }
    update();
    fields.mode.onchange = update;
    const handle = (fn) => async (event) => {
      event.preventDefault();
      const button = event.currentTarget;
      button.disabled = true;
      try {
        await fn(event);
      } catch (e) {
        toast(e.message, true);
      } finally {
        button.disabled = false;
      }
    };
    $("#connectDrive").onclick = handle(async () => {
      if (
        !confirm(
          "Send future verified encrypted backups for this company to your Google Drive? This device uses one Google account across companies. On desktop, choose the Google Desktop OAuth client JSON on first setup.",
        )
      )
        return;
      await db.backups.drive("connect");
      await openBackupSettings();
    });
    if (p.cloud) {
      $("#disconnectDrive").onclick = handle(async () => {
        if (
          !confirm(
            "Stop pending uploads for this company and clear this device’s cached Google credentials across companies? Existing local and Drive backups remain. An upload already started may finish.",
          )
        )
          return;
        await db.backups.drive("disconnect");
        await openBackupSettings();
      });
      $("#retryDrive").onclick = handle(async () => {
        await db.backups.drive("retry");
        await openBackupSettings();
      });
      $("#listDrive").onclick = handle(async () => {
        const files = await db.backups.drive("list"),
          box = $("#driveFiles");
        box.textContent = files.length
          ? "All companies in this account. Check the file before restoring."
          : "No private AARTHA backups found.";
        for (const file of files) {
          const button = document.createElement("button");
          button.className = "btn sm";
          button.textContent = file.name;
          button.onclick = handle(async () => {
            if (
              !confirm(
                "Replace " +
                  S.boot.company.name +
                  " with " +
                  file.name +
                  "? This could be another company. A local safety backup will be made first.",
              )
            )
              return;
            await db.backups.drive("download", file.id);
            location.reload();
          });
          box.append(button);
        }
      });
    }
    form.onsubmit = handle(async () => {
      const mode = fields.mode.value;
      const time =
        mode === "daily"
          ? fields.clock.value
          : mode === "hourly"
            ? "00:" + String(Number(fields.minute.value)).padStart(2, "0")
            : p.time;
      await db.backups.configure({
        mode,
        time,
        idle: Number(fields.idle.value),
      });
      await armWorkspaceLock();
      toast("Backup schedule saved.");
      await openBackupSettings();
    });
    $("#backupNow").onclick = handle(async () => {
      await db.createBackupFile();
      await openBackupSettings();
      toast("Local backup verified. Check copy status below.");
    });
    for (const button of document.querySelectorAll("[data-pick],[data-off]")) {
      button.onclick = handle(async () => {
        const kind = button.dataset.pick || button.dataset.off;
        if (
          button.dataset.off &&
          !confirm(
            "Stop future copies and cancel pending retries here? Existing files will be kept.",
          )
        )
          return;
        if (
          button.dataset.pick &&
          p.targets[kind]?.pending.length &&
          !confirm(
            "Send the outstanding encrypted copies to the replacement folder as well?",
          )
        )
          return;
        if (
          button.dataset.pick &&
          kind === "drive" &&
          !confirm(
            "Allow future encrypted company backups to sync to the Google Drive folder you select? Do not choose your live company folder.",
          )
        )
          return;
        await db.backups.destination(kind, !!button.dataset.pick);
        await openBackupSettings();
      });
    }
    $("#showRecovery").onclick = () => showOwnerRecovery(db);
    $("#saveReceipt").onclick = handle(async () => {
      const url = URL.createObjectURL(
        new Blob([await db.backups.receipt()], {
          type: "application/octet-stream",
        }),
      );
      const link = document.createElement("a");
      link.href = url;
      link.download = "AARTHA-" + Date.now() + ".audit";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    });
    $("#checkReceipt").onclick = () => $("#receiptFile").click();
    $("#receiptFile").onchange = handle(async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const text = await file.text();
      if (!text) throw Error("Empty checkpoint.");
      const result = await db.backups.check(text);
      toast("Audit history matches through event " + result.count + ".");
    });
  } catch (e) {
    toast(e.message, true);
  }
}
function showOwnerRecovery(db) {
  const dialog = document.createElement("dialog");
  dialog.className = "vault-dialog";
  dialog.innerHTML =
    '<form><h2>Offline recovery key</h2><p>Confirm both secrets to display your key. Store it separately. Never put it in the backup folder or Google Drive.</p><label>Workspace passphrase<input type="password" name="pass" required autocomplete="off"></label><label>Owner login password<input name="login" type="password" required autocomplete="off"></label><div role="alert"></div><button class="btn primary">Reveal for 60 seconds</button></form><button class="btn" type="button">Close</button>';
  document.body.append(dialog);
  function dismiss() {
    clearTimeout(timeout);
    dialog.replaceChildren();
    dialog.close();
    dialog.remove();
  }
  dialog.querySelector("[type=button]").onclick = dismiss;
  dialog.oncancel = dismiss;
  let timeout;
  dialog.onclose = () => {
    clearTimeout(timeout);
    dialog.replaceChildren();
    dialog.remove();
  };
  const form = dialog.querySelector("form");
  form.onsubmit = async (e) => {
    e.preventDefault();
    try {
      form.querySelector("button").disabled = true;
      const key = await db.backups.recoveryCode(
        form.elements.pass.value,
        form.elements.login.value,
      );
      if (!dialog.open) return;
      form.innerHTML =
        '<h2>Keep this key private</h2><p>Enter it instead of your workspace passphrase to recover this folder or a backup. The key itself does not expire.</p><textarea readonly rows="3" aria-label="Recovery key"></textarea>';
      form.querySelector("textarea").value = key;
      timeout = setTimeout(dismiss, 60000);
    } catch (error) {
      if (dialog.open) {
        form.querySelector("[role=alert]").textContent = error.message;
        form.querySelector("button").disabled = false;
      }
    } finally {
      if (!form.querySelector("textarea")) form.reset();
    }
  };
  dialog.showModal();
}

function backupSettingsCard() {
  const role = String(S.boot.user?.role || "")
    .trim()
    .toLowerCase();
  const owner = role === "owner";
  return `<div class="card settings-card"><h3>Backup &amp; recovery</h3>
 <p>Keep encrypted local backups. Add an external drive or a private folder in Google Drive for desktop.</p>
 <div class="actions">
 ${owner ? '<button class="btn primary" onclick="openBackupSettings()">Backup schedule &amp; security</button>' : ""}
 ${owner || role === "admin" ? '<button class="btn" onclick="openIntegrity()">Check journals &amp; audit history</button>' : ""}
 <button class="btn" onclick="createBackup()">Create local backup</button>
 <button class="btn" onclick="downloadBackup()">Download backup</button>
 ${owner ? '<button class="btn" onclick="openRecoveryPoints()">View recovery points</button>' : ""}
 </div><p class="module-note">Keep a separate copy and test recovery regularly.</p></div>`;
}
