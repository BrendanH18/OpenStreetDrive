import assert, { assertFields } from "./safe_assert.mjs";
import { spawnSync } from "node:child_process";
import { strictMap } from "./drive_lab_maps.mjs";
globalThis.document = { querySelector: () => null };
const { freeDriveOptions } = await import("../static/js/sim/free-drive.js");
const { FEATURE_NAMES, coveringArray, validFeatureSet } = await import("../static/js/bench/features.js");
const { benchmarkConfig, presetOptions, setupScenario, runScenario, suiteOptions, parkingVerdict } = await import(
  "../static/js/bench/runner.js"
);
const originalDocument = globalThis.document;
const { soakPlan, classifyResults, soakFailed, checkHardRun } = await import("./soak.mjs");
assert.equal(globalThis.document === originalDocument, true, "importing soak preserves the caller's document");
const { hardCityReport } = await import("./hard_city_report.mjs");
const { failures } = await import("../static/js/bench/metrics.js");
const { CHALLENGES, challengeScenario } = await import("../static/js/lab/challenges.js");

const { parseOptions } = await import("./cli_tools.mjs");
const parse = (args) => parseOptions(args, ["track", "check", "map"]);
assert.equal(parse(["-h"]).help, true);
assert.equal(parse(["--check", "0", "--track=open"]).args.check, "0");
assert.equal(parse(["--check", "0", "--track=open"]).args.track, "open");
assert.throws(() => parse(["--track="]), /non-empty value/);
assert.throws(() => parse(["--track", "--check", "1"]), /non-empty value/);
assert.throws(() => parse(["--unknown", "1"]), /Unknown option/);
assert.throws(() => parse(["guarded"]), /Unexpected argument/);
assert.equal(parse(["--map", "-123,49,-122,50"]).args.map, "-123,49,-122,50");

assert.equal(JSON.stringify(benchmarkConfig()), "{}");
assert.equal(JSON.stringify(benchmarkConfig({ features: "city", park: false, hour: 15.5 })), '{"features":"city"}');
assert.equal(JSON.stringify(presetOptions()), '{"world":{},"fleet":{}}');
assert.equal(
  JSON.stringify(presetOptions("city")),
  JSON.stringify(freeDriveOptions(new URLSearchParams("park=0"), { hour: 15.5 })),
);
assert.equal(presetOptions("bare", { park: true }).world.park, true);
assert.equal(presetOptions("city", { park: true }).world.park, true);
assert.equal(presetOptions("city", { hour: 23.5 }).world.pedestrians, 18);
assert.equal(presetOptions("city", { hour: 23.5 }).fleet.schoolBuses, 0);
assert.equal(presetOptions("city", { hour: 6.5 }).world.pedestrians, undefined);
assert.equal(presetOptions("city", { hour: 6.5 }).fleet.schoolBuses, 0);
assert.equal(presetOptions("bare", { hour: 23.5 }).world.pedestrians, 18);
assert.equal(suiteOptions("city", { hour: 23.5 }).restrictions.hour, 23.5);
assert.equal(JSON.stringify(suiteOptions("city", { without: ["restrictions"] })), "{}");
assert.equal(presetOptions("city", { without: ["hazards"] }).world.stepOuts, 0);
assert.equal(presetOptions("city", { without: ["stepOuts"] }).world.hazards, true);
assert.equal(presetOptions("city", { without: ["stepOuts"] }).world.stepOuts, 0);
for (const options of [
  { hour: -1 },
  { hour: 24 },
  { hour: NaN },
  { hour: "23" },
  { park: 1 },
  { features: "typo" },
  { features: "city", without: "gooses" },
  { without: "ice" },
  { cover: 0 },
  { features: "city", cover: -1 },
  { features: "city", cover: 999 },
  { features: "city", cover: 0.5 },
]) {
  assert.throws(() => benchmarkConfig(options));
}

const rows = coveringArray();
assert.ok(rows.length < 24, `${rows.length} rows should remain a small covering array`);
assert.equal(JSON.stringify(rows), JSON.stringify(coveringArray()));
// (the module's URL goes in through the environment, so the code run is a fixed string)
const fresh = spawnSync(
  process.execPath,
  [
    "--experimental-default-type=module",
    "--input-type=module",
    "-e",
    "globalThis.document = { querySelector: () => null }; const { coveringArray } = await import(process.env.FEATURES_URL); process.stdout.write(JSON.stringify(coveringArray()), () => process.exit(0));",
  ],
  {
    encoding: "utf8",
    timeout: 10000,
    env: { ...process.env, FEATURES_URL: new URL("../static/js/bench/features.js", import.meta.url).href },
  },
);
assert.equal(fresh.status, 0, fresh.stderr);
assert.equal(fresh.stdout, JSON.stringify(rows), "a fresh process generates the same rows");
assert.notEqual(JSON.stringify(rows), JSON.stringify(coveringArray(2)));
const defaults = freeDriveOptions();
const bits = rows.map((row) => FEATURE_NAMES.filter((name) => !row.without.includes(name)));
for (const [i, row] of rows.entries()) {
  assert.equal(validFeatureSet(bits[i]), true);
  const config = benchmarkConfig({ features: "city", cover: i });
  assert.equal(
    JSON.stringify(benchmarkConfig(config)),
    JSON.stringify(config),
    "saved/replayed configs normalize idempotently",
  );
  const options = presetOptions("city", config);
  for (const name of FEATURE_NAMES)
    for (const group of ["world", "fleet"]) {
      const expected = Object.hasOwn(defaults[group], name);
      const label = `${row.id}: ${group}.${name}`;
      assert.equal(Object.hasOwn(options[group], name), expected, `${label} ownership`);
      if (expected) assert.equal(!!options[group][name], bits[i].includes(name), label);
    }
}
for (let i = 0; i < FEATURE_NAMES.length; i++)
  for (let j = i + 1; j < FEATURE_NAMES.length; j++) {
    const a = FEATURE_NAMES[i],
      b = FEATURE_NAMES[j];
    for (const av of [false, true])
      for (const bv of [false, true]) {
        if (a === "hazards" && b === "stepOuts" && !av && bv) continue;
        assert.equal(
          bits.some((on) => on.includes(a) === av && on.includes(b) === bv),
          true,
          `missing ${a}=${av},${b}=${bv}`,
        );
      }
  }
console.log(`✓ ${rows.length} deterministic rows cover all feasible binary pairs of ${FEATURE_NAMES.length} features`);

const plan = soakPlan(),
  shards = Array.from({ length: 8 }, (_, shard) => soakPlan({ shard, shards: 8 })).flat();
assert.equal(plan.length, 12 + rows.length);
assert.equal(new Set(shards.map((t) => t.id)).size, plan.length);
assert.equal(JSON.stringify(shards.map((t) => t.id).sort()), JSON.stringify(plan.map((t) => t.id).sort()));
assert.equal(soakPlan({ mode: "pairs", maps: ["kitsilano"], seeds: [1] }).length, rows.length);
for (const options of [
  { shards: 0 },
  { shard: 8, shards: 8 },
  { mode: "nope" },
  { count: 0 },
  { seeds: [NaN] },
  { maps: [] },
])
  assert.throws(() => soakPlan(options));
const categories = classifyResults([
  { id: "audit", arrived: true, deadlocks: 0, collisions: 0, failures: ["red light"] },
  { id: "throw", arrived: false, simulation_error: "boom", failures: ["simulation error"] },
  { id: "stuck", arrived: true, deadlocks: 1, failures: [] },
  { id: "timeout", arrived: false, failures: ["timeout"] },
  { id: "collision", arrived: true, collisions: 1, failures: ["collision"] },
]);
assert.equal(categories.throws.join(), "throw");
assert.equal(categories.stuck.join(), "stuck,timeout");
assert.equal(categories.collisions.join(), "collision");
assert.equal(categories.audits[0].id, "audit");
assert.equal(soakFailed(categories), true);
assert.equal(soakFailed(classifyResults([{ id: "audit", arrived: true, failures: ["red light"] }])), false);
const hard = soakPlan({ mode: "hard" });
assert.equal(hard.length, 5);
assert.equal(new Set(hard.map((task) => task.id)).size, hard.length);
assert.equal(
  hard.every((task) => task.seed === 1 && task.options.features === "city"),
  true,
);
assert.equal(hard.filter((task) => task.options.park).length, 1);
assert.equal(
  soakPlan({ mode: "hard", shard: 1, shards: 2 })
    .map((task) => task.id)
    .join(),
  [hard[1].id, hard[3].id].join(),
);
assert.throws(() => soakPlan({ mode: "hard", heldout: true }), /tuned routes/);
const hardTask = hard[0];
const hardReport = {
  schema: 1,
  slice: "hard-city-v2",
  shard: 0,
  shards: 1,
  runs: hard.map((task) => ({
    id: task.id,
    config: {
      brain: "rules",
      mode: "lockstep",
      map: task.map,
      count: task.count,
      seed: task.seed,
      npcs: task.npcs,
      weather: task.weather,
      ...benchmarkConfig(task.options),
    },
    manifest: {
      maps: { [task.map]: { fingerprint: task.map_sha } },
      suite: { kind: "bench", route_sha: task.route_sha, ids: task.only },
    },
    results: task.only.map((id) => ({
      id,
      pass: true,
      arrived: true,
      failures: [],
      ...(task.options.park ? { parked: true } : {}),
    })),
  })),
};
const [hardRun] = hardReport.runs;
assert.equal(checkHardRun(hardTask, hardRun), true);
assert.equal(hardCityReport([hardReport]).passed, true);
const collision = { ...hardRun.results[0], pass: false, collisions: 1, failures: ["collision"] };
assert.equal(checkHardRun(hardTask, { ...hardRun, results: [collision] }), false);
assert.throws(() => checkHardRun(hardTask, { ...hardRun, results: [] }), /fixed route IDs/);
assert.throws(() => checkHardRun({ ...hardTask, map_sha: "changed" }, hardRun), /map fingerprint changed/);
assert.throws(() => checkHardRun({ ...hardTask, route_sha: "changed" }, hardRun), /route fingerprint changed/);
delete hardRun.config;
assert.throws(() => checkHardRun(hardTask, hardRun), /expected brain=rules/);
assert.throws(() => hardCityReport([hardReport]), /expected brain=rules/);
assert.equal(failures({ arrived: true, parked: false }).join(), "not parked");
// (no space near the destination: the car stops in its lane, as a free drive does, and that is no failure)
assert.equal(failures({ arrived: true, parked: null, no_space: true }).join(), "");
assert.equal(parkingVerdict({ parked: false }, { status: "none", planned: false }).no_space, true);
// (a space the car had and gave up after waiting is a failed parking, not "no space")
assert.equal(parkingVerdict({ parked: false }, { status: "none", planned: true }).parked, false);
assert.equal(parkingVerdict({ parked: true, within_kerb: true }, { status: "none", planned: true }).parked, true);
assert.equal(parkingVerdict({ parked: true, within_kerb: false }, { status: "parked", planned: true }).parked, false);

const map = strictMap("kitsilano"),
  scenario = {
    ...challengeScenario(
      map,
      CHALLENGES.find((c) => c.id === "door-zone"),
    ),
    traffic_seed: 7,
  };
const night = setupScenario(map, scenario, { npcs: 0, features: "city", hour: 23.5, park: true });
assertFields(night.world.clock, { hour: 23.5, weekday: 0 });
assert.equal(night.world.visibility.night, 1);
assert.equal(night.world.parkAtGoal, true);
const bare = setupScenario(map, scenario, { npcs: 0 });
assert.equal(bare.world.clock === null, true);
assert.equal(bare.world.visibility.night, 0);
assert.equal(bare.world.parkAtGoal, false);
const stopped = await runScenario(map, scenario, { npcs: 0, park: true, shouldStop: () => true });
assertFields(stopped, { parked: false, pass: false });
const historical = await runScenario(map, scenario, { npcs: 0, shouldStop: () => true });
assert.equal(Object.hasOwn(historical, "parked"), false);
assert.equal(Object.hasOwn(historical, "diagnostics"), false);
process.exit(0);
