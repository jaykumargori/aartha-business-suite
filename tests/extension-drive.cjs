// Execute the packaged worker source with a simulated Chrome identity API.
const fs = require("node:fs"),
  vm = require("node:vm"),
  assert = require("node:assert/strict");
const manifest = require("../platforms/chrome-extension/manifest.json");
const id = require("node:crypto")
  .createHash("sha256")
  .update(Buffer.from(manifest.key, "base64"))
  .digest("hex")
  .slice(0, 32)
  .replace(/./g, (d) => String.fromCharCode(97 + parseInt(d, 16)));
assert.equal(id, "oenebmgielpffiegfkdkjialghidgdmg");
assert.deepEqual(manifest.oauth2.scopes, [
  "https://www.googleapis.com/auth/drive.file",
]);
assert.match(
  manifest.oauth2.client_id,
  /^427458123239-[a-z0-9]+\.apps\.googleusercontent\.com$/,
);
const sender = { id, url: "chrome-extension://" + id + "/index.html" };
let listener,
  cleared = false,
  tokenCalls = [];
const context = vm.createContext({
  crypto,
  TextEncoder,
  AbortSignal,
  URLSearchParams,
  importScripts: (file) =>
    vm.runInContext(fs.readFileSync("src/" + file, "utf8"), context),
  chrome: {
    action: { onClicked: { addListener() {} } },
    runtime: {
      id,
      getManifest: () => manifest,
      getURL: (s) => "chrome-extension://" + id + "/" + s,
      onMessage: { addListener: (fn) => (listener = fn) },
    },
    identity: {
      getAuthToken: async ({ interactive }) => {
        tokenCalls.push(interactive);
        return { token: "test" };
      },
      clearAllCachedAuthTokens: async () => {
        cleared = true;
      },
    },
  },
  fetch: async (url, options) => {
    assert.equal(options.headers.Authorization, "Bearer test");
    return Response.json(
      url.includes("/about?")
        ? {
            user: {
              permissionId: "pilot",
              emailAddress: "example@example.com",
            },
          }
        : { files: [] },
    );
  },
});
vm.runInContext(
  fs.readFileSync("platforms/chrome-extension/service-worker.js", "utf8"),
  context,
);
async function test() {
  const message = (drive) =>
    new Promise((resolve) =>
      assert.equal(listener({ drive }, sender, resolve), true),
    );
  assert.equal(
    listener(
      { drive: { op: "connect" } },
      { ...sender, url: "https://example.org" },
      assert.fail,
    ),
    undefined,
  );
  assert.equal(tokenCalls.length, 0);
  const { value } = await message({ op: "connect" });
  assert.equal(value.account, "pilot");
  assert.equal(
    (await message({ op: "list", account: value.account })).value.length,
    0,
  );
  assert.deepEqual(tokenCalls, [true, false]);
  await message({ op: "disconnect" });
  assert(cleared);
  console.log(
    "PASS extension identity configuration, sender validation and simulated Chrome sign-in",
  );
}
test();
