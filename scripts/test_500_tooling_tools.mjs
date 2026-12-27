import assert, { assertFields } from "./safe_assert.mjs";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { baselineComparison, conditionDifferences, findBaseline, readBaseline } from "./bench_baseline.mjs";
import { fails, jsonFixtureWriter, REPO as repo, tempTree, testCli } from "./check_support.mjs";
import { repeatMarkdown } from "./compare_repeats.mjs";
import { canonicalJson, comparableResult } from "../static/js/brain/recording.js";
import { hardCityMarkdown } from "./hard_city_report.mjs";
import { checkoutGitEnvironment, replayReadiness } from "./run_manifest.mjs";

const temp = mkdtempSync(join(tmpdir(), "jev-500-tools-"));
const node = (script, ...args) => testCli(script, args, { cwd: repo, timeout: 30_000 });
const v2 = join(repo, "data/runs/20261127-090849-rules.json");
const v2b = join(repo, "data/runs/20261127-091927-rules.json");
const custom = join(repo, "data/runs/20261127-090902-rules.json");

try {
  // Replay readiness lists exactly what differs.
  const commit = "a".repeat(40);
  const manifest = {
    format: "jev-run-manifest/2",
    source_commit: commit,
    source_dirty: false,
    engine: "node v22.23.4",
    engine_version: "12.4.254.21-node.33",
    driver: "jev",
    model: "jev-1",
    track: "open",
    suite_version: "v2",
    suite: { kind: "arena" },
    maps: { toronto: {}, kitsilano: {} },
    cost_usd: 1.5,
  };
  const here = {
    source_commit: commit,
    source_dirty: false,
    engine: "node v22.23.4",
    engine_version: "12.4.254.21-node.33",
  };
  const ready = replayReadiness({ header: { manifest } }, here);
  assert.equal(ready.ready, true);
  assert.deepEqual(ready.issues, []);
  assert.deepEqual(ready.maps, ["kitsilano", "toronto"]);
  assertFields(ready, { suite: "arena", cost_usd: 1.5 });
  const noBuild = { ...manifest };
  delete noBuild.engine_version;
  for (const incomplete of [noBuild, { ...manifest, engine_version: "   " }]) {
    const replay = replayReadiness({ manifest: incomplete }, here);
    assert.equal(replay.ready, false);
    assert.deepEqual(replay.issues, ["The manifest names no V8 build."]);
  }
  assert.equal(replayReadiness({ manifest: { ...noBuild, format: "jev-run-manifest/1" } }, here).ready, true);
  const elsewhere = replayReadiness(
    { manifest },
    { source_commit: "b".repeat(40), source_dirty: true, engine: "node v22.23.5", engine_version: "x" },
  );
  assert.equal(elsewhere.ready, false);
  assert.deepEqual(elsewhere.issues, [
    `Check out ${commit} (this checkout is at ${"b".repeat(40)}).`,
    "Commit or stash the uncommitted changes in this checkout.",
    "Use Node v22.23.4 (running Node v22.23.5).",
  ]);
  assert.match(
    replayReadiness({ manifest: { ...manifest, engine_version: "other" } }, here).issues[0],
    /Use the V8 build other/,
  );
  assert.match(
    replayReadiness({ manifest: { ...manifest, source_dirty: true } }, here).issues[0],
    /uncommitted changes, so no checkout reproduces it/,
  );
  assert.match(
    replayReadiness({ manifest: { ...manifest, source_commit: "abc" } }, here).issues[0],
    /no full source commit/,
  );
  assert.throws(() => replayReadiness({ results: [] }, here), /with a run manifest/);
  // The CLI reads a committed run; this checkout is not its commit, so --check fails and says why.
  const cli = node("run_manifest.mjs", "--check", v2);
  const printed = JSON.parse(cli.stdout);
  assertFields(printed, { source_commit: "f58d3adaf2eda730275ac020e2fa7c9c74499d54", suite_version: "v2" });
  assert.equal(cli.status, printed.ready ? 0 : 1);
  assert.equal(node("run_manifest.mjs").status, 1);

  // canonical_suite.mjs explains several reports at once.
  const one = node("canonical_suite.mjs", "--check", v2);
  assert.equal(one.status, 0, one.stderr);
  assert.equal(JSON.parse(one.stdout).eligible, "v2");
  const two = node("canonical_suite.mjs", "--check", v2, v2b);
  assert.equal(two.status, 0, two.stderr);
  assert.deepEqual(Object.keys(JSON.parse(two.stdout)), [v2, v2b]);
  const mixed = node("canonical_suite.mjs", "--check", v2, custom);
  assert.equal(mixed.status, 1);
  assert.equal(JSON.parse(mixed.stdout)[custom].declared, "custom");
  const missing = join(temp, "missing.json");
  const unreadable = node("canonical_suite.mjs", v2, missing);
  assert.equal(unreadable.status, 0);
  assert.match(JSON.parse(unreadable.stdout)[missing].error, /Cannot read/);
  assert.equal(node("canonical_suite.mjs", "--check", v2, missing).status, 1);
  assert.match(node("canonical_suite.mjs", v2, v2).stderr, /Name each report once/);

  // The parity side documents --match and refuses a filter that selects nothing.
  assert.match(node("parity_js.mjs", "--help").stdout, /--match TEXT/);
  const listed = JSON.parse(node("parity_js.mjs", "--list", "--kind", "joins", "--match", "short outgoing").stdout);
  assert.ok(listed.joins.length >= 2);
  assert.deepEqual(listed.turns, []);
  const none = node("parity_js.mjs", "--list", "--kind", "turns", "--match", "short outgoing");
  assert.equal(none.status, 2);
  assert.match(none.stderr, /No turns parity case name contains "short outgoing"/);

  // The hard city table opens with the failure reasons and the legs that gave no verdict.
  const legs = [
    { id: "a", weather: "dry", hour: 1, park: false, expected_routes: ["s1-1"], status: "fail" },
    { id: "b", weather: "fog", hour: 2, park: false, expected_routes: ["s1-2"], status: "missing" },
  ];
  legs[0].routes = [{ id: "s1-1", pass: false, failures: ["red light", "red light", "collision"] }];
  const table = hardCityMarkdown({
    slice: "hard-city-v1",
    map: "kitsilano",
    seed: 1,
    counts: { pass: 0, fail: 1, error: 0, skipped: 0, missing: 1 },
    legs,
    shards_received: [0],
    shards_expected: 1,
    passed: false,
  });
  assert.match(table, /\nFailures: collision \(1\), red light \(1\)\.\n/);
  assert.match(table, /\nWithout a verdict: 1 missing\.\n/);

  // The Node check summary names the slowest checks and the ones the timing table lacks.
  const listedCheck = "test_listed.mjs";
  const newCheck = "test_new.mjs";
  for (const file of [listedCheck, newCheck]) writeFileSync(join(temp, file), "");
  const times = join(temp, "times.json");
  writeFileSync(times, JSON.stringify({ seconds: { [listedCheck]: 1 } }));
  const checkSummary = (path, ...args) => {
    const run = testCli("node_checks.mjs", ["--jobs", "1", "--times", times, "--summary", path, ...args], {
      cwd: temp,
      timeout: 30_000,
    });
    assert.equal(run.status, 0, run.stderr);
    return run.stdout;
  };
  const summary = join(temp, "summary.md");
  const { checks } = JSON.parse(checkSummary(summary, "--json", "-", listedCheck, newCheck));
  assert.deepEqual(
    checks.map((c) => c.file),
    [listedCheck, newCheck],
  );
  const ranked = checks.sort((a, b) => b.seconds - a.seconds).map((c) => `${c.file} (${c.seconds.toFixed(1)} s)`);
  const markdown = readFileSync(summary, "utf8");
  assert.equal(markdown.match(/^Slowest: .*$/m)?.[0], `Slowest: ${ranked.join(", ")}.`);
  assert.match(markdown, /\nNot in the timing table, so planned at the median: \S*test_new\.mjs \([\d.]+ s\)\.\n/);
  const quiet = join(temp, "quiet.md");
  checkSummary(quiet, "--slowest", "0", listedCheck);
  const quietText = readFileSync(quiet, "utf8");
  assert.match(quietText, /^1 passed, 0 failed, 0 skipped in [\d.]+ s\.$/m);
  assert.ok(!quietText.includes("Slowest:"));
  assert.ok(!quietText.includes("Not in the timing table"));

  // The repeat comparison's Markdown names the drives a single run cannot be trusted on.
  const spread = (min, mean, max) => ({ min, mean, max });
  const repeats = repeatMarkdown({
    suite_version: "v2",
    track: "open",
    source_commit: commit,
    engine: "node v22.23.4",
    drives_per_repeat: 3,
    scores_version: 1,
    drivers: [
      {
        driver: "jev",
        repeats: 3,
        passed: spread(1, 1.667, 2),
        score: spread(50, 55.5, 61),
        flags_per_decision: spread(0.01, 0.02, 0.03),
        fallbacks: spread(0, 0, 0),
        cost_usd: spread(1, 1.1, 1.2),
        by_drive: {
          flagger: { verdicts: { passed: 2, failed: 1 }, failure_reasons: { timeout: 1 } },
          "on-your-bumper": { verdicts: { passed: 0, failed: 3 }, failure_reasons: { "red light": 3 } },
          "lane|change": { verdicts: { passed: 1, failed: 2 }, failure_reasons: { "left|right\r\nturn": 2 } },
          zipper: { verdicts: { passed: 3, failed: 0 }, failure_reasons: {} },
        },
      },
    ],
  });
  assert.match(repeats, /^## Repeated runs: suite v2, open track\n/);
  assert.match(
    repeats,
    /\| jev \| 3 \| 1 \/ 1\.7 \/ 2 \| 50\.0 \/ 55\.5 \/ 61\.0 \| 0\.010 \/ 0\.020 \/ 0\.030 \| 0 \| 1\.00 \/ 1\.10 \/ 1\.20 \|/,
  );
  assert.match(
    repeats,
    /### Verdicts that changed between repeats\n\n\| Driver[^\n]*\n[^\n]*\n\| jev \| flagger \| 2 of 3 \| timeout \(1\) \|/,
  );
  assert.match(
    repeats,
    /### Failed in every repeat\n\n\| Driver[^\n]*\n[^\n]*\n\| jev \| on-your-bumper \| red light \(3\) \|/,
  );
  assert.match(repeats, /\| jev \| lane&#124;change \| 1 of 3 \| left&#124;right turn \(2\) \|/);
  assert.ok(!repeats.includes("zipper"));
  const steady = repeatMarkdown({
    suite_version: "v2",
    track: "guarded",
    source_commit: commit,
    engine: "node v22.23.4",
    drives_per_repeat: 1,
    scores_version: 1,
    drivers: [
      {
        driver: "rules",
        repeats: 2,
        passed: spread(1, 1, 1),
        score: spread(70, 70, 70),
        flags_per_decision: null,
        fallbacks: spread(0, 0, 0),
        cost_usd: spread(0, 0, 0),
        by_drive: { zipper: { verdicts: { passed: 2, failed: 0 }, failure_reasons: {} } },
      },
    ],
  });
  assert.match(steady, /\| rules \| 2 \| 1 \| 70 \| — \| 0 \| 0 \|/);
  assert.match(steady, /None: every drive had the same verdict in every repeat\./);
  assert.match(steady, /### Failed in every repeat\n\nNone\./);
  fails(
    node("compare_repeats.mjs", "--plan", "x.json", "--show-plan", "--markdown"),
    /--show-plan requires only --plan FILE/,
  );

  // An arena checkpoint is a drive output, not a listing.
  fails(node("arena_node.mjs", "--list", "--checkpoint", join(temp, "partial.json")), /--list only lists drives/);

  // A benchmark baseline is the newest complete saved run under the same conditions.
  const config = { brain: "rules", count: 2, seed: 1, weather: "dry", map: "k", engine: "node v22.23.5" };
  assert.deepEqual(conditionDifferences(config, { ...config, engine: "node v22.23.4" }), []);
  assert.deepEqual(conditionDifferences(config, { ...config, engine: "bun 1.4.5" }), ["engine"]);
  assert.deepEqual(conditionDifferences(config, { ...config, weather: "fog", park: true }), ["park", "weather"]);
  const runs = join(temp, "runs");
  const route = (id, extra = {}) => ({ id, pass: true, time_s: 30, wall_ms: 5, failures: [], ...extra });
  const save = jsonFixtureWriter(runs);
  mkdirSync(runs);
  assert.equal(findBaseline(config, { directory: runs }), null);
  const results = [route("s1-1"), route("s1-2")];
  const duplicate = [results[0], results[0]];
  const full = { config, results };
  const older = save("20261101-000000-rules.json", full);
  save("20261102-000000-rules.json", { config: { ...config, weather: "fog" }, results: [route("s1-1")] });
  writeFileSync(join(runs, "20261105-000000-rules.json"), "{");
  save("notes.json", full);
  const suite = { kind: "bench", generated_ids: ["s1-1", "s1-2"], ids: ["s1-2"], only: true };
  const selection = { config, manifest: { suite }, results: [results[1]] };
  const named = save("20261106-000000-rules.json", selection);
  assert.equal(readBaseline(named, config).run.results[0].id, "s1-2");
  for (const [i, patch] of [
    { results: [] },
    { stopped: "budget" },
    { results: duplicate },
    { results: [results[0], route("s1-2", { pass: "true" })] },
    { manifest: { suite: { generated_ids: suite.generated_ids } }, results: [results[0]] },
    { ...selection, results: [results[0]] },
    { ...selection, manifest: { suite: { ...suite, only: false } } },
  ].entries()) {
    const bad = save(`20261107-${String(i).padStart(6, "0")}-rules.json`, { ...full, ...patch });
    assert.throws(() => readBaseline(bad, config), /not a complete saved/, bad);
  }
  assert.equal(findBaseline(config, { directory: runs }).path, older, "a partial run is not picked as the newest");
  assert.equal(findBaseline(config, { directory: join(temp, "absent") }), null);
  assert.throws(() => readBaseline(join(runs, "20261102-000000-rules.json"), config), /other conditions \(weather\)/);

  // Only a shipped archive may use the files on disk when looking for a committed reference.
  const committed = (directory) => findBaseline(config, { directory, committed: true });
  assert.equal(committed(runs).path, older);
  const tracked = `data/runs/${basename(older)}`;
  const staged = "data/runs/20261108-000000-rules.json";
  const files = { [tracked]: JSON.stringify(full) };
  const environment = process.env;
  try {
    process.env = checkoutGitEnvironment();
    const checkout = tempTree(files, { git: true });
    writeFileSync(join(checkout, tracked), JSON.stringify({ config, results: [route("dirty")] }));
    writeFileSync(join(checkout, staged), JSON.stringify(full));
    execFileSync("git", ["add", staged], { cwd: checkout });
    const unborn = tempTree(files, { git: "stage" });
    assert.throws(() => committed(join(unborn, "data/runs")), /HEAD/);
    process.env.GIT_DIR = join(unborn, ".git");
    process.env.GIT_WORK_TREE = unborn;
    const head = committed(join(checkout, "data/runs"));
    assert.equal(head.path, join(checkout, tracked));
    assert.deepEqual(
      head.run.results.map((r) => r.id),
      ["s1-1", "s1-2"],
    );
  } finally {
    process.env = environment;
  }
  const found = readBaseline(older, config);
  const options = { comparable: comparableResult, canonicalJson };
  assert.throws(() => baselineComparison(found, duplicate, options), /duplicate route IDs/);
  const repeated = { ...found, run: { config, results: duplicate } };
  assert.throws(() => baselineComparison(repeated, results, options), /duplicate route IDs/);
  const comparison = baselineComparison(
    found,
    [route("s1-1", { wall_ms: 99, suite_version: "v2" }), route("s1-2", { time_s: 31 }), route("s1-3")],
    options,
  );
  assert.equal(comparison.baseline, "20261101-000000-rules.json");
  assert.deepEqual([comparison.same, comparison.changed, comparison.new], [1, 1, 1]);
  assert.deepEqual(
    comparison.routes.map((r) => r.status),
    ["same", "changed", "new"],
  );
  assert.match(comparison.routes[1].differences[0], /time_s/);
  // A baseline route the run left out is missing in a full run, and in a partial run only when selected.
  const short = baselineComparison(found, [route("s1-1")], options);
  assert.deepEqual([short.same, short.missing], [1, 1]);
  assert.deepEqual(
    short.routes.map((r) => `${r.id}:${r.status}`),
    ["s1-1:same", "s1-2:missing"],
  );
  const subset = baselineComparison(found, [route("s1-1")], { ...options, expected: ["s1-1"] });
  assert.equal(subset.missing, 0);
  for (const [args, message] of [
    [["--check", "baseline"], /--check baseline requires --baseline/],
    [["--baseline", "newest", "--trace", join(temp, "t.json")], /--baseline compares a fresh drive/],
    [["--list", "--baseline", "newest"], /--list only plans the suite/],
    [["--baseline", older, "--json", older], /need different files/],
  ]) {
    const run = node("bench_node.mjs", ...args);
    assert.equal(run.status, 1, args.join(" "));
    assert.match(run.stderr, message);
  }
  for (const [args, message] of [
    [["--check", "baseline"], /--check baseline requires --baseline/],
    [["--list", "--baseline", older], /--list only lists drives/],
  ]) {
    const run = node("arena_node.mjs", ...args);
    assert.equal(run.status, 1, args.join(" "));
    assert.match(run.stderr, message);
  }
} finally {
  rmSync(temp, { recursive: true, force: true });
}
