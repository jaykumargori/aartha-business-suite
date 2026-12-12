// Loaded only by the MV3 worker and Electron main process.
function createDrive(auth, request = fetch) {
  const tag = "aartha-vault-v1",
    limit = 20 * 1024 * 1024;
  function validate(name, text) {
    if (
      !/^AARTHA_(Backup|Auto)_[\dTZ-]+\.aartha$/.test(name) ||
      typeof text !== "string" ||
      text.length > limit
    )
      throw Error("Invalid backup or over 20 MiB. Keep the local copy.");
    const o = JSON.parse(text);
    if (
      o?.format !== tag ||
      JSON.stringify(o) !== text ||
      Object.keys(o).join() !== "format,salt,iv,data" ||
      ![o.salt, o.iv, o.data].every(
        (v) => typeof v === "string" && /^[A-Za-z0-9+/]+=*$/.test(v),
      ) ||
      o.salt.length !== 24 ||
      o.iv.length !== 16 ||
      o.data.length < 24
    )
      throw Error("Expected encrypted AARTHA backup.");
  }
  async function digest(text) {
    return Array.from(
      new Uint8Array(
        await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)),
      ),
      (x) => x.toString(16).padStart(2, "0"),
    ).join("");
  }
  return async function drive({ op, account, name, text, id }) {
    if (op === "disconnect") return auth.clear();
    if (!["connect", "list", "upload", "download"].includes(op))
      throw Error("Invalid Drive request.");
    if (op === "upload") validate(name, text);
    let token = await auth.token(op === "connect");
    async function api(route, init = {}, raw = false) {
      const url = "https://www.googleapis.com" + route;
      for (let i = 0; i < 2; i++) {
        const res = await request(url, {
          ...init,
          headers: { ...init.headers, Authorization: "Bearer " + token },
          redirect: "error",
          signal: AbortSignal.timeout(28000),
        });
        if (i === 0 && res.status === 401) {
          token = await auth.token(false, token);
          continue;
        }
        if (!res.ok)
          throw Error(
            "Google Drive returned " +
              res.status +
              ". Check connection, storage and permissions.",
          );
        if (raw && Number(res.headers.get("content-length")) > limit)
          throw Error("File too large.");
        return raw ? res.text() : res.json();
      }
    }
    const { user } = await api(
      "/drive/v3/about?fields=user(permissionId,emailAddress)",
    );
    if (!user?.permissionId) throw Error("Cannot identify Drive account.");
    if (op === "connect")
      return { account: user.permissionId, email: user.emailAddress };
    if (account !== user.permissionId)
      throw Error("Drive account changed. Reconnect the original account.");
    const fields =
      "id,name,size,sha256Checksum,createdTime,shared,ownedByMe,appProperties,trashed";
    const privateFile = (f) =>
      f.ownedByMe && !f.shared && !f.trashed && f.appProperties?.aartha === tag;
    if (op === "download") {
      if (!/^[\w-]+$/.test(id)) throw Error("Invalid file.");
      const route = "/drive/v3/files/" + id;
      const f = await api(route + "?fields=" + fields);
      if (!privateFile(f) || !(Number(f.size) <= limit))
        throw Error("Choose a private AARTHA backup under 20 MiB.");
      const data = await api(route + "?alt=media", {}, true);
      validate(f.name, data);
      if ((await digest(data)) !== f.sha256Checksum)
        throw Error("Drive checksum mismatch.");
      return data;
    }
    const hash = op === "upload" ? await digest(text) : null;
    const query =
      "trashed = false and 'me' in owners and appProperties has { key='aartha' and value='" +
      tag +
      "' }" +
      (hash
        ? " and appProperties has { key='digest' and value='" + hash + "' }"
        : "");
    let pageToken = "",
      files = [];
    do {
      const page = await api(
        "/drive/v3/files?" +
          new URLSearchParams({
            q: query,
            fields: "nextPageToken,files(" + fields + ")",
            orderBy: "createdTime desc",
            pageSize: "100",
            ...(pageToken ? { pageToken } : {}),
          }),
      );
      files.push(...page.files.filter(privateFile));
      pageToken = page.nextPageToken;
    } while (pageToken);
    if (!hash)
      return files.map(({ id, name, createdTime }) => ({
        id,
        name,
        createdTime,
      }));
    const existing = files.find((f) => f.sha256Checksum === hash);
    if (existing) return existing.id;
    const boundary = "aartha_" + crypto.randomUUID();
    const metadata = { name, appProperties: { aartha: tag, digest: hash } };
    const body =
      "--" +
      boundary +
      "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n" +
      JSON.stringify(metadata) +
      "\r\n--" +
      boundary +
      "\r\nContent-Type: application/octet-stream\r\n\r\n" +
      text +
      "\r\n--" +
      boundary +
      "--\r\n";
    const f = await api(
      "/upload/drive/v3/files?uploadType=multipart&fields=" + fields,
      {
        method: "POST",
        headers: { "Content-Type": "multipart/related; boundary=" + boundary },
        body,
      },
    );
    if (!privateFile(f) || f.sha256Checksum !== hash)
      throw Error("Drive did not verify the private backup.");
    return f.id;
  };
}
if (typeof module !== "undefined") module.exports = createDrive;
