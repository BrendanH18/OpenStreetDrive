// Finding a setting by name: a box at the top of Settings lists the settings and pages whose name, help or
// choices hold the typed words, and choosing one opens its page and fold and moves focus to it. The same
// word filter narrows the shortcut help. The matching is pure and checked under Node
// (scripts/test_k3_hud-input-a11y_notices.mjs); the index is read from the page, so a new setting is found
// without being listed here.

import { shownControl } from "./choice-group.js";

// Words people type for a setting that its label does not hold.
export const SYNONYMS = Object.freeze({
  mph: "units",
  miles: "units",
  kph: "units",
  volume: "sound",
  audio: "sound",
  mute: "sound",
  music: "sound",
  controller: "gamepad",
  joystick: "gamepad",
  xbox: "gamepad",
  playstation: "gamepad",
  keys: "keyboard driving",
  rebind: "driving key",
  font: "text size",
  zoom: "text size hud size",
  dark: "theme",
  light: "theme",
  color: "colour",
  colors: "colour",
  rain: "weather",
  snow: "weather",
  fog: "weather",
  night: "time",
  car: "vehicle garage",
  backup: "export import",
  subtitles: "captions",
  voice: "spoken",
  performance: "quality frame graphics",
  slow: "quality frame",
  lag: "quality frame",
  feature: "city life",
  features: "city life",
  events: "city life",
  model: "agents connect",
  llm: "model agent",
  api: "model connect",
  fps: "frame rate",
  awake: "screen",
  sleep: "screen",
});

const words = (text) =>
  String(text ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9%° ]+/g, " ")
    .split(/\s+/)
    .filter(Boolean);

// The entries matching every typed word, best first: a word found in the name beats another word for it
// there, which beats one found only in the description, and a name starting with the query comes first.
// `index` is [{ name, detail }].
export function searchSettings(index, query, limit = 8) {
  const typed = words(query);
  if (!typed.length) return [];
  const wanted = typed.map((word) => [word, ...words(SYNONYMS[word])]);
  const scored = [];
  for (const entry of Array.isArray(index) ? index : []) {
    const name = words(entry.name).join(" ");
    const detail = words(`${entry.detail ?? ""} ${entry.tab ?? ""}`).join(" ");
    let score = 0;
    const all = wanted.every((choices) => {
      const inName = choices.some((word) => name.includes(word));
      const inDetail = !inName && choices.some((word) => detail.includes(word));
      score += inName ? (name.includes(choices[0]) ? 3 : 2) : inDetail ? 1 : 0;
      return inName || inDetail;
    });
    if (!all) continue;
    if (name.startsWith(typed.join(" "))) score += name === typed.join(" ") ? 3 : 2;
    scored.push({ entry, score });
  }
  return scored
    .sort((a, b) => b.score - a.score || a.entry.name.localeCompare(b.entry.name))
    .slice(0, limit)
    .map(({ entry }) => entry);
}

const text = (node) => (node?.textContent ?? "").replace(/\s+/g, " ").trim();

// Whether a control is out of the page for now (a challenge's City life, Share where there is no sheet to
// share to). A list whose choices stand in front of it, and a switch the filter hides, still count.
function away(control, panel) {
  if (control.closest("[data-switch]")) return !!control.closest(".feature-switches")?.hidden;
  const hidden = shownControl(control).closest("[hidden]");
  return !!hidden && hidden !== panel && panel.contains(hidden);
}

// Reads the settings on the page: every page, and every labelled control on it with its page, the fold it
// sits in, its help and its choices.
export function settingsIndex(root) {
  const index = [];
  const seen = new Set();
  for (const panel of root.querySelectorAll("[data-settings-panel]")) {
    const tab = panel.dataset.settingsPanel;
    const title = panel.querySelector(".settings-page-title");
    const tabName = text(root.querySelector(`[data-settings-tab="${tab}"]`)) || text(title) || tab;
    if (title) index.push({ name: tabName, detail: "", tab, tabName: "Page", section: "", control: title });
    for (const control of panel.querySelectorAll("select, input, button, textarea, a[href]")) {
      if (control.type === "hidden" || seen.has(control)) continue;
      if (control.closest("[data-search-skip], [data-choices-for], [data-settings-go]") || away(control, panel))
        continue;
      const label =
        control.closest("label") ?? (control.id ? root.querySelector(`label[for="${CSS.escape(control.id)}"]`) : null);
      // (the name as the page shows it, and a fuller one said aloud as another way to find it)
      const said = control.getAttribute("aria-label") ?? "";
      const name = text(label?.querySelector(".label")) || said || text(label) || text(control);
      if (!name || name.length > 80) continue;
      seen.add(control);
      const help = (control.getAttribute("aria-describedby") ?? "")
        .split(/\s+/)
        .map((id) => text(id ? root.querySelector(`#${CSS.escape(id)}`) : null))
        .join(" ");
      const choices = control.tagName === "SELECT" ? [...control.options].slice(0, 12).map(text).join(" ") : "";
      const section = text(control.closest("details")?.querySelector("summary"));
      index.push({ name, detail: `${said} ${help} ${section} ${choices}`.trim(), tab, tabName, section, control });
    }
  }
  return index;
}

// Shows a found setting: its page, every fold around it, then focus and a short highlight.
export function revealSetting(entry, selectTab) {
  const control = entry?.control;
  if (!control) return false;
  selectTab(entry.tab);
  // (a switch the City life filter hides comes back with the filter emptied)
  if (control.closest("[data-switch]")?.hidden)
    control.closest(".feature-switches")?.querySelector("#feature-switches-filter-clear")?.click();
  for (let node = control.parentElement; node; node = node.parentElement)
    if (node.tagName === "DETAILS") node.open = true;
  const shown = shownControl(control);
  shown.scrollIntoView?.({ block: "center" });
  if (control.choices) control.choices.focus();
  else control.focus?.({ preventScroll: true });
  const row = control.closest("label") ?? shown.closest(".setting") ?? shown;
  row.classList.add("setting-found");
  setTimeout(() => row.classList.remove("setting-found"), 2000);
  return true;
}

// The shortcut help's rows that hold every typed word: [dt, dd] pairs are hidden or shown together,
// and a section with no row left hides its heading. Returns how many rows show.
export function filterHelp(root, query) {
  const typed = words(query);
  let shown = 0;
  // (the touch controls' own rows are only on the page while it is driven by touch)
  const byTouch = !!root.ownerDocument?.body?.classList.contains("touch-driving");
  for (const list of root.querySelectorAll("dl")) {
    if (!byTouch && list.closest?.(".by-touch")) continue;
    let inList = 0;
    for (const term of list.querySelectorAll("dt")) {
      const detail = term.nextElementSibling;
      const haystack = words(`${text(term)} ${text(detail)}`).join(" ");
      const match = typed.every((word) => haystack.includes(word));
      term.hidden = !match;
      if (detail?.tagName === "DD") detail.hidden = !match;
      if (match) inList++;
    }
    list.hidden = !inList;
    const heading = list.previousElementSibling;
    if (heading?.classList.contains("keys-section-heading")) heading.hidden = !inList;
    shown += inList;
  }
  return shown;
}
