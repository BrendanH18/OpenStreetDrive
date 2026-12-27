// The HUD's docked layout (ROADMAP R3.3): one small reactive store holds which regions are open, and
// the stylesheet docks the regions by the data attributes it writes on #hud instead of measuring
// neighbours with `:has()` offsets. Pure functions here are checked under Node
// (scripts/test_500_hud_layout.mjs); the DOM parts take their observers as arguments.

export const HUD_DEFAULTS = Object.freeze({
  settings: false,
  settingsTab: "world",
  insights: false,
  insightsTab: "pilot",
  tripMore: false,
  tools: false, // transient compact menu, independent of the remembered More preference
  replay: "none", // "none", "deck" (the recording strip) or "controls" (the full replay controls)
  mapOverview: false,
  keys: false, // the shortcut help
  touch: false,
  seat: false, // the car's own cluster stands in for the panel's figures (clusterInCar)
});

export const SETTINGS_TABS = Object.freeze([
  "world",
  "garage",
  "features",
  "graphics",
  "driving",
  "controls",
  "sound",
  "voice",
  "display",
  "notices",
  "accessibility",
  "agents",
  "backup",
]);
export const INSIGHTS_TABS = Object.freeze(["pilot", "incidents", "coach", "eyes", "log", "trip"]);

// A store with get, set and subscribe. set() merges a patch (or the result of patch(state)), notifies
// subscribers only when a value changed, and freezes every state so a subscriber cannot edit it.
export function createStore(initial = {}) {
  let state = Object.freeze({ ...initial });
  const listeners = new Set();
  return {
    get: () => state,
    set(patch) {
      const next = typeof patch === "function" ? patch(state) : patch;
      if (!next || typeof next !== "object") return false;
      if (Object.entries(next).every(([key, value]) => Object.is(state[key], value))) return false;
      const previous = state;
      state = Object.freeze({ ...state, ...next });
      for (const listener of [...listeners]) listener(state, previous);
      return true;
    },
    subscribe(listener, { immediate = true } = {}) {
      if (typeof listener !== "function") throw new TypeError("A layout listener must be a function");
      listeners.add(listener);
      if (immediate) listener(state, null);
      return () => listeners.delete(listener);
    },
  };
}

// The attributes #hud carries for the stylesheet's docked regions (app.css, "Docked HUD regions").
export function layoutAttributes(state) {
  return {
    "data-settings": state.settings ? "open" : "closed",
    "data-insights": state.insights ? "open" : "closed",
    "data-replay": ["deck", "controls"].includes(state.replay) ? state.replay : "none",
    "data-touch": state.touch ? "on" : "off",
    "data-map": state.mapOverview ? "overview" : "follow",
    "data-trip": state.tripMore ? "more" : "compact",
    "data-tools": state.tools ? "open" : "closed",
    "data-seat": state.seat ? "on" : "off",
  };
}

// From the driver's seat the car's own cluster (render/driver-seat.js) shows the speed, the limit, the gear and
// the indicators, so the panel leaves those out and stands clear of the steering wheel and the mirror. It stays
// whole where a picture in the car is not enough: under the full replay controls, which cover that cluster, with
// more contrast or forced colours, and with resized text on a small screen, where the car's figures are small.
export function clusterInCar({ seated = false, replay = "none", contrast = false, resized = false, compact = false }) {
  return seated && replay !== "controls" && !contrast && !(resized && compact);
}

export function bindLayout(root, store) {
  return store.subscribe((state) => {
    for (const [name, value] of Object.entries(layoutAttributes(state)))
      if (root.getAttribute(name) !== value) root.setAttribute(name, value);
  });
}

// Keep this in sync with hud.css. A tall tablet has room for the pedals,
// but the scaled trip panel can still cover the middle of the road.
export const COMPACT_HUD = "(max-width: 760px), (max-width: 1100px) and (max-height: 800px), (pointer: coarse)";
export function bindCompactHud(root, store, compact = window.matchMedia(COMPACT_HUD)) {
  const find = (selector) => root.querySelector(selector);
  const menu = find("#compact-menu");
  const map = find("#compact-map");
  const toggleMap = () => find("#map-view-toggle").click();
  // The neighbourhood's name heads the driving map. A compact screen hides that map, so there the
  // name (the way to Explore cities) heads the Menu.
  const place = () => {
    const city = find("#explore-world");
    const home = find(compact.matches ? "#drive-place" : "#map-place");
    if (city && home && city.parentNode !== home) home.prepend(city);
  };
  place();
  compact.addEventListener("change", () => {
    // A skip link can open the compact menu before the resize notification arrives.
    if (!compact.matches) store.set({ tools: false });
    place();
  });
  const openMenu = () => {
    if (store.get().mapOverview) toggleMap();
    store.set({ tools: true, insights: false });
  };
  menu.addEventListener("click", () => {
    if (store.get().tools) store.set({ tools: false });
    else openMenu();
    find("#hud-left").scrollTop = 0;
    menu.focus({ preventScroll: true });
  });
  find("#menu-close")?.addEventListener("click", () => {
    store.set({ tools: false });
    menu.focus({ preventScroll: true });
  });
  // (by touch, a tap on the road beside a sheet puts it away)
  root.ownerDocument?.querySelector?.("#view")?.addEventListener("pointerdown", () => {
    const { touch, tools, insights } = store.get();
    if (touch && compact.matches && (tools || insights)) store.set({ tools: false, insights: false });
  });
  map.addEventListener("click", toggleMap);
  find("#skip-drive-map").addEventListener("click", (event) => {
    if (
      !compact.matches &&
      root.dataset.focus !== "true" &&
      find("#map-collapse")?.getAttribute("aria-expanded") !== "false"
    )
      return;
    event.preventDefault();
    if (!store.get().mapOverview) toggleMap();
    find("#minimap").focus({ preventScroll: true });
  });
  find("#skip-drive-settings").addEventListener("click", () => {
    if (compact.matches) openMenu();
  });
  store.subscribe((state, previous) => {
    menu.setAttribute("aria-expanded", String(state.tools));
    map.setAttribute("aria-label", state.mapOverview ? "Close map" : "Open full map");
    map.setAttribute("aria-expanded", String(state.mapOverview));
    if (previous?.mapOverview && !state.mapOverview) {
      const active = root.ownerDocument?.activeElement;
      if (active && active !== root.ownerDocument.body && !find(".hud-top-right").contains(active)) return;
      if (compact.matches) map.focus({ preventScroll: true });
      else if (root.dataset.focus === "true") {
        const pick = find("#nav-pick");
        (pick.hidden ? find("#focus-mode") : pick).focus({ preventScroll: true });
      }
    }
  });
}

// By touch, a sheet lies over the pedals. A drive by hand waits while one is open and goes on once it closes;
// the autopilot drives on, as it needs none of them. `byHand` says whether someone is driving now, `hold`
// pauses the drive (true) and lets it go on (false).
export function holdUnderSheets(store, { compact, byHand, hold }) {
  let covered = false;
  let held = false;
  const sync = () => {
    const { touch, tools, insights, mapOverview, settings, keys } = store.get();
    const now = !!(touch && compact?.matches && (tools || insights || mapOverview || settings || keys));
    if (now === covered) return;
    covered = now;
    if (now && !byHand()) return;
    if (now || held) hold(now);
    held = now;
  };
  const unsubscribe = store.subscribe(sync);
  compact?.addEventListener?.("change", sync);
  return () => {
    unsubscribe();
    compact?.removeEventListener?.("change", sync);
  };
}

// Short phones have a narrow strip of road between the instruments and
// guidance. Dock notices under the trip card there, where a longer message
// grows away from the controls. Keep the same live region and dismiss action.
export function bindNoticePosition(
  root,
  compact = globalThis.matchMedia?.(COMPACT_HUD),
  short = globalThis.matchMedia?.("(max-width: 540px) and (max-height: 720px)"),
) {
  const badge = root?.querySelector?.("#badge");
  const trip = root?.querySelector?.("#hud-left");
  const cluster = root?.querySelector?.("#instrument-group");
  const dock = () => {
    if (!badge || !trip || !cluster) return;
    const place = root.dataset.noticePlace;
    const nearTrip = place === "top" ? compact?.matches : place !== "bottom" && short?.matches;
    if (nearTrip && badge.parentNode !== trip) trip.append(badge);
    if (!nearTrip && badge.parentNode === trip) cluster.before(badge);
  };
  if (badge) {
    compact?.addEventListener("change", dock);
    short?.addEventListener("change", dock);
  }
  return (place) => {
    if (root) root.dataset.noticePlace = place;
    dock();
  };
}

// The drive lab owns the replay deck (ui/lab.js) and shows it by its hidden flags: the deck alone while
// recording, its controls too while reviewing.
export function replayState(deck, controls) {
  if (!deck || deck.hidden) return "none";
  return controls && !controls.hidden ? "controls" : "deck";
}

export function watchReplayDeck(deck, store, Observer = globalThis.MutationObserver) {
  const controls = deck?.querySelector?.(".replay-controls") || null;
  const sync = () => store.set({ replay: replayState(deck, controls) });
  sync();
  if (!deck || typeof Observer !== "function") return () => {};
  const observer = new Observer(sync);
  observer.observe(deck, { attributes: true, attributeFilter: ["hidden"], subtree: true });
  return () => observer.disconnect();
}

// Where a key moves the selection in a tablist: arrows wrap, Home and End jump, other keys do nothing.
export function tabAfter(tabs, current, key) {
  const i = tabs.indexOf(current);
  if (i < 0 || !tabs.length) return null;
  if (key === "Home") return tabs[0];
  if (key === "End") return tabs.at(-1);
  if (key === "ArrowLeft" || key === "ArrowUp") return tabs[(i - 1 + tabs.length) % tabs.length];
  if (key === "ArrowRight" || key === "ArrowDown") return tabs[(i + 1) % tabs.length];
  return null;
}

// One line for the collapsed insights drawer: what went wrong so far, and the drive score once it counts.
export function insightsSummary(violations = {}, score = null) {
  const incidents = incidentCount(violations);
  const text = incidents ? `${incidents} incident${incidents === 1 ? "" : "s"}` : "No incidents";
  // (time off the road is not an incident, but it is worth knowing at a glance)
  const off = Number.isFinite(violations?.off_road_s) ? Math.round(violations.off_road_s) : 0;
  const parts = [text, ...(off > 0 ? [`${off} s off-road`] : [])];
  return Number.isFinite(score) ? `${parts.join(" · ")} · score ${Math.round(score)}` : parts.join(" · ");
}

// Collisions, red lights, missed stops and missed yields: the incidents the drawer counts.
export function incidentCount(violations = {}) {
  const count = (value) => (Number.isFinite(value) && value > 0 ? value : 0);
  return (
    count(violations?.collisions) +
    count(violations?.red_lights_run) +
    count(violations?.stop_signs_run) +
    count(violations?.failed_to_yield)
  );
}

// Route progress for the instrument cluster, in whole percent, or null without a route to measure.
export function routeProgress(remaining, length) {
  if (!Number.isFinite(remaining) || !Number.isFinite(length) || length <= 0) return null;
  return Math.round(Math.min(1, Math.max(0, 1 - remaining / length)) * 100);
}
