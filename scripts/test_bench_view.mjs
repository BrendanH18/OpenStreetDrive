import { readFileSync } from "node:fs";
import assert, { assertFields, same } from "./safe_assert.mjs";
import { names, readFixturePack } from "./drive_lab_maps.mjs";
import {
  benchmarkDownloadName,
  comparisonIssue,
  routeMatches,
  validateRunInputs,
} from "../static/js/bench/view-options.js";
import { heldoutPlan, HELDOUT_DEFAULT } from "../static/js/bench/heldout.js";

const config = {
  map: "kitsilano",
  brain: "rules",
  bbox: [1, 2, 3, 4],
  pack: "6",
  weather: "dry",
  count: 12,
  npcs: 40,
  seed: 1,
  mode: "lockstep",
};
const tags = { length_m: 900, signals: 2, stops: 1, lefts: 1, rights: 0 };
const run = {
  config,
  suite_version: "custom",
  results: [
    { id: "s1-1", tags, arrived: true, time_s: 100 },
    { id: "s1-2", tags: { ...tags, length_m: 800 } },
  ],
};
assert.equal(comparisonIssue(run, { ...run, config: { ...config, brain: "cautious" } }), null);
for (const [change, expected] of [
  [{ bbox: [0, 2, 3, 4] }, "map"],
  [{ pack: "7" }, "map pack"],
  [{ npcs: 0 }, "traffic"],
  [{ mode: "realtime" }, "clock mode"],
  [{ weather: "rain" }, "weather"],
  [{ features: "city" }, "world"],
  [{ track: "open" }, "track"],
  [{ park: true }, "parking"],
  [{ heldout: true }, "held-out policy"],
  [{ seed: 2 }, "suite seed"],
  [{ count: 2 }, "route count"],
  [{ hour: 9 }, "hour"],
  [{ without: ["ice"] }, "feature exclusions"],
])
  assert.ok(comparisonIssue(run, { ...run, config: { ...config, ...change } }).includes(expected));
assert.match(comparisonIssue(run, { ...run, results: [{ id: "s1-1" }] }), /completed routes/);
assert.equal(comparisonIssue(run, { ...run, results: run.results.toReversed() }), null);
const changedRoute = { id: "s1-1", tags: { ...tags, lefts: 2 } };
assert.match(comparisonIssue(run, { ...run, results: [changedRoute, run.results[1]] }), /route tags/);
const missingTags = { ...run, results: [{ id: "s1-1" }, run.results[1]] };
assert.match(comparisonIssue(run, missingTags), /route identity unavailable/);
const fingerprinted = { ...missingTags, manifest: { suite: { route_sha: "abcdef" } } };
assert.equal(comparisonIssue(fingerprinted, fingerprinted), null);
assert.match(
  comparisonIssue(fingerprinted, { ...run, manifest: { suite: { route_sha: "123456" } } }),
  /route fingerprints/,
);
const subset = (sha, results = run.results) => ({
  ...run,
  results,
  manifest: { suite: { route_sha: sha, only: true } },
});
assert.equal(comparisonIssue(subset("abcdef"), subset("123456")), null);
assert.match(comparisonIssue(subset("abcdef"), subset("123456", [changedRoute, run.results[1]])), /route tags/);
assert.match(comparisonIssue({ ...run, stopped: true }, { ...run, stopped: true }), /stopped before its suite/);
assert.match(comparisonIssue(run, { ...run, config: { ...config, stopped: true } }), /stopped before its suite/);
// (a suite that generated fewer routes than requested, and finished them all, still compares)
const shortSuite = { ...run, config: { ...config, completed: run.results.length, count: run.results.length + 1 } };
assert.equal(comparisonIssue(shortSuite, shortSuite), null);
assert.match(comparisonIssue(run, { ...run, suite_version: "v1" }), /suite v1/);
assert.equal(heldoutPlan("constructor"), HELDOUT_DEFAULT);
assert.doesNotThrow(() => validateRunInputs(config, ["dry"]));
for (const [change, expected] of [
  [{ count: 0 }, /Scenarios/],
  [{ npcs: NaN }, /Traffic/],
  [{ seed: -1 }, /Suite seed/],
  [{ mode: "typo" }, /clock/],
  [{ weather: "typo" }, /weather/],
])
  assert.throws(() => validateRunInputs({ ...config, ...change }, ["dry"]), expected);
assert.doesNotThrow(() => validateRunInputs({ ...config, heldout: true, count: NaN, seed: NaN }, ["dry"]));
assert.doesNotThrow(() => validateRunInputs({ ...config, count: 61, npcs: 121 }, ["dry"]));
assert.ok(routeMatches(" S1-2 red ", { id: "s1-2" }, { failures: ["red light"] }));
assert.ok(routeMatches("overlap", { id: "s1-2" }, { simulation_error: "overlap failure" }));
assert.ok(!routeMatches("s1-1", { id: "s1-2" }, {}));
assert.equal(
  benchmarkDownloadName({ ...config, brain: "llm:one", heldout: true }, "csv"),
  "jev-benchmark-kitsilano-llm-one-bare-dry-heldout.csv",
);

const key = "jev-demo-runs";
const storage = new Map();
let capacity = Infinity;
globalThis.localStorage = {
  getItem: (name) => storage.get(name),
  setItem(name, value) {
    if (name === key && JSON.parse(value).length > capacity)
      throw new DOMException("Storage full", "QuotaExceededError");
    storage.set(name, value);
  },
};
const originalDate = Date.now;
const savedRun = { config, summary: { pass_rate: 1 }, results: [{ id: "s1-2" }] };
const { demoApi } = await import("../static/js/demo/api.js");
const saveDemo = (changes) => demoApi("/api/bench/save", { ...savedRun, ...changes });
const demoRuns = async (query = "") => (await demoApi(`/api/bench/runs${query}`)).runs;
const replace = { replace_oldest: true };
try {
  Date.now = () => 1234;
  await assert.rejects(saveDemo({ config: [] }), /requires a config/);
  await assert.rejects(saveDemo({ results: [null] }), /agree on suite_version/);
  const first = await saveDemo();
  const second = await saveDemo();
  assert.notEqual(first.name, second.name);
  assert.equal(first.saved, first.name);
  const runs = await demoRuns("?summary=1");
  assert.equal(runs[0].saved_at, new Date(1234).toISOString());
  assert.equal(runs[0].results, undefined);
  assert.equal((await demoApi(`/api/bench/runs?name=${second.name}`)).results.length, 1);
  const recorded = JSON.parse(storage.get(key));
  storage.set(key, JSON.stringify([null, { name: "broken" }, ...recorded, ...recorded]));
  assert.equal((await demoRuns()).length, 2);
  storage.set(key, "{}");
  assert.equal((await demoRuns()).length, 0);
  storage.set(key, JSON.stringify(recorded));
  // A full storage below the ten-run cap keeps the saved runs unless the user agrees to remove them.
  capacity = 2;
  const full = storage.get(key);
  await assert.rejects(
    saveDemo(),
    (error) => error.code === "storage_full" && /2 saved runs were kept/.test(error.message),
  );
  assert.equal(storage.get(key), full);
  const third = await saveDemo(replace);
  assert.deepEqual(third.removed, [first.name]);
  assert.deepEqual(
    (await demoRuns()).map((r) => r.name),
    [third.name, second.name],
  );
  assert.equal((await demoApi(`/api/bench/runs?name=${third.name}`)).replace_oldest, undefined);
  // (at the ten-run cap, the run past the cap is named with those removed for room)
  const ten = Array.from({ length: 10 }, (_, i) => ({ ...savedRun, name: `old-${i}`, saved_at: "x" }));
  storage.set(key, JSON.stringify(ten));
  capacity = 9;
  const eleventh = await saveDemo(replace);
  assert.deepEqual(eleventh.removed, ["old-8", "old-9"]);
  capacity = 0;
  const snapshot = storage.get(key);
  await assert.rejects(saveDemo(), /storage is full/);
  await assert.rejects(saveDemo(replace), /exceeds available demo storage/);
  assert.equal(storage.get(key), snapshot);
} finally {
  Date.now = originalDate;
}

const bbox = [-123.17, 49.26, -123.15, 49.27];
let requests = 0;
globalThis.fetch = async () => {
  requests++;
  if (requests === 1) return new Response("unavailable", { status: 503 });
  if (requests === 2) return new Response("malformed");
  return Response.json([{ id: "kitsilano", bbox, name: "Kitsilano", city: "Vancouver", utc_offset: -7 }]);
};
await assert.rejects(demoApi("/api/not-shipped"), /needs the local app/);
assert.equal(requests, 0);
await assert.rejects(demoApi("/api/maps"), /catalog\.json.*503/);
await assert.rejects(demoApi("/api/maps"), /read.*catalog\.json/);
assert.equal((await demoApi("/api/maps")).maps.length, 1);

const page = readFileSync(new URL("../static/bench.html", import.meta.url), "utf8");
for (const id of ["bench-search", "bench-save", "bench-diagnostics", "cover"]) assert.ok(page.includes(`id="${id}"`));
assert.match(page, /value="cautious"/);
assert.match(page, /id="status"[^>]*role="status"/);
assert.match(page, /id="run"[^>]*disabled/);
// Add the benchmark form and table operations to the shared DOM and download fixture.
const { Element, blobs, copied } = await import("./k3_you-vs-models_dom.mjs");
class Control extends Element {
  rows = [];
  classList = { add() {} };
  value = "";
  disabled = false;
  checked = false;

  get options() {
    return this.children;
  }
  replaceChildren(...children) {
    this.children = children;
    this.onReplace?.();
  }
  dispatchEvent({ type }) {
    return this.listeners[type]?.({ target: this });
  }
  click() {
    return this.listeners.click?.();
  }
  cloneNode() {
    return Object.assign(new Control(), this);
  }
  querySelector() {
    return null;
  }
}

const controls = new Map();
const element = (selector) => {
  if (!controls.has(selector)) controls.set(selector, new Control());
  return controls.get(selector);
};
document.querySelector = (selector) => (selector.startsWith("meta") ? controls.get(selector) : element(selector));
document.createElement = (tag) => new Control(tag);
element("#brain").querySelector = () => new Element();
element("#features").value = "bare";
const opened = [];
globalThis.window = { open: (url) => opened.push(url) };
globalThis.location = { search: "" };
const pack = readFixturePack(names.kitsilano, { utc: -7 });
pack.coast = JSON.parse(readFileSync(new URL(`../data/maps/${names.kitsilano}.coast.v1.json`, import.meta.url)));
pack.parcels = JSON.parse(readFileSync(new URL(`../data/maps/${names.kitsilano}.parcels.v1.json`, import.meta.url)));
pack.routing_bbox = bbox;
assert.equal(pack.coast?.name, names.kitsilano);
assert.equal(pack.parcels?.name, names.kitsilano);
assert.ok(!Object.keys(pack).some((layer) => /^v\d+$/.test(layer)), "unexpected version layer in /api/map");
const { MapData } = await import("../static/js/map/mapdata.js");
const { browserRoute } = await import("../static/js/demo/routing.js");
const map = new MapData(pack);
const saves = [];
let runs = [];
let modelCalls = 0;
let routeRequests = 0;
let saveFailed = false;
let routeGate;
let routeSignal;
let comparisons = 0;
const comparison = Promise.withResolvers();
const report = {
  ...run,
  stopped: "interrupted",
  manifest: { suite: { route_sha: "fixture" } },
};
function routesFor(body) {
  const route = browserRoute(map, body.from, body.to, body);
  return { routes: route ? [route] : [] };
}
globalThis.fetch = async (path, options) => {
  if (path === "/api/status")
    return Response.json({ npcs: 40, map: { id: "kitsilano", name: "kitsilano", label: "Kitsilano" } });
  if (path === "/api/map") return Response.json(pack);
  if (path === "/api/maps") return Response.json({ maps: [{ id: "kitsilano", name: "Kitsilano", city: "Vancouver" }] });
  if (path === "/api/bench/runs?summary=1") return Response.json({ runs });
  if (path === "/api/bench/runs?name=older") return Response.json({ ...saves.at(-1), name: "older" });
  if (path === "/api/bench/runs?name=valid") return Response.json(report);
  if (path === "/api/bench/runs?name=invalid")
    return Response.json({ ...report, results: [report.results[0], report.results[0]] });
  if (path === "/api/bench/runs?name=baseline") {
    comparisons++;
    await comparison.promise;
    return Response.json(report);
  }
  if (path === "/api/bench/save") {
    const body = JSON.parse(options.body);
    saves.push(body);
    if (saveFailed) return Response.json({ error: "Storage unavailable" }, { status: 503 });
    const { config, summary, suite_version } = body;
    runs = ["current", "older"].map((name, i) => ({
      name,
      config,
      summary,
      suite_version,
      saved_at: new Date(2000 - i * 1000).toISOString(),
    }));
    return Response.json({ name: "current", saved: "current.json" });
  }
  if (path === "/api/llm/decide") {
    modelCalls++;
    const { tick, epoch, expect } = JSON.parse(options.body);
    const answer = Object.fromEntries(Object.entries(expect).map(([key, choices]) => [key, choices[0]]));
    return Response.json({ tick, epoch, answer, meta: { model: "recorded-A", latency_ms: 10 } });
  }
  if (path === "/api/route") {
    routeRequests++;
    routeSignal = options.signal;
    if (routeGate) await routeGate.promise;
    return Response.json(routesFor(JSON.parse(options.body)));
  }
  throw new Error(`Unexpected request ${path}`);
};
const runButton = element("#run");
const status = element("#status");
const oneRoute = { count: 1, npcs: 0 };
runButton.disabled = true;
await import("../static/js/bench/main.js");
const bench = window.__bench;
for (let frame = 0; runButton.disabled && frame < 50; frame++) await new Promise(setImmediate);
assert.equal(runButton.disabled, false);
element("#npcs").valueAsNumber = 121;
element("#seed").valueAsNumber = 1;
element("#mode").value = "lockstep";
element("#weather").value = "dry";
for (const [count, error] of [
  [61, /Scenarios must be a whole number from 1 to 60/],
  [1, /Traffic must be a whole number from 0 to 120/],
]) {
  element("#count").valueAsNumber = count;
  runButton.click();
  await new Promise(setImmediate);
  assert.match(status.textContent, error);
}

const recording = (options) => ({
  format: "jev-model-recording/1",
  header: { driver: "jev", bench: { ...options, seed: 1, weather: "dry" } },
});
const tape = recording(oneRoute);
tape.header.heldout = true;
await assert.rejects(bench.run({ replay: tape, save: false }), /Held-out routes cannot be replayed/);
for (const selection of [{ heldout: true }, { seed: HELDOUT_DEFAULT.seeds[0] }])
  await assert.rejects(bench.run({ ...selection, diagnostics: true, brain: "rules", record: true }), /diagnostics/);
assert.equal(routeRequests, 0);
const replay = { ...recording({ count: 61, npcs: 121 }), scenarios: { "s1-1": run.results[0] } };
const replayPending = bench.run({ replay, save: false });
assert.equal(bench.stop(), true);
const replayed = await replayPending;
assertFields(replayed.config, { count: 61, npcs: 121 });
assert.equal(replayed.stopped, true);

await assert.rejects(bench.run({ brain: "not-installed" }), /unavailable/);
assert.equal(runButton.textContent, "Run");

const openFile = (name, text) => element("#bench-file").listeners.change({ target: { files: [{ name, text }] } });
function startSlowRead() {
  const { promise, resolve, reject } = Promise.withResolvers();
  const opening = openFile("late.json", () => promise);
  return async (fail = false) => {
    const previous = bench.last;
    const message = status.textContent;
    if (fail) reject(new Error("stale read failed"));
    else resolve(JSON.stringify(report));
    await opening;
    same(bench.last, previous);
    assert.equal(status.textContent, message);
  };
}
const beforeRun = startSlowRead();
routeGate = Promise.withResolvers();
const pending = bench.run(oneRoute);
assert.equal(element("#bench-map").disabled, true);
await assert.rejects(bench.run(), /already running/);
await beforeRun();
assert.equal(bench.stop(), true);
assert.equal(routeSignal.aborted, true);
routeGate.resolve();
const stopped = await pending;
assert.equal(stopped.stopped, true);
assert.equal(stopped.results.length, 0);
assert.equal(element("#bench-map").disabled, false);
assert.equal(runButton.disabled, false);
assert.equal(saves.length, 0);
const tbody = element("#results tbody");
const watches = () => tbody.every("watch");
function checkWatch(brain) {
  tbody.one("watch").click();
  const drive = JSON.parse(storage.get("jev-fsd-replay"));
  assert.equal(drive.brain, brain);
  assert.ok(drive.scenario.route.polyline.length > 0);
  assert.equal(new URL(opened.pop()).searchParams.get("replay"), drive.watchId);
  storage.delete("jev-fsd-replay");
}
const beforeCompletion = startSlowRead();
const completed = await bench.run({ ...oneRoute, brain: "cautious", track: "open", diagnostics: true, save: false });
assert.equal(completed.results.length, 1);
assert.equal(element("#bench-match").disabled, false);
assert.equal(element("#bench-settings").disabled, false);
await beforeCompletion();
checkWatch("cautious");
assert.match(status.textContent, /1\/1 planned/);
assert.ok(completed.results[0].diagnostics.final);
assert.ok(Number.isFinite(completed.results[0].flagged_choices));
assert.equal(saves.length, 0);
const filter = (value) => {
  const search = element("#bench-search");
  search.value = value;
  search.listeners.input();
};
filter("no-such-route");
assert.equal(element("#bench-csv").disabled, true);
filter(completed.results[0].id);
assert.equal(element("#bench-csv").disabled, false);
filter("");
const beforeFile = startSlowRead();
await openFile("new.json", async () => JSON.stringify(report));
assert.equal(status.textContent, "Viewing new.json");
await beforeFile();
const saved = element("#saved-run");
const selectSaved = (name) => {
  saved.value = name;
  return saved.dispatchEvent(new Event("change"));
};
const beforeSelection = startSlowRead();
await selectSaved("valid");
assert.match(status.textContent, /Viewing saved run valid/);
await beforeSelection(true);
await selectSaved("invalid");
assert.match(status.textContent, /missing or repeated route ID/);
function download(selector) {
  element(selector).click();
  return blobs.pop().text();
}
const exported = JSON.parse(await download("#bench-json"));
assert.equal(exported.stopped, report.stopped);
assert.equal(exported.manifest.suite.route_sha, "fixture");
const [firstRoute, secondRoute] = bench.last.suite;
firstRoute.tags = { ...tags, length_m: 777 };
secondRoute.tags = null;
const csv = await download("#bench-csv");
// The displayed tags follow the scenario. Pace uses the recorded 900 m in 100 s at a reference 50 km/h.
assert.match(csv, /^s1-1,,,,777,2,1,1,0,1,64\.8,/m);
assert.match(csv, /^s1-2,,,,800,2,1,1,0,/m);
assert.equal(bench.last.results[0].tags.length_m, 900);
for (const [i, route] of bench.last.suite.entries()) route.tags = bench.last.results[i].tags;
bench.last.stopped = false;
const compare = element("#compare");
compare._runs = [{ name: "baseline", summary: {} }];
compare.value = "baseline";
compare.listeners.change();
compare.listeners.change();
assert.equal(comparisons, 1);
comparison.resolve();
await new Promise(setImmediate);
assert.match(element("#comparison-note").textContent, /stopped before its suite/);
compare.listeners.change();
assert.equal(comparisons, 1);
saveFailed = true;
let prompts = 0;
const failedSave = await bench.run({ ...oneRoute, confirmReplace: () => ++prompts > 0 });
assert.equal(prompts, 0);
assert.equal(saves.length, 1);
assert.ok(!Object.hasOwn(saves[0], "replace_oldest"));
assert.equal(failedSave.saved, null);
assert.equal(failedSave.results.length, 1);
assert.match(status.textContent, /Could not save benchmark: Storage unavailable.*available to download/);
assert.equal(element("#bench-json").disabled, false);
saveFailed = false;
compare.value = "";
compare.listeners.change();

// Take the three exports at the same render, when the first result is in and the second is still pending.
let prefix;
tbody.onReplace = () => {
  const state = bench.last;
  if (state.complete || state.results.length !== 1) return;
  tbody.onReplace = null;
  assert.equal(element("#bench-match").disabled, true);
  assert.equal(element("#bench-settings").disabled, true);
  prefix = Promise.all([download("#bench-json"), download("#bench-markdown"), element("#bench-copy-md").click()]);
};
const finished = await bench.run({ count: 2, npcs: 0, jobs: 1 });
const [json, markdown] = await prefix;
const partial = JSON.parse(json);
assert.equal(partial.config.count, 2);
assert.equal(partial.results.length, 1);
assert.equal(partial.suite_version, "custom");
assert.equal(partial.results[0].suite_version, "custom");
assert.equal(partial.stopped, "exported while running");
for (const text of [markdown, copied.pop()]) {
  assert.match(text, /of 1 route passed.*suite custom/);
  assert.match(text, /Stopped early: exported while running/);
}
assert.equal(finished.results.length, 2);
assert.equal(finished.stopped, undefined);
const live = bench.last;
assertFields(live, { name: "current", saved_at: runs[0].saved_at });
assert.equal(saved.value, "current");
// Clearing the selector leaves the current run on screen. It still cannot match itself.
await selectSaved("");
element("#bench-match").click();
assert.equal(compare.value, "older");
await new Promise(setImmediate);
checkWatch("rules");

// Recheck a retained Watch button for a model driver and for a single marked result elsewhere in the run.
const retained = tbody.one("watch");
same(bench.last, live);
for (const scenario of live.suite) scenario.route = {};
for (const brain of ["llm:stub", "rules"]) {
  live.config.brain = brain;
  live.results[1].heldout = brain === "rules";
  retained.click();
  filter("");
  assert.equal(storage.has("jev-fsd-replay"), false);
  assert.equal(opened.length, 0);
  assert.equal(watches().length, 0);
}

// Replay must retain the recorded identity even after the endpoint changes.
const { registerLlmAgents } = await import("../static/js/brain/llm.js");
const stub = { id: "llm:stub", name: "stub", label: "Stub", model: "recorded-A", endpoint: "stub://a", usable: true };
registerLlmAgents({ endpoints: [stub] });
const recorded = await bench.run({ ...oneRoute, brain: stub.id, record: true, save: false });
assert.ok(modelCalls > 0);
modelCalls = 0;
registerLlmAgents({ endpoints: [{ ...stub, model: "current-B", endpoint: "stub://b" }] });
const replayResult = await bench.run({ replay: recorded.recording.data });
assert.ok(replayResult.results[0].model_recording.served > 0);
assert.equal(modelCalls, 0);
assert.equal(watches().length, 0);
assert.equal(saves.at(-1).config.model, stub.model);
assert.match(element("#bench-conditions").textContent, /recorded-A/);

// Use real demo storage so consent is tested at the point the previous run would disappear.
element('meta[name="jev-demo"]');
globalThis.fetch = async (url) => {
  assert.match(String(url), /kitsilano\.json$/);
  return Response.json(pack);
};
const full = JSON.stringify([{ ...savedRun, name: "existing" }]);
storage.set(key, full);
capacity = 1;
element("#brain").value = "rules";
element("#track").value = "guarded";
element("#npcs").valueAsNumber = 0;
element("#bench-save").checked = true;
for (const consent of [false, true]) {
  prompts = 0;
  window.confirm = () => {
    prompts++;
    return consent;
  };
  runButton.click();
  for (let frame = 0; runButton.textContent === "Stop" && frame < 500; frame++) await new Promise(setImmediate);
  assert.equal(runButton.textContent, "Run", status.textContent);
  assert.equal(prompts, 1, status.textContent);
  assert.equal(storage.get(key) === full, !consent);
}
process.exit(0);
