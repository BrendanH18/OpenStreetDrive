// A run drawn as one mark per drive (the results page's standing and the arena's runs), and the reader
// that names the drive under the pointer or the arrow keys. The look is in css/pages.css.
import { h } from "../common.js";

const STATES = new Set(["pass", "flag", "fail", "wait", "now"]);

// `marks` holds a { state } per drive, or null where this run has no such drive. The label says in words
// what the marks show: a screen reader reads it in place of them.
export function driveStrip(marks, label) {
  return h(
    "div",
    { class: `drive-strip${marks.length > 90 ? " dense" : ""}`, role: "img", "aria-label": label },
    marks.map((mark) => h("span", { class: `mark-${STATES.has(mark?.state) ? mark.state : "none"}` })),
  );
}

export function stripLegend(entries) {
  return h(
    "ul",
    { class: "strip-legend" },
    entries.map(([state, text]) =>
      h(
        "li",
        {},
        h("span", { class: "drive-strip", "aria-hidden": "true" }, h("span", { class: `mark-${state}` })),
        text,
      ),
    ),
  );
}

// Reads the strips inside `root` (one tab stop). `describe(row, column)` gives the lines to show for one
// mark, the first of them its title, or null; `open(row, column)`, when given, follows a click or Enter.
export function readStrips(root, { describe, open = null }) {
  const tip = h("div", { class: "strip-tip", "aria-live": "polite" });
  root.classList.add("strip-reader");
  root.append(tip);
  let at = null;
  const strips = () => [...root.querySelectorAll(".drive-strip")].filter((strip) => strip.childElementCount > 1);
  const clear = () => {
    root.querySelector(".mark-read")?.classList.remove("mark-read");
    tip.replaceChildren();
    at = null;
  };
  const show = (row, column) => {
    const strip = strips()[row];
    const mark = strip?.children[column];
    const lines = mark ? describe(row, column) : null;
    if (!lines) return clear();
    if (at?.row === row && at.column === column) return;
    root.querySelector(".mark-read")?.classList.remove("mark-read");
    mark.classList.add("mark-read");
    tip.replaceChildren(h("strong", {}, lines[0]), ...lines.slice(1).map((line) => h("div", {}, line)));
    at = { row, column };
    // (above the mark, kept inside the chart's own width; under it when there is no room above)
    const frame = root.getBoundingClientRect();
    const box = mark.getBoundingClientRect();
    const left = box.left + box.width / 2 - frame.left - tip.offsetWidth / 2;
    const above = box.top - frame.top - tip.offsetHeight - 8;
    tip.style.left = `${Math.max(0, Math.min(left, frame.width - tip.offsetWidth))}px`;
    tip.style.top = `${box.top - tip.offsetHeight - 8 < 0 ? box.bottom - frame.top + 8 : above}px`;
  };
  const under = (event) => {
    const strip = event.target.closest?.(".drive-strip");
    const row = strip ? strips().indexOf(strip) : -1;
    if (row < 0) return null;
    const box = strip.getBoundingClientRect();
    const share = (event.clientX - box.left) / box.width;
    return { row, column: Math.max(0, Math.min(strip.children.length - 1, Math.floor(share * strip.children.length))) };
  };
  const point = (event) => {
    const target = under(event);
    if (target) show(target.row, target.column);
    else if (document.activeElement !== root) clear();
  };
  root.addEventListener("pointermove", point);
  root.addEventListener("pointerdown", point);
  root.addEventListener("pointerleave", (event) => {
    // (a finger lifting leaves what it read on screen)
    if (event.pointerType === "mouse") clear();
  });
  root.addEventListener("click", (event) => {
    const target = open && event.pointerType !== "touch" ? under(event) : null;
    if (target) open(target.row, target.column);
  });
  root.addEventListener("blur", clear);
  root.addEventListener("keydown", (event) => {
    if (event.target !== root || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "Escape" && at) {
      clear();
      return;
    }
    if (event.key === "Enter" && at && open) {
      event.preventDefault();
      open(at.row, at.column);
      return;
    }
    const all = strips();
    if (!all.length) return;
    const from = at ?? { row: 0, column: -1 };
    const width = all[from.row]?.children.length ?? 0;
    const next = {
      ArrowRight: [from.row, Math.min(width - 1, from.column + 1)],
      ArrowLeft: [from.row, Math.max(0, from.column - 1)],
      ArrowDown: [Math.min(all.length - 1, at ? from.row + 1 : 0), Math.max(0, from.column)],
      ArrowUp: [Math.max(0, from.row - 1), Math.max(0, from.column)],
      Home: [from.row, 0],
      End: [from.row, width - 1],
    }[event.key];
    if (!next) return;
    event.preventDefault();
    show(...next);
  });
  return { clear };
}
