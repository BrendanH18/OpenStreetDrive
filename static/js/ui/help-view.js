// The help panel (#keys-help in index.html): a drawn keyboard with what each key does on it, over the lists
// that name every key, button and gesture in words. The drawing is for the eye; the lists carry the same
// things for a screen reader and for the search box.
import { h } from "../common.js";
import { usableBindings } from "./guidance.js";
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
export function keyboardCaps(bindings, shortcuts = true) {
  const usable = usableBindings(bindings, shortcuts);
  const drives = new Map(DRIVE_ACTIONS.flatMap((action) => usable[action].map((key) => [key, DRIVING[action]])));
  const labels = shortcuts ? KEY_WORDS : {};
  const cap = (key) => ({ key, words: drives.get(key) ?? labels[key] ?? "", driving: drives.has(key) });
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
  constructor(panel, { getBindings, shortcutsEnabled = () => true, onFirstDrive = null }) {
    Object.assign(this, { panel, getBindings, shortcutsEnabled });
    this.keyboard = h("div", { class: "cap-map", "aria-hidden": "true" });
    const groups = h("div", { class: "keys-groups" });
    for (const heading of [...panel.querySelectorAll(".keys-section-heading")]) {
      const list = heading.nextElementSibling;
      groups.append(h("section", { class: "keys-group" }, heading, list));
    }
    const start = panel.querySelector(".keys-start");
    // Only the global keyboard shortcuts follow the switch. The focused map and view keep their own keys.
    this.shortcuts = [];
    for (const term of groups.querySelectorAll("dt:not([data-local-keys])")) {
      const key = term.querySelector("kbd:not([data-pad-button])")?.textContent.toLowerCase();
      if (Object.hasOwn(KEY_WORDS, key)) this.shortcuts.push([term, [...term.childNodes], "Shortcut off"]);
    }
    for (const key of start?.querySelectorAll(".by-key kbd") ?? []) {
      const tip = key.parentElement;
      const off = key.textContent === "J" ? "Use the keys below, or select Autopilot to let it drive." : "";
      this.shortcuts.push([tip, [...tip.childNodes], off]);
    }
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
    const enabled = this.shortcutsEnabled() !== false;
    for (const [node, keys, off] of this.shortcuts) node.replaceChildren(...(enabled ? keys : [off]));
    const { rows, space, arrows } = keyboardCaps(this.getBindings(), enabled);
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
