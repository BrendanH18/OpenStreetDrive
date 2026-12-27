// The short check forces an early route swap. DEVICE_CHECK_FULL=1 drives the whole ten-minute loop.
import assert, { assertFields } from "./safe_assert.mjs";
import { Autopilot } from "../static/js/brain/brain.js";
import { DriveRecorder } from "../static/js/lab/recorder.js";
import { routeFromLanes } from "../static/js/demo/routing.js";
import { MapData } from "../static/js/map/mapdata.js";
import { Route } from "../static/js/map/route.js";
import { worldFingerprint } from "../static/js/sim/determinism.js";
import { freeDriveOptions } from "../static/js/sim/free-drive.js";
import { NpcFleet } from "../static/js/sim/npc.js";
import { mapClock } from "../static/js/sim/speed-zones.js";
import { stepWorld } from "../static/js/sim/step.js";
import { World } from "../static/js/sim/world.js";
import {
  checkExport,
  checkLegs,
  deviceKind,
  judge,
  legName,
  legNumbers,
  legSeconds,
  readResult,
  softwareRenderer,
  timeLeft,
} from "../static/js/ui/device-check-result.js";
import { CheckLoop, LOOP } from "../static/js/ui/device-check-route.js";
import { load } from "./drive_lab_maps.mjs";
import { junctionPack } from "./junction_fixtures.mjs";

// ---- which device, which drives ----
assert.equal(deviceKind({ coarse: true, platform: "iPhone", touchPoints: 5 }), "mobile");
assert.equal(deviceKind({ platform: "MacIntel", touchPoints: 5 }), "mobile"); // an iPad
assert.equal(deviceKind({ platform: "MacIntel" }), "desktop");
assert.equal(deviceKind({ platform: "Win32", touchPoints: 10 }), "desktop"); // a laptop with a touch screen
for (const [kind, judged] of [
  ["mobile", "low"],
  ["desktop", "high"],
]) {
  const legs = checkLegs(kind);
  assert.deepEqual(
    legs.map((leg) => [leg.quality, leg.seconds, leg.warm]),
    [
      ["low", 60, 10],
      ["high", 60, 10],
      [judged, 600, 10],
    ],
  );
  assert.equal(
    legs.reduce((sum, leg) => sum + legSeconds(leg), 0),
    750,
  );
}
const mobile = checkLegs("mobile");
assert.deepEqual(mobile.map(legName), [
  "Low graphics, 1 minute",
  "High graphics, 1 minute",
  "Low graphics, 10 minutes",
]);
assert.deepEqual(
  [750, 91, 90, 88.2, 10, 0.2, -3].map(timeLeft),
  ["13 min", "2 min", "2 min", "89 s"].concat("10 s", "1 s", "0 s"),
);
for (const name of ["ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)))", "llvmpipe (LLVM 17.0.6, 256 bits)"])
  assert.ok(softwareRenderer(name), name);
for (const name of [
  "Apple GPU",
  "Adreno (TM) 750",
  "ANGLE (Apple, ANGLE Metal Renderer: Apple M4, Unspecified Version)",
  undefined,
])
  assert.ok(!softwareRenderer(name), name);

// ---- what counts as meeting the goal ----
const run = (fps, p95, { quality = "low", elapsed_s = 60, distance_m = 400, ...rest } = {}) => ({
  requested_s: elapsed_s,
  drive: { distance_m },
  timing: {
    fps,
    p95_ms: p95,
    median_ms: 1000 / fps,
    p99_ms: p95 + 4,
    stalls_over_50_ms: 2,
    elapsed_s,
    sim_per_wall: 1,
    width: 780,
    height: 1688,
    quality: { quality, pixel_ratio: 1 },
    spikes: { causes: { garbage: 1, traffic: 1 }, frames: [] },
  },
  ...rest,
});
const high = { fps: 60, p95_ms: 20 };
assert.ok(judge(run(59.9, 17.1).timing, high).met, "a 60 Hz display delivers 59.9 frames a second");
assert.ok(!judge(run(59.4, 17.1).timing, high).met);
assert.ok(judge(run(60, 20).timing, high).met && !judge(run(60, 20.1).timing, high).met);

const good = {
  low: run(60, 18),
  high: run(24, 60, { quality: "high" }),
  long: run(60, 19, { elapsed_s: 600, distance_m: 4000 }),
};
const device = { kind: "mobile", legs: mobile };
const read = (records, more = {}) => readResult({ ...device, records, ...more });
const states = (result) => result.legs.map((leg) => leg.state);
const met = read(good);
const valid = ["met", "compared", "met"];
assert.deepEqual([met.verdict, met.headline, states(met)], ["met", "Met the goal on Low", valid]);
assert.match(met.legs[1].why[0], /missed that goal/);
assert.match(met.goal, /30 frames a second on Low.*35 ms/);
// High misses the goal on a phone: that is a comparison, and the phone still met its own.
assert.ok(!met.legs.some((leg) => /missed the goal/.test(leg.title)));

const tired = read({ ...good, long: run(27.4, 48.2, { elapsed_s: 600, distance_m: 4000 }) });
assert.deepEqual([tired.verdict, states(tired)], ["missed", ["met", "compared", "missed"]]);
assert.equal(tired.headline, "Missed the goal over the long drive, met it in the short one");
assert.deepEqual(tired.legs[2].why, ["27.4 frames a second, below 30; p95 48.2 ms, above 35 ms"]);
assert.equal(
  read({ ...good, low: run(20, 60), long: run(20, 60, { distance_m: 4000 }) }).headline,
  "Missed the goal on Low",
);

// Nothing that is not evidence may read as a pass.
const { long: _, ...short } = good;
const cut = read(short, { reasons: { long: "You left this page, or the screen locked." } });
assert.deepEqual([cut.verdict, cut.headline, cut.legs[2].state], ["open", "Not finished", "open"]);
assert.deepEqual(cut.legs[2].why, ["You left this page, or the screen locked."]);
assert.equal(read({}).verdict, "open");
// After a reload only older records without a renderer inherit the current browser's setting.
const recorded = (graphics) => Object.fromEntries(mobile.map(({ id }) => [id, { ...good[id], graphics }]));
const hardware = recorded("Apple GPU");
const softwareRuns = recorded("SwiftShader");
const processor = /processor instead of a graphics chip/;
const invalid = ["invalid", "invalid", "invalid"];
for (const [records, software, expected, why] of [
  [hardware, true, valid],
  [softwareRuns, false, invalid, processor],
  [{ ...hardware, high: softwareRuns.high }, false, ["met", "invalid", "met"], processor],
  [good, false, valid],
  [good, true, invalid, processor],
  [{ ...good, long: { ...good.long, shortened: true } }, false, ["met", "compared", "invalid"], /shortened/],
  [{ ...good, low: run(60, 18, { distance_m: 12 }) }, false, ["invalid", "compared", "met"], /hardly moved/],
]) {
  const result = read(records, { software });
  const saved = checkExport({ ...device, records, software });
  for (const check of [result, saved.check]) {
    assert.equal(check.verdict, why ? "invalid" : "met");
    assert.deepEqual(states(check), expected);
    for (const leg of check.legs) if (leg.state === "invalid") assert.match(leg.why.join(" "), why);
  }
  if (why) assert.equal(result.headline, "Not valid evidence");
  assert.equal(saved.summary[0], result.headline);
  assert.ok(!result.legs.some((leg) => leg.state === "invalid" && /met/.test(leg.title)));
}
const slow = read({ ...good, high: { ...good.high, timing: { ...good.high.timing, sim_per_wall: 0.6, width: 390 } } });
assert.equal(slow.notes.length, 2);

// ---- the exported file ----
const exported = checkExport({
  ...device,
  records: short,
  reasons: { long: "You stopped it." },
  software: false,
  startup: { browser: "x", timing: {} },
  notes: "iPhone, plugged in",
  about: { build: "abc", page_loads: 2 },
});
assert.equal(exported.format, "openstreetdrive-timing/1");
assert.equal(exported.summary[0], "Not finished");
assert.ok(exported.summary.includes("Low graphics, 10 minutes: not finished · You stopped it."));
assert.deepEqual(
  exported.runs.map((r) => [r.requested_s, r.timing.quality.quality, r.notes]),
  [
    [60, "low", "iPhone, plugged in"],
    [60, "high", "iPhone, plugged in"],
  ],
);
assert.deepEqual(
  [exported.check.verdict, exported.check.page_loads, exported.startup.notes],
  ["open", 2, "iPhone, plugged in"],
);
assert.equal(legNumbers(good.low)[2], "2 stalls over 50 ms");

// An isolated block, out and back. With no lane in range the first edge must not be a fallback.
const block = new CheckLoop(new MapData(junctionPack(100, () => ({ lane_offsets: [0] }), { e: 0 })), ["e_out", "e_in"]);
assert.ok(block.lap({ x: 50, y: 80, psi: 0 }) === null);
const midpoint = block.lap({ x: 50, y: 0, psi: 0 });
assert.deepEqual([midpoint?.edges[0], midpoint?.start_s], ["e_out", 50]);

// ---- the loop, on the bundled map ----
const map = load("kitsilano");
const length = LOOP.reduce((sum, id) => sum + map.edges.get(id).length, 0);
const loopEdges = new Set(LOOP);
assert.equal(loopEdges.size, LOOP.length);
assert.ok(length > 1000 && length < 3000, `${length} m`);
assert.throws(() => new CheckLoop(map, [...LOOP, "e999999"]), /missing from this map/);
assert.throws(() => new CheckLoop(map, LOOP.toReversed()), /missing from this map/);

// main.js's free drive with the check's address (CHECK_DRIVE there).
const free = freeDriveOptions(new URLSearchParams("roadclosures=0"), { hour: 15.5 });
const events = [];
const world = new World(map, { seed: 1, weather: "dry", ...free.world });
const fleet = new NpcFleet(world, { count: 40, seed: 7, ...free.fleet });
const autopilot = new Autopilot(world, { onDecision() {}, onEvent: (event) => events.push(event.type) });
autopilot.setBrain("rules");
world.setClock(mapClock(15.5, map));
const app = { world, fleet, autopilot };
const loop = new CheckLoop(map);
let routes = 0;
function install(lap) {
  autopilot.parker.clear(world);
  world.route = new Route(lap, map, world.ego.spec);
  world.destination = world.route.pts.at(-1);
  autopilot.bumpEpoch();
  autopilot.executing = null;
  autopilot.lastStart = -Infinity;
  routes++;
}
const full = process.env.DEVICE_CHECK_FULL === "1";
const lane = map.nearestLane(world.ego.x, world.ego.y, world.ego.psi);
assert.equal(lane.lane.edge, LOOP[0], "a seed 1 drive starts on the loop's first block");
install(full ? loop.lap(world.ego) : routeFromLanes(map, loop.lanes.slice(0, 5), lane.s));
autopilot.setEnabled(true);
const start = new DriveRecorder();
start.record(app, true);

async function drive(seconds, marks) {
  let lastOn = 0;
  const seen = { distance: 0, still: 0, longest: 0, off: 0, shortest: Infinity, swaps: [], marks: [] };
  for (let i = 1; i <= seconds * 60; i++) {
    const lap = loop.next(app);
    if (lap) {
      install(lap);
      seen.swaps.push(Math.round(world.t));
    }
    stepWorld(app, 1 / 60, world.t * 1000);
    if (autopilot.firing) await autopilot.firing;
    seen.distance += Math.abs(world.ego.v) / 60;
    seen.still = Math.abs(world.ego.v) < 0.1 ? seen.still + 1 / 60 : 0;
    seen.longest = Math.max(seen.longest, seen.still);
    seen.shortest = Math.min(seen.shortest, autopilot.snap?.nav?.remaining_m ?? Infinity);
    if (i % 6 === 0) {
      const { x, y, psi } = world.ego;
      const edge = map.nearestLane(x, y, psi)?.lane.edge;
      if (loopEdges.has(edge)) lastOn = seen.distance;
      else {
        // A crossing street can be nearest while turning or waiting there. Allow one junction's travel.
        if (i % 60 === 0) seen.off++;
        const away = seen.distance - lastOn;
        assert.ok(edge && away < 12, `${away.toFixed(1)} m off the loop on ${edge} at ${world.t.toFixed(1)} s`);
      }
    }
    if (marks.includes(i / 60)) seen.marks.push(worldFingerprint(world));
  }
  return seen;
}
const MARKS = [10, 30, 45];
const whole = await drive(full ? 615 : 45, MARKS);
console.log(`${Math.round(whole.distance)} m on ${routes} routes; longest wait ${Math.round(whole.longest)} s; `, {
  shortest: Math.round(whole.shortest),
  off: whole.off,
  swaps: whole.swaps,
  violations: Object.entries(world.violations).filter(([, n]) => n),
  events: [...new Set(events)],
});
assert.ok(autopilot.enabled && !world.paused, "the driver stopped");
assert.ok(whole.shortest > 150, `the route ran down to ${whole.shortest} m, where the car looks for a space to park`);
assert.ok(whole.swaps.length >= (full ? 2 : 1), "the route was never extended");
assert.ok(whole.distance > (full ? 2500 : 200), `only ${whole.distance} m`);
assert.ok(whole.longest < 75, `the car stood still for ${whole.longest} s`);
assert.ok(!events.some((type) => /arriv|reroute|deadlock|park|error/.test(type)), events.join());
assertFields(world.violations, { collisions: 0, failed_to_yield: 0 });

// Every timed drive starts again from the first frame and must see the same streets and traffic.
start.restore(0, { ...app, setDrive() {}, clock: {} });
assert.ok(world.paused && world.t === 0);
world.paused = false;
const again = await drive(MARKS.at(-1), MARKS);
assert.deepEqual(again.marks, whole.marks);
assert.deepEqual(
  again.swaps,
  whole.swaps.filter((t) => t <= MARKS.at(-1)),
);

process.exit(0); // (an Autopilot keeps Node alive)
