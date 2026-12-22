// One setting in the sheet, as index.html writes them: its name, a line of help, then the control. The
// name alone names the control for a screen reader, and the help describes it.

import { h } from "../common.js";

// `control` needs an id; `output` is a slider's readout, and `extra` goes beside the control (a button).
export function settingRow(control, name, help = "", { output = null, extra = null, check = false } = {}) {
  const id = control.id;
  control.setAttribute("aria-labelledby", `${id}-name`);
  if (help) control.setAttribute("aria-describedby", `${id}-help`);
  if (control.type === "range") control.classList.add("slider");
  const held = output
    ? h("span", { class: "range-row" }, control, output)
    : extra
      ? h("span", { class: "seed-row" }, control, extra)
      : control;
  return h(
    extra ? "div" : "label",
    { class: `setting${check || control.type === "checkbox" ? " check" : ""}` },
    h("span", { class: "label", id: `${id}-name` }, name),
    help ? h("small", { class: "setting-help", id: `${id}-help` }, help) : null,
    held,
  );
}

// A group's title on a page.
export const settingHeading = (text) => h("h4", { class: "settings-section-heading" }, text);

// Where a control's outcome is read out ("Pedals set up for this wheel.").
export const settingStatus = () =>
  h("p", { class: "binding-status setting-status", role: "status", "aria-live": "polite" });

// A row of buttons.
export const settingActions = (...buttons) => h("div", { class: "settings-actions binding-footer" }, buttons);

export const settingButton = (text, onclick, attributes = {}) =>
  h("button", { type: "button", class: "button", onclick, ...attributes }, text);
