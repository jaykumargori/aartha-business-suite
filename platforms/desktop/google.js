const { randomBytes, createHash } = require("node:crypto");
const http = require("node:http"),
  fs = require("node:fs/promises"),
  path = require("node:path");
const createDrive = require("../../src/drive.js");
const scope = "https://www.googleapis.com/auth/drive.file";
const random = () => randomBytes(32).toString("base64url");
async function exchange(credentials, params) {
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(30000),
    body: new URLSearchParams({ ...credentials, ...params }),
  });
  if (!response.ok)
    throw Error("Google sign-in expired or refused. Reconnect Drive.");
  const result = await response.json();
  if (!result.access_token || !result.scope?.split(" ").includes(scope))
    throw Error("Drive file access required.");
  return result;
}
async function authorize(credentials, open) {
  const state = random(),
    verifier = random();
  let timer;
  const server = http.createServer();
  try {
    await new Promise((resolve, reject) =>
      server.once("error", reject).listen(0, "127.0.0.1", resolve),
    );
    const redirect_uri = "http://127.0.0.1:" + server.address().port + "/";
    const code = await new Promise((resolve, reject) => {
      timer = setTimeout(
        () => reject(Error("Google sign-in timed out.")),
        180000,
      );
      server.on("request", (req, res) => {
        const u = new URL(req.url, redirect_uri);
        if (
          req.method !== "GET" ||
          u.origin + "/" !== redirect_uri ||
          req.headers.host !== u.host ||
          u.pathname !== "/" ||
          u.searchParams.get("state") !== state
        ) {
          res.writeHead(400);
          res.end();
          return;
        }
        res.writeHead(200, {
          "Content-Type": "text/plain",
          "Cache-Control": "no-store",
          "Referrer-Policy": "no-referrer",
        });
        res.end(
          "Return to AARTHA to check Google Drive sign-in. You can close this tab.",
        );
        const code = u.searchParams.get("code");
        if (code) resolve(code);
        else reject(Error("Sign-in cancelled."));
      });
      const query = new URLSearchParams({
        client_id: credentials.client_id,
        redirect_uri,
        response_type: "code",
        scope,
        state,
        access_type: "offline",
        prompt: "select_account consent",
        code_challenge_method: "S256",
        code_challenge: createHash("sha256")
          .update(verifier)
          .digest("base64url"),
      });
      open("https://accounts.google.com/o/oauth2/v2/auth?" + query).catch(
        reject,
      );
    });
    return exchange(credentials, {
      grant_type: "authorization_code",
      code,
      redirect_uri,
      code_verifier: verifier,
    });
  } finally {
    clearTimeout(timer);
    server.close();
    server.closeAllConnections();
  }
}
function desktopDrive({ app, safeStorage, shell, dialog }) {
  const file = path.join(app.getPath("userData"), "aartha-google.bin");
  let cached,
    expiry = 0,
    generation = 0;
  return createDrive({
    async clear() {
      generation++;
      cached = null;
      await fs.rm(file, { force: true });
    },
    async token(interactive, expired) {
      if (!safeStorage.isEncryptionAvailable())
        throw Error("System credential encryption unavailable.");
      if (!interactive && !expired && cached && expiry > Date.now())
        return cached;
      const start = generation;
      let config;
      try {
        config = JSON.parse(safeStorage.decryptString(await fs.readFile(file)));
      } catch {}
      let result;
      if (interactive) {
        if (!config) {
          const { filePaths } = await dialog.showOpenDialog({
            title: "Select AARTHA Google Desktop OAuth client JSON",
            properties: ["openFile"],
            filters: [{ name: "Desktop OAuth", extensions: ["json"] }],
          });
          if (!filePaths.length)
            throw Error("No Google Desktop client selected.");
          let installed;
          try {
            installed = JSON.parse(
              await fs.readFile(filePaths[0], "utf8"),
            ).installed;
          } catch {}
          if (
            !/^[\w-]+\.apps\.googleusercontent\.com$/.test(
              installed?.client_id,
            ) ||
            !installed.client_secret
          )
            throw Error("Invalid Google Desktop client JSON.");
          config = {
            credentials: {
              client_id: installed.client_id,
              client_secret: installed.client_secret,
            },
          };
        }
        result = await authorize(config.credentials, (url) =>
          shell.openExternal(url),
        );
        if (!result.refresh_token || start !== generation)
          throw Error("Reconnect Google Drive.");
        config.refresh_token = result.refresh_token;
        await fs.writeFile(
          file,
          safeStorage.encryptString(JSON.stringify(config)),
          { mode: 0o600 },
        );
      } else {
        if (!config) throw Error("Reconnect Drive in backup settings.");
        result = await exchange(config.credentials, {
          grant_type: "refresh_token",
          refresh_token: config.refresh_token,
        });
      }
      if (start !== generation) throw Error("Drive disconnected.");
      expiry = Date.now() + (result.expires_in - 90) * 1000;
      cached = result.access_token;
      return cached;
    },
  });
}
module.exports = { desktopDrive, authorize };
