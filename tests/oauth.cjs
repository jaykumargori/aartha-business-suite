// Local loopback only. Token endpoint is simulated, including verification of the PKCE challenge.
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { authorize } = require("../platforms/desktop/google.js");
const request = global.fetch;
async function test() {
  let challenge, redirect;
  const scope = "https://www.googleapis.com/auth/drive.file";
  global.fetch = async (url, { body }) => {
    assert.equal(url, "https://oauth2.googleapis.com/token");
    assert.equal(body.get("redirect_uri"), redirect);
    assert.equal(body.get("code"), "test-code");
    assert.equal(
      createHash("sha256")
        .update(body.get("code_verifier"))
        .digest("base64url"),
      challenge,
    );
    return Response.json({ scope, access_token: "test-only" });
  };
  try {
    const result = await authorize({ client_id: "test" }, async (url) => {
      const q = new URL(url).searchParams;
      assert.equal(q.get("scope"), scope);
      challenge = q.get("code_challenge");
      redirect = q.get("redirect_uri");
      assert.match(redirect, /^http:\/\/127\.0\.0\.1:\d+\/$/);
      assert.equal(
        (await request(redirect + "?state=wrong&code=wrong")).status,
        400,
      );
      assert.equal(
        (
          await request(
            redirect + "?state=" + q.get("state") + "&code=test-code",
          )
        ).status,
        200,
      );
    });
    assert.equal(result.access_token, "test-only");
    console.log(
      "PASS desktop OAuth loopback, state rejection, scope and PKCE with simulated token endpoint",
    );
  } finally {
    global.fetch = request;
  }
}
test();
