// Compare a benchmark run with a saved one under the same conditions (AGENTS.md: after a change to
// physics, traffic, planner or router, rerun suite seed 1 and compare with the newest committed run in
// data/runs/). Used by `bench_node.mjs --baseline FILE|newest`.
import { execFileSync } from "node:child_process";
import { lstatSync, readdirSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { markdownTable } from "../static/js/bench/report.js";
import { isMain, jsonDifferences, readJson } from "./cli_tools.mjs";
import { reportKind, stopReason } from "./compare_runs.mjs";
import { benchSelectionIssue, checkoutGitEnvironment } from "./run_manifest.mjs";

export const RUNS = fileURLToPath(new URL("../data/runs/", import.meta.url));
const RUN_NAME = /^\d{8}-\d{6}-[a-z0-9]+\.json$/;
const runtime = (engine) => String(engine ?? "").split(" ")[0];

// The config keys whose values differ between two runs, ignoring the engine's version (which is
// reported apart: results are only comparable within one JavaScript engine, docs/rules-baseline.md).
export function conditionDifferences(baseline, config) {
  const keys = [...new Set([...Object.keys(baseline ?? {}), ...Object.keys(config ?? {})])].filter(
    (key) => key !== "engine",
  );
  const differ = keys.filter((key) => JSON.stringify(baseline?.[key]) !== JSON.stringify(config?.[key])).sort();
  if (runtime(baseline?.engine) !== runtime(config?.engine)) differ.push("engine");
  return differ;
}

// A named baseline or repeat may cover a deliberate selection. The generated count can be
// smaller than config.count, which is only the number of routes requested.
export function completeBenchmark(run) {
  if (reportKind(run) !== "bench" || !run.results.length || stopReason(run) !== null || run.complete === false)
    return false;
  const ids = new Set();
  for (const result of run.results) {
    if (!result.id.trim() || ids.has(result.id) || typeof result.pass !== "boolean") return false;
    ids.add(result.id);
  }
  for (const count of [run.config.completed, run.summary?.scenarios])
    if (count !== undefined && count !== ids.size) return false;
  const suite = run.manifest?.suite;
  if (!suite) return !run.manifest?.format;
  if (suite.kind !== undefined && suite.kind !== "bench") return false;
  const selected = suite.ids === undefined && !suite.only ? suite.generated_ids : suite.ids;
  const generated = suite.generated_ids === undefined ? selected : suite.generated_ids;
  if (benchSelectionIssue({ ...suite, ids: selected }, generated)) return false;
  return selected.length === ids.size && selected.every((id) => ids.has(id));
}

// Read the blobs listed by one HEAD tree, even if the index or working copy has changed.
// Only a release archive without Git metadata uses the shipped files instead.
function committedRuns(directory) {
  const projectRuns = resolve(directory) === resolve(RUNS);
  let root = projectRuns ? resolve(RUNS, "../..") : resolve(directory);
  while (!lstatSync(join(root, ".git"), { throwIfNoEntry: false })) {
    if (projectRuns || root === dirname(root)) return null;
    root = dirname(root);
  }
  const env = checkoutGitEnvironment();
  const git = (...args) =>
    execFileSync("git", args, { cwd: root, env, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 8 * 1024 ** 2 });
  const prefix = relative(root, directory).split(sep).join("/");
  const listing = git("ls-tree", "-z", "HEAD", "--", prefix ? `${prefix}/` : ".").toString();
  const blobs = new Map();
  for (const entry of listing.split("\0")) {
    const match = /^100\d{3} blob ([0-9a-f]+)\t(.+)$/.exec(entry);
    if (match) blobs.set(basename(match[2]), match[1]);
  }
  const decoder = new TextDecoder("utf-8", { fatal: true });
  return {
    files: [...blobs.keys()],
    read: (file) => JSON.parse(decoder.decode(git("cat-file", "blob", blobs.get(file)))),
  };
}

function* eligibleBaselines({ directory = RUNS, committed = resolve(directory) === resolve(RUNS) } = {}) {
  const archive = committed ? committedRuns(directory) : null;
  let files;
  try {
    files = archive?.files ?? readdirSync(directory);
  } catch {
    return;
  }
  for (const file of files
    .filter((name) => RUN_NAME.test(name))
    .sort()
    .reverse()) {
    const path = join(directory, file);
    let run;
    try {
      run = archive ? archive.read(file) : readJson(path);
    } catch {
      continue;
    }
    if (completeBenchmark(run) && !run.manifest?.suite?.only) yield { path, run };
  }
}

// The newest complete saved run (by its timestamped name) with the same conditions, or null. Under
// data/runs/ (the default) only committed runs count; `committed: false` takes every run there.
export function findBaseline(config, options) {
  for (const baseline of eligibleBaselines(options))
    if (!conditionDifferences(baseline.run.config, config).length) return baseline;
  return null;
}

// When no saved run matches: the newest complete committed run that differs from `config` in the
// fewest conditions, with those conditions, so the message says what to change (or what is missing).
// Null when there is no complete run at all.
export function nearestBaseline(config, options) {
  let best = null;
  for (const { path, run } of eligibleBaselines(options)) {
    const differ = conditionDifferences(run.config, config);
    if (!best || differ.length < best.differ.length) best = { path, differ };
  }
  return best;
}

// Read a named baseline and check it was run under these conditions.
export function readBaseline(path, config) {
  const run = readJson(path);
  if (!completeBenchmark(run)) throw new Error(`${path} is not a complete saved benchmark run.`);
  const differ = conditionDifferences(run.config, config);
  if (differ.length) throw new Error(`${path} was run under other conditions (${differ.join(", ")}).`);
  return { path, run };
}

// Each driven route against the baseline's: `same`, `changed` (with the first differing fields) or
// `new` (the baseline did not drive it), then `missing` for a baseline route this run did not drive.
// `expected` limits the missing ones to a partial run's selection (null: a full run, all of them).
// Timings and diagnostics are left out by `comparable`.
export function baselineComparison({ path, run }, results, { comparable, canonicalJson, limit = 12, expected = null }) {
  const saved = new Map(run.results.map((result) => [result.id, result]));
  const driven = new Set(results.map((result) => result.id));
  if (saved.size !== run.results.length || driven.size !== results.length)
    throw new Error("Cannot compare benchmark runs with duplicate route IDs.");
  const wanted = expected ? new Set(expected) : null;
  const missing = [...saved.keys()]
    .filter((id) => !driven.has(id) && (!wanted || wanted.has(id)))
    .map((id) => ({ id, status: "missing" }));
  const routes = results.map((result) => {
    if (!saved.has(result.id)) return { id: result.id, status: "new" };
    const differences = jsonDifferences(comparable(saved.get(result.id)), comparable(result), canonicalJson, {
      limit,
    });
    return differences.length ? { id: result.id, status: "changed", differences } : { id: result.id, status: "same" };
  });
  routes.push(...missing);
  const count = (status) => routes.filter((route) => route.status === status).length;
  // (the routes whose verdict moved, apart from the field-by-field list)
  const flipped = (pass) =>
    results
      .filter((result) => saved.has(result.id) && saved.get(result.id).pass === !pass && result.pass === pass)
      .map((result) => result.id);
  return {
    baseline: basename(path),
    newly_failing: flipped(false),
    newly_passing: flipped(true),
    baseline_engine: run.config.engine ?? null,
    same: count("same"),
    changed: count("changed"),
    new: count("new"),
    missing: count("missing"),
    routes,
  };
}

// Run on its own: compare a saved report with the newest committed run under its conditions,
// offline, as `bench_node.mjs --baseline newest` would have after driving it.
//   node --experimental-default-type=module scripts/bench_baseline.mjs RUN.json [--check] [--markdown]
async function main(argv) {
  const check = argv.includes("--check");
  const markdown = argv.includes("--markdown");
  const paths = argv.filter((arg) => !["--check", "--markdown"].includes(arg));
  if (argv.includes("--help") || argv.includes("-h") || paths.length !== 1 || paths[0].startsWith("--")) {
    console.log(
      "Usage: node --experimental-default-type=module scripts/bench_baseline.mjs REPORT [--check] [--markdown]",
    );
    return argv.includes("--help") || argv.includes("-h") ? 0 : 2;
  }
  const report = readJson(paths[0]);
  if (!completeBenchmark(report)) throw new Error(`${paths[0]} is not a complete saved benchmark run.`);
  const baseline = findBaseline(report.config);
  if (!baseline) {
    const near = nearestBaseline(report.config);
    console.error(
      `No complete committed run in ${RUNS} matches ${paths[0]}${near ? `; the nearest, ${basename(near.path)}, differs in ${near.differ.join(", ")}` : ""}.`,
    );
    return 2;
  }
  const { canonicalJson, comparableResult } = await import("../static/js/brain/recording.js");
  const suite = report.manifest?.suite;
  const comparison = baselineComparison(baseline, report.results, {
    comparable: comparableResult,
    canonicalJson,
    expected: suite?.only ? suite.ids : null,
  });
  if (markdown) {
    process.stdout.write(
      markdownTable(
        ["Baseline", "Engine", "Identical", "Changed", "New", "Missing", "Newly failing", "Newly passing"],
        [
          [
            ...[comparison.baseline, comparison.baseline_engine],
            ...[comparison.same, comparison.changed, comparison.new, comparison.missing],
            ...[comparison.newly_failing.join(", "), comparison.newly_passing.join(", ")],
          ],
        ],
        { numeric: ["Identical", "Changed", "New", "Missing"] },
      ),
    );
    return check && comparison.changed + comparison.new + comparison.missing > 0 ? 1 : 0;
  }
  console.log(`baseline ${comparison.baseline} (${comparison.baseline_engine ?? "unknown engine"})`);
  for (const route of comparison.routes.filter((route) => route.status !== "same")) {
    console.log(`  ${route.status} ${route.id}`);
    for (const line of route.differences ?? []) console.log(`    ${line}`);
  }
  console.log(
    `${comparison.same} of ${report.results.length} routes identical${comparison.changed ? `, ${comparison.changed} changed` : ""}${comparison.new ? `, ${comparison.new} not in the baseline` : ""}${comparison.missing ? `, ${comparison.missing} not driven` : ""}${comparison.newly_failing.length ? `; newly failing ${comparison.newly_failing.join(", ")}` : ""}${comparison.newly_passing.length ? `; newly passing ${comparison.newly_passing.join(", ")}` : ""}`,
  );
  return check && comparison.changed + comparison.new + comparison.missing > 0 ? 1 : 0;
}

if (isMain(import.meta.url))
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      console.error(error.message);
      process.exitCode = 2;
    },
  );
