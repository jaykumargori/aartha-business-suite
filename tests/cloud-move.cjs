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
          people: 3,
        };
      sent.push([path, body]);
      window.dispatchEvent(new CustomEvent("aartha-cloud-move", { detail: "Uploading Alpha (1 of 2)" }));
      check($("#cloudMoveStatus").textContent.startsWith("Uploading"), "progress shown");
      if (failure) throw Error(failure);
      return { ok: true, companies: 2, members: 2, logins: [{ name: "Asha", login: "owner@next-it", active: true }, { name: "<Left>", login: "left@next-it", active: false }] };
    };
    S.boot = { company: { name: "Alpha" }, user: { role: "Owner" }, data: {} };
    $("#authScreen").classList.add("hidden");
    $("#appShell").classList.remove("hidden");
    await openCloudMove();
    const form = $("#cloudMoveForm");
    check(form.textContent.includes("Alpha <Traders>") && form.textContent.includes("3 logins"), "what moves is explained");
    check(form.querySelectorAll("input").length === 1, "only the code is asked");
    check(!form.checkValidity(), "code required");
    check($(".modal").scrollWidth <= $(".modal").clientWidth + 1, "overflow");
    form.elements.code.value = "CLD-AAAA-BBBB-CCCC";
    form.requestSubmit();
    await until(() => $("#cloudMoveStatus").textContent === failure, "failure explained");
    check(!$("#modalBackdrop [type=submit]").disabled, "can retry");
    failure = "";
    let opened = "";
    window.AARTHA_DB = { ...window.AARTHA_DB, enterMovedCloud: async () => (opened = "yes") };
    window.loadApp = async () => {};
    window.setPage = () => {};
    form.requestSubmit();
    await until(() => opened && $(".modal-body")?.textContent.includes("left@next-it"), "result shown, then Cloud opens");
    check(sent[1][1].code === "CLD-AAAA-BBBB-CCCC" && $(".modal").textContent.includes("<Left> · Inactive"), "code sent, logins listed");
    document.body.textContent = "PASS cloud-move " + innerWidth;
  } catch (error) {
    document.body.textContent = "FAIL " + error.stack;
  }
});
