import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CHALLENGES, COMPOUND_DRIVES } from "../static/js/lab/challenges.js";
import { CHALLENGE_CUES } from "../static/js/ui/challenge-cues.js";
import {
  HUD_DEFAULTS,
  INSIGHTS_TABS,
  SETTINGS_TABS,
  bindCompactHud,
  bindLayout,
  bindNoticePosition,
  clusterInCar,
  createStore,
  insightsSummary,
  layoutAttributes,
  replayState,
  routeProgress,
  tabAfter,
  watchReplayDeck,
} from "../static/js/ui/hud-layout.js";
import { coveredControls } from "../static/js/ui/covered.js";
import { FOLLOW_SPANS_M, minimapPixelRatio, scaleBar } from "../static/js/render/minimap.js";
import { noticeHoldMs } from "../static/js/ui/readouts.js";
import { api } from "../static/js/common.js";
import { ROUTE_TIMEOUT_MS, RouteRequest } from "../static/js/ui/route-request.js";
import { testAsync as test } from "./named_checks.mjs";

await test("the store notifies subscribers only when a value changes", () => {
  const store = createStore(HUD_DEFAULTS);
  const seen = [];
  store.subscribe((state, previous) => seen.push([state.insights, previous?.insights ?? null]));
  assert.equal(seen.length, 1); // (immediately, with no previous state)
  assert.equal(store.set({ insights: false }), false);
  assert.equal(store.set({ insights: true }), true);
  assert.equal(
    store.set((state) => ({ insights: !state.insights })),
    true,
  );
  assert.equal(store.set(null), false);
  assert.deepEqual(seen, [
    [false, null],
    [true, false],
    [false, true],
  ]);
});

await test("store states are frozen and subscribers can leave", () => {
  const store = createStore({ a: 1 });
  let calls = 0;
  const leave = store.subscribe(() => calls++, { immediate: false });
  assert.equal(Object.isFrozen(store.get()), true);
  store.set({ a: 2 });
  leave();
  store.set({ a: 3 });
  assert.equal(calls, 1);
  assert.equal(store.get().a, 3);
  assert.throws(() => store.subscribe(null), TypeError);
});

await test("every challenge and compound drive has a short action in the driving view", () => {
  const ids = [...CHALLENGES, ...COMPOUND_DRIVES].map((c) => c.id);
  assert.deepEqual(Object.keys(CHALLENGE_CUES).sort(), ids.sort());
  for (const cue of Object.values(CHALLENGE_CUES)) assert.ok(cue.length > 0 && cue.length <= 40, cue);
  assert.equal(CHALLENGE_CUES["goose-crossing"], "Wait for the last goose");
});

await test("layout attributes name every docked region and reject unknown replay states", () => {
  const closed = layoutAttributes(HUD_DEFAULTS);
  assert.deepEqual(Object.keys(closed).sort(), [
    "data-insights",
    "data-map",
    "data-replay",
    "data-seat",
    "data-settings",
    "data-tools",
    "data-touch",
    "data-trip",
  ]);
  assert.equal(closed["data-replay"], "none");
  const open = layoutAttributes({ ...HUD_DEFAULTS, settings: true, insights: true, replay: "controls", touch: true });
  assert.equal(open["data-settings"], "open");
  assert.equal(open["data-insights"], "open");
  assert.equal(open["data-replay"], "controls");
  assert.equal(open["data-touch"], "on");
  assert.equal(layoutAttributes({ replay: "sideways" })["data-replay"], "none");
});

await test("the panel leaves its figures to the car's own cluster only where that is enough", () => {
  assert.equal(HUD_DEFAULTS.seat, false);
  assert.equal(clusterInCar({}), false);
  const seated = { seated: true, replay: "deck" };
  assert.equal(clusterInCar(seated), true);
  assert.equal(clusterInCar({ ...seated, replay: "none", compact: true }), true);
  assert.equal(clusterInCar({ ...seated, replay: "controls" }), false); // (they cover the car's cluster)
  assert.equal(clusterInCar({ ...seated, contrast: true }), false);
  assert.equal(clusterInCar({ ...seated, resized: true }), true);
  assert.equal(clusterInCar({ ...seated, resized: true, compact: true }), false);
  assert.equal(layoutAttributes({ seat: true })["data-seat"], "on");
});

await test("only the controls whose middle an open panel hides are covered", () => {
  const box = (left, top, width, height, inside = []) => {
    const el = {
      getBoundingClientRect: () => ({ left, top, width, height, right: left + width, bottom: top + height }),
      contains: (other) => other === el || inside.includes(other),
    };
    return el;
  };
  const close = box(110, 10, 20, 20);
  const sheet = box(100, 0, 100, 100, [close]);
  const under = box(90, 20, 60, 20), // (its middle is under the sheet)
    beside = box(60, 20, 60, 20),
    away = box(0, 0, 40, 20),
    hidden = box(120, 20, 0, 0);
  const page = box(0, 0, 400, 400);
  const at = (x, y) => (x > 110 && x < 130 && y > 10 && y < 30 ? close : x > 100 && x < 200 && y < 100 ? sheet : page);
  const covered = coveredControls([under, beside, away, hidden, close], [sheet], at);
  assert.equal(covered.length, 1);
  assert.equal(covered[0] === under, true);
  // (nor one that stands in front of the panel)
  assert.equal(coveredControls([under], [sheet], () => under).length, 0);
});

await test("bindLayout writes only attributes that changed", () => {
  const attrs = new Map();
  let writes = 0;
  const root = {
    getAttribute: (name) => attrs.get(name) ?? null,
    setAttribute: (name, value) => {
      writes++;
      attrs.set(name, value);
    },
  };
  const store = createStore(HUD_DEFAULTS);
  bindLayout(root, store);
  const initial = writes;
  assert.equal(initial, 8);
  store.set({ mapOverview: true });
  assert.equal(writes, initial + 1);
  assert.equal(attrs.get("data-map"), "overview");
});

await test("compact controls toggle, restore focus and leave the saved desktop layout alone", () => {
  const store = createStore({ ...HUD_DEFAULTS, tripMore: true });
  const compact = Object.assign(new EventTarget(), { matches: true });
  let focus;
  const elements = {};
  for (const id of [
    "compact-menu",
    "compact-map",
    "hud-left",
    "minimap",
    "map-view-toggle",
    "skip-drive-map",
    "skip-drive-settings",
  ]) {
    elements[`#${id}`] = Object.assign(new EventTarget(), {
      click() {
        this.dispatchEvent(new Event("click", { cancelable: true }));
      },
      setAttribute(key, value) {
        this[key] = value;
      },
      focus() {
        focus = id;
      },
    });
  }
  const find = (selector) => elements[selector];
  find("#map-view-toggle").addEventListener("click", () =>
    store.set(({ mapOverview }) => ({ mapOverview: !mapOverview })),
  );
  bindCompactHud({ querySelector: find }, store, compact);
  find("#compact-menu").click();
  assert.equal(find("#compact-menu")["aria-expanded"], "true");
  assert.equal(focus, "compact-menu");
  store.set({ insights: true }); // (opened from the menu, it lies over it)
  assert.equal(store.get().tools, true);
  find("#compact-menu").click();
  assert.equal(store.get().insights, true);
  find("#compact-menu").click();
  assert.equal(store.get().tools, true);
  assert.equal(store.get().insights, false);
  find("#compact-map").click();
  find("#skip-drive-map").click();
  assert.equal(focus, "minimap");
  assert.equal(find("#compact-map")["aria-label"], "Close map");
  find("#compact-map").click();
  assert.equal(store.get().mapOverview, false);
  assert.equal(focus, "compact-map");
  store.set({ tools: false });
  find("#compact-map").click();
  find("#compact-menu").click(); // (it would open behind the map)
  assert.deepEqual([store.get().mapOverview, store.get().tools, focus], [false, true, "compact-menu"]);
  compact.matches = false;
  compact.dispatchEvent(new Event("change"));
  find("#skip-drive-settings").click();
  assert.equal(store.get().tools, false);
  assert.equal(store.get().tripMore, true);
  compact.matches = true;
  find("#skip-drive-map").click();
  find("#skip-drive-settings").click();
  compact.dispatchEvent(new Event("change"));
  assert.deepEqual([store.get().tools, store.get().mapOverview], [true, false]);
  store.set({ insights: true });
  find("#skip-drive-settings").click();
  assert.deepEqual([store.get().tools, store.get().insights], [true, false]);
});

await test("short phones keep the live notice below the trip unless the driver chooses the instruments", () => {
  const compact = Object.assign(new EventTarget(), { matches: true });
  const short = Object.assign(new EventTarget(), { matches: true });
  const bottom = {};
  const badge = { parentNode: bottom };
  const trip = {
    append(node) {
      node.parentNode = this;
    },
  };
  const cluster = {
    before(node) {
      node.parentNode = bottom;
    },
  };
  const elements = { "#badge": badge, "#hud-left": trip, "#instrument-group": cluster };
  const place = bindNoticePosition({ dataset: {}, querySelector: (key) => elements[key] }, compact, short);
  place("auto");
  assert.equal(badge.parentNode, trip);
  place("bottom");
  assert.equal(badge.parentNode, bottom);
  place("auto");
  short.matches = false;
  short.dispatchEvent(new Event("change"));
  assert.equal(badge.parentNode, bottom);
  place("top");
  assert.equal(badge.parentNode, trip);
  compact.matches = false;
  compact.dispatchEvent(new Event("change"));
  assert.equal(badge.parentNode, bottom);
});

await test("the replay deck's state follows its hidden flags, observed without polling", () => {
  const controls = { hidden: true };
  const deck = { hidden: false, querySelector: (selector) => (selector === ".replay-controls" ? controls : null) };
  assert.equal(replayState(null, null), "none");
  let notify = null,
    options = null;
  class FakeObserver {
    constructor(fn) {
      notify = fn;
    }
    observe(target, opts) {
      assert.equal(target, deck);
      options = opts;
    }
    disconnect() {
      notify = null;
    }
  }
  const store = createStore(HUD_DEFAULTS);
  const stop = watchReplayDeck(deck, store, FakeObserver);
  assert.deepEqual(options, { attributes: true, attributeFilter: ["hidden"], subtree: true });
  assert.equal(store.get().replay, "deck");
  controls.hidden = false;
  notify();
  assert.equal(store.get().replay, "controls");
  deck.hidden = true;
  notify();
  assert.equal(store.get().replay, "none");
  stop();
  assert.equal(notify, null);
  assert.equal(typeof watchReplayDeck(null, store, FakeObserver), "function");
});

await test("tab keys wrap with arrows and jump with Home and End", () => {
  const tabs = ["a", "b", "c"];
  assert.equal(tabAfter(tabs, "a", "ArrowLeft"), "c");
  assert.equal(tabAfter(tabs, "c", "ArrowRight"), "a");
  assert.equal(tabAfter(tabs, "b", "ArrowDown"), "c");
  assert.equal(tabAfter(tabs, "b", "Home"), "a");
  assert.equal(tabAfter(tabs, "a", "End"), "c");
  assert.equal(tabAfter(tabs, "a", "Enter"), null);
  assert.equal(tabAfter(tabs, "z", "ArrowRight"), null);
  // (the order of the list in the page)
  const html = readFileSync(new URL("../static/index.html", import.meta.url), "utf8");
  assert.deepEqual(
    [...SETTINGS_TABS],
    [...html.matchAll(/data-settings-tab="([a-z]+)"/g)].map((match) => match[1]),
  );
  for (const tab of ["world", "garage", "features", "graphics", "sound", "accessibility", "agents", "backup"])
    assert.ok(SETTINGS_TABS.includes(tab), tab);
  assert.deepEqual([...INSIGHTS_TABS], ["pilot", "incidents", "coach", "eyes", "log", "trip"]);
});

await test("the drawer summary counts incidents and shows a qualified score", () => {
  assert.equal(insightsSummary({}), "No incidents");
  assert.equal(insightsSummary({ collisions: 1 }), "1 incident");
  assert.equal(insightsSummary({ collisions: 1, failed_to_yield: 2, stop_signs_run: Number.NaN }), "3 incidents");
  assert.equal(insightsSummary({ red_lights_run: -4 }, 91.6), "No incidents · score 92");
  assert.equal(insightsSummary(undefined, null), "No incidents");
});

await test("route progress is a clamped whole percentage, or null without a route", () => {
  assert.equal(routeProgress(250, 1000), 75);
  assert.equal(routeProgress(1200, 1000), 0);
  assert.equal(routeProgress(-5, 1000), 100);
  assert.equal(routeProgress(10, 0), null);
  assert.equal(routeProgress(null, 1000), null);
});

await test("the minimap's scale bar picks a round length near a quarter of the view", () => {
  const bar = scaleBar(175 / 220, 220);
  assert.equal(bar.metres, 50);
  assert.ok(Math.abs(bar.px - 50 / (175 / 220)) < 1e-9);
  assert.equal(scaleBar(350 / 220, 220).metres, 100);
  assert.equal(scaleBar(0, 220), null);
  assert.deepEqual([...FOLLOW_SPANS_M], [90, 175, 350]);
});

await test("the minimap backing store follows the pixel ratio, capped", () => {
  assert.equal(minimapPixelRatio(undefined), 1);
  assert.equal(minimapPixelRatio(0.5), 1);
  assert.equal(minimapPixelRatio(2), 2);
  assert.equal(minimapPixelRatio(4), 3);
  assert.equal(minimapPixelRatio(Number.NaN), 1);
});

await test("notices stay up long enough to read, never shorter than asked", () => {
  assert.equal(noticeHoldMs("PAUSED", 700), 840);
  assert.equal(noticeHoldMs("GAMEPAD CONNECTED", 3500), 3500);
  assert.equal(noticeHoldMs("Could not start the suggested drive. No route here. Choose another street.", 2500), 3480);
  assert.equal(noticeHoldMs("word ".repeat(80), 900), 8000);
  assert.equal(noticeHoldMs("", 900), 900);
  assert.equal(noticeHoldMs(null, Number.NaN), 900);
});

// A fetch that answers only when aborted, as a stalled server would.
const stalled = async (_path, { signal }) =>
  new Promise((_resolve, reject) => {
    if (signal.aborted) reject(signal.reason);
    else signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
globalThis.document ??= { querySelector: () => null };

await test("a request with a timeout fails with a message once the time is up", async () => {
  globalThis.fetch = stalled;
  await assert.rejects(api("/api/route", {}, { timeoutMs: 5 }), /took too long to answer/);
});

await test("the caller's own cancellation still wins over the timeout, silently", async () => {
  globalThis.fetch = stalled;
  const controller = new AbortController();
  const reason = new DOMException("cancelled", "AbortError");
  const pending = api("/api/route", {}, { signal: controller.signal, timeoutMs: 1000 });
  controller.abort(reason);
  await assert.rejects(pending, (error) => error === reason);
  const early = new AbortController();
  early.abort(reason);
  await assert.rejects(api("/api/route", {}, { signal: early.signal, timeoutMs: 1000 }), (error) => error === reason);
});

await test("a request that answers in time is unchanged by its timeout", async () => {
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ ok: 1 }) });
  assert.equal((await api("/api/status", undefined, { timeoutMs: 1000 })).ok, 1);
});

await test("route lookups ask for the routing timeout and report it", async () => {
  let asked = null;
  let shown = "";
  const routes = new RouteRequest({
    request: async (_path, _payload, options) => {
      asked = options.timeoutMs;
      throw new Error("The simulator took too long to answer. Try again.");
    },
    payload: () => ({}),
    install: () => {},
    show: (text) => {
      shown = text;
    },
  });
  assert.equal(await routes.choose([1, 2]), false);
  assert.equal(asked, ROUTE_TIMEOUT_MS);
  assert.equal(shown, "Routing failed. The simulator took too long to answer. Try again.");
});

await test("a route goes to whoever installs it with who drives it", async () => {
  const installed = [];
  const routes = new RouteRequest({
    request: async () => ({}),
    payload: () => ({}),
    install: (...given) => installed.push(given),
    show: () => {},
  });
  const route = {
    polyline: [
      [0, 0],
      [3, 4],
    ],
    edges: ["a"],
  };
  await routes.choose([1, 2], { route, title: "Shoreline", check: false, manual: true });
  await routes.choose([1, 2], { route, title: "Shoreline", check: false });
  assert.deepEqual(
    installed.map(([, , title, how]) => [title, how.manual === true]),
    [
      ["Shoreline", true],
      ["Shoreline", false],
    ],
  );
});
