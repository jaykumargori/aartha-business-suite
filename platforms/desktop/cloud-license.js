// AARTHA central license manager for desktop editions.
// Maintains a signed lease outside company workspaces, verifies it with the
// AARTHA Cloud P-256 public key, tracks server time and offline grace, and
// ensures only non-company metadata is sent to the license service.
// Without an activation or a running trial, the app can only be viewed. The
// server keeps the trial dates per computer, so local files cannot restart it.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const DEFAULT_API_BASE = "https://aarthabusinesssuite.com/admin/api/license";
const DEFAULT_KEY_ID = "AARTHA-CLOUD-P256-01";
const DEFAULT_PUBLIC_KEY_SPKI =
  "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE1HkKIbQD8ZKtTI94XWFT5Vl+/eGtQVEgStbwZVWIa1Ih3y2IQrAjFagepGG90SO0Oi5T4Fv7XBKiY4UYY1csoQ==";
const CLOCK_TOLERANCE_MS = 5 * 60 * 1000;
const SYNC_INTERVAL_MS = 30 * 60 * 1000;
const TRIAL_RETRY_MS = 30 * 1000;
const STATE_FILE = "aartha-cloud-license.json";
const STATE_SCHEMA = "aartha-cloud-license-state";
const SEALED_STATE_SCHEMA = "aartha-cloud-license-sealed";
const MARKER_SCHEMA = "aartha-cloud-license-marker";
const SEALED_MARKER_SCHEMA = "aartha-cloud-license-sealed-marker";

// Only scalar, non-company configuration is accepted in local_config.
const SAFE_CONFIG_KEYS = new Set([
  "app_edition",
  "storage_mode",
  "local_license_state",
  "local_license_key_id",
  "local_license_id",
  "local_license_plan",
  "local_license_edition",
  "local_license_demo_days",
  "local_license_expires_at",
  "local_trial_started_at",
  "local_trial_ends_at",
  "local_activation_present",
  "local_license_activated_at",
]);

function cleanScalar(value) {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value === "string") return value.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 160);
  return undefined;
}

function cleanConfig(input) {
  const out = {};
  if (!input || typeof input !== "object" || Array.isArray(input)) return out;
  for (const key of Object.keys(input)) {
    if (!SAFE_CONFIG_KEYS.has(key)) continue;
    const value = cleanScalar(input[key]);
    if (value !== undefined && value !== "") out[key] = value;
  }
  return out;
}

function cleanMetadata(input) {
  const out = {};
  if (!input || typeof input !== "object" || Array.isArray(input)) return out;
  for (const key of Object.keys(input).slice(0, 15)) {
    if (!/^[A-Za-z0-9_.-]{1,40}$/.test(key)) continue;
    const value = cleanScalar(input[key]);
    if (value !== undefined && value !== "") out[key] = value;
  }
  return out;
}

function b64urlToBuffer(value) {
  const raw = String(value || "").replace(/-/g, "+").replace(/_/g, "/");
  const text = raw.padEnd(Math.ceil(raw.length / 4) * 4, "=");
  return Buffer.from(text, "base64");
}

function maxIso(...values) {
  let best = null;
  let bestMs = -Infinity;
  for (const value of values) {
    if (!value) continue;
    const ms = Date.parse(value);
    if (Number.isFinite(ms) && ms > bestMs) {
      bestMs = ms;
      best = new Date(ms).toISOString();
    }
  }
  return best;
}

function safeStateDir(dir) {
  if (typeof dir !== "string" || !dir.trim()) throw Error("License state directory is required");
  return path.resolve(dir);
}

// The operating system's own ID for this computer. It survives reinstalling the
// app. Only a hash of it ever leaves the computer.
function readDeviceId(platform = process.platform) {
  const { execFileSync } = require("node:child_process");
  const run = (file, args) => execFileSync(file, args, { encoding: "utf8", timeout: 5000, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
  try {
    if (platform === "darwin")
      return run("/usr/sbin/ioreg", ["-rd1", "-c", "IOPlatformExpertDevice"]).match(/"IOPlatformUUID" = "([^"]+)"/)?.[1] || null;
    if (platform === "win32") {
      const reg = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "reg.exe");
      return run(reg, ["query", "HKLM\\SOFTWARE\\Microsoft\\Cryptography", "/v", "MachineGuid", "/reg:64"]).match(/MachineGuid\s+REG_SZ\s+(\S+)/)?.[1] || null;
    }
    return fs.readFileSync("/etc/machine-id", "utf8").trim() || null;
  } catch {
    return null;
  }
}

function aesSealerFromKey(key) {
  if (!Buffer.isBuffer(key) || key.length !== 32) throw Error("Invalid license sealing key");
  return {
    seal(text) {
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
      const enc = Buffer.concat([cipher.update(String(text), "utf8"), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), enc]).toString("base64");
    },
    unseal(data) {
      const buf = Buffer.from(String(data || ""), "base64");
      if (buf.length < 29) throw Error("Invalid sealed license state");
      const iv = buf.subarray(0, 12);
      const tag = buf.subarray(12, 28);
      const enc = buf.subarray(28);
      const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(enc), decipher.final()]).toString("utf8");
    },
  };
}

// Builds an OS-keychain backed sealer (Electron safeStorage) when available and
// falls back to a locally stored 256-bit AES-GCM key so local license state is
// never stored as editable plaintext in packaged builds.
function createLicenseStateSealer({ safeStorage, markerDir, product = "realty" } = {}) {
  if (!markerDir || typeof markerDir !== "string") throw Error("License marker directory is required");
  const dir = path.resolve(markerDir);
  try {
    const backend = typeof safeStorage?.getSelectedStorageBackend === "function" ? safeStorage.getSelectedStorageBackend() : "";
    if (
      safeStorage &&
      typeof safeStorage.isEncryptionAvailable === "function" &&
      safeStorage.isEncryptionAvailable() &&
      typeof safeStorage.encryptString === "function" &&
      typeof safeStorage.decryptString === "function" &&
      backend !== "basic_text"
    ) {
      return {
        seal(text) {
          return safeStorage.encryptString(String(text)).toString("base64");
        },
        unseal(data) {
          return safeStorage.decryptString(Buffer.from(String(data || ""), "base64"));
        },
      };
    }
  } catch {}
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const keyFile = path.join(dir, `${product}.key`);
  let key = null;
  try {
    const existing = fs.readFileSync(keyFile);
    if (existing.length === 32) key = existing;
  } catch {}
  if (!key) {
    key = crypto.randomBytes(32);
    try {
      fs.writeFileSync(keyFile, key, { mode: 0o600, flag: "wx" });
    } catch {
      try {
        const existing = fs.readFileSync(keyFile);
        if (existing.length === 32) key = existing;
      } catch {}
    }
    try {
      fs.chmodSync(keyFile, 0o600);
    } catch {}
  }
  return aesSealerFromKey(key);
}

function createCloudLicenseManager(options = {}) {
  const product = String(options.product || "realty");
  const appVersion = String(options.appVersion || "0.0.0");
  const stateDir = safeStateDir(options.stateDir);
  const stateFile = path.join(stateDir, STATE_FILE);
  const sealer =
    options.sealer && typeof options.sealer.seal === "function" && typeof options.sealer.unseal === "function"
      ? options.sealer
      : null;
  const markerDir = sealer
    ? path.resolve(String(options.markerDir || path.join(stateDir, ".aartha-license-guard")))
    : null;
  const markerFile = markerDir ? path.join(markerDir, `aartha-cloud-license-${product}.marker`) : null;
  const apiBase = String(options.apiBase || DEFAULT_API_BASE).replace(/\/+$/, "");
  const keyId = String(options.keyId || DEFAULT_KEY_ID);
  const publicKeySpki = String(options.publicKeySpki || DEFAULT_PUBLIC_KEY_SPKI);
  const keyObject = crypto.createPublicKey({
    key: Buffer.from(publicKeySpki, "base64"),
    format: "der",
    type: "spki",
  });
  const nowFn = typeof options.now === "function" ? options.now : () => Date.now();
  const fetchImpl = typeof options.fetch === "function" ? options.fetch : (...args) => fetch(...args);
  const edition = String(options.edition || "");
  const platform = String(options.platform || "desktop");
  const os = String(options.os || process.platform || "");
  const arch = String(options.arch || process.arch || "");
  const metadata = cleanMetadata(options.metadata || {});
  const deviceHash = options.deviceId
    ? crypto.createHash("sha256").update(`aartha|${product}|${String(options.deviceId).toLowerCase()}`).digest("hex")
    : "";
  // Business Suite first checks for an older signed key, so it asks by itself.
  const autoTrial = options.autoTrial !== false;
  let trialRequest = null;
  let trialFailedAt = -Infinity;
  let state = null;
  let markerData = null;

  function freshState() {
    return {
      schema: STATE_SCHEMA,
      version: 1,
      installation_id: crypto.randomUUID(),
      device_token: null,
      lease: null,
      server_time_anchor: null,
      last_seen_local_time: null,
      last_sync_at: null,
      last_sync_event: null,
      last_app_version: null,
      clock_suspected: false,
      access_revoked: null,
      client: null,
      license_summary: null,
      local_config: {},
      last_error: null,
    };
  }

  function stateAnchorIso(source) {
    const payload = source?.lease?.payload || {};
    return maxIso(source?.server_time_anchor, payload.server_time, payload.issued_at);
  }

  function readStateFile() {
    let text;
    try {
      text = fs.readFileSync(stateFile, "utf8");
    } catch (error) {
      if (error && error.code === "ENOENT") return { missing: true };
      return { error: "License state file could not be read." };
    }
    let raw;
    try {
      raw = JSON.parse(text);
    } catch {
      return { error: "License state file was modified or corrupted." };
    }
    if (raw && typeof raw === "object" && raw.schema === SEALED_STATE_SCHEMA) {
      if (!sealer) return { error: "License state is sealed but no sealer is configured." };
      try {
        const inner = JSON.parse(sealer.unseal(raw.data));
        if (inner && typeof inner === "object" && inner.schema === STATE_SCHEMA) return { state: inner };
      } catch {}
      return { error: "License state could not be verified." };
    }
    if (raw && typeof raw === "object" && raw.schema === STATE_SCHEMA) {
      if (sealer) return { error: "Unsealed license state is not accepted in hardened mode." };
      return { state: raw };
    }
    return { error: "License state file was modified or corrupted." };
  }

  function writeFileAtomic(file, text, dir) {
    try {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
      fs.writeFileSync(temp, text, { mode: 0o600, flag: "wx" });
      fs.renameSync(temp, file);
      try {
        fs.chmodSync(file, 0o600);
      } catch {}
      return true;
    } catch {
      return false;
    }
  }

  function readMarkerFile() {
    if (!sealer || !markerFile) return { missing: true };
    let text;
    try {
      text = fs.readFileSync(markerFile, "utf8");
    } catch (error) {
      if (error && error.code === "ENOENT") return { missing: true };
      return { error: "License guard marker could not be read." };
    }
    try {
      const raw = JSON.parse(text);
      if (!raw || raw.schema !== SEALED_MARKER_SCHEMA) return { error: "License guard marker is invalid." };
      const inner = JSON.parse(sealer.unseal(raw.data));
      if (
        !inner ||
        inner.schema !== MARKER_SCHEMA ||
        inner.product !== product ||
        typeof inner.installation_id !== "string" ||
        !inner.installation_id
      ) {
        return { error: "License guard marker is invalid." };
      }
      return { data: inner };
    } catch {
      return { error: "License guard marker is invalid." };
    }
  }

  function saveMarker() {
    if (!sealer || !markerFile || !state || state.integrity_lock) return;
    // A guard marker exists only once this installation has an activation or trial.
    if (!state.device_token && !state.lease) return;
    const anchor = stateAnchorIso(state);
    const next = {
      schema: MARKER_SCHEMA,
      version: 1,
      product,
      installation_id: state.installation_id,
      anchor: maxIso(markerData?.anchor, anchor),
    };
    if (
      markerData &&
      markerData.product === next.product &&
      markerData.installation_id === next.installation_id &&
      markerData.anchor === next.anchor
    ) {
      return;
    }
    const wrapped = JSON.stringify({
      schema: SEALED_MARKER_SCHEMA,
      version: 1,
      data: sealer.seal(JSON.stringify(next)),
    });
    if (writeFileAtomic(markerFile, wrapped, markerDir)) markerData = next;
  }

  function saveState() {
    try {
      fs.mkdirSync(stateDir, { recursive: true });
      const payload = sealer
        ? JSON.stringify({ schema: SEALED_STATE_SCHEMA, version: 1, data: sealer.seal(JSON.stringify(state)) })
        : JSON.stringify(state, null, 2);
      const temp = `${stateFile}.${process.pid}.${crypto.randomUUID()}.tmp`;
      fs.writeFileSync(temp, payload, { mode: 0o600, flag: "wx" });
      fs.renameSync(temp, stateFile);
      try {
        fs.chmodSync(stateFile, 0o600);
      } catch {}
      saveMarker();
    } catch {}
  }

  function load() {
    if (state) return state;
    const loaded = readStateFile();
    const marker = readMarkerFile();
    let integrity = null;
    if (loaded.state) {
      state = loaded.state;
      markerData = marker.data || null;
      if (!state.installation_id) state.installation_id = crypto.randomUUID();
      if (!state.local_config || typeof state.local_config !== "object") state.local_config = {};
      if (state.integrity_lock) {
        integrity = state.integrity_lock;
      } else if (sealer) {
        if (marker.missing) {
          if (state.device_token || state.lease) {
            integrity = {
              state: "invalid",
              label: "License guard missing",
              reason: "The license guard record is missing. Re-activate this installation with a new activation code.",
            };
          }
        } else if (marker.error) {
          integrity = {
            state: "invalid",
            label: "License guard invalid",
            reason: "The license guard record could not be verified. Re-activate this installation with a new activation code.",
          };
        } else if (
          marker.data.installation_id !== state.installation_id ||
          (marker.data.product && marker.data.product !== product)
        ) {
          integrity = {
            state: "invalid",
            label: "License state mismatch",
            reason: "The license state does not match this installation. Re-activate this installation with a new activation code.",
          };
        } else {
          const markerAnchor = Date.parse(marker.data.anchor || "");
          const stateAnchor = Date.parse(stateAnchorIso(state) || "");
          if (Number.isFinite(markerAnchor) && (!Number.isFinite(stateAnchor) || markerAnchor > stateAnchor + CLOCK_TOLERANCE_MS)) {
            integrity = {
              state: "invalid",
              label: "License state rollback detected",
              reason: "The stored license state is older than the verified license guard record. Sync online or re-activate this installation.",
            };
          } else if (!state.device_token && !state.lease) {
            integrity = {
              state: "invalid",
              label: "License state missing",
              reason: "The license activation state is missing. Re-activate this installation with a new activation code.",
            };
          }
        }
      }
    } else if (loaded.missing) {
      state = freshState();
      if (sealer && !marker.missing) {
        if (marker.data?.installation_id) state.installation_id = marker.data.installation_id;
        integrity = {
          state: "invalid",
          label: marker.error ? "License guard invalid" : "License state missing",
          reason: marker.error
            ? "The license guard record could not be verified. Re-activate this installation with a new activation code."
            : "The license activation state was removed or is missing. Re-activate this installation with a new activation code.",
        };
      }
    } else {
      state = freshState();
      if (marker.data?.installation_id) state.installation_id = marker.data.installation_id;
      if (sealer) {
        integrity = {
          state: "invalid",
          label: "License state invalid",
          reason: "The stored license state was modified or corrupted. Re-activate this installation with a new activation code.",
        };
      }
    }
    if (integrity) state.integrity_lock = integrity;
    saveState();
    return state;
  }

  function verifyEnvelope(envelope) {
    try {
      if (!envelope || envelope.schema !== "aartha-cloud-lease" || !envelope.payload || !envelope.signature) return false;
      if (envelope.key_id !== keyId) return false;
      const bytes = Buffer.from(JSON.stringify(envelope.payload), "utf8");
      return crypto.verify(
        "sha256",
        bytes,
        { key: keyObject, dsaEncoding: "ieee-p1363" },
        b64urlToBuffer(envelope.signature),
      );
    } catch {
      return false;
    }
  }

  function baseStatus() {
    const s = load();
    return {
      enrolled: false,
      locked: true,
      state: s.trial_ended ? "trial-expired" : "unlicensed",
      label: s.trial_ended ? "Trial ended" : "Not activated",
      reason: s.trial_ended
        ? "The free trial on this computer has ended. Enter the activation code issued by AARTHA to continue."
        : "Connect to the internet to start the free trial, or enter the activation code issued by AARTHA.",
      installation_id: s.installation_id,
      product,
      app_version: appVersion,
      last_error: s.last_error || null,
    };
  }

  function lockedStatus(stateName, label, reason, extra = {}) {
    const s = load();
    const payload = s.lease?.payload || {};
    return {
      ...baseStatus(),
      enrolled: true,
      locked: true,
      state: stateName,
      label,
      reason,
      plan_type: payload.plan_type || null,
      demo_days: payload.demo_days ?? null,
      expires_at: payload.expires_at || null,
      days_remaining: 0,
      client_name: s.client?.name || payload.client_name || "",
      license_id: payload.license_id || s.license_summary?.id || null,
      valid_until: payload.valid_until || null,
      last_sync_at: s.last_sync_at || null,
      ...extra,
    };
  }

  function getStatus() {
    const s = load();
    if (s.integrity_lock) {
      return lockedStatus(
        s.integrity_lock.state || "invalid",
        s.integrity_lock.label || "License invalid",
        s.integrity_lock.reason || "The stored license state could not be verified. Re-activate this installation.",
      );
    }
    const now = Number(nowFn());
    const anchorMs = s.server_time_anchor ? Date.parse(s.server_time_anchor) : NaN;
    const lastSeen = Number(s.last_seen_local_time) || 0;
    let changed = false;

    if (Number.isFinite(anchorMs) && now < anchorMs - CLOCK_TOLERANCE_MS) {
      if (!s.clock_suspected) {
        s.clock_suspected = true;
        changed = true;
      }
    }
    if (lastSeen && now < lastSeen - CLOCK_TOLERANCE_MS) {
      if (!s.clock_suspected) {
        s.clock_suspected = true;
        changed = true;
      }
    }
    if (!lastSeen || now > lastSeen) {
      if (!lastSeen || now - lastSeen > 5000) {
        s.last_seen_local_time = now;
        changed = true;
      }
    }
    if (changed) saveState();

    if (!s.lease && !s.device_token) return baseStatus();
    if (s.access_revoked) {
      return lockedStatus(
        "revoked",
        "Installation not authorized",
        String(s.access_revoked || "This installation is no longer authorized by the license server."),
      );
    }
    const trial = s.lease?.payload?.plan_type === "trial";
    if (!s.lease || (!s.device_token && !trial)) {
      return lockedStatus("invalid", "License invalid", "Stored license information is incomplete. Sync or re-activate the installation.");
    }
    const envelope = s.lease;
    const payload = envelope.payload || {};
    if (
      !verifyEnvelope(envelope) ||
      payload.product !== product ||
      payload.installation_id !== s.installation_id
    ) {
      return lockedStatus("invalid", "License invalid", "The stored license signature could not be verified for this installation.");
    }
    if (payload.status === "revoked") {
      return lockedStatus("revoked", "License revoked", "This license has been revoked. Contact AARTHA to restore access.");
    }
    if (payload.status === "suspended") {
      return lockedStatus("suspended", "License suspended", "This license is suspended. Contact AARTHA to restore access.");
    }
    if (payload.status === "expired") {
      return lockedStatus("expired", "License expired", "This license has expired. Your data remains available for viewing, backup and export.");
    }
    if (payload.status === "clock_tampered" || s.clock_suspected) {
      return lockedStatus(
        "clock_tampered",
        "Device clock change detected",
        "The device clock moved backwards. Correct the system clock, sync, and ask AARTHA to clear the clock flag if the lock remains.",
      );
    }
    if (payload.status !== "active") {
      return lockedStatus("invalid", "License invalid", "This license is not active. Contact AARTHA for assistance.");
    }
    const expiresMs = payload.expires_at ? Date.parse(payload.expires_at) : NaN;
    if (Number.isFinite(expiresMs) && now > expiresMs) {
      if (trial) {
        return lockedStatus("trial-expired", "Trial ended", "Your free trial has ended. Enter the activation code issued by AARTHA to continue.", { enrolled: false });
      }
      return lockedStatus("expired", "License expired", "This license has expired. Your data remains available for viewing, backup and export.");
    }
    const validUntilMs = payload.valid_until ? Date.parse(payload.valid_until) : NaN;
    if (Number.isFinite(validUntilMs) && now > validUntilMs) {
      return lockedStatus(
        "offline-expired",
        "Online verification required",
        "The offline grace period ended. Connect to the internet and sync the license to continue making changes.",
      );
    }
    const daysRemaining = Number.isFinite(expiresMs)
      ? Math.max(0, Math.ceil((expiresMs - now) / 86400000))
      : null;
    const plan = String(payload.plan_type || "");
    let label = "License active";
    if (trial) {
      label = `Free trial · ${daysRemaining} day${daysRemaining === 1 ? "" : "s"} remaining`;
    } else if (plan === "demo") {
      label = daysRemaining === null
        ? "Demo license"
        : `Demo license · ${daysRemaining} day${daysRemaining === 1 ? "" : "s"} remaining`;
    } else if (plan === "internal_testing") {
      label = "Internal testing license";
    } else if (plan === "enterprise") {
      label = "Enterprise license";
    }
    return {
      enrolled: !trial,
      locked: false,
      state: trial ? "trial" : "active",
      label,
      reason: "",
      installation_id: s.installation_id,
      product,
      app_version: appVersion,
      plan_type: payload.plan_type || null,
      demo_days: payload.demo_days ?? null,
      starts_at: payload.starts_at || null,
      expires_at: payload.expires_at || null,
      days_remaining: daysRemaining,
      offline_grace_hours: payload.offline_grace_hours ?? null,
      valid_until: payload.valid_until || null,
      client_id: payload.client_id || null,
      client_name: s.client?.name || payload.client_name || "",
      license_id: payload.license_id || null,
      revision: payload.revision ?? null,
      last_sync_at: s.last_sync_at || null,
      server_time: s.server_time_anchor || null,
      last_error: s.last_error || null,
    };
  }

  function setLocalConfig(config) {
    const s = load();
    const clean = cleanConfig(config);
    s.local_config = { ...(s.local_config || {}), ...clean };
    saveState();
    return s.local_config;
  }

  function buildBody(event, extra = {}) {
    const s = load();
    const now = Number(nowFn());
    const config = { ...(s.local_config || {}), ...cleanConfig(extra.local_config) };
    if (Object.keys(config).length) s.local_config = config;
    const body = {
      product,
      installation_id: s.installation_id,
      event,
      sent_at: new Date(now).toISOString(),
      app_version: appVersion,
      platform,
      os,
      arch,
      edition,
      metadata,
      local_config: config,
      ...(deviceHash ? { device_hash: deviceHash } : {}),
    };
    if (extra.from_version) body.from_version = String(extra.from_version).slice(0, 40);
    if (extra.to_version) body.to_version = String(extra.to_version).slice(0, 40);
    return body;
  }

  async function readJson(response) {
    try {
      return await response.json();
    } catch {
      return {};
    }
  }

  async function enroll(code, extra = {}) {
    const s = load();
    const cleanedCode = String(code || "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
    if (cleanedCode.length < 8) {
      return { ok: false, error: "Enter a valid activation code.", status: getStatus() };
    }
    const now = Number(nowFn());
    const config = { ...(s.local_config || {}), ...cleanConfig(extra.local_config) };
    s.local_config = config;
    let response;
    try {
      response = await fetchImpl(`${apiBase}/enroll`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: String(code).trim(),
          product,
          installation_id: s.installation_id,
          app_version: appVersion,
          platform,
          os,
          arch,
          edition,
          metadata,
          local_config: config,
          ...(deviceHash ? { device_hash: deviceHash } : {}),
        }),
        signal: typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(15000) : undefined,
      });
    } catch (error) {
      s.last_error = `Could not reach the AARTHA license service: ${error.message || error}`;
      saveState();
      return { ok: false, error: s.last_error, status: getStatus() };
    }
    const body = await readJson(response);
    if (!response.ok || body.error || !body.lease || !body.device_token) {
      s.last_error = body.error || `Activation failed (${response.status}).`;
      saveState();
      return { ok: false, error: s.last_error, status: getStatus() };
    }
    s.device_token = String(body.device_token);
    s.lease = body.lease;
    s.client = body.client || null;
    s.license_summary = body.license || null;
    s.server_time_anchor = maxIso(s.server_time_anchor, body.server_time, body.lease?.payload?.server_time);
    s.last_seen_local_time = Math.max(Number(s.last_seen_local_time) || 0, now);
    s.last_sync_at = body.server_time || new Date(now).toISOString();
    s.last_sync_event = "enroll";
    s.last_app_version = appVersion;
    s.access_revoked = null;
    s.trial_ended = false;
    s.clock_suspected = false;
    delete s.integrity_lock;
    s.last_error = null;
    saveState();
    return { ok: true, status: getStatus() };
  }

  // Starts the free trial of this computer, or picks up the one already running.
  function startTrial() {
    trialRequest ||= requestTrial().finally(() => {
      trialRequest = null;
    });
    return trialRequest;
  }

  async function requestTrial() {
    const s = load();
    const done = (ok, error) => {
      s.last_error = error || null;
      saveState();
      return { ok, ...(error ? { error } : {}), status: getStatus() };
    };
    if (s.integrity_lock || s.device_token || s.lease) return { ok: false, skipped: true, status: getStatus() };
    if (!deviceHash) return done(false, "A free trial is not available on this computer. Enter an activation code.");
    let response;
    try {
      response = await fetchImpl(`${apiBase}/trial`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ product, installation_id: s.installation_id, device_hash: deviceHash, app_version: appVersion, platform, os, arch, edition }),
        signal: typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(15000) : undefined,
      });
    } catch {
      trialFailedAt = Number(nowFn());
      return done(false, "Connect to the internet once to start the free trial, or enter an activation code.");
    }
    const body = await readJson(response);
    // An activation code may have been entered while the server was answering.
    if (s.device_token) return { ok: true, status: getStatus() };
    if (!response.ok || !body.lease) {
      trialFailedAt = Number(nowFn());
      if (body.trial_ended) s.trial_ended = true;
      return done(false, body.error || `The free trial could not be started (${response.status}).`);
    }
    s.lease = body.lease;
    s.server_time_anchor = maxIso(s.server_time_anchor, body.server_time);
    s.last_seen_local_time = Math.max(Number(s.last_seen_local_time) || 0, Number(nowFn()));
    s.trial_ended = false;
    return done(true);
  }

  // Status before a change is saved. Gives a new computer the chance to start
  // its trial first, without asking again on every click while offline.
  async function ready() {
    const status = getStatus();
    if (!autoTrial || status.state !== "unlicensed" || Number(nowFn()) - trialFailedAt < TRIAL_RETRY_MS) return status;
    await startTrial();
    return getStatus();
  }

  async function sync(event = "sync", extra = {}) {
    const s = load();
    if (s.integrity_lock) {
      return { ok: false, error: s.integrity_lock.reason || "License state must be re-activated.", status: getStatus() };
    }
    if (!s.device_token && autoTrial && !s.lease) return startTrial();
    if (!s.device_token) {
      return {
        ok: false,
        skipped: true,
        error: "Activate this installation with a central license code first.",
        status: getStatus(),
      };
    }
    let effectiveEvent = ["startup", "sync", "update", "local_config", "periodic", "manual"].includes(event)
      ? event
      : "sync";
    if (effectiveEvent === "startup" && s.last_app_version && s.last_app_version !== appVersion) {
      extra = { ...extra, from_version: s.last_app_version, to_version: appVersion };
      effectiveEvent = "update";
    }
    const body = buildBody(effectiveEvent, extra);
    let response;
    try {
      response = await fetchImpl(`${apiBase}/sync`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${s.device_token}`,
        },
        body: JSON.stringify(body),
        signal: typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(15000) : undefined,
      });
    } catch (error) {
      s.last_error = `License sync failed: ${error.message || error}`;
      saveState();
      return { ok: false, offline: true, error: s.last_error, status: getStatus() };
    }
    const data = await readJson(response);
    if (!response.ok || data.error) {
      const message = data.error || `License sync failed (${response.status}).`;
      s.last_error = message;
      if ([401, 403, 404].includes(response.status)) s.access_revoked = message;
      saveState();
      return { ok: false, error: message, status: getStatus() };
    }
    if (data.lease) s.lease = data.lease;
    s.server_time_anchor = maxIso(s.server_time_anchor, data.server_time, data.lease?.payload?.server_time, data.lease?.payload?.issued_at);
    s.last_seen_local_time = Math.max(Number(s.last_seen_local_time) || 0, Number(nowFn()));
    s.last_sync_at = data.server_time || new Date(Number(nowFn())).toISOString();
    s.last_sync_event = effectiveEvent;
    s.last_app_version = appVersion;
    s.access_revoked = null;
    s.last_error = null;
    saveState();
    return { ok: true, status: getStatus() };
  }

  async function syncOnStartup() {
    const s = load();
    if (!s.device_token && !autoTrial) return { ok: false, skipped: true, status: getStatus() };
    return sync("startup", {});
  }

  async function syncIfDue(intervalMs = SYNC_INTERVAL_MS) {
    const s = load();
    if (!s.device_token) {
      if (!autoTrial || s.lease || s.trial_ended) return { ok: false, skipped: true, status: getStatus() };
      return startTrial();
    }
    const last = s.last_sync_at ? Date.parse(s.last_sync_at) : NaN;
    if (Number.isFinite(last) && Number(nowFn()) - last < intervalMs) {
      return { ok: false, skipped: true, status: getStatus() };
    }
    return sync("periodic", {});
  }

  function getInfo() {
    const s = load();
    return {
      product,
      app_version: appVersion,
      installation_id: s.installation_id,
      key_id: keyId,
      api_base: apiBase,
      enrolled: Boolean(s.device_token),
    };
  }

  return {
    getInfo,
    getStatus,
    setLocalConfig,
    enroll,
    startTrial,
    ready,
    sync,
    syncOnStartup,
    syncIfDue,
  };
}

module.exports = {
  createCloudLicenseManager,
  createLicenseStateSealer,
  readDeviceId,
  DEFAULT_API_BASE,
  DEFAULT_KEY_ID,
  DEFAULT_PUBLIC_KEY_SPKI,
  SYNC_INTERVAL_MS,
  SAFE_CONFIG_KEYS,
};
