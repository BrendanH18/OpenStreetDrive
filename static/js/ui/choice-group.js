// A list turned into choices that are all in view: the <select> stays in the page as the setting itself
// (its id, value, options and change event are what the app reads), and a row of buttons stands in front
// of it. Whatever changes the list, a script setting its value included, moves the buttons with it.

import { h } from "../common.js";

let count = 0;
const native = globalThis.HTMLSelectElement
  ? Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")
  : null;

// Which button an arrow key moves to (radio groups wrap; Home and End go to the ends), or -1.
export function nextChoice(index, count, key) {
  if (!count) return -1;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  if (key === "ArrowRight" || key === "ArrowDown") return (index + 1) % count;
  if (key === "ArrowLeft" || key === "ArrowUp") return (index - 1 + count) % count;
  return -1;
}

// Every list in `root` marked data-choices, as a short row of buttons.
export function showChoices(root) {
  for (const select of root?.querySelectorAll("select[data-choices]") ?? []) choiceGroup(select);
}

// `kind` is the group's class: "segmented" for a short row, "choices" for pictures or lines of text.
// `describe(option)` gives what a button holds besides its name: { name, help, picture }.
export function choiceGroup(select, { kind = "segmented", describe = () => ({}), name = "" } = {}) {
  if (!select || select.choices) return select?.choices ?? null;
  const row = select.closest(".setting")?.querySelector(".label");
  const label = select.getAttribute("aria-label") || name || row?.textContent.trim();
  const el = h("div", {
    class: kind,
    role: "radiogroup",
    "aria-label": label || null,
    "aria-describedby": select.getAttribute("aria-describedby"),
    "data-choices-for": select.id || null,
  });
  let buttons = [];
  // (a value in between the choices has no button: the time of day's own "custom" entry)
  const options = () => [...select.options].filter((option) => select.id !== "time" || option.value !== "custom");

  const sync = () => {
    const chosen = buttons.findIndex((button) => button.dataset.value === select.value);
    const open = buttons.findIndex((button) => !button.disabled);
    buttons.forEach((button, i) => {
      button.setAttribute("aria-checked", String(i === chosen));
      button.disabled = select.disabled || button.option.disabled;
      button.tabIndex = i === (chosen >= 0 ? chosen : open) ? 0 : -1;
    });
    if (select.disabled) el.setAttribute("aria-disabled", "true");
    else el.removeAttribute("aria-disabled");
    group.onSync?.(chosen >= 0 ? select.value : null);
  };
  const choose = (button) => {
    if (button.disabled || button.dataset.value === select.value) return;
    select.value = button.dataset.value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  };
  const build = () => {
    const focused = buttons.find((button) => button === document.activeElement)?.dataset.value;
    buttons = options().map((option) => {
      const { name: text = option.textContent, help = "", picture = null } = describe(option);
      const id = help ? `choice-help-${++count}` : null;
      const button = h(
        "button",
        {
          type: "button",
          role: "radio",
          "data-value": option.value,
          "aria-label": help ? text : null,
          "aria-describedby": id,
        },
        picture,
        h("span", { class: "choice-name" }, text),
        help ? h("small", { id }, help) : null,
      );
      button.option = option;
      button.addEventListener("click", () => choose(button));
      return button;
    });
    el.replaceChildren(...buttons);
    sync();
    if (focused !== undefined) buttons.find((button) => button.dataset.value === focused)?.focus();
  };
  el.addEventListener("keydown", (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
    const usable = buttons.filter((button) => !button.disabled);
    const next = usable[nextChoice(usable.indexOf(event.target.closest("button")), usable.length, event.key)];
    if (!next) return;
    event.preventDefault();
    event.stopPropagation();
    next.focus();
    choose(next);
  });
  const group = {
    el,
    sync,
    rebuild: build,
    get buttons() {
      return buttons;
    },
    focus: () => buttons.find((button) => button.tabIndex === 0)?.focus(),
    onSync: null,
  };
  select.choices = group;
  select.hidden = true;
  select.after(el);
  if (native)
    Object.defineProperty(select, "value", {
      configurable: true,
      get() {
        return native.get.call(this);
      },
      set(value) {
        native.set.call(this, value);
        sync();
      },
    });
  select.addEventListener("change", sync);
  if (globalThis.MutationObserver)
    new MutationObserver((records) => {
      if (records.some((record) => record.type === "childList")) build();
      else sync();
    }).observe(select, { attributes: true, attributeFilter: ["disabled"], childList: true });
  build();
  return group;
}

// The control a person can see for a setting: its choices where it has them.
export const shownControl = (control) => control?.choices?.el ?? control;
