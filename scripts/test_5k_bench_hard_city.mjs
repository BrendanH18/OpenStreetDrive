import assert, { assertFields } from "./safe_assert.mjs";
import { join } from "node:path";
import { activeSuite } from "./canonical_suite.mjs";
import { fails, tempTree, testCli } from "./check_support.mjs";
import { checkHardConditions, hardCityMarkdown, hardCityReport, hardCityTasks } from "./hard_city_report.mjs";
import { readJson, writeArtifact } from "./cli_tools.mjs";
import { retrySoakPlan, soakCoverage, soakPlan } from "./soak.mjs";

function evidence(task) {
  return {
    id: task.id,
    config: {
      brain: "rules",
      mode: "lockstep",
      map: task.map,
      count: task.count,
      seed: task.seed,
      npcs: task.npcs,
      features: "city",
      weather: task.weather,
      ...(task.options.hour !== 15.5 ? { hour: task.options.hour } : {}),
      ...(task.options.park ? { park: true } : {}),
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
      time_s: 35,
      min_ttc_s: 4,
      safety_brakes: 2,
      ...(task.options.park ? { parked: null, no_space: true } : {}),
    })),
  };
}
const tasks = hardCityTasks(0, 1);
assert.deepEqual(soakPlan({ mode: "hard" }), tasks);
for (const task of tasks) {
  assert.equal(task.map_sha, activeSuite.maps[task.map]);
  assert.equal(task.route_sha, activeSuite.bench.route_sha);
}
const shard = (index, total) => ({
  schema: 1,
  slice: "hard-city-v2",
  shard: index,
  shards: total,
  runs: hardCityTasks(index, total).map(evidence),
});
const whole = shard(0, 1);
// More shards than legs: leaving out a shard that has none still makes the set incomplete.
const empty = [...Array(7).keys()].find((index) => hardCityTasks(index, 7).length === 0);
const withoutEmpty = hardCityReport([...Array(7).keys()].filter((index) => index !== empty).map((i) => shard(i, 7)));
assert.equal(withoutEmpty.counts.pass, 5);
assertFields(withoutEmpty, { complete: false, passed: false });
assert.match(hardCityMarkdown(withoutEmpty), /5\/5 legs passed · shards 6\/7 · failed/);
assert.equal(hardCityReport([...Array(7).keys()].map((i) => shard(i, 7))).passed, true);
const complete = hardCityReport([shard(1, 2), shard(0, 2)]);
assert.equal(complete.slice, "hard-city-v2");
assert.equal(complete.map_sha, activeSuite.maps.kitsilano);
assert.equal(complete.route_sha, activeSuite.bench.route_sha);
assert.equal(complete.shards_received.join(), "0,1");
assert.equal(complete.shards_expected, 2);
assert.equal(complete.legs.map((leg) => leg.id).join(), tasks.map((task) => task.id).join());
assertFields(complete, { complete: true, passed: true });
assert.equal(complete.counts.pass, 5);
assert.equal(complete.legs.at(-1).routes[0].parked, null);
assert.equal(complete.legs.at(-1).routes[0].no_space, true);
assertFields(complete.legs[0].routes[0], { min_ttc_s: 4, safety_brakes: 2, time_s: 35 });
assert.ok(Number.isFinite(complete.legs[0].routes[0].score));
assert.match(hardCityMarkdown(complete), /no parking space/);
assert.match(hardCityMarkdown(complete), /5\/5 legs passed/);
const damaged = shard(0, 1);
const [first, second] = damaged.runs.splice(0, 3);
damaged.runs.push({ id: first.id, harness_error: "<failure>|\ncontinued" });
damaged.skipped = [second.id];
Object.assign(damaged.runs[0].results[0], { pass: false, failures: ["red light"] });
const incomplete = hardCityReport([damaged]);
assertFields(incomplete.counts, { error: 1, skipped: 1, missing: 1, fail: 1 });
assertFields(incomplete, { complete: false, passed: false });
assert.match(hardCityMarkdown(incomplete), /&lt;failure&gt;&#124; continued/);
assert.match(hardCityMarkdown(incomplete), /red light/);
assert.equal(hardCityReport([shard(5, 6)]).counts.missing, 5);

for (const [change, error] of [
  [(r) => Object.assign(r, { schema: 2 }), /not a hard-city-v2/],
  [(r) => Object.assign(r, { slice: "other" }), /not a hard-city-v2/],
  [(r) => Object.assign(r, { shard: -1 }), /invalid shard/],
  [(r) => Object.assign(r, { shards: 0 }), /invalid shard/],
  [(r) => Object.assign(r, { runs: {} }), /needs runs/],
  [(r) => Object.assign(r, { skipped: "x" }), /skipped array/],
  [(r) => Object.assign(r.runs[0], { id: "other" }), /out-of-shard/],
  [(r) => r.runs.push(r.runs[0]), /repeats leg/],
  [(r) => Object.assign(r, { skipped: [r.runs[0].id] }), /repeats leg/],
  [(r) => Object.assign(r.runs[0], { harness_error: "error" }), /invalid harness error/],
  [(r) => delete r.runs[0].results, /missing results/],
  [(r) => Object.assign(r.runs[0].manifest.maps.kitsilano, { fingerprint: "wrong" }), /map fingerprint/],
  [(r) => Object.assign(r.runs[0].manifest.suite, { route_sha: "wrong" }), /route fingerprint/],
  [(r) => Object.assign(r.runs[0].manifest.suite, { kind: "arena" }), /manifest does not identify/],
  [(r) => Object.assign(r.runs[0].manifest.suite, { ids: [] }), /manifest does not identify/],
  [(r) => Object.assign(r.runs[0], { stopped: true }), /stopped early/],
]) {
  const report = shard(0, 1);
  change(report);
  assert.throws(() => hardCityReport([report]), error);
}
assert.throws(() => hardCityReport([shard(0, 2), shard(1, 3)]), /different total/);
assert.throws(() => hardCityReport([shard(0, 2), shard(0, 2)]), /repeats shard/);
for (const [key, value] of [
  ["brain", "cautious"],
  ["mode", "realtime"],
  ["map", "ottawa"],
  ["weather", "rain"],
  ["seed", 2],
  ["count", 8],
  ["npcs", 3],
  ["features", "bare"],
  ["hour", 8],
  ["park", true],
  ["track", "open"],
  ["cover", 0],
  ["heldout", true],
  ["stopped", true],
  ["without", ["ice"]],
]) {
  const run = evidence(tasks[0]);
  run.config[key] = value;
  assert.throws(() => checkHardConditions(tasks[0], run));
}

const plan = soakPlan({ mode: "city", maps: ["kitsilano"], seeds: [1, 2, 3] }).map((task) => ({
  ...task,
  weather: "dry",
}));
const [a, b, c] = plan;
const policy = { audit_policy: "all drive verdicts count", require_count: true };
const coverage = soakCoverage(plan, [
  { id: a.id, status: "passed" },
  { id: b.id, status: "error" },
]);
const passes = (...ids) =>
  ids.map((id) => ({ id, arrived: true, pass: true, failures: [], diagnostics: { marker: true }, events: ["log"] }));
const passingRun = {
  ...a,
  config: {
    brain: "rules",
    mode: "lockstep",
    map: a.map,
    seed: a.seed,
    count: a.count,
    npcs: 40,
    features: "city",
    weather: "dry",
  },
  results: passes("s1-1", "s1-2"),
};
const previous = { schema: 1, shard: 0, shards: 1, ...policy, coverage, runs: [passingRun] };
const retried = retrySoakPlan(plan, previous, 0, 1, policy);
assert.equal(retried.eligible.map(({ id }) => id).join(), [b.id, c.id].join());
assert.equal(retried.passed[0].id, a.id);
assertFields(coverage.counts, { error: 1, pending: 1 });
assert.throws(() => retrySoakPlan(plan, previous, 0, 2, policy), /different soak shard/);
assert.throws(() => retrySoakPlan(plan, previous, 0, 1, { ...policy, require_count: false }), /route-count policy/);
assert.throws(() => retrySoakPlan(plan, { ...previous, coverage: null }, 0, 1, policy), /full shard plan/);
assert.throws(() => retrySoakPlan(plan, { ...previous, runs: [] }, 0, 1, policy), /one passed run/);
assert.throws(() => retrySoakPlan([{ ...a, count: 7 }, b, c], previous, 0, 1, policy), /conditions differ/);
for (const [run, reason] of [
  [{ ...passingRun, seed: b.seed }, /saved task differs for seed/],
  [{ ...passingRun, config: { ...passingRun.config, weather: "snow" } }, /config differs for weather/],
  [{ ...passingRun, results: passes("s1-1") }, /Expected 2 routes; completed 1/],
  [{ ...passingRun, results: passes("s2-1", "s2-2") }, /planned seeds/],
  [{ ...passingRun, results: passes("s1-1", "s1-1") }, /distinct route IDs/],
  [
    {
      ...passingRun,
      results: [{ ...passingRun.results[0], pass: false, failures: ["red light"] }, passingRun.results[1]],
    },
    /results fail the soak verdict/,
  ],
  [
    { ...passingRun, results: [{ ...passingRun.results[0], arrived: false }, passingRun.results[1]] },
    /finished route results/,
  ],
  [
    { ...passingRun, results: [{ ...passingRun.results[0], simulation_error: "thrown" }, passingRun.results[1]] },
    /finished route results/,
  ],
]) {
  assert.throws(() => retrySoakPlan(plan, { ...previous, runs: [run] }, 0, 1, policy), reason);
}
assert.throws(() => soakPlan({ heldout: "true" }), /heldout must be true/);
assert.throws(() => soakPlan({ maps: ["kitsilano", "kitsilano"] }), /unique/);
assert.throws(() => soakPlan({ seeds: [1, 1] }), /unique/);
assert.throws(() => soakPlan({ seeds: "1" }), /nonnegative integers/);

const dir = tempTree();
const path = join(dir, "soak.json.gz"),
  output = join(dir, "report.json.gz");
whole.runs[0].results[0].off_road_s = 0.9;
writeArtifact(path, JSON.stringify(whole), { gzip: true });
const cli = (...args) => testCli("hard_city_report.mjs", args, { timeout: 3000 });
const good = cli("--check", "--output", output, path);
assert.equal(good.status, 0, good.stderr);
assert.equal(readJson(output).passed, true);
whole.runs[0].results[0].off_road_s = 1;
writeArtifact(path, JSON.stringify(whole), { gzip: true });
fails(cli("--check", path), /inconsistent verdict/);
assert.equal(cli("--format", "invalid", path).status, 1);
assert.match(cli("--output", path, path).stderr, /different files/);
writeArtifact(path, JSON.stringify(damaged), { gzip: true });
const bad = cli("--check", path);
assert.equal(bad.status, 1);
assert.equal(JSON.parse(bad.stdout).passed, false);
