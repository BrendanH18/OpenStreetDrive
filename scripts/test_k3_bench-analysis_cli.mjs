import { COLUMN_HELP, COLUMN_VIEWS, COLUMNS } from "../static/js/bench/columns.js";
import { costEstimateText, earlierRunsText } from "../static/js/bench/panels.js";
import { savedRunMarkdown, scoreDistributionLine, weakestHabitLine } from "../static/js/bench/report.js";
import {
  benchmarkDownloadName,
  matchingRuns,
  rerunCommand,
  routeMatches,
  settingsFromConfig,
} from "../static/js/bench/view-options.js";
import { asHeldout, savedPath, savedRun } from "./bench_analysis_fixtures.mjs";
import { archiveMarkdown, historyMarkdown } from "./bench_history.mjs";
import {
  failureStop,
  ROUTE_ORDERS,
  routeSelectionSummary,
  selectBenchRoutes,
  simulationSpeed,
} from "./bench_selection.mjs";
import { fails, jsonFixtureWriter, node, tempTree } from "./check_support.mjs";
import { compareReports, comparisonMarkdown, comparisonText } from "./compare_runs.mjs";
import { formatTable, runTable, SCORE_PART_COLUMNS, statsMarkdown, tableStats } from "./run_table.mjs";
import assert, { assertFields } from "./safe_assert.mjs";

const save = jsonFixtureWriter(tempTree());

const clean = {
  id: "s1-1",
  pass: true,
  arrived: true,
  progress: 1,
  distance_m: 1000,
  time_s: 72,
  stopped_s: 0,
  rms_jerk: 0.8,
  hard_brakes: 0,
  max_lat_accel: 1.0,
  collisions: 0,
  at_fault: 0,
  red_lights: 0,
  stop_signs: 0,
  failed_to_yield: 0,
  off_road_s: 0,
  min_ttc_s: 5,
  min_headway_s: 3,
  safety_brakes: 0,
  decisions: 100,
  fallbacks: 0,
  wall_ms: 1000,
  tags: { length_m: 1000, signals: 2, stops: 1, lefts: 1, rights: 1 },
  failures: [],
};
const rough = {
  ...clean,
  id: "s1-2",
  time_s: 144,
  stopped_s: 54,
  rms_jerk: 5.0,
  hard_brakes: 2,
  max_lat_accel: 3.0,
};
const report = {
  suite_version: "v2",
  config: {
    brain: "rules",
    map: "kitsilano",
    count: 2,
    seed: 1,
    npcs: 40,
    mode: "lockstep",
    weather: "dry",
    features: "city",
    pack: 3,
    engine: "node v22.23.5",
  },
  summary: { pass_rate: 1 },
  results: [clean, rough],
};

assert.deepEqual(SCORE_PART_COLUMNS, ["weakest_part", "score_loss", "stopped_share", "moving_kmh"]);
const plainTable = runTable(report);
assert.ok(!plainTable.headers.includes("weakest_part"));
const richTable = runTable(report, { withScoreParts: true, sort: "score_loss:desc" });
for (const col of SCORE_PART_COLUMNS) assert.ok(richTable.headers.includes(col));
assert.equal(richTable.rows[0][0], "s1-2");
const pickedParts = runTable(report, {
  columns: ["id", "weakest_part", "score_loss", "stopped_share", "moving_kmh"],
  sort: "moving_kmh:asc",
});
assert.equal(pickedParts.rows[0][0], "s1-2");
assert.equal(pickedParts.rows[0][1], "pace");
assert.equal(pickedParts.rows[0][4], 40);
assert.ok(formatTable(pickedParts, "markdown").includes("40.0"));
const hit = {
  ...rough,
  pass: false,
  failures: ["collision"],
  collisions: 1,
  min_ttc_s: 0,
  rms_jerk: 3.5,
  max_lat_accel: 5,
};
const counted = { ...report, results: [{ ...clean, min_headway_s: 1.25 }, hit], summary: { pass_rate: 0.5 } };
const stats = tableStats(runTable(counted, { columns: ["id", "score", "time_s", "collisions"] }));
assert.deepEqual(
  stats.map((row) => row.column),
  ["score", "time_s", "collisions"],
);
assertFields(stats[1], { min: 72, median: 108 });
const statsMd = statsMarkdown(stats);
assert.match(statsMd, /time.+\| 72/);
assert.ok(statsMd.includes("| collisions | 2 | 0 | 0.5 | 0.5 | 1 | 0.5 |"));

assert.ok(scoreDistributionLine(report.results).startsWith("Score spread: scores 0 to 100:"));
// Jerk costs more weighted points, but lateral acceleration retains the smaller fraction.
assert.equal(weakestHabitLine([hit]), "Weakest measure: lateral acceleration (40% retained)");
assert.equal(weakestHabitLine([clean, hit]), "Weakest measure: lateral acceleration (70% retained)");
assert.equal(scoreDistributionLine([]), null);
assert.equal(weakestHabitLine([]), null);
const defaultMd = savedRunMarkdown(report);
assert.ok(!defaultMd.includes("Score spread:"));
const breakdownMd = savedRunMarkdown(counted, { scoreBreakdown: true });
assert.ok(breakdownMd.includes("Score spread:"));
// Only the collision-free drive contributes to the headway average.
assert.ok(breakdownMd.includes("Weakest measure: headway (50% retained)"));

const reportAfter = { ...report, results: [clean, { ...rough, time_s: 90, stopped_s: 10 }] };
const plainCmp = compareReports(report, reportAfter);
assert.equal(plainCmp.drives[1].score_delta, undefined);
const deltaCmp = compareReports(report, reportAfter, { scoreDeltas: true });
assert.ok(deltaCmp.drives[1].score_delta.score > 0);
assertFields(deltaCmp.score_change, { drives: 2, largest: "pace", max_drop: 0 });
assert.ok(comparisonText(deltaCmp).includes("mean score +"));
assert.ok(comparisonText(deltaCmp).includes("score: +"));
assert.ok(comparisonMarkdown([{ name: "city.json", comparison: deltaCmp }]).includes("score +"));

{
  const path = save("run.json", counted);
  const table = (...argv) => node("run_table.mjs", ...argv, path);
  const header = table("--view", "safety", "--format", "csv").stdout.split("\n")[0];
  assert.equal(header.trim(), ["id", "pass", ...COLUMN_VIEWS.safety].join(","));
  const columns = JSON.parse(table("--stats", "--format", "json").stdout);
  assert.equal(columns.find((row) => row.column === "time_s").max, 144);
  const { median, mean, iqr } = columns.find((row) => row.column === "collisions");
  assert.deepEqual([median, mean, iqr], [0.5, 0.5, 0.5]);
  fails(table("--view", "nothing"), /Unknown view/);
}

// compare_runs.mjs on committed runs: Rules in city rain, whose s1-12 failed on the first commit.
const compare = (...argv) => node("compare_runs.mjs", ...argv);
const [rainBefore, rainAfter] = [savedPath("20261112-190003-rules"), savedPath("20261114-210003-rules")];
const deltas = compare("--score-deltas", rainBefore, rainAfter).stdout;
assert.match(deltas, /mean score -1\.1 \(95% interval -[\d.]+ to \+?-?[\d.]+\), mostly/);
assert.match(deltas, /0 newly failing against 1 newly passing: could be chance \(sign-test p 1\)/);
const [jev, rules] = ["20261203-233248-jev", "20261127-090850-rules"].map(savedPath);
assert.match(
  compare("--score-deltas", "--any-conditions", "--summary-only", rules, jev).stdout,
  /5 newly failing against 0 newly passing: could be chance \(sign-test p 0\.0625\)/,
);
function selection(run, results) {
  const generated_ids = run.results.map((r) => r.id);
  const ids = generated_ids.filter((id) => results.some((r) => r.id === id));
  const suite = { ...run.manifest?.suite, only: true, generated_ids, ids };
  return { ...run, results, summary: { scenarios: results.length }, manifest: { ...run.manifest, suite } };
}

// A whole-run score gate needs every generated route, even when both files omit the same one.
{
  const drop = (limit, ...argv) => compare("--fail-on-score-drop", limit, ...argv);
  fails(drop("5", rainBefore, rainAfter), /a drive's score fell by/);
  assert.equal(drop("60", rainBefore, rainAfter).status, 0);
  const rain = savedRun("20261112-190003-rules");
  const first = save("first.json", { ...rain, results: rain.results.slice(0, 2) });
  const last = save("last.json", { ...rain, results: rain.results.slice(2) });
  const stopped = save("stopped.json", { ...rain, stopped: "budget" });
  const held = save("held.json", asHeldout(rain));
  const ids = rain.results.map((r) => r.id);
  const complete = save("complete.json", { ...rain, manifest: { suite: { ids } } });
  const ghost = save("ghost.json", { ...rain, manifest: { suite: { ids: [...ids, "ghost"] } } });
  const one = selection(report, [clean]);
  const selected = save("selected.json", one);
  const legacy = save("legacy.json", { ...one, manifest: { suite: { only: true, ids: [clean.id] } } });
  const reordered = save("reordered.json", selection(report, [rough, clean]));
  assert.equal(compare("--check-regressions", selected, selected).status, 0);
  assert.equal(drop("0", reordered, reordered).status, 0);
  assert.equal(drop("60", "--exclude", "ghost", complete, complete).status, 0);
  for (const argv of [
    [first, last],
    [rainBefore, first],
    [rainBefore, stopped],
    [held, held],
    [selected, selected],
    [legacy, legacy],
    ["--only", ids[0], rainBefore, rainAfter],
    ["--exclude", ids[0], rainBefore, rainAfter],
    // Only the missing drive declared by the manifest is excluded.
    ["--exclude", "ghost", ghost, ghost],
  ]) {
    const result = drop("60", ...argv);
    assert.equal(result.status, 2, argv.join(" "));
    assert.match(result.stderr, /requires every drive of two complete, tuned runs/);
  }
  const exact = (name, jerk) => {
    const base = { ...clean, time_s: 10, rms_jerk: jerk, max_lat_accel: 0.5, min_ttc_s: 9, min_headway_s: 9 };
    return save(name, { ...report, config: { ...report.config, count: 1 }, results: [base] });
  };
  const [exactBefore, small, large] = [exact("e0.json", 1), exact("e1.json", 1.09), exact("e2.json", 1.0975)];
  fails(drop("0.23", exactBefore, small), /fell by 0\.24 points/); // drop 0.24, shown as 0.2
  assert.equal(drop("0.25", exactBefore, small).status, 0);
  assert.equal(drop("0.27", exactBefore, large).status, 0); // drop 0.26, shown as 0.3
  assert.equal(drop("0.25", exactBefore, large).status, 1);
  assert.match(compare("--score-deltas", exactBefore, small).stdout, /-0\.2/);
  // (no score change is given for a held-out run, nor the parts of its scores in a table)
  const hidden = compare("--score-deltas", held, held);
  assert.equal(hidden.status, 0, hidden.stderr);
  assert.match(hidden.stdout, /held-out routes:/);
  assert.match(hidden.stdout, /routes: 12 identical, .*passed 11 → 11/);
  assert.doesNotMatch(hidden.stdout, /mean score/);
  for (const argv of [["--with-score-parts"], ["--columns", "id,score_loss"], ["--sort", "weakest_part"]])
    fails(node("run_table.mjs", ...argv, held), /never diagnosed/);
  assert.equal(node("run_table.mjs", held).status, 0);
}
assert.doesNotMatch(
  savedRunMarkdown(asHeldout(savedRun("20261203-233248-jev")), { scoreBreakdown: true }),
  /Weakest measure:|Score spread:/,
);

// The newest committed Kitsilano city dry run of Rules is its own baseline.
const name = "20261207-105434-rules";
const check = (...argv) => node("bench_baseline.mjs", "--check", ...argv);
const baseline = check("--markdown", savedPath(name));
assert.equal(baseline.status, 0, baseline.stderr);
assert.match(
  baseline.stdout,
  /^\| Baseline \| Engine \| Identical \|[^\n]*\n[^\n]*\n\| 20261207-105434-rules\.json \|[^|]*\| 12 \| 0 \|/,
);
const suite = [
  { id: "s1-1", tags: { length_m: 600, signals: 1, stops: 1, lefts: 0, rights: 1 } },
  { id: "s1-2", tags: { length_m: 1200, signals: 3, stops: 0, lefts: 2, rights: 1 } },
  { id: "s1-3", tags: { length_m: 900, signals: 2, stops: 2, lefts: 1, rights: 0 } },
];
assert.deepEqual(ROUTE_ORDERS, ["suite", "longest", "shortest"]);
assert.deepEqual(
  selectBenchRoutes(suite, { match: ["s1-[13]"] }).map((sc) => sc.id),
  ["s1-1", "s1-3"],
);
assert.throws(() => selectBenchRoutes(suite, { only: ["s1-1"], match: ["s1-*"] }), /either --only or --match/);
assert.deepEqual(
  selectBenchRoutes(suite, { order: "longest", limit: 2 }).map((sc) => sc.id),
  ["s1-2", "s1-3"],
);
assert.deepEqual(
  selectBenchRoutes(suite, { order: "shortest", limit: 2 }).map((sc) => sc.id),
  ["s1-1", "s1-3"],
);
assert.throws(() => selectBenchRoutes(suite, { order: "random" }), /Unknown route order/);
assert.deepEqual(routeSelectionSummary(suite), {
  routes: 3,
  total_km: 2.7,
  min_length_m: 600,
  mean_length_m: 900,
  max_length_m: 1200,
  signals: 6,
  stops: 3,
  lefts: 3,
  rights: 2,
});

const ran = [
  { id: "a", pass: false },
  { id: "b", pass: true },
  { id: "c", pass: false },
];
assert.equal(failureStop(ran.slice(0, 1), 4, { maxFailures: 2 }), null);
assert.equal(failureStop(ran, 4, { maxFailures: 2 }), "stopped after 2 failed routes (--max-failures)");
assert.equal(failureStop(ran, 3, { maxFailures: 2 }), null);
assert.equal(failureStop(ran.slice(0, 1), 4, { failFast: true }), "stopped after a failed (--fail-fast)");

assert.equal(simulationSpeed(600, 120), "drove 10.0 simulated minutes in 2.0 (5.0 times real time)");
assert.equal(simulationSpeed(0, 0), null);

// These options are validated before the runner needs a server.
const runNode = (...argv) => node("bench_node.mjs", ...argv);
const helpRes = runNode("--help");
assert.equal(helpRes.status, 0);
for (const flag of ["--match", "--order", "--min-score", "--score-breakdown", "json|markdown|csv"])
  assert.ok(helpRes.stdout.includes(flag), `missing ${flag} in bench_node --help`);
fails(runNode("--order", "invalid"), /Unknown --order/);
fails(runNode("--only", "s1-1", "--match", "s1-*"), /either --only or --match/);
fails(runNode("--min-score", "150"), /0 to 100/);
fails(runNode("--list", "--list-format", "xml"), /json or markdown or csv/);
fails(runNode("--list", "--min-score", "50"), /Drop --min-score/);
fails(runNode("--list", "--score-breakdown"), /Drop .*--score-breakdown/);
fails(runNode("--fail-fast", "--max-failures", "2"), /either --fail-fast or --max-failures/);
fails(runNode("--list", "--max-minutes", "5"), /need a suite to drive/);

const archMd = archiveMarkdown({
  archive_commit: "abcdef1234567890",
  held_out_files: 2,
  excluded: [{ path: "x.json" }],
  cohorts: [
    {
      conditions: { map: "kitsilano", brain: "rules", features: "city", weather: "dry", suite_version: "v2" },
      drive_ids: ["s1-1", "s1-2"],
      reports: [{ path: "data/runs/20261127-090850-rules.json" }],
    },
  ],
});
assert.ok(archMd.includes("## Benchmark archive (abcdef12)"));
assert.ok(archMd.includes("kitsilano"));
const histMd = historyMarkdown({
  reference: { path: "ref.json" },
  archive_commit: "abcdef1234567890",
  coverage: { archived_files: 10, held_out_files: 1, matched_files: 3, drives: 1 },
  latest_match: "data/runs/20261127-090850-rules.json",
  drives: [
    {
      id: "s1-1",
      reference: { pass: true },
      archived_passes: 2,
      archived_failures: 1,
      verdict_change: "recovered",
      failure_frequency: { failed_to_yield: 1 },
    },
  ],
});
assert.ok(histMd.includes("## Benchmark history: ref.json"));
assert.ok(histMd.includes("recovered"));

assert.equal(routeMatches("weakest:pace", { id: "s1-2", tags: rough.tags }, rough), true);
assert.equal(routeMatches("weakest:comfort", { id: "s1-2", tags: rough.tags }, rough), false);
assert.equal(routeMatches("score_loss>20", { id: "s1-2", tags: rough.tags }, rough), true);
assert.equal(routeMatches("moving_kmh<=40 stopped_share>0.3", { id: "s1-2", tags: rough.tags }, rough), true);
assert.equal(routeMatches("score_loss>1", { id: "s1-1", tags: clean.tags }, clean), false);
// (never for a held-out route, whose other fields can still be searched)
const heldoutRoute = { ...rough, id: "s101-2" };
for (const query of ["weakest:pace", "score_loss>20", "stopped_share>0.3", "moving_kmh<=40"])
  assert.equal(routeMatches(query, { id: "s101-2", tags: rough.tags }, heldoutRoute), false, query);
assert.equal(routeMatches("signals>1", { id: "s101-2", tags: rough.tags }, heldoutRoute), true);

// The command that reruns a run or its failures: the map by the name bench_node.mjs takes, whether the run
// was saved by the page (by its pack's hash) or by a runner, and never for held-out routes.
const maps = [{ id: "kitsilano", bbox: [-123.17, 49.26, -123.15, 49.27] }];
const fromPage = savedRun("20261022-092538-rules").config;
assert.match(rerunCommand(fromPage, [], maps), /bench_node\.mjs --map kitsilano --seed 1 --count 12$/);
assert.match(rerunCommand(fromPage, ["s1-6"], maps), /--map kitsilano .*--only s1-6$/);
const boxed = { ...fromPage, map: "0123456789ab", bbox: [-123.2, 49.2, -123.1, 49.3] };
assert.match(rerunCommand(boxed, [], maps), /--map -123\.2,49\.2,-123\.1,49\.3 /);
assert.equal(rerunCommand({ ...boxed, bbox: undefined }, [], maps), null);
assert.equal(rerunCommand({ ...report.config, seed: 102 }, ["s102-1"], maps), null);

// The page's column sets name real columns, and its form takes a saved run's settings.
for (const view of Object.values(COLUMN_VIEWS))
  for (const key of view) assert.ok(COLUMNS.some(([column]) => column === key));
for (const key of Object.keys(COLUMN_HELP)) assert.ok(COLUMNS.some(([column]) => column === key));
const settings = settingsFromConfig({ ...report.config, without: ["ice", "geese"], park: true });
assertFields(settings, { without: "ice,geese", park: true, track: "guarded" });

// Earlier runs: the saved runs of the same conditions only, oldest first in the line.
const saved = (name, passRate, config = {}) => ({
  name,
  suite_version: "v2",
  config: { ...report.config, ...config },
  summary: { pass_rate: passRate },
});
const matching = matchingRuns(report, [saved("new", 1), saved("rain", 0, { weather: "rain" }), saved("old", 0.5)]);
assert.deepEqual(
  matching.map((run) => run.name),
  ["new", "old"],
);
assert.ok(earlierRunsText(matching, "rules").endsWith("pass rate 50% to 100%"));
assert.equal(earlierRunsText(matching.slice(1), "rules"), "");

// The cost of a run to come, from the driver's newest saved run that recorded one
const paidRun = { name: "paid", config: { brain: "jev" }, summary: { cost_usd: 1.2, scenarios: 12 } };
assert.match(costEstimateText([...matching, paidRun], "jev", 5), /^About \$0\.50* for 5 routes \(paid cost/);
assert.equal(costEstimateText([...matching, paidRun], "rules", 5), "");

assert.equal(
  benchmarkDownloadName(report.config, "json", { stopped: true, driven: 3 }),
  "jev-benchmark-kitsilano-rules-city-dry-s1-first-3.json",
);
assert.equal(benchmarkDownloadName(report.config, "json"), "jev-benchmark-kitsilano-rules-city-dry-s1.json");
