// One native dialog for all entry, editing and review flows. Keep the modal()
// signature so existing workflows own their validation, save and cancel actions.
function modal(title, body, foot = "", small = false) {
  const root = $("#modalRoot");
  let dialog = root.querySelector("dialog");
  // A save can immediately open the next form (for example, payment).
  if (dialog?.hasAttribute("data-closing")) {
    removeDrawer(dialog);
    dialog = null;
  }
  if (!dialog) {
    dialog = document.createElement("dialog");
    dialog.id = "modalBackdrop";
    dialog.setAttribute("aria-labelledby", "drawerTitle");
    dialog.innerHTML = '<div class="modal"></div>';
    root.append(dialog);
    // Keep validation feedback in the same top layer as the active dialog.
    dialog.append($("#toastRoot"));
    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      closeModal();
    });
    let outside = false;
    dialog.addEventListener("pointerdown", (event) => {
      outside = event.target === dialog;
    });
    dialog.addEventListener("click", (event) => {
      if (outside && event.target === dialog) closeModal();
      outside = false;
    });
  }
  const panel = dialog.querySelector(".modal");
  panel.classList.toggle("small", small);
  panel.innerHTML = `
    <header class="modal-head">
      <span class="drawer-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"><path d="M5 3h14v18l-3-2-4 2-4-2-3 2ZM9 8h6M9 12h6"/></svg></span>
      <div><h2 id="drawerTitle">${title}</h2><small></small></div>
      <button type="button" class="modal-close" aria-label="Close panel">×</button>
    </header>
    <div class="modal-body">${body?.lists ? "" : body}</div>
    ${foot ? `<footer class="modal-foot">${foot}</footer>` : ""}`;
  if (body?.lists) Registers.render(panel.querySelector(".modal-body"), body);
  panel.querySelector(".modal-head small").textContent =
    S.boot?.company?.name || "";
  panel.querySelector(".modal-close").addEventListener("click", closeModal);
  panel.querySelectorAll(".field > label").forEach((label, i) => {
    const control = label.nextElementSibling;
    if (!label.htmlFor && control?.matches("input,select,textarea")) {
      control.id ||= "drawerField" + i;
      label.htmlFor = control.id;
    }
  });
  if (!dialog.open) dialog.showModal();
  const scroller = panel.querySelector(".modal-body");
  scroller.scrollTop = 0;
  const first = scroller.querySelector(
    "input:not([type=hidden]):not([readonly]):enabled,select:enabled,textarea:enabled",
  );
  (first?.getClientRects().length && first.offsetTop < scroller.clientHeight
    ? first
    : panel.querySelector(".modal-close")
  ).focus({ preventScroll: true });
}

function removeDrawer(dialog) {
  if (!dialog.isConnected) return;
  document.body.append(dialog.querySelector("#toastRoot"));
  dialog.close();
  dialog.remove();
}

function closeModal() {
  const dialog = $("#modalBackdrop");
  if (!dialog || dialog.hasAttribute("data-closing")) return;
  S.modalKind = null;
  dialog.setAttribute("data-closing", "");
  dialog.querySelector(".modal").inert = true;

  // Reverse from the current position, even when dismissed mid-slide.
  const motion = dialog
    .getAnimations({ subtree: true })
    .filter(
      (animation) =>
        ["drawer-enter", "drawer-dim"].includes(animation.animationName) &&
        animation.currentTime > 0,
    );
  if (!motion.length) return removeDrawer(dialog);
  for (const animation of motion) {
    animation.playbackRate = -1;
    animation.play();
  }
  Promise.allSettled(motion.map((animation) => animation.finished)).then(() =>
    removeDrawer(dialog),
  );
}

// Use the table headers as visible field labels when rows reflow in the drawer.
function appendDrawerLine(tbody, row) {
  const headers = tbody.closest("table").tHead.rows[0].cells;
  Array.from(row.cells).forEach((cell, index) => {
    const caption = headers[index].textContent.trim();
    const control = cell.querySelector("input,select,button");
    if (caption) cell.dataset.caption = caption;
    if (control) control.setAttribute("aria-label", caption || "Remove line");
  });
  tbody.append(row);
}

// Keep the existing dialog open when a choice leads to another drawer.
function drawerChoices(title, prompt, options, dismiss = "Cancel") {
  const icons = {
    invoice: "M5 3h14v18l-3-2-4 2-4-2-3 2ZM9 8h6M9 12h4",
    inward: "M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5",
    chat: "M21 11a9 9 0 0 1-13 8l-5 2 1.5-5A9 9 0 1 1 21 11ZM8 10h8m-8 4h5",
    print: "M6 8V3h12v5M6 17H3V8h18v9h-3M6 14h12v7H6Zm11-3h1",
  };
  const icon = (path) =>
    `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
  const rows = options
    .map(
      (option) => `
    <button class="drawer-choice" type="button">
      <span class="drawer-icon">${icon(icons[option.icon])}</span>
      <span><strong>${esc(option.title)}</strong><small>${esc(option.description)}</small></span>
      ${icon("M9 5l7 7-7 7")}
    </button>`,
    )
    .join("");
  modal(
    title,
    `<h3 id="choicePrompt">${esc(prompt)}</h3>
    <div class="drawer-choices" role="group" aria-labelledby="choicePrompt">${rows}</div>`,
    `<div class="actions"><button type="button" class="btn" onclick="closeModal()">${esc(dismiss)}</button></div>`,
  );
  $$("#modalBackdrop .drawer-choice").forEach((button, i) => {
    button.addEventListener("click", options[i].select);
  });
}
