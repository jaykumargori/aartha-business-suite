// Attendance register: runs the real page on a temporary company, through the
// same event bridge the Chrome and desktop apps use.
require("./browser-ui.cjs")("attendance", async function () {
  const check = (ok, message) => {
    if (!ok) throw Error(message);
  };
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const until = async (ok, message) => {
    for (let i = 0; i < 150 && !ok(); i++) await sleep(20);
    check(ok(), message);
  };
  try {
    const files = new Map();
    window.showDirectoryPicker = async () => ({
      name: "test",
      queryPermission: async () => "granted",
      requestPermission: async () => "granted",
      removeEntry: async (n) => files.delete(n),
      getFileHandle: async (n, { create = false } = {}) => {
        if (!create && !files.has(n)) throw new DOMException("missing", "NotFoundError");
        return {
          getFile: async () => new Blob([files.get(n) || ""]),
          createWritable: async () => ({ write: async (d) => files.set(n, d), close: async () => {} }),
        };
      },
    });
    const db = window.AARTHA_DB,
      post = (path, body) => db.api(path, "POST", body);
    await db.api("/api/status");
    await db.chooseFolder();
    await post("/api/setup", { username: "boss", password: crypto.randomUUID(), company_name: "Test Co", state: "Gujarat" });
    for (const name of ["Asha <Patel>", "Bharat Shah", "Chirag Mehta"])
      await post("/api/employees", { name, role: "Operator", phone: "9000000001", salary: 15000 });
    const [asha, bharat] = db.getState().employees.map((e) => e.id);
    const month = today().slice(0, 7),
      first = month + "-01",
      last = month + "-" + new Date(+month.slice(0, 4), +month.slice(5), 0).getDate();
    await post("/api/attendance", { employee_id: asha, date: first, status: "Present", check_in: "09:00", check_out: "18:00", notes: "On time" });
    await post("/api/attendance", { employee_id: bharat, date: "2023-02-10", status: "Leave" });
    const saved = (id, date) => db.getState().attendance.find((x) => x.employee_id === id && x.attendance_date === date);
    const cell = (id, date) => $('.att-status[data-employee="' + id + '"][data-date="' + date + '"]');
    await loadApp();
    $("#authScreen").classList.add("hidden");
    $("#appShell").classList.remove("hidden");
    setPage("attendance");
    await sleep(50);

    check($$(".att-table tbody tr").length === 3 && $$(".att-date-head").length === Number(last.slice(8)), "one row per employee and one column per day");
    check(cell(asha, first).value === "P", "existing entry shows");
    check($(".att-employee[scope=row]").textContent === "Asha <Patel>", "employee name is escaped");
    check($("#content").textContent.split("Attendance & Team").length === 2, "title shown once");
    check($(".att-table").getBoundingClientRect().top < innerHeight, "grid is visible without scrolling");
    check(document.documentElement.scrollWidth <= innerWidth + 1, "page fits the window");

    const mark = async (id, date, value, status) => {
      const el = cell(id, date);
      el.focus();
      el.value = value;
      el.dispatchEvent(new Event("change", { bubbles: true }));
      await until(() => saved(id, date)?.status === status && cell(id, date) !== el, value + " saves as " + status);
      check(cell(id, date).value === value, value + " still shows after saving");
    };
    for (const [code, status] of [["P", "Present"], ["A", "Absent"], ["H", "Half Day"], ["L", "Leave"], ["HOL", "Holiday"], ["WO", "Weekly Off"], ["", "Unmarked"]])
      await mark(bharat, first, code, status);

    // A status change must not erase times and notes entered in the form.
    await mark(asha, first, "H", "Half Day");
    const kept = saved(asha, first);
    check(kept.check_in === "09:00" && kept.check_out === "18:00" && kept.notes === "On time", "times and note kept");

    const wrap = $(".att-table-wrap");
    wrap.scrollLeft = 9999;
    const left = wrap.scrollLeft;
    await mark(bharat, last, "P", "Present");
    check($(".att-table-wrap").scrollLeft === left, "grid stays where the user was");
    check(document.activeElement === cell(bharat, last), "keyboard focus stays on the cell");

    // A refused save must put the old value back.
    const realApi = window.api;
    window.api = async () => {
      throw Error("Refused");
    };
    const refused = cell(bharat, last);
    refused.value = "A";
    refused.dispatchEvent(new Event("change", { bubbles: true }));
    await until(() => cell(bharat, last) !== refused, "redraw after refusal");
    check(cell(bharat, last).value === "P", "refused change is undone");
    window.api = realApi;

    // Months, including one outside the financial year chosen at the top.
    const picker = () => $('.att-month-picker select');
    $('[aria-label="Previous month"]').click();
    await until(() => picker().value !== month, "previous month opens");
    picker().value = "2023-02";
    picker().dispatchEvent(new Event("change", { bubbles: true }));
    await until(() => cell(bharat, "2023-02-10"), "older month opens");
    check(cell(bharat, "2023-02-10").value === "L" && $$(".att-date-head").length === 28, "older month shows its entry");

    let printed = "", printCalls = 0;
    window.open = () => ({ document: { open() {}, close() {}, write: (html) => (printed += html) }, focus() {}, print: () => printCalls++ });
    Array.from($$("#content button")).find((b) => b.textContent === "Print Month").click();
    await until(() => printCalls === 1, "print dialog opens");
    const sheet = new DOMParser().parseFromString(printed, "text/html");
    check(!sheet.querySelector("script") && printed.includes("February 2023") && printed.includes("Test Co"), "printed month and company");
    check(sheet.querySelectorAll("tbody tr").length === 3 && sheet.querySelectorAll("tbody tr")[1].cells[10].textContent === "L", "printed entry");

    $('[data-tab="1"]').click();
    check($(".registers").textContent.includes("15,000") && $(".registers").textContent.includes("9000000001"), "employee list");
    $('[data-tab="2"]').click();
    check($(".registers").textContent.includes("09:00") && !$(".registers tbody").textContent.includes("Unmarked"), "daily entries");
    openSimple("attendance");
    await until(() => $("[name=check_in]"), "mark attendance form");
    check($("[name=status]").textContent.includes("Weekly Off"), "form offers weekly off");
    closeModal();

    window.AARTHA_ACCESS.canPerform = () => false;
    setPage("attendance");
    $('[data-tab="0"]').click();
    check(Array.from($$(".att-status")).every((el) => el.disabled), "view-only users cannot change cells");
    document.body.textContent = "PASS attendance " + innerWidth;
  } catch (e) {
    document.body.textContent = "FAIL " + e.stack;
  }
}, function () {
  // Each window starts empty. Queued here, before the app opens its database.
  for (const name of ["AARTHA_CHROME_LOCAL","AARTHA_RECOVERY_VAULT"]) indexedDB.deleteDatabase(name);
  localStorage.clear();
  sessionStorage.clear();
}, process.env.PHONE ? [390, 360] : undefined);
