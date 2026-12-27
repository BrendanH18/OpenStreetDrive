import { readFileSync } from "node:fs";
import { FrameRate, driveReportText, pilotTotals, sparkPoints, vehicleDetails } from "../static/js/ui/hud-extras.js";
import { INSIGHTS_TABS } from "../static/js/ui/hud-layout.js";
import { HUD_THEMES, isDaylight, lookAttributes, resolveTheme } from "../static/js/ui/hud-look.js";
import { edgePointer, mapPoint, zoomButtons } from "../static/js/ui/minimap-tools.js";
import {
  PINNED_MAX,
  Places,
  RECENT_MAX,
  addRecent,
  isPinned,
  placeRows,
  togglePin,
  validPlaces,
} from "../static/js/ui/places.js";
import { test } from "./named_checks.mjs";
import assert, { assertFields } from "./safe_assert.mjs";
import { memoryStorage as memory } from "../static/tests/storage-fixtures.js";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const html = read("static/index.html");
const css = read("static/css/hud-extras.css");
const extras = read("static/js/ui/hud-extras.js");

const close = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const place = (x, y, name = "") => ({ x, y, name });
const placeNames = (rows) => rows.map((p) => p.name);

test("recent destinations keep the last five, newest first, without repeats", () => {
  let recents = [];
  for (let i = 0; i < 7; i++) recents = addRecent(recents, place(i * 100, 0, `Place ${i}`));
  assert.equal(recents.length, RECENT_MAX);
  assert.deepEqual(placeNames(recents), ["Place 6", "Place 5", "Place 4", "Place 3", "Place 2"]);
  // (the same spot again, a few metres off, moves to the front)
  recents = addRecent(recents, place(404, 3, "Place 4 again"));
  assert.deepEqual(placeNames(recents), ["Place 4 again", "Place 6", "Place 5", "Place 3", "Place 2"]);
  const before = structuredClone(recents);
  assert.deepEqual(addRecent(recents, { x: NaN, y: 0 }), before);
  assert.deepEqual(validPlaces([place(1.23456, 2), { x: "a", y: 1 }, null], 5), [{ x: 1.2, y: 2, name: "" }]);
});

test("a nearby place toggles the same pin", () => {
  let [pinned, on] = togglePin([], place(10, 20, "Home"));
  assert.equal(on, true);
  assert.equal(isPinned(pinned, place(12, 21)), true);
  assert.equal(isPinned(pinned, place(100, 21)), false);
  [pinned, on] = togglePin(pinned, place(11, 20));
  assert.equal(on, false);
  assert.equal(pinned.length, 0);
});

test("the list shows saved places first, then recents, each with its distance from the car", () => {
  const pinned = [place(300, 400, "Home")];
  const recents = [place(302, 401, "Home again"), place(0, 100, "Shop")];
  const rows = placeRows(recents, pinned, { x: 0, y: 0 });
  assert.deepEqual(
    rows.map((r) => [r.name, r.pinned, Math.round(r.distance)]),
    [
      ["Home", true, 500],
      ["Shop", false, 100],
    ],
  );
  assert.equal(placeRows(recents, pinned)[0].distance, null);
});

test("tabs keep each other's saved places and recent edits on the same map", () => {
  const storage = memory();
  const open = (map = "kitsilano") => new Places(map, { storage });
  const names = (map) => placeNames(open(map).rows());
  const first = open();
  const second = open();
  const beach = place(500, 20, "Beach");
  assert.equal(first.toggle(beach), true);
  second.visit(place(10, 20, "Yew Street"));
  assert.deepEqual(names(), ["Beach", "Yew Street"]);
  const other = open("ottawa");
  assert.equal(other.rows().length, 0);
  other.visit(place(1, 2, "Bank Street"));
  assert.deepEqual(first.toggleResult(place(90, 20, "Home")), {
    changed: true,
    on: true,
    persisted: true,
    full: false,
  });
  assert.deepEqual(names(), ["Beach", "Home", "Yew Street"]);
  assert.equal(second.clearRecents(), true);
  assert.equal(second.clearRecents(), false);
  assert.deepEqual(names(), ["Beach", "Home"]);
  assert.equal(first.toggle(beach), false);
  assert.deepEqual(names(), ["Home"]);
  for (let i = 1; i <= 7; i++) assert.equal(second.toggle(place(i * 100, 100)), true);
  assert.deepEqual(first.toggleResult(beach), { changed: false, on: false, persisted: false, full: true });
  assert.equal(first.pinned.length, PINNED_MAX);
  assert.deepEqual(first.pinned, second.pinned);
  assert.deepEqual(open().pinned, second.pinned);
  assert.deepEqual(names("ottawa"), ["Bank Street"]);
});

test("blocked storage keeps edits for this visit", () => {
  const blocked = () => {
    throw new Error("blocked");
  };
  const temporary = new Places("kitsilano", { storage: { getItem: blocked, setItem: blocked } });
  const home = place(100, 0, "Home");
  assert.equal(temporary.visit(place(1, 1, "Here")), false);
  assert.deepEqual(temporary.toggleResult(home), { changed: true, on: true, persisted: false, full: false });
  assert.deepEqual(placeNames(temporary.rows()), ["Home", "Here"]);
  assert.equal(temporary.clearRecents(), true);
  assert.deepEqual(temporary.toggleResult(home), { changed: true, on: false, persisted: false, full: false });
  assert.deepEqual(temporary.rows(), []);
});

test("the pointer sits on the map's edge toward a destination outside the view", () => {
  const ego = { x: 0, y: 0, psi: 0 }; // (heading east)
  const view = { span: 200, northUp: false };
  // (in view: no pointer)
  assert.equal(edgePointer(ego, { x: 50, y: 0 }, view), null);
  // (far ahead: at the top edge, pointing up)
  const ahead = edgePointer(ego, { x: 1000, y: 0 }, view);
  assert.equal(close(ahead.u, 0.5), true);
  assert.equal(close(ahead.v, 0.08), true);
  assertFields(ahead, { angle: 0, distance: 1000 });
  // (to the car's right, which is south when heading east: the right edge)
  const right = edgePointer(ego, { x: 0, y: -1000 }, view);
  assert.equal(close(right.u, 0.92), true);
  assert.equal(close(right.v, 0.64), true);
  assert.equal(right.angle, 90);
  // (behind: the bottom edge)
  const behind = edgePointer(ego, { x: -1000, y: 0 }, view);
  assert.equal(close(behind.v, 0.92), true);
  assert.equal(behind.angle, 180);
  // (wider insets hold it off the sides and the bottom, and leave the top edge alone)
  const inset = { side: 0.12, bottom: 0.17 };
  assert.equal(close(edgePointer(ego, { x: 0, y: -1000 }, view, inset).u, 0.88), true);
  assert.equal(close(edgePointer(ego, { x: -1000, y: 0 }, view, inset).v, 0.83), true);
  assert.equal(close(edgePointer(ego, { x: 1000, y: 0 }, view, inset).v, 0.08), true);
  // (north up: the car's heading does not turn the map)
  const north = edgePointer({ x: 0, y: 0, psi: 1.2 }, { x: 0, y: 1000 }, { span: 200, northUp: true });
  assert.equal(close(north.u, 0.5), true);
  assert.equal(close(north.v, 0.08), true);
  assert.equal(edgePointer(ego, null, view), null);
  assert.equal(edgePointer(ego, { x: 1, y: 1 }, { span: 0 }), null);
  const inView = mapPoint(ego, { x: 20, y: 0 }, view);
  assert.equal(close(inView.u, 0.5) && close(inView.v, 0.54), true);
});

test("the zoom buttons switch off at the closest and widest views", () => {
  const spans = [120, 200, 400];
  assert.deepEqual(zoomButtons(spans, 120), { in: false, out: true });
  assert.deepEqual(zoomButtons(spans, 200), { in: true, out: true });
  assert.deepEqual(zoomButtons(spans, 400), { in: true, out: false });
  assert.deepEqual(zoomButtons(spans, 999), { in: false, out: false });
  assert.deepEqual(zoomButtons(null, 200), { in: false, out: false });
});

test("the copied report names the place, the car's position, the driver and the page", () => {
  const text = driveReportText({
    world: "Vancouver · Kitsilano",
    ego: { x: 12.34, y: -5.67, psi: Math.PI / 2, v: 10 },
    road: { name: "Yew Street" },
    driver: "Rules",
    t: 95,
    href: "http://localhost:8322/?map=kitsilano",
    userAgent: "TestBrowser/1.0",
  }).split("\n");
  assert.deepEqual(text, [
    "Drive: Vancouver · Kitsilano",
    "Car: x 12.3 m, y -5.7 m, heading 90°, 36 km/h",
    "Street: Yew Street",
    "Driver: Rules",
    "Drive time: 1:35",
    "Page: http://localhost:8322/?map=kitsilano",
    "Browser: TestBrowser/1.0",
  ]);
  assert.equal(driveReportText({}), "Drive: OpenStreetDrive");
});

test("the latency trend draws its points left to right inside its box", () => {
  assert.equal(sparkPoints([100]), "");
  assert.equal(sparkPoints(null), "");
  const points = sparkPoints([100, 200, 50, NaN, 400])
    .split(" ")
    .map((p) => p.split(",").map(Number));
  assert.equal(points.length, 4);
  assert.equal(points[0][0], 0);
  assert.equal(points.at(-1)[0], 120);
  assert.equal(points.at(-1)[1], 1); // (the slowest decision is at the top)
  assert.equal(
    points.every(([x, y]) => x >= 0 && x <= 120 && y >= 1 && y <= 23),
    true,
  );
});

test("the pilot's totals give the 95th percentile, the fallback share and the count", () => {
  assert.equal(pilotTotals([], {}, 0), "");
  assert.equal(pilotTotals([100, 120], { decisions: 2 }, 0), "0% fallbacks · 2 decisions");
  const ms = [44, 51, 49, 2000, 47, 52, 48, 50, 40, 43, 45, 800, 41, 42, 53, 54, 46, 55, 57, 56, 58];
  const line = pilotTotals(ms, { decisions: 40, tokens: 12345 }, 2);
  assert.equal(line, "p95 800 ms · 5% fallbacks · 40 decisions · 12,345 tokens");
  assert.equal(pilotTotals(Array(5).fill(1500), { decisions: 5 }), "p95 1.50 s · 0% fallbacks · 5 decisions");
});

test("the frame rate follows the frames and ignores a stall", () => {
  const rate = new FrameRate();
  assert.equal(rate.sample(0), null);
  for (let i = 0; i < 240; i++) rate.sample(1 / 60);
  assert.equal(Math.round(rate.fps), 60);
  rate.sample(5); // (a tab left in the background)
  assert.equal(Math.round(rate.fps), 60);
  for (let i = 0; i < 240; i++) rate.sample(1 / 30);
  assert.equal(Math.round(rate.fps), 30);
});

test("the garage lists a vehicle's dimensions and its turning circle", () => {
  const rows = vehicleDetails({ length: 4.5, width: 1.85, wheelbase: 2.7, mass: 1500, maxSteer: 0.6 });
  assert.deepEqual(rows.slice(0, 4), [
    ["Length", "4.50 m"],
    ["Width", "1.85 m"],
    ["Wheelbase", "2.70 m"],
    ["Mass", "1,500 kg"],
  ]);
  assert.deepEqual(rows[4], ["Turning circle", `${((2 * 2.7) / Math.sin(0.6)).toFixed(1)} m`]);
  assert.deepEqual(vehicleDetails(null), []);
  // (a garage model, with its figures under `spec`)
  assert.deepEqual(vehicleDetails({ id: "x", spec: { length: 4.08 } }), [["Length", "4.08 m"]]);
  assert.deepEqual(vehicleDetails({ length: 2 }), [["Length", "2.00 m"]]);
});

test("the daylight theme is light by day and dark from 19:00 to 07:00", () => {
  assert.equal(HUD_THEMES.includes("daylight"), true);
  assert.equal(isDaylight(7), true);
  assert.equal(isDaylight(18.9), true);
  assert.equal(isDaylight(19), false);
  assert.equal(isDaylight(3), false);
  assert.equal(isDaylight(NaN), false);
  assert.equal(resolveTheme("daylight", false, true), "light");
  assert.equal(resolveTheme("daylight", true, false), "dark");
  // (the other choices are as they were)
  assert.equal(resolveTheme("dark", true, true), "dark");
  assert.equal(resolveTheme("light", false, false), "light");
  assert.equal(resolveTheme("system", true, false), "light");
  assert.equal(resolveTheme("system", false, true), "dark");
  assert.equal(
    lookAttributes({ scale: "standard", surface: "glass", theme: "daylight" }, false, true)["data-hud-theme"],
    "light",
  );
});

// The ids hud-extras.js looks up: the list given to Object.fromEntries in its constructor.
const lookedUp = [
  ...extras
    .slice(extras.indexOf("this.el = Object.fromEntries("), extras.indexOf("].map((id)"))
    .matchAll(/"([a-z0-9-]+)"/g),
].map((m) => m[1]);
const all = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
const ids = new Set(all);

test("every element hud-extras.js looks up is in the page, once", () => {
  assert.equal(lookedUp.length > 70, true);
  assert.deepEqual(
    lookedUp.filter((id) => all.filter((other) => other === id).length !== 1),
    [],
  );
  assert.equal(new Set(lookedUp).size, lookedUp.length);
});

test("the insights tabs follow keyboard order and Trip has its panel", () => {
  const tabs = [...html.matchAll(/\bdata-insights-tab="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(tabs, INSIGHTS_TABS);
  assert.equal(ids.has("insights-trip"), true);
});

test("the help lists the new keys, and each new setting has its control", () => {
  const help = html.slice(html.indexOf('id="keys-help"'));
  for (const label of ["Cruise control", "Focus mode", "last notice again", "Open or close Settings"])
    assert.equal(help.includes(label), true, label);
  for (const id of ["notice-time", "speed-units", "clock-style", "download-json", "share-drive-link"])
    assert.equal(ids.has(id), true, id);
  for (const value of ["kmh", "mph", "daylight", "hold", "longer"])
    assert.equal(html.includes(`value="${value}"`), true, value);
});

const strip = (text) => text.replace(/\/\*[\s\S]*?\*\//g, "");

test("the page links hud-extras.css after hud.css, and it draws with tokens only", () => {
  const links = [...html.matchAll(/<link rel="stylesheet" href="\/css\/([a-z0-9-]+\.css)">/g)].map((m) => m[1]);
  assert.equal(links.includes("hud-extras.css"), true);
  assert.equal(links.indexOf("hud-extras.css") > links.indexOf("hud.css"), true);
  assert.deepEqual(strip(css).match(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/gi) ?? [], []);
});

test("every token hud-extras.css uses is declared in a stylesheet or set by a script", () => {
  const declared = new Set(
    ["static/css/app.css", "static/css/hud.css", "static/css/a11y.css", "static/css/hud-extras.css"].flatMap((path) =>
      [...strip(read(path)).matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]),
    ),
  );
  // (set from script: the steering mark, the pedal bars and the HUD's opacity)
  const scripted = new Set(["--steer", "--amount", "--hud-opacity"]);
  const used = [...strip(css).matchAll(/var\((--[a-z0-9-]+)/g)].map((m) => m[1]);
  assert.equal(used.length > 20, true);
  assert.deepEqual(
    [...new Set(used)].filter((name) => !declared.has(name) && !scripted.has(name)),
    [],
  );
  for (const name of scripted) assert.equal(extras.includes(`"${name}"`), true, name);
});

test("the extras honour reduced motion and forced colours", () => {
  const app = strip(read("static/css/app.css"));
  const reduced = app.match(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.match(reduced, /body:not\(\.full-motion\)/);
  assert.match(reduced, /\*\s*,[^{}]*\*::before\s*,[^{}]*\*::after\s*\{/);
  assert.match(reduced, /animation:\s*none\s*!important/);
  assert.match(reduced, /transition:\s*none\s*!important/);
  assert.match(reduced, /scroll-behavior:\s*auto\s*!important/);
  assert.equal(css.includes("@media (forced-colors: active)"), true);
});

process.exit(0);
