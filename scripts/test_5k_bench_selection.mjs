import assert, { assertFields } from "./safe_assert.mjs";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { routeCoverage, routeRanges, selectBenchRoutes } from "./bench_selection.mjs";
import { fails, tempTree, testCli } from "./check_support.mjs";
import { planningRoad } from "./straight_roads.mjs";

const routes = [
  { id: "a", tags: { length_m: 350, signals: 0, stops: 4, lefts: 1, rights: 2 } },
  { id: "b", tags: { length_m: 800, signals: 1, stops: 2, lefts: 3, rights: 1 } },
  { id: "c", tags: { length_m: 1400, signals: 2, stops: 0, lefts: 0, rights: 0 } },
];
const ids = (rows) => rows.map(({ id }) => id).join(",");
const filter = (options) => ids(selectBenchRoutes(routes, { ranges: routeRanges(options) }));
const ranges = [
  ["length", 800, "b,c", "a,b"],
  ["signals", 1, "b,c", "a,b"],
  ["stops", 2, "a,b", "b,c"],
  ["lefts", 1, "a,b", "a,c"],
  ["rights", 1, "a,b", "b,c"],
];
for (const [tag, threshold, high, low] of ranges) {
  assert.equal(filter({ [`min-${tag}`]: String(threshold) }), high, tag);
  assert.equal(filter({ [`max-${tag}`]: String(threshold) }), low, tag);
}
assert.equal(filter({ "min-length": "800", "max-signals": "1", "min-lefts": "3" }), "b");
assert.equal(filter({ "max-rights": "0" }), "c");
assert.throws(() => routeRanges({ "min-signals": "2", "max-signals": "1" }), /cannot exceed/);
assert.throws(() => routeRanges({ "min-length": "1.5" }), /decimal/);
assert.throws(() => routeRanges({ "max-stops": "-1" }), /decimal/);
assert.throws(
  () => selectBenchRoutes([{ id: "a" }, routes[1]], { ranges: routeRanges({ "min-length": "1" }) }),
  /length_m tag/,
);
assert.throws(() => selectBenchRoutes([routes[0], routes[0]]), /duplicate scenario/);
assert.throws(() => selectBenchRoutes(routes, { only: ["a"], skip: ["a"] }), /both --only and --skip/);
assert.throws(() => selectBenchRoutes(routes, { startAt: "unavailable" }), /unavailable.*a, b, c/);
assert.throws(() => selectBenchRoutes(routes, { only: ["a"], startAt: "b" }), /no scenarios/);
assert.equal(ids(selectBenchRoutes(routes, { only: ["c", "a"], skip: ["b"], startAt: "b", limit: 1 })), "c");
assert.equal(
  ids(selectBenchRoutes(routes, { startAt: "a", limit: 1, ranges: routeRanges({ "min-signals": "1" }) })),
  "b",
);
const status = routeCoverage(
  routes,
  [routes[0], routes[1]],
  [{ id: "a", pass: false, failures: ["stuck", "collision", "stuck"] }],
);
assertFields(status, { generated: 3, selected: 2, completed: 1, passed: 0 });
assert.equal(status.failed.join(), "a");
assert.equal(status.pending.join(), "b");
assert.equal(status.excluded.join(), "c");
assert.equal(Object.keys(status.failures).join(), "collision,stuck");
assert.equal(status.failures.stuck, 1);
assert.equal(routeCoverage([], [], []).completed, 0);
assert.equal(routeCoverage(routes, routes, [{ id: "a", pass: true }]).passed, 1);

// Only the tuned runs get a fake server. Each requested start has 400 m of straight road ahead.
const dir = tempTree({
  "sample.json": JSON.stringify({ header: { driver: "jev", arena: {} } }),
  "offline.mjs": `const pack = ${JSON.stringify(planningRoad(1500, 3000, 1000).map.servedPack)};
globalThis.fetch = async (url, { body }) => {
  const path = new URL(url).pathname;
  if (path === "/bench") return new Response('<meta name="jev-csrf" content="offline">');
  if (path === "/api/maps") return Response.json({ maps: [{ id: "test", bbox: pack.bbox }] });
  if (path === "/api/map") return Response.json(pack);
  if (path !== "/api/route") throw new Error(url);
  const { x } = JSON.parse(body).from;
  return Response.json({ routes: [{ edges: ["in"], start_s: x, goal_s: x + 400, polyline: [[x, 0], [x + 400, 0]] }] });
};`,
});
const path = join(dir, "sample.json");
const trace = join(dir, "trace.json");
const checkpoint = join(dir, "checkpoint.json");
const preflight = (...args) => testCli("bench_node.mjs", ["--port=0", ...args], { timeout: 3000 });
fails(preflight("--start-at= "), /start-at needs/);
fails(preflight("--only=a", "--skip=a"), /only and --skip overlap/);
fails(preflight("--heldout=1", "--seed=1"), /heldout sets the seeds/);
fails(preflight("--brain= "), /brain needs/);
fails(preflight("--hour=24"), /--hour must/);
fails(preflight("--without=geese,geese"), /--without contains duplicate/);
fails(preflight("--reserve=0xFF"), /positive decimal/);
fails(preflight("--replay", path), /not a benchmark recording/);
fails(preflight("--require-count", "--trace-from", path, "--trace", trace), /requires suite generation/);
fails(preflight("--checkpoint", checkpoint, "--trace", trace), /unavailable with --trace/);
fails(preflight("--list", "--checkpoint", checkpoint), /only plans/);
fails(preflight("--checkpoint", path, "--json", path), /different files/);
const help = preflight("--help");
for (const flag of ["--coverage", "--require-count", "--progress-finish"]) assert.ok(help.stdout.includes(flag), flag);

for (const suite of ["--heldout=1", "--seed=101"]) {
  for (const option of [
    "only=a",
    "match=a*",
    "skip=a",
    "start-at=a",
    "limit=1",
    ...ranges.flatMap(([tag]) => [`min-${tag}=1`, `max-${tag}=1`]),
    "order=longest",
    "order=shortest",
    "fail-fast",
    "max-failures=1",
    "max-minutes=1",
    "score-breakdown",
  ]) {
    const [name] = option.split("=");
    fails(preflight(suite, `--${option}`), new RegExp(`Held-out routes take no --${name}\\.`));
  }
}

const planned = {
  generated: 2,
  selected: 1,
  completed: 0,
  passed: 0,
  failed: [],
  pending: ["s1-2"],
  excluded: ["s1-1"],
  failures: {},
};
const completed = { ...planned, completed: 1, passed: 1, pending: [] };
const env = { NODE_OPTIONS: `--import=${pathToFileURL(join(dir, "offline.mjs"))}` };
for (const coverage of [false, true]) {
  const args = ["--map=test", "--count=2", "--only=s1-2", "--npcs=0", "--quiet"];
  if (coverage) args.push("--coverage");
  const bench = (...extra) => {
    const out = testCli("bench_node.mjs", [...args, ...extra], { env });
    assert.equal(out.status, 0, out.stderr);
    return JSON.parse(out.stdout);
  };
  const list = bench("--list");
  assert.equal(ids(list.scenarios), "s1-2");
  assert.deepEqual(list.coverage, coverage ? planned : undefined);
  assert.equal("route_summary" in list, coverage);
  if (coverage) assert.equal(list.route_summary.total_km, 0.4);
  const report = join(dir, `run-${coverage}.json`);
  const summary = bench("--json", report);
  const saved = JSON.parse(readFileSync(report, "utf8"));
  assert.equal(ids(saved.results), "s1-2");
  for (const output of [summary, saved]) assert.deepEqual(output.coverage, coverage ? completed : undefined);
}
