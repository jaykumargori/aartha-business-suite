require("./browser-ui.cjs")("license-login", async function () {
  try {
    const check = (ok, message) => {
      if (!ok) throw Error(message);
    };
    const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
    const envelope = { schema: "aartha-signed-license", payload: { license_id: "L1" }, signature: "x" };
    const key = "AARTHA-" + btoa(JSON.stringify(envelope));
    let license = { state: "trial-expired", label: "Trial expired", installation_id: "install-1234" },
      calls = [],
      failure = "";
    window.api = async (url, method, body) => {
      if (url === "/api/status") return { license, data_folder: "Folder", storage_mode: "computer-file-primary" };
      calls.push([url, body]);
      if (failure) throw Error(failure);
      license = { state: "active", label: "Active" };
      return license;
    };
    const status = () => window.api("/api/status");
    const submit = async (value) => {
      $("#authLicenseKey").value = value;
      $("#authLicenseForm").requestSubmit();
      await settle();
    };
    authScreen();
    showLogin(await status());
    check($("#loginForm") && $("#authLicenseForm"), "locked login offers reactivation");
    check($("#authLicense").textContent.includes("install-1234"), "installation id");
    check(!$("#authLicenseSync"), "no renewal check for offline license");
    check(document.documentElement.scrollWidth <= innerWidth, "overflow");
    await submit("AARTHA-broken!");
    check($("#authLicenseError").textContent && !calls.length, "unreadable key is explained");
    failure = "This license has expired.";
    await submit(key);
    check($("#authLicenseError").textContent === failure, "server reason shown");
    check($("#authLicenseKey").value === key, "typed key kept");
    failure = "";
    calls = [];
    await submit(key.slice(0, 20) + "\n " + key.slice(20));
    check(calls[0][0] === "/api/license/activate" && calls[0][1].license.payload.license_id === "L1", "license key route");
    check(!$("#authLicenseForm") && $("#loginForm"), "unlocked login");

    license = { state: "expired", label: "License expired", locked: true, enrolled: true, source: "central", installation_id: "central-1" };
    calls = [];
    showSetup(await status());
    check($("#setupForm") && $("#authLicenseSync"), "setup offers reactivation and renewal check");
    await submit("AAR-1234-5678-9012");
    check(calls[0][0] === "/api/license/central/enroll" && calls[0][1].code === "AAR-1234-5678-9012", "activation code route");
    // A browser without a license: a code is needed, and no trial is offered.
    license = { state: "unlicensed", label: "Not activated", locked: true, enrolled: false, source: "central", reason: "Enter the activation code issued by AARTHA to start making changes.", installation_id: "install-1234" };
    showLogin(await status());
    check($("#authLicense").textContent.includes("Enter the activation code") && $("#authLicenseForm [type=submit]").textContent === "Activate license" && !$("#authLicenseSync"), "new browser needs a code");
    license = { state: "trial", label: "7-day trial" };
    showLogin(await status());
    check(!$("#authLicenseForm"), "hidden while license works");
    document.body.textContent = "PASS license-login " + innerWidth;
  } catch (error) {
    document.body.textContent = "FAIL " + error.stack;
  }
});
