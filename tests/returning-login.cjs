module.exports = async function returningLogin(phase, password) {
  const db = window.AARTHA_DB,
    el = (q) => document.querySelector(q);
  const expect = (x, m) => {
    if (!x) throw Error(m);
  };
  async function wait(condition) {
    const stop = Date.now() + 8000;
    while (!condition() && Date.now() < stop)
      await new Promise((r) => setTimeout(r, 30));
    expect(
      condition(),
      "Timed out: " + condition + " " + el("#toastRoot")?.textContent,
    );
  }
  const owner = {
    company_name: "Returning test",
    username: "owner",
    password,
    state: "Gujarat",
  };
  await wait(() => el("#loginForm") || el("#setupForm"));
  if (!window.desktop)
    window.showDirectoryPicker = async () => {
      if (phase && phase !== 3) throw Error("Unexpected folder picker");
      return navigator.storage.getDirectory();
    };
  if (!phase) {
    expect(el("#setupForm"), "New profile must show setup");
    el("#existingLogin").click();
    expect(
      el("#loginForm fieldset").disabled,
      "Unconnected login cannot sign in",
    );
    el("#loginFolder").click();
    await wait(() => el("#loginFolderError")?.textContent);
    expect(
      el("#loginFolderError").textContent.includes("No existing account"),
      "Empty folder must be rejected",
    );
    if (!window.desktop) {
      const dir = await navigator.storage.getDirectory();
      for await (const name of dir.keys())
        throw Error("Unexpected file " + name);
    }
    el("#backToSetup").click();
    expect(el("#setupForm"), "Back to setup missing");
    await db.chooseFolder();
    await db.api("/api/setup", "POST", owner);
    await loadApp();
    await logout();
  } else if (phase === 3) {
    expect(
      el("#loginForm fieldset")?.disabled,
      "Missing folder must show reconnect",
    );
    el("#loginFolder").click();
    await wait(
      () => el("#loginForm fieldset") && !el("#loginForm fieldset").disabled,
    );
  } else if (phase === 2) {
    expect(el("#loginForm"), "Returning user should see login");
    if (window.desktop) {
      el("#loginFolder").click();
      await wait(() => el("#loginFolderError")?.textContent);
      expect(
        el("#loginFolderError").textContent.includes("No existing account"),
        "Empty folder accepted",
      );
    }
  }
  expect(
    el("#loginForm") && !el("#loginForm fieldset").disabled,
    "Login expected without reassigning folder",
  );
  expect(!el("#setupForm"), "Unexpected setup");
  expect(!el("#authScreen").classList.contains("hidden"), "Login hidden");
  let denied = false;
  try {
    await db.api("/api/login", "POST", {
      username: "owner",
      password: "invalid",
    });
  } catch {
    denied = true;
  }
  expect(denied, "Incorrect credentials accepted");
  const form = el("#loginForm");
  form.elements.username.value = owner.username;
  form.elements.password.value = password;
  form.requestSubmit();
  await wait(() => !el("#appShell").classList.contains("hidden"));
  expect(
    el("#sideCompany").textContent === owner.company_name,
    "Wrong workspace",
  );
  if (!phase) await logout();
  return { phase, login: true };
};
