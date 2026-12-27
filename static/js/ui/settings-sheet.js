// The Settings sheet: pages listed at its side, or, where the sheet is narrow, a list that a page opens
// over and a way back to it. It also holds the bar that says which changes wait for a new world. Hud
// (ui/hud.js) makes one and answers for it; the pages' own controls are wired where they are used.

import { setText } from "../common.js";
import { SETTINGS_TABS, tabAfter } from "./hud-layout.js";
import { preference } from "./preferences.js";

// Narrower than this (in the sheet's own pixels), the list and the page take turns.
export const NARROW_PX = 620;
// The pages whose changes can wait for a new world: their bar always shows.
const WORLD_PAGES = ["world", "features"];

// What waits for a new world, in a sentence: ["traffic Busy · 80", "seed 7"] and 3 switches.
export function pendingText(changes, switches = 0) {
  const parts = [...changes];
  if (switches) parts.push(`${switches} city life switch${switches === 1 ? "" : "es"}`);
  if (!parts.length) return "";
  const last = parts.pop();
  return `Start a new world to apply ${parts.length ? `${parts.join(", ")} and ${last}` : last}.`;
}

export class SettingsSheet {
  // `el` holds the sheet's parts by the names Hud gives them; `layout` is the HUD's layout store.
  constructor(el, { layout, storage } = {}) {
    Object.assign(this, { el, layout });
    this.scroll = new Map();
    this.changes = [];
    this.switches = 0;
    this.keyboard = false;
    this.from = null; // (what had the focus as the G key opened it)
    this.onShow = null; // (hears the page now in view, or null as the sheet closes)
    this.note = el.worldNote?.textContent ?? "";
    this.saved = preference("settings-tab", "world", storage, { valid: (v) => SETTINGS_TABS.includes(v) });
    this.bind();
    this.nameControls();
    this.select(this.saved.read(), { remember: false, page: false });
  }

  get open() {
    return !this.el.settings.hidden;
  }

  get tab() {
    return this.layout.get().settingsTab;
  }

  // The page someone can see now, or null.
  get shown() {
    return this.open && (!this.narrow || this.view === "page") ? this.tab : null;
  }

  get narrow() {
    return this.el.settings.dataset.settingsLayout === "narrow";
  }

  get view() {
    return this.el.settings.dataset.settingsView;
  }

  set view(name) {
    this.el.settings.dataset.settingsView = name;
  }

  panel(name) {
    return this.el.settingsPanels.find((panel) => panel.dataset.settingsPanel === name) || null;
  }

  tabFor(name) {
    return this.el.settingsTabs.find((tab) => tab.dataset.settingsTab === name) || null;
  }

  bind() {
    const { el } = this;
    el.settings.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      this.toggle(false);
    });
    el.settingsClose?.addEventListener("click", () => this.toggle(false));
    el.settingsBack?.addEventListener("click", () => this.back());
    // (a page may name another that holds something close to it)
    el.settings.addEventListener("click", (event) => {
      const go = event.target.closest?.("[data-settings-go]");
      if (go && this.select(go.dataset.settingsGo)) this.title()?.focus({ preventScroll: true });
    });
    for (const tab of el.settingsTabs) {
      tab.addEventListener("click", (event) => {
        this.select(tab.dataset.settingsTab);
        // (a page that opened over the list takes focus, so reading goes on from its title)
        if (this.narrow && event.isTrusted) this.title()?.focus({ preventScroll: true });
      });
      tab.addEventListener("keydown", (event) => {
        if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
        const next = tabAfter(
          el.settingsTabs.filter((t) => !t.hidden),
          tab,
          event.key,
        );
        if (!next) return;
        event.preventDefault();
        event.stopPropagation();
        // (in the list on its own, the arrows only move along it: Enter opens a page)
        this.select(next.dataset.settingsTab, { page: !this.narrow });
        next.focus();
      });
    }
    // A change made inside a hidden page (a script, assistive technology) brings that page forward first, so
    // focus and the result stay visible.
    const reveal = (event) => {
      const panel = event.target?.closest?.("[data-settings-panel]");
      if (!panel?.hidden) return;
      // City life applies its offer through the World controls, then returns focus to the preset.
      if (
        this.tab === "features" &&
        event.type === "change" &&
        (event.target === el.weather || event.target === el.time) &&
        el.settings.querySelector(".city-offer:not([hidden])")
      )
        return;
      this.select(panel.dataset.settingsPanel);
    };
    el.settings.addEventListener("change", reveal, true);
    el.settings.addEventListener("input", reveal, true);
    if (globalThis.ResizeObserver) new ResizeObserver(() => this.measure()).observe(el.settings);
  }

  title(name = this.tab) {
    return this.panel(name)?.querySelector(".settings-page-title") ?? null;
  }

  // Whether the list and the page fit side by side.
  measure() {
    const { settings } = this.el;
    // (its own pixels: text size zooms the sheet, which leaves less room for each letter)
    const width = settings.clientWidth;
    if (!width) return;
    const layout = width < NARROW_PX ? "narrow" : "wide";
    if (settings.dataset.settingsLayout === layout) return;
    const focused = settings.contains(document.activeElement);
    settings.dataset.settingsLayout = layout;
    // (turning a tablet keeps the page that was open)
    if (focused && !document.activeElement.getClientRects().length) this.focusShown();
    this.onShow?.(this.shown);
  }

  focusShown() {
    if (this.narrow && this.view === "page") this.title()?.focus({ preventScroll: true });
    else this.tabFor(this.tab)?.focus({ preventScroll: true });
  }

  toggle(force = !this.open) {
    const { settings, settingsToggle } = this.el;
    if (force === this.open) return;
    const inside = settings.contains(document.activeElement);
    if (!force) this.keepScroll();
    settings.hidden = !force;
    settingsToggle.setAttribute("aria-expanded", String(force));
    this.layout.set({ settings: force });
    // (once the layout has let go of what the sheet covered: ui/covered.js)
    if (!force && inside) this.giveBack();
    if (!force) this.from = null;
    if (force) {
      this.view = "list";
      this.measure();
      this.restoreScroll();
      if (this.keyboard) this.focusShown();
    }
    this.onShow?.(this.shown);
  }

  // The G key: the focus goes into the sheet with it, and back to where it was as the sheet closes.
  key() {
    if (!this.open) {
      this.keyboard = true;
      this.from = document.activeElement;
    }
    this.toggle();
    this.keyboard = false;
  }

  giveBack() {
    const { settingsToggle, settings } = this.el;
    const { from } = this;
    // (nothing in particular had it, as while driving: the arrow keys go back to the car)
    if (from === document.body) return document.activeElement?.blur();
    const menu = settings.ownerDocument.querySelector("#compact-menu");
    const back = [from, settingsToggle, menu].find((el) => el?.isConnected && el.getClientRects().length);
    return back?.focus({ preventScroll: true });
  }

  // Back from a page to the list, on the page's own row.
  back() {
    this.keepScroll();
    this.view = "list";
    this.focusShown();
    this.onShow?.(null);
  }

  // One step out, as the gamepad's B takes it: from a page over the list to the list, or out of Settings.
  leave() {
    if (this.narrow && this.view === "page") this.back();
    else this.toggle(false);
  }

  // The gamepad's shoulder buttons where a page covers the list: straight to the next page or the one before.
  turnPage(action) {
    const step = { nextTab: 1, previousTab: -1 }[action];
    if (!step || !this.narrow || this.view !== "page") return false;
    const tabs = this.el.settingsTabs.filter((tab) => !tab.hidden);
    const at = tabs.findIndex((tab) => tab.dataset.settingsTab === this.tab);
    this.select(tabs[(at + step + tabs.length) % tabs.length].dataset.settingsTab);
    this.title()?.focus({ preventScroll: true });
    return true;
  }

  // Each page keeps its scroll position, so leaving it and coming back returns to the same place.
  keepScroll() {
    const current = this.panel(this.tab);
    if (current?.getClientRects().length) this.scroll.set(this.tab, current.scrollTop);
  }

  restoreScroll() {
    const panel = this.panel(this.tab);
    if (panel) panel.scrollTop = this.scroll.get(this.tab) ?? 0;
  }

  // Shows a page. `remember` keeps it for the next visit; `page: false` leaves a narrow sheet on its list.
  select(name, { remember = true, page = true } = {}) {
    const tab = this.tabFor(name);
    if (!tab || tab.hidden) return false;
    this.keepScroll();
    for (const t of this.el.settingsTabs) {
      const selected = t === tab;
      t.setAttribute("aria-selected", String(selected));
      t.tabIndex = selected ? 0 : -1;
    }
    for (const panel of this.el.settingsPanels) panel.hidden = panel.dataset.settingsPanel !== name;
    if (page) this.view = "page";
    this.layout.set({ settingsTab: name });
    this.restoreScroll();
    if (remember) this.saved.write(name);
    this.showPending();
    this.onShow?.(this.shown);
    return true;
  }

  // Hides a page that does not apply (a challenge's own); it cannot stay selected.
  setAvailable(name, available) {
    const tab = this.tabFor(name);
    if (!tab) return;
    tab.hidden = !available;
    if (!available && this.tab === name) this.select("world", { remember: false, page: false });
  }

  // The drive lab appends its agent controls to #settings (ui/lab.js); they belong on the Agents page.
  adopt(name) {
    const panel = this.panel(name);
    if (!panel) return 0;
    const strays = [...this.el.settings.children].filter((node) => !node.hasAttribute("data-settings-part"));
    const before = panel.querySelector(".settings-look-inside");
    if (before) before.before(...strays);
    else panel.append(...strays);
    return strays.length;
  }

  // A setting's name is its label alone: the line of help under it describes it instead.
  nameControls(root = this.el.settings) {
    for (const label of root.querySelectorAll("label.setting")) {
      const name = label.querySelector(".label");
      const control = label.querySelector("input, select, textarea");
      if (!name || !control || control.hasAttribute("aria-label") || control.hasAttribute("aria-labelledby")) continue;
      if (!control.id) continue;
      name.id ||= `${control.id}-name`;
      control.setAttribute("aria-labelledby", name.id);
    }
  }

  // `changes` are the world's own (traffic, the seed) in words; `switches` counts City life's.
  setPending({ changes = this.changes, switches = this.switches } = {}) {
    Object.assign(this, { changes, switches });
    this.showPending();
  }

  showPending() {
    const { restartWorld, featureSwitchesApply, featureSwitchesReset, worldNote, settingsFooter } = this.el;
    const text = pendingText(this.changes, this.switches);
    const waiting = !!text;
    const switches = this.el.featureSwitchesList?.closest(".feature-switches");
    const city = this.tab === "features" && !!switches && !switches.hidden;
    setText(worldNote, text || this.note);
    if (settingsFooter) {
      settingsFooter.hidden = !waiting && !WORLD_PAGES.includes(this.tab);
      settingsFooter.dataset.waiting = String(waiting);
    }
    const focused = document.activeElement;
    if (restartWorld) {
      restartWorld.hidden = city;
      restartWorld.classList.toggle("on", waiting);
      restartWorld.classList.toggle("primary", waiting);
    }
    if (featureSwitchesApply) {
      featureSwitchesApply.hidden = !city;
      featureSwitchesApply.disabled = !waiting;
      featureSwitchesApply.classList.toggle("primary", waiting);
    }
    if (featureSwitchesReset) {
      featureSwitchesReset.disabled = !waiting;
      // (the button that undid the last change goes with it: focus stays on the page)
      if (!waiting && focused === featureSwitchesReset) this.focusShown();
    }
    // (a dot on the pages that hold the changes)
    for (const [name, on] of [
      ["world", this.changes.length > 0],
      ["features", this.switches > 0],
    ]) {
      const tab = this.tabFor(name);
      if (tab) tab.dataset.pending = String(on);
    }
  }
}
