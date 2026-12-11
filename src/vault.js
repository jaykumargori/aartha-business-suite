// One authenticated envelope for every platform. Only the native file primitives differ.
const Vault = (() => {
  const enc = new TextEncoder(),
    dec = new TextDecoder("utf-8", { fatal: true });
  const random = (n) => crypto.getRandomValues(new Uint8Array(n));
  const base64 = (bytes) => {
    let result = "";
    for (let i = 0; i < bytes.length; i += 16384)
      result += String.fromCharCode(...bytes.subarray(i, i + 16384));
    return btoa(result);
  };
  const bytes = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const format = "aartha-vault-v1",
    header = "AARTHA_VAULT.json",
    marker = "AARTHA_LOCK.json";
  const conflict =
    "Workspace changed elsewhere. Close other sessions and reopen this folder before saving.";
  const prefix = "AARTHA-R1-";
  async function derive(password, salt) {
    if (password.startsWith(prefix)) {
      const raw = bytes(password.slice(prefix.length).trim());
      if (raw.length !== 32) throw Error("Invalid recovery key.");
      try {
        return await crypto.subtle.importKey("raw", raw, "AES-GCM", false, [
          "encrypt",
          "decrypt",
        ]);
      } finally {
        raw.fill(0);
      }
    }
    return passwordKey(password, salt, false);
  }
  async function passwordKey(password, salt, exportRecovery) {
    const material = await crypto.subtle.importKey(
      "raw",
      enc.encode(password),
      "PBKDF2",
      false,
      [exportRecovery ? "deriveBits" : "deriveKey"],
    );
    const algorithm = {
      name: "PBKDF2",
      hash: "SHA-256",
      iterations: 600000,
      salt: bytes(salt),
    };
    if (exportRecovery)
      return new Uint8Array(
        await crypto.subtle.deriveBits(algorithm, material, 256),
      );
    return crypto.subtle.deriveKey(
      algorithm,
      material,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    );
  }
  async function secret(mode, folder) {
    const create = mode === "new" || mode === "convert";
    const dialog = document.createElement("dialog");
    dialog.className = "vault-dialog";
    dialog.innerHTML = `<form><h2></h2><strong></strong><p></p><div class="field"><label>Workspace passphrase<input type="password" autocomplete="off" required></label></div>
    ${create ? '<div class="field"><label>Confirm passphrase<input type="password" autocomplete="off" required></label></div>' : ""}
    <div role="alert"></div><div class="vault-actions"><button class="btn" type="button">Cancel</button><button class="btn primary" type="submit"></button></div></form>`;
    dialog.querySelector("strong").textContent = folder;
    dialog.querySelector("h2").textContent = create
      ? "Protect this workspace"
      : mode === "backup"
        ? "Unlock backup"
        : "Unlock workspace";
    dialog.querySelector("p").textContent =
      (mode === "convert"
        ? "This will encrypt the existing company files in place. Make a separate copy of the entire folder first. Older backups remain unchanged. "
        : "") +
      (create
        ? "Use at least 14 characters. Save the passphrase separately. After setup, create an offline recovery key in Settings."
        : "Enter the workspace passphrase or offline recovery key. You will still need your user login.");
    dialog.querySelector("[type=submit]").textContent =
      mode === "convert"
        ? "Encrypt this copy"
        : create
          ? "Create passphrase"
          : "Unlock";
    document.body.append(dialog);
    return new Promise((resolve, reject) => {
      const [a, b] = dialog.querySelectorAll("input");
      dialog.querySelector("[type=button]").onclick = () => dialog.close();
      dialog.onclose = () => {
        dialog.remove();
        reject(Error("Workspace unlock cancelled."));
      };
      dialog.querySelector("form").onsubmit = (e) => {
        e.preventDefault();
        if (create && a.value.startsWith(prefix)) {
          dialog.querySelector("[role=alert]").textContent =
            "Choose a passphrase without the reserved recovery prefix.";
          return;
        }
        if (create && (a.value.trim().length < 14 || a.value !== b.value)) {
          dialog.querySelector("[role=alert]").textContent =
            "Use 14 or more characters and match both entries.";
          return;
        }
        resolve(a.value);
        a.value = "";
        if (b) b.value = "";
        dialog.close();
      };
      dialog.showModal();
      a.focus();
    });
  }
  async function raw(h, name) {
    try {
      return await (await (await h.getFileHandle(name)).getFile()).text();
    } catch (e) {
      if (e.name === "NotFoundError") return null;
      throw e;
    }
  }
  async function write(h, name, text) {
    const w = await (
      await h.getFileHandle(name, { create: true })
    ).createWritable({ mode: "exclusive" });
    try {
      await w.write(text);
      await w.close();
    } catch (e) {
      try {
        await w.abort();
      } catch {}
      throw e;
    }
    const disk = await raw(h, name);
    if (disk !== text) throw Error("Disk verification failed for " + name);
    return disk;
  }
  async function locked(h, work) {
    // Web Locks also serialize initial marker creation between extension tabs.
    const attempt = () => withMarker(h, work);
    if (navigator.locks?.request)
      return navigator.locks.request("aartha-folder-write", attempt);
    return attempt();
  }
  async function withMarker(h, work) {
    const token = crypto.randomUUID();
    const busy =
      "Workspace locked. Wait for the other save or close other applications. If a crash left a lock, check the recovery guide.";
    if (h.acquire) {
      if (!(await h.acquire(token))) throw Error(busy);
    } else {
      if ((await raw(h, marker)) !== null) throw Error(busy);
      await write(h, marker, token);
    }
    const check = async () => {
      if ((await raw(h, marker)) !== token) throw Error(busy);
    };
    try {
      await check();
      return await work(check);
    } finally {
      if ((await raw(h, marker)) === token) {
        if (h.release) await h.release(token);
        else await h.removeEntry(marker);
      }
    }
  }
  async function open(h, ask = secret) {
    const stored = await raw(h, header);
    const legacy =
      !stored &&
      !!(
        (await raw(h, "AARTHA_DATA.json")) ||
        (await raw(h, "AARTHA_COMPANIES.json")) ||
        (await raw(h, "AARTHA_LICENSE.json"))
      );
    const salt = stored ? JSON.parse(stored).salt : base64(random(16));
    const key = await derive(
      await ask(stored ? "unlock" : legacy ? "convert" : "new", h.name),
      salt,
    );
    const aad = (name, s) => enc.encode(JSON.stringify([format, name, s]));
    async function seal(name, text) {
      const iv = random(12);
      const data = await crypto.subtle.encrypt(
        { name: "AES-GCM", iv, additionalData: aad(name, salt) },
        key,
        enc.encode(text),
      );
      return JSON.stringify({
        format,
        salt,
        iv: base64(iv),
        data: base64(new Uint8Array(data)),
      });
    }
    async function unseal(name, text) {
      const e = JSON.parse(text);
      if (
        e.format !== format ||
        !e.salt ||
        (e.salt !== salt && name !== "backup")
      )
        throw Error("Unexpected workspace format or key.");
      const use =
        e.salt === salt
          ? key
          : await derive(
              await ask("backup", "Original backup passphrase"),
              e.salt,
            );
      try {
        return dec.decode(
          await crypto.subtle.decrypt(
            {
              name: "AES-GCM",
              iv: bytes(e.iv),
              additionalData: aad(name, e.salt),
            },
            use,
            bytes(e.data),
          ),
        );
      } catch {
        throw Error("Incorrect passphrase or damaged encrypted file.");
      }
    }
    const seen = new Map();
    let guard,
      uncertain = false,
      changed = false;
    async function assertCurrent() {
      if (uncertain)
        throw Error(
          "A previous disk write was interrupted. Reopen the workspace and verify its records before continuing.",
        );
      for (const [name, content] of seen)
        if ((await raw(h, name)) !== content) throw Error(conflict);
    }
    async function check(name) {
      if (!guard) throw Error("Workspace write requires a lock.");
      await guard();
      if ((await raw(h, name)) !== (seen.get(name) ?? null))
        throw Error(conflict);
    }
    async function transaction(fn) {
      return locked(h, async (verify) => {
        guard = verify;
        try {
          changed = false;
          await assertCurrent();
          return await fn();
        } catch (e) {
          if (changed) {
            uncertain = true;
            throw Error(
              "An interrupted save may have changed files. Reopen and verify the workspace. " +
                e.message,
            );
          }
          throw e;
        } finally {
          guard = null;
        }
      });
    }
    if (stored && (await unseal(header, stored)) !== format)
      throw Error("Invalid workspace header.");
    seen.set(header, stored);
    async function commit(name, text) {
      const encrypted = await seal(name, text);
      await check(name);
      changed = true;
      await write(h, name, encrypted);
      seen.set(name, encrypted);
    }
    // Convert a legacy copy only after all records parse. A migration header permits
    // resuming after a power failure, with each encrypted file still authenticated.
    if (!stored || JSON.parse(stored).migrating) {
      await transaction(async () => {
        const records = new Map();
        async function stage(name) {
          const text = await raw(h, name);
          seen.set(name, text);
          if (text === null) return null;
          const obj = JSON.parse(text);
          if (obj.format === format)
            return JSON.parse(await unseal(name, text));
          if (name.startsWith("AARTHA_COMPANY_") || name === "AARTHA_DATA.json")
            validate(obj);
          records.set(name, text);
          return obj;
        }
        const registry = await stage("AARTHA_COMPANIES.json");
        if (registry && !Array.isArray(registry.companies))
          throw Error("Invalid company list.");
        await stage("AARTHA_DATA.json");
        for (const item of registry?.companies || []) {
          const n = item.data_file || "AARTHA_DATA.json";
          if (
            !/^AARTHA_(DATA|COMPANY_[a-zA-Z0-9_-]+)\.json$/.test(n) ||
            !(await stage(n))
          )
            throw Error("Missing or invalid company file.");
        }
        await stage("AARTHA_LICENSE.json");
        if (records.size) {
          // Backup every company before replacing any original company file.
          for (const [name, text] of records)
            if (/^AARTHA_(DATA|COMPANY_)/.test(name)) {
              const file =
                "AARTHA_Backup_" +
                Date.now() +
                "-" +
                random(4).join("") +
                ".aartha";
              const saved = await write(h, file, await seal("backup", text));
              if ((await unseal("backup", saved)) !== text)
                throw Error("Migration backup verification failed.");
            }
          const pending = JSON.stringify({
            ...JSON.parse(await seal(header, format)),
            migrating: true,
          });
          await check(header);
          await write(h, header, pending);
          seen.set(header, pending);
          for (const [name, text] of records) await commit(name, text);
        }
        await commit(header, format);
      });
    }
    return {
      name: h.name,
      async recoveryKey(pass) {
        if (!pass || pass.startsWith(prefix))
          throw Error("Enter your original workspace passphrase.");
        const rawKey = await passwordKey(pass, salt, true);
        try {
          const code = prefix + base64(rawKey);
          const checkKey = await derive(code, salt);
          const entry = JSON.parse(seen.get(header));
          const result = await crypto.subtle.decrypt(
            {
              name: "AES-GCM",
              iv: bytes(entry.iv),
              additionalData: aad(header, salt),
            },
            checkKey,
            bytes(entry.data),
          );
          if (dec.decode(result) !== format) throw Error();
          return code;
        } catch {
          throw Error("Workspace passphrase does not match.");
        } finally {
          rawKey.fill(0);
        }
      },
      async readBackup(name) {
        if (!/^AARTHA_(Auto|Backup|Safety)_[0-9TZ-]+\.aartha$/.test(name))
          throw Error("Invalid backup name");
        const file = await raw(h, name);
        if (!file) throw Error("Missing local backup");
        await unseal("backup", file);
        return file;
      },
      async distinct(destination) {
        if (h.isSameEntry && (await h.isSameEntry(destination)))
          throw Error("Select a separate backup folder.");
      },
      assertCurrent,
      transaction,
      seal,
      unseal,
      scope: salt,
      queryPermission: (o) => h.queryPermission(o),
      requestPermission: (o) => h.requestPermission(o),
      async getFileHandle(name) {
        return {
          getFile: async () => ({
            text: async () => {
              const disk = await raw(h, name);
              if (seen.has(name) && seen.get(name) !== disk)
                throw Error(conflict);
              seen.set(name, disk);
              if (disk === null)
                throw new DOMException("Missing file", "NotFoundError");
              return unseal(name, disk);
            },
          }),
          createWritable: async () => {
            let text;
            return {
              write: async (value) => {
                text = value;
              },
              close: () => commit(name, text),
              abort: async () => {},
            };
          },
        };
      },
      async backup(name, text) {
        if ((await raw(h, name)) !== null)
          throw Error("Backup filename already exists.");
        return write(h, name, text);
      },
    };
  }
  function validate(s) {
    if (
      s?.schema !== "aartha-browser-db" ||
      !Array.isArray(s.users) ||
      !s.users.length ||
      !s.company
    )
      throw Error("Invalid workspace structure.");
    for (const t of [
      "users",
      "accounts",
      "journal_entries",
      "journal_lines",
      "sales",
      "purchases",
      "customers",
      "vendors",
      "products",
    ]) {
      if (!Array.isArray(s[t])) throw Error("Missing table " + t);
      const ids = new Set();
      for (const r of s[t]) {
        if (
          !Number.isSafeInteger(Number(r.id)) ||
          Number(r.id) < 1 ||
          ids.has(Number(r.id))
        )
          throw Error("Missing or duplicate record ID in " + t);
        ids.add(Number(r.id));
      }
    }
    if (
      !s.users.some(
        (u) =>
          u.active !== 0 &&
          ["owner", "admin"].includes(String(u.role).toLowerCase()) &&
          u.password_hash &&
          u.salt,
      )
    )
      throw Error("Workspace needs an active administrator login.");
    if (s.commit_history !== undefined && !Array.isArray(s.commit_history))
      throw Error("Invalid audit history.");
    for (const [table, field, party, link] of [
      ["sales", "invoice_no", "customers", "customer_id"],
      ["purchases", "bill_no", "vendors", "vendor_id"],
    ]) {
      const refs = new Set(),
        parties = new Set(s[party].map((p) => Number(p.id)));
      for (const bill of s[table]) {
        const ref = String(bill[field] || "")
          .trim()
          .toLowerCase();
        if (!ref || refs.has(ref))
          throw Error("Missing or duplicate bill number in " + table);
        refs.add(ref);
        if (!parties.has(Number(bill[link])))
          throw Error("Missing party for bill " + ref);
        const paise = (v) => {
          if (
            typeof v !== "number" ||
            !Number.isSafeInteger(Math.round(v * 100))
          )
            throw Error("Invalid amount on bill " + ref);
          return Math.round(v * 100);
        };
        if (
          paise(bill.subtotal) +
            paise(bill.tax) +
            paise(bill.other_adjustment ?? 0) !==
          paise(bill.total)
        )
          throw Error("Bill total does not reconcile for " + ref);
      }
    }
    const accounts = new Set(s.accounts.map((a) => Number(a.id)));
    const counts = new Map();
    const sums = new Map(s.journal_entries.map((r) => [Number(r.id), 0]));
    for (const line of s.journal_lines) {
      const id = Number(line.entry_id);
      if (!sums.has(id) || !accounts.has(Number(line.account_id)))
        throw Error("Orphan journal line " + line.id);
      const [d, c] = [line.debit, line.credit].map((x) => {
        if (
          typeof x !== "number" ||
          x < 0 ||
          !Number.isSafeInteger(Math.round(x * 100)) ||
          Math.abs(x * 100 - Math.round(x * 100)) > 0.00001
        )
          throw Error("Invalid journal amount.");
        return Math.round(x * 100);
      });
      if (d && c) throw Error("Journal line has both debit and credit.");
      counts.set(id, (counts.get(id) || 0) + 1);
      const sum = sums.get(id) + d - c;
      if (!Number.isSafeInteger(sum))
        throw Error("Journal amount out of range.");
      sums.set(id, sum);
    }
    for (const [id, sum] of sums)
      if (sum !== 0 || counts.get(id) === 1)
        throw Error(
          "Unbalanced journal " + id + ". Check the original records.",
        );
    return { journals: sums.size, lines: s.journal_lines.length };
  }
  return { open, validate, format, base64 };
})();
