// The help panel (#keys-help in index.html): a drawn keyboard with what each key does on it, over the lists
// that name every key, button and gesture in words. The drawing is for the eye; the lists carry the same
// things for a screen reader and for the search box.
import { h } from "../common.js";
import { DRIVE_ACTIONS, keyLabel } from "./key-bindings.js";
import { TOUCH_HELP } from "./touch.js";

// What a one-key shortcut does, in the space of a key cap. (scripts/test_first_drive.mjs holds this to the
// shortcuts in ui/input.js.)
export const KEY_WORDS = Object.freeze({
  1: "Model",
  2: "Rules",
  3: "LLM",
  7: "Cruise −",
  9: "Cruise +",
  q: "Signal ←",
  e: "Signal →",
  r: "Reset",
  t: "Insights",
  y: "Notice",
  u: "Time left",
  i: "Inspector",
  o: "Photo",
  p: "Pause",
  f: "Focus",
  g: "Settings",
  h: "Horn",
  j: "Autopilot",
  k: "Status",
  l: "Drive Lab",
  x: "Explore",
  c: "Camera",
  v: "AI eyes",
  n: "Cruise",
  m: "Sound",
  "?": "Help",
});
const DRIVING = Object.freeze({ throttle: "Go", brake: "Brake", left: "Left", right: "Right", hardBrake: "Stop hard" });
const ROWS = Object.freeze([[..."1234567890"], [..."qwertyuiop"], [..."asdfghjkl"], [..."zxcvbnm", "?"]]);
const ARROWS = Object.freeze(["arrowup", "arrowleft", "arrowdown", "arrowright"]);

// The caps of the drawing, for the driving keys in use: rows of { key, words, driving }.
export function keyboardCaps(bindings) {
  const drives = new Map(DRIVE_ACTIONS.flatMap((action) => bindings[action].map((key) => [key, DRIVING[action]])));
  const cap = (key) => ({ key, words: drives.get(key) ?? KEY_WORDS[key] ?? "", driving: drives.has(key) });
  return { rows: ROWS.map((row) => row.map(cap)), space: cap(" "), arrows: ARROWS.map(cap) };
}

const drawCap = ({ key, words, driving }, extra = "") =>
  h(
    "span",
    { class: `keycap${driving ? " driving" : ""}${words ? "" : " spare"}${extra}`, "data-key": key },
    h("b", {}, keyLabel(key)),
    h("small", {}, words),
  );

export class HelpView {
  constructor(panel, { getBindings, onFirstDrive = null }) {
    Object.assign(this, { panel, getBindings });
    this.keyboard = h("div", { class: "cap-map", "aria-hidden": "true" });
    const groups = h("div", { class: "keys-groups" });
    for (const heading of [...panel.querySelectorAll(".keys-section-heading")]) {
      const list = heading.nextElementSibling;
      groups.append(h("section", { class: "keys-group" }, heading, list));
    }
    const start = panel.querySelector(".keys-start");
    this.again = h(
      "button",
      { type: "button", class: "button keys-again", hidden: !onFirstDrive, onclick: () => onFirstDrive?.() },
      "Show the first-drive hints again",
    );
    start?.after(this.again);
    // (while the touch controls show, they come first)
    const touch = h(
      "section",
      { class: "keys-touch by-touch" },
      h("div", { class: "keys-section-heading" }, h("h3", { class: "label a11y-heading" }, "Touch")),
      h(
        "dl",
        {},
        TOUCH_HELP.flatMap(([name, does]) => [h("dt", {}, name), h("dd", {}, does)]),
      ),
    );
    panel.append(touch, this.keyboard, groups);
    this.refresh();
  }

  // Draws the keyboard for the driving keys in use.
  refresh() {
    const { rows, space, arrows } = keyboardCaps(this.getBindings());
    this.keyboard.replaceChildren(
      h(
        "div",
        { class: "cap-block" },
        rows.map((row) =>
          h(
            "div",
            { class: "cap-row" },
            row.map((cap) => drawCap(cap)),
          ),
        ),
        h("div", { class: "cap-row" }, drawCap(space, " space")),
      ),
      h(
        "div",
        { class: "cap-arrows" },
        arrows.map((cap) => drawCap(cap)),
      ),
    );
  }
}
