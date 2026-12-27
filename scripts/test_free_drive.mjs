// City shares free-drive options except for destination parking. Bare leaves all opt-in features off.
import assert from "node:assert/strict";
import fs from "node:fs";
import { runInNewContext } from "node:vm";
import { strictMap } from "./drive_lab_maps.mjs";
import { freeDriveOptions } from "../static/js/sim/free-drive.js";
import { presetOptions, suiteOptions, setupScenario, FEATURE_PRESETS, CITY_HOUR } from "../static/js/bench/runner.js";
import { CHALLENGES, challengeScenario } from "../static/js/lab/challenges.js";
import { FEATURES, FEATURE_OPTIONS, FLEET_FEATURES } from "../static/js/sim/features/index.js";

const free = freeDriveOptions();
const worldKeys = Object.keys(free.world).sort(),
  fleetKeys = Object.keys(free.fleet).sort();
// Every option the World takes is a free-drive feature, apart from what each caller sets itself: those
// it names, and each registered feature's (sim/features/index.js), which it takes as `...features`,
// with any option a feature reads beside its own (`freeDriveExtra`: hidden hazards' step-outs, say).
const worldSource = fs.readFileSync(new URL("../static/js/sim/world.js", import.meta.url), "utf8");
const named = worldSource
  .match(/constructor\(\s*map,\s*\{([^}]*)\}\s*=\s*\{\}\s*,?\s*\)/)[1]
  .split(",")
  .map((s) => s.trim().split(" ")[0])
  .filter(Boolean); // the formatter leaves a trailing comma after the last option
assert.ok(named.includes("...features"), "the World takes the registered features' options");
const extraOptions = (f, enabled) => (f.freeDriveExtra ? f.freeDriveExtra(enabled) : {});
const constructorOptions = [
  ...named.filter((k) => k !== "...features"),
  ...FEATURE_OPTIONS,
  ...FEATURES.filter((f) => !f.buildFleet).flatMap((f) => Object.keys(extraOptions(f, true))),
];
assert.equal(
  new Set(constructorOptions).size,
  constructorOptions.length,
  "no registered feature's option is also named by the World",
);
assert.deepEqual(
  constructorOptions.filter((k) => !["seed", "parked", "weather", "vehicleSpec"].includes(k)).sort(),
  worldKeys,
);
for (const key of worldKeys.filter((k) => k !== "pedestrians"))
  assert.ok(free.world[key], `free drives turn on ${key}`);
for (const key of fleetKeys) assert.ok(free.fleet[key], `free drives turn on the fleet's ${key}`);
for (const f of FEATURES.filter((f) => !f.buildFleet)) {
  const { key, flag = key.toLowerCase() } = f;
  const off = typeof free.world[key] === "number" ? 0 : false;
  assert.deepEqual(freeDriveOptions(new URLSearchParams(`${flag}=0`)).world, {
    ...free.world,
    [key]: off,
    ...extraOptions(f, false),
  });
  assert.deepEqual(presetOptions("city", { without: [key] }).world, {
    ...free.world,
    park: false,
    [key]: off,
    ...extraOptions(f, false),
  });
}
for (const { key, flag = key.toLowerCase(), worldOption } of FLEET_FEATURES) {
  const off = typeof free.fleet[key] === "number" ? 0 : false;
  assert.deepEqual(freeDriveOptions(new URLSearchParams(`${flag}=0`)).fleet, { ...free.fleet, [key]: off });
  assert.deepEqual(presetOptions("city", { without: [key] }).fleet, { ...free.fleet, [key]: off });
  // (a fleet feature the World takes too is off in both)
  if (worldOption) {
    assert.deepEqual(freeDriveOptions(new URLSearchParams(`${flag}=0`)).world, { ...free.world, [key]: false });
    assert.deepEqual(presetOptions("city", { without: [key] }).world, { ...free.world, park: false, [key]: false });
  }
}
assert.equal(freeDriveOptions(new URLSearchParams("plows=0")).fleet.plows, 0);
assert.equal(freeDriveOptions(new URLSearchParams("hazards=0")).world.stepOuts, 0);
assert.equal(freeDriveOptions(new URLSearchParams(), { hour: 23 }).world.pedestrians, 18);
assert.equal(freeDriveOptions(new URLSearchParams(), { hour: 18 }).fleet.schoolBuses, 0);

// The app builds its free-drive world from this one function, with nothing set inline beside it. A trip planned
// in Explore only moves the car to its start, which has to come before any traffic is placed.
const main = fs.readFileSync(new URL("../static/js/main.js", import.meta.url), "utf8");
const init = main.match(/const\s+free\s*=\s*freeDriveOptions\b[\s\S]*?(?=autopilot\s*=\s*new\s+Autopilot\b)/)?.[0];
assert.ok(init, "main.js free-drive initialization");
for (const trip of [null, { from: { x: 50, y: 0, heading: 0 } }]) {
  const params = new URLSearchParams(trip ? "buses=0&weather=rain" : "");
  const hour = trip ? 23 : 15.5;
  const expected = freeDriveOptions(params, { hour });
  const calls = [];
  runInNewContext(init, {
    params,
    hour,
    freeDriveOptions,
    trip,
    map: "street",
    options: { seed: 7, traffic: 4 },
    garage: { vehicle: { spec: "car" } },
    World: class {
      constructor(map, options) {
        this.map = map;
        calls.push({ ...options });
      }
    },
    startAt(world, map, plan) {
      assert.equal(world.map, map);
      calls.push(plan);
    },
    NpcFleet: class {
      constructor(world, options) {
        assert.equal(world.map, "street");
        calls.push({ ...options });
      }
    },
  });
  assert.deepEqual(calls, [
    { seed: 7, weather: trip ? "rain" : "dry", vehicleSpec: "car", ...expected.world },
    ...(trip ? [trip] : []),
    { count: 4, seed: 13, ...expected.fleet },
  ]);
}

assert.deepEqual(FEATURE_PRESETS, ["bare", "city"]);
assert.deepEqual(presetOptions("bare"), { world: {}, fleet: {} });
assert.deepEqual(suiteOptions("bare"), {});
const city = presetOptions("city"),
  cityFree = freeDriveOptions(new URLSearchParams(), { hour: CITY_HOUR });
assert.equal(city.world.park, false);
assert.deepEqual({ ...city.world, park: true }, cityFree.world);
assert.deepEqual(city.fleet, cityFree.fleet);
assert.equal(suiteOptions("city").restrictions.hour, CITY_HOUR);
assert.throws(() => presetOptions("everything"), /Unknown feature preset/);

const map = strictMap("kitsilano"),
  challenge = CHALLENGES.find((c) => c.id === "door-zone");
const scenario = { ...challengeScenario(map, challenge), id: "free-drive", traffic_seed: 7, tags: { length_m: 400 } };
const bare = setupScenario(map, scenario, { npcs: 4 }).world;
assert.equal(bare.clock, null);
assert.equal(!!bare.restrictions, false);
assert.equal(!!bare.roadClosures?.enabled, false);
const cityWorld = setupScenario(map, scenario, { npcs: 4, features: "city" }).world;
assert.equal(cityWorld.clock.hour, CITY_HOUR);
assert.equal(cityWorld.clock.weekday, 0);
assert.equal(!!cityWorld.restrictions, true);
assert.equal(cityWorld.parkAtGoal, false);
assert.equal(!!cityWorld.roadClosures?.enabled, true);
assert.equal(!!cityWorld.geese?.enabled, true);
process.exit(0);
