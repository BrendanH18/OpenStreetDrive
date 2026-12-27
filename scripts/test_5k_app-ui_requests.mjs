import { readFileSync } from "node:fs";
import { setupScenario } from "../static/js/bench/runner.js";
import { api } from "../static/js/common.js";
import { readWatchReplay, saveWatchReplay } from "../static/js/ui/replay-link.js";
import { RouteRequest } from "../static/js/ui/route-request.js";
import { strictMap } from "./drive_lab_maps.mjs";
import assert from "./safe_assert.mjs";

const legacyLink = new URLSearchParams("replay=1");
function store(value) {
  const items = new Map([["jev-fsd-replay", value]]);
  return { getItem: (key) => items.get(key), setItem: (key, raw) => items.set(key, raw) };
}
const badStore = {
  getItem() {
    throw new Error("blocked");
  },
};
assert.equal(readWatchReplay(new URLSearchParams(), badStore), null);
assert.throws(() => readWatchReplay(legacyLink, badStore), /storage is unavailable/);
assert.throws(() => readWatchReplay(legacyLink, store(null)), /no saved drive/);
assert.throws(() => readWatchReplay(legacyLink, store("{broken")), /unreadable/);
assert.throws(() => readWatchReplay(legacyLink, store("null")), /incomplete/);

const map = strictMap("kitsilano");
const recording = new URL("../data/recordings/stub-llm-kitsilano-s1.json", import.meta.url);
const scenario = JSON.parse(readFileSync(recording, "utf8")).scenarios["s1-1"];
const replay = { scenario, brain: "rules", npcs: 0, weather: "rain", bbox: map.routingBbox };
const storage = store();
const link = new URLSearchParams({ replay: saveWatchReplay(replay, storage) });
const drive = readWatchReplay(link, storage);
assert.equal(drive.scenario.id, "s1-1");
const { world } = setupScenario(map, drive.scenario, drive);
assert.equal(world.weather, "rain");
assert.equal(Math.round(world.route.length), scenario.tags.length_m);

const legacyStore = store(JSON.stringify(replay));
assert.equal(readWatchReplay(legacyLink, legacyStore).scenario.id, "s1-1");
for (const brain of ["jev", "llm:example", "decision:example"]) {
  assert.throws(() => readWatchReplay(legacyLink, store(JSON.stringify({ ...replay, brain }))), /model driver/);
}
for (const marker of [{ heldout: true }, { scenario: { ...scenario, heldout: true } }]) {
  const saved = new URLSearchParams({ replay: saveWatchReplay({ ...replay, ...marker }, storage) });
  assert.throws(() => readWatchReplay(saved, storage), /Held-out/);
}
assert.throws(() => readWatchReplay(link, legacyStore), /expired/);
const other = { ...replay, scenario: { ...scenario, id: "other", traffic_seed: 42 }, weather: "fog" };
const newer = new URLSearchParams({ replay: saveWatchReplay(other, storage) });
assert.throws(() => readWatchReplay(link, storage), /expired/);
assert.throws(() => readWatchReplay(legacyLink, storage), /expired/);
const latest = readWatchReplay(newer, storage);
assert.equal(latest.scenario.id, "other");
assert.equal(latest.weather, "fog");
assert.notEqual(saveWatchReplay(other, storage), newer.get("replay"));

const broken = {
  ...scenario,
  route: {
    ...scenario.route,
    polyline: [
      [0, 0],
      [null, 1],
    ],
  },
};
assert.throws(() => readWatchReplay(legacyLink, store(JSON.stringify({ ...replay, scenario: broken }))), /incomplete/);

const responses = [];
const installs = [];
let message;
let busy;
let enabled = true;
const routes = new RouteRequest({
  request(path, payload, { signal }) {
    assert.equal(path, "/api/route");
    return new Promise((resolve, reject) => responses.push({ payload, signal, resolve, reject }));
  },
  payload: ([x, y]) => ({ x, y }),
  install(route, destination, title) {
    installs.push({ route, destination, title });
  },
  show(text, working = false) {
    message = text;
    busy = working;
  },
  canInstall: () => enabled,
});
const route = {
  polyline: [
    [0, 0],
    [2, 3],
  ],
  edges: ["edge1"],
};
const first = routes.choose([3, 4]);
const second = routes.choose([5, 6], { route, title: "Suggested", check: true });
assert.equal(busy, true);
assert.equal(responses[1].payload.x, 5);
assert.equal(responses[0].signal.aborted, true);
responses[0].reject(new Error("obsolete"));
assert.equal(await first, false);
assert.equal(message, "Finding route…");
const replacement = { edges: ["edge2"], polyline: [...route.polyline, [7, 8]] };
responses[1].resolve({ routes: [replacement] });
assert.equal(await second, true);
assert.equal(installs.length, 1);
assert.equal(installs[0].route.edges.join(), "edge2");
assert.equal(installs[0].route.polyline.at(-1).join(), "7,8");
assert.equal(installs[0].destination.join(","), "5,6");
assert.equal(installs[0].title, "Suggested");
assert.equal(busy, false);
assert.equal(message, "");

const third = routes.choose([3, 4]);
assert.equal(await routes.choose([9, 9], { route, check: false }), true);
assert.equal(responses.length, 3);
assert.equal(responses[2].signal.aborted, true);
responses[2].resolve({ routes: [route] });
assert.equal(await third, false);
assert.equal(installs.length, 2);

const cancelled = routes.choose([4, 4]);
routes.cancel();
assert.equal(responses.at(-1).signal.aborted, true);
responses.at(-1).resolve({ routes: [route] });
assert.equal(await cancelled, false);
assert.equal(message, "");

const blocked = routes.choose([4, 4]);
enabled = false;
responses.at(-1).resolve({ routes: [route] });
assert.equal(await blocked, false);
assert.equal(busy, false);
const requestsBefore = responses.length;
assert.equal(await routes.choose([4, 4]), false);
assert.equal(responses.length, requestsBefore);
enabled = true;
assert.equal(await routes.choose([NaN, 0]), false);
assert.match(message, /valid destination/);

const noRoute = "No route here. Choose another street.";
const reason = "the destination is not within 60 m of a drivable lane";
for (const [options, reply, expected] of [
  [{}, { routes: [] }, noRoute],
  [{ route, check: true }, { routes: [] }, noRoute],
  [{}, { routes: [], reason }, `No route: ${reason}. Choose another street.`],
  [{}, { routes: null }, "Routing failed. The server returned an invalid route list."],
]) {
  const pending = routes.choose([4, 4], options);
  responses.at(-1).resolve(reply);
  assert.equal(await pending, false);
  assert.equal(message, expected);
  assert.equal(busy, false);
  assert.equal(installs.length, 2);
}
const incomplete = "Routing failed. The route geometry is incomplete.";
for (const [invalid, expected] of [
  [{ polyline: route.polyline }, incomplete],
  [{ ...route, polyline: [route.polyline[0]] }, incomplete],
  [{ ...route, polyline: [route.polyline[0], [NaN, 3]] }, "Routing failed. The route destination is invalid."],
]) {
  assert.equal(await routes.choose([4, 4], { route: invalid, check: false }), false);
  assert.equal(message, expected);
  assert.equal(busy, false);
  assert.equal(installs.length, 2);
}
const failed = routes.choose([9, 9]);
responses.at(-1).reject(new Error("Request timed out."));
assert.equal(await failed, false);
assert.match(message, /timed out/);
assert.equal(routes.pending, null);

// The scenic lookup can finish even after aborting its fetch. Only the map choice may take effect.
let resolveScenic;
let scenicSignal;
let scenicApplied = false;
const scenicLookup = routes.lookup(
  (signal) => {
    scenicSignal = signal;
    return new Promise((resolve) => {
      resolveScenic = resolve;
    });
  },
  () => {
    scenicApplied = true;
  },
);
const mapChoice = routes.choose([2, 4]);
assert.equal(scenicSignal.aborted, true);
resolveScenic({ destination: [8, 9], route });
assert.equal(await scenicLookup, false);
assert.equal(scenicApplied, false);
responses.at(-1).resolve({ routes: [route] });
assert.equal(await mapChoice, true);
assert.equal(installs.length, 3);
assert.equal(installs.at(-1).destination.join(), "2,3");

globalThis.document = { querySelector: () => null };
let headers;
globalThis.fetch = async (_path, opts) => {
  headers = opts.headers;
  return { ok: true, json: async () => ({ ok: true }) };
};
assert.equal((await api("/api/status")).ok, true);
assert.equal(headers["Content-Type"], undefined);
assert.equal((await api("/api/route", { k: 1 })).ok, true);
assert.equal(headers["Content-Type"], "application/json");
for (const [status, body, expected, upstream] of [
  [409, null, "Request failed (409)"],
  [400, "bad input", "Request failed (400)"],
  [404, { error: "Not found" }, "Not found"],
  [429, { error: "Too many requests", jev_status: 429 }, "Too many requests", 429],
  [502, { error: "stub provider", jev_status: 503 }, "stub provider", 503],
]) {
  globalThis.fetch = async () => ({ ok: false, status, json: async () => body });
  await assert.rejects(
    api("/api/models"),
    (error) => error.message === expected && error.status === status && error.jevStatus === upstream,
  );
}
globalThis.fetch = async () => ({
  ok: false,
  status: 502,
  json: async () => {
    throw new SyntaxError("proxy returned HTML");
  },
});
await assert.rejects(api("/api/models"), (error) => error.status === 502 && error.jevStatus === undefined);
globalThis.fetch = async () => ({
  ok: true,
  json: async () => {
    throw new SyntaxError("broken payload");
  },
});
await assert.rejects(api("/api/map"), /unreadable JSON/);
globalThis.fetch = async () => {
  throw new TypeError("offline");
};
await assert.rejects(api("/api/map"), /Could not reach the simulator server/);
// A page frozen past the limit (a slow device's first frame) hears the answer that came meanwhile.
let answer;
globalThis.fetch = (_path, { signal }) =>
  new Promise((resolve, reject) => {
    answer = () => resolve({ ok: true, json: async () => ({ ok: true }) });
    signal.addEventListener("abort", () => reject(signal.reason));
  });
const frozen = api("/api/drives", {}, { timeoutMs: 200 });
for (const end = performance.now() + 300; performance.now() < end; );
setTimeout(answer);
assert.equal((await frozen).ok, true);
await assert.rejects(api("/api/drives", {}, { timeoutMs: 40 }), /took too long to answer/);
const abort = new DOMException("cancelled", "AbortError");
globalThis.fetch = async () => {
  throw abort;
};
await assert.rejects(api("/api/map"), (error) => error === abort);
globalThis.fetch = async () => ({
  ok: true,
  json: async () => {
    throw abort;
  },
});
await assert.rejects(api("/api/map"), (error) => error === abort);
process.exit(0);
