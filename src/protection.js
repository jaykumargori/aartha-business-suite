// Shared by both desktop platforms and the extension. All settings are device- and company-specific.
const Protection = (() => {
  const kinds = ["local", "drive"];
  const defaults = () => ({
    mode: "quarter",
    time: "18:00",
    idle: 15,
    since: Date.now(),
    last: 0,
    targets: {},
  });
  const encode = new TextEncoder();
  const digest = async (value) =>
    Vault.base64(
      new Uint8Array(
        await crypto.subtle.digest(
          "SHA-256",
          encode.encode(JSON.stringify(value)),
        ),
      ),
    );
  function due(p, now = new Date()) {
    if (p.mode === "change") return false;
    const previous = Math.max(p.since, p.last);
    if (p.mode === "quarter") return now.getTime() - previous >= 900000;
    const [hh, mm] = p.time.split(":").map(Number);
    const slot = new Date(now);
    if (p.mode === "daily") {
      slot.setHours(hh, mm, 0, 0);
      if (slot > now) slot.setDate(slot.getDate() - 1);
    } else {
      slot.setMinutes(mm, 0, 0);
      if (slot > now) slot.setHours(slot.getHours() - 1);
    }
    return slot.getTime() > previous;
  }
  function forCompany(vault, company, get, put) {
    const scope = vault.scope + ":" + company;
    const key = (name) => "protection:" + scope + ":" + name;
    async function read(name) {
      const content = await get(key(name));
      return content
        ? JSON.parse(await vault.unseal(key(name), content))
        : null;
    }
    const store = async (name, value) =>
      put(key(name), await vault.seal(key(name), JSON.stringify(value)));
    async function preferences() {
      const saved = await read("schedule");
      if (saved) return saved;
      const initial = defaults();
      await store("schedule", initial);
      return initial;
    }
    async function configure({ mode, time, idle }) {
      if (
        !["quarter", "hourly", "daily", "change"].includes(mode) ||
        !/^([01]\d|2[0-3]):[0-5]\d$/.test(time) ||
        ![5, 10, 15, 30, 60].includes(idle)
      )
        throw Error("Invalid backup or lock schedule.");
      const p = await preferences();
      if (mode !== p.mode || time !== p.time) p.since = Date.now();
      await store("schedule", { ...p, mode, time, idle });
    }
    async function destination(kind, selected) {
      if (!kinds.includes(kind)) throw Error("Unknown destination.");
      const p = await preferences();
      if (!selected) delete p.targets[kind];
      else {
        if (!window.desktop) {
          await vault.distinct(selected);
          if (
            (await selected.queryPermission({ mode: "readwrite" })) !==
              "granted" &&
            (await selected.requestPermission({ mode: "readwrite" })) !==
              "granted"
          )
            throw Error("Allow write access to the backup folder.");
          await put(key("folder-" + kind), selected);
        }
        p.targets[kind] = {
          name: selected.name,
          id: selected.id,
          pending: p.targets[kind]?.pending || [],
        };
      }
      await store("schedule", p);
      if (!selected && !window.desktop) await put(key("folder-" + kind), null);
    }
    async function copy(kind, target, name, text) {
      if (window.desktop) return window.desktop.copy(target.id, name, text);
      const dir = await get(key("folder-" + kind));
      if (
        !dir ||
        (await dir.queryPermission({ mode: "readwrite" })) !== "granted"
      )
        throw Error("Reconnect the backup folder.");
      let fh;
      try {
        fh = await dir.getFileHandle(name);
      } catch (e) {
        if (e.name !== "NotFoundError") throw e;
        fh = await dir.getFileHandle(name, { create: true });
        const writer = await fh.createWritable({ mode: "exclusive" });
        try {
          await writer.write(text);
          await writer.close();
        } catch (e) {
          try {
            await writer.abort();
          } catch {}
          throw e;
        }
      }
      if ((await (await fh.getFile()).text()) !== text)
        throw Error("Backup copy did not verify.");
    }
    async function distribute(file) {
      const p = await preferences();
      if (file) {
        p.last = Date.now();
        p.revision = file.revision;
        p.filename = file.name;
        if (p.cloud) p.cloud.pending.push(file.name);
        for (const target of Object.values(p.targets))
          target.pending.push(file.name);
        await store("schedule", p);
      }
      let changed = false;
      for (const kind of kinds) {
        const target = p.targets[kind];
        if (!target?.pending.length) continue;
        changed = true;
        // Newest first, then drain older files in bounded batches.
        const batch = [
          target.pending.at(-1),
          ...target.pending.slice(0, -1).slice(0, 4),
        ];
        for (const name of batch) {
          try {
            const text = await vault.readBackup(name);
            await copy(kind, target, name, text);
            target.pending.splice(target.pending.indexOf(name), 1);
            target.last = Date.now();
            target.error = "";
          } catch (e) {
            target.error = e.message;
            break;
          }
        }
      }
      if (changed) await store("schedule", p);
      return p;
    }
    // Encrypted checkpoint is separate from the live file. An offline export can
    // check a historical prefix even after a profile reset.
    async function receipt(history) {
      return vault.seal(
        "audit:" + company,
        JSON.stringify({
          count: history.length,
          digest: await digest(history),
          at: new Date().toISOString(),
        }),
      );
    }
    async function verify(history, proof) {
      if (!proof) proof = await get(key("audit"));
      if (!proof) return { verified: false, count: 0 };
      const entry = JSON.parse(await vault.unseal("audit:" + company, proof));
      if (
        !Number.isSafeInteger(entry.count) ||
        entry.count < 0 ||
        entry.count > history.length ||
        (await digest(history.slice(0, entry.count))) !== entry.digest
      )
        throw Error(
          "Audit checkpoint mismatch. Check the original workspace and history before saving.",
        );
      return { verified: true, count: entry.count, at: entry.at };
    }
    async function checkpoint(history) {
      const proof = await receipt(history);
      await put(key("audit"), proof);
      const checked = await verify(history);
      if (!checked.verified || checked.count !== history.length)
        throw Error("Audit checkpoint could not be saved.");
    }
    return {
      preferences,
      async setCloud(cloud) {
        const p = await preferences();
        p.cloud = cloud;
        await store("schedule", p);
      },
      configure,
      destination,
      distribute,
      receipt,
      verify,
      checkpoint,
    };
  }
  async function pick(kind) {
    if (!kinds.includes(kind)) throw Error("Unknown destination.");
    return window.desktop
      ? window.desktop.destination(kind)
      : window.showDirectoryPicker({
          id: "aartha-" + kind + "-backup",
          mode: "readwrite",
        });
  }
  return { forCompany, pick, due, digest };
})();
