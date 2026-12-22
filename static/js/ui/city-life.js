// Settings > City life: the free-drive switches in groups, a sentence each, sets of them to choose at once,
// a filter, and a mark on every one that differs from the running drive until a new world starts. The
// words, groups and presets are in ui/feature-groups.js; the switches themselves come from ui/hud.js.

import { h } from "../common.js";
import {
  CITY_PRESETS,
  SWITCH_HELP,
  groupCount,
  groupSwitches,
  presetFlags,
  presetOf,
  presetSuits,
  switchMatches,
  switchTip,
} from "./feature-groups.js";

const setText = (node, text) => {
  if (node && node.textContent !== text) node.textContent = text;
};

export class CityLife {
  // `el` holds the page's parts by the names Hud gives them. `onChange(count)` hears how many switches wait
  // for a new world; `conditions()` gives the world's { weather, hour }, and `suit(suits)` changes them.
  constructor(el, { switches, onChange = () => {}, conditions = () => ({}), suit = null }) {
    Object.assign(this, { el, onChange, conditions, suit });
    this.flags = switches.map(([flag]) => flag);
    this.groups = groupSwitches(switches);
    this.count = h("p", { class: "muted feature-count", role: "status" });
    el.featureSwitchesList.before(this.count);
    this.presets = CITY_PRESETS.map((preset) => {
      const id = `city-preset-${preset.id}-help`;
      const button = h(
        "button",
        {
          type: "button",
          class: "city-preset",
          "data-city-preset": preset.id,
          "aria-pressed": "false",
          "aria-label": preset.name,
          "aria-describedby": id,
          onclick: () => this.choose(preset),
        },
        h("strong", {}, preset.name),
        h("small", { id }, preset.help),
      );
      return { preset, button };
    });
    this.offer = h("p", { class: "city-offer", hidden: true });
    el.cityPresets?.replaceChildren(...this.presets.map(({ button }) => button));
    el.cityPresets?.after(this.offer);
    this.bind();
  }

  boxes() {
    return [...this.el.featureSwitchesList.querySelectorAll("[data-feature-flag]")];
  }

  // Draws the switches as `params` (the running drive's link) has them.
  draw(params = new URLSearchParams()) {
    this.el.featureSwitchesList.replaceChildren(
      ...this.groups.map((group) =>
        h(
          "div",
          {
            class: "feature-group",
            role: "group",
            "aria-labelledby": `feature-group-${group.id}`,
            "data-feature-group": group.id,
          },
          h(
            "div",
            { class: "feature-group-title", id: `feature-group-${group.id}` },
            group.title,
            h("span", { class: "feature-group-count" }),
          ),
          ...group.items.map(([flag, label]) => this.row(flag, label, group.title, params.get(flag) !== "0")),
        ),
      ),
    );
    this.sync();
    this.filter();
  }

  // One switch. (the tooltip names its own query flag, for links that turn a feature off)
  row(flag, label, group, checked) {
    const help = SWITCH_HELP[flag] ?? "";
    const id = `feature-${flag}`;
    return h(
      "label",
      { class: "check", "data-switch": `${label} ${flag} ${group} ${help}`, title: switchTip(flag) },
      h("input", {
        type: "checkbox",
        "data-feature-flag": flag,
        checked,
        "aria-labelledby": `${id}-name`,
        "aria-describedby": help ? `${id}-help` : null,
      }),
      h("span", { class: "label", id: `${id}-name` }, label),
      help ? h("small", { class: "setting-help", id: `${id}-help` }, help) : null,
    );
  }

  // The counts, marks, presets and buttons, after any change.
  sync() {
    const { el } = this;
    const entries = this.boxes();
    const on = entries.filter((box) => box.checked).map((box) => box.dataset.featureFlag);
    // (All on and All off judge the switches the filter shows)
    const shown = entries.filter((box) => !box.parentElement.hidden);
    const shownOn = shown.filter((box) => box.checked).length;
    const changed = entries.filter((box) => box.checked !== box.defaultChecked).length;
    if (el.featureSwitchesAll) el.featureSwitchesAll.disabled = shownOn === shown.length;
    if (el.featureSwitchesNone) el.featureSwitchesNone.disabled = shownOn === 0;
    // (with a filter typed, how many switches it shows)
    const filtered = !!el.featureFilter?.value.trim();
    setText(
      this.count,
      `${on.length} of ${entries.length} enabled${filtered ? ` · ${shown.length} shown` : ""}${changed ? ` · ${changed} changed, waiting for a new world` : ""}`,
    );
    for (const box of entries) box.parentElement.classList.toggle("changed", box.checked !== box.defaultChecked);
    for (const group of el.featureSwitchesList.querySelectorAll("[data-feature-group]")) {
      const inside = [...group.querySelectorAll("[data-feature-flag]")];
      setText(
        group.querySelector(".feature-group-count"),
        ` · ${groupCount(inside.filter((box) => box.checked).length, inside.length)}`,
      );
    }
    this.preset = presetOf(on, this.flags);
    for (const { preset, button } of this.presets)
      button.setAttribute("aria-pressed", String(preset === this.preset));
    this.showOffer();
    this.changed = changed;
    this.onChange(changed);
  }

  // A preset that the weather or the hour would hide says so, with a button that changes them.
  showOffer() {
    const { preset, offer } = this;
    const wanted = !!this.suit && !!preset?.suits && !presetSuits(preset, this.conditions());
    offer.hidden = !wanted;
    if (!wanted || offer.dataset.preset === preset.id) return;
    offer.dataset.preset = preset.id;
    offer.replaceChildren(
      preset.suits.offer,
      h(
        "button",
        {
          type: "button",
          class: "button quiet",
          onclick: () => {
            this.suit(preset.suits);
            this.showOffer();
            this.presets.find((p) => p.preset === preset)?.button.focus({ preventScroll: true });
          },
        },
        preset.suits.action,
      ),
    );
  }

  choose(preset) {
    const on = new Set(presetFlags(preset, this.flags));
    for (const box of this.boxes()) box.checked = on.has(box.dataset.featureFlag);
    this.sync();
  }

  // Sets the switches the filter shows (all of them with an empty filter).
  setShown(on) {
    for (const box of this.boxes()) if (!box.parentElement.hidden) box.checked = on;
    this.sync();
  }

  undo() {
    for (const box of this.boxes()) box.checked = box.defaultChecked;
    this.sync();
  }

  // Writes the switches into a link: a feature that is on needs no flag.
  write(searchParams) {
    for (const box of this.boxes()) {
      const flag = box.dataset.featureFlag;
      if (box.checked) searchParams.delete(flag);
      else searchParams.set(flag, "0");
    }
  }

  filter() {
    const { el } = this;
    const query = el.featureFilter?.value ?? "";
    let shown = 0;
    for (const group of el.featureSwitchesList.querySelectorAll("[data-feature-group]")) {
      let inGroup = 0;
      for (const label of group.querySelectorAll("[data-switch]")) {
        const match = switchMatches(query, label.dataset.switch);
        label.hidden = !match;
        if (match) inGroup++;
      }
      group.hidden = !inGroup;
      shown += inGroup;
    }
    if (el.featureNoMatch) el.featureNoMatch.hidden = shown > 0;
    const filtered = !!query.trim();
    for (const [button, all, some, allLabel, someLabel] of [
      [
        el.featureSwitchesAll,
        "All on",
        "Shown on",
        "All on, enable every free-drive feature",
        "Shown on, enable the switches the filter shows",
      ],
      [
        el.featureSwitchesNone,
        "All off",
        "Shown off",
        "All off, disable every free-drive feature",
        "Shown off, disable the switches the filter shows",
      ],
    ]) {
      if (!button) continue;
      setText(button, filtered ? some : all);
      button.setAttribute("aria-label", filtered ? someLabel : allLabel);
    }
    this.sync();
  }

  bind() {
    const { el } = this;
    el.featureSwitchesList.addEventListener("change", () => this.sync());
    el.featureSwitchesAll?.addEventListener("click", () => this.setShown(true));
    el.featureSwitchesNone?.addEventListener("click", () => this.setShown(false));
    el.featureFilter?.addEventListener("input", () => this.filter());
    // (Escape empties a filled filter box first, without closing Settings)
    el.featureFilter?.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || !el.featureFilter.value) return;
      event.preventDefault();
      event.stopPropagation();
      el.featureFilter.value = "";
      this.filter();
    });
    el.featureFilterClear?.addEventListener("click", () => {
      el.featureFilter.value = "";
      this.filter();
      el.featureFilter.focus();
    });
  }
}
