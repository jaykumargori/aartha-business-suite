require("./browser-ui.cjs")("cloud-move", async function () {
  try {
    const check = (ok, message) => {
      if (!ok) throw Error(message);
    };
    const until = async (done, message) => {
      for (let i = 0; i < 200 && !done(); i++) await new Promise((resolve) => setTimeout(resolve, 20));
      check(done(), message);
    };
    const sent = [];
    let failure = "This cloud access code has expired.";
    window.api = async (path, method, body) => {
      if (path === "/api/cloud/move-plan")
        return {
          companies: [{ name: "Alpha <Traders>", records: 120 }, { name: "Beta", records: 4 }],
          owner: { username: "owner", display_name: "Asha", email: "shop@example.com" },
          members: [
            { username: "ravi", display_name: "Ravi", roles: ["Manager"], active: true, email: "" },
            { username: "left", display_name: "Left", roles: ["Staff"], active: false, email: "" },
          ],
        };
      sent.push([path, body]);
      window.dispatchEvent(new CustomEvent("aartha-cloud-move", { detail: "Uploading Alpha (1 of 2)" }));
      check($("#cloudMoveStatus").textContent.startsWith("Uploading"), "progress shown");
      if (failure) throw Error(failure);
      return { ok: true, companies: 2, members: 3 };
    };
    S.boot = { company: { name: "Alpha" }, user: { role: "Owner" }, data: {} };
    $("#authScreen").classList.add("hidden");
    $("#appShell").classList.remove("hidden");
    await openCloudMove();
    const form = $("#cloudMoveForm");
    check(form.textContent.includes("Alpha <Traders>") && form.textContent.includes("Inactive"), "companies and people listed");
    check(form.elements.email.value === "shop@example.com", "owner email suggested");
    check(!form.checkValidity(), "code and password required");
    check($(".modal").scrollWidth <= $(".modal").clientWidth + 1, "overflow");
    form.elements.code.value = "CLD-AAAA-BBBB-CCCC";
    form.elements.password.value = "Owner-Pass-12345";
    form.elements["member-0"].value = "ravi@example.com";
    form.requestSubmit();
    await until(() => $("#cloudMoveStatus").textContent === failure, "failure explained");
    check(!$("#modalBackdrop [type=submit]").disabled, "can retry");
    failure = "";
    let opened = "";
    window.AARTHA_DB = { ...window.AARTHA_DB, enterMovedCloud: async () => (opened = $("#cloudMoveStatus").textContent) };
    window.loadApp = async () => {};
    window.setPage = () => {};
    form.requestSubmit();
    await until(() => opened.includes("2 companies and 3 logins") && !$("#cloudMoveForm"), "result shown, then Cloud opens");
    check(sent[1][1].emails.ravi === "ravi@example.com" && sent[1][1].emails.left === "", "emails sent by username");
    document.body.textContent = "PASS cloud-move " + innerWidth;
  } catch (error) {
    document.body.textContent = "FAIL " + error.stack;
  }
});
