// The frozen input definition used by the Node writers and the publication builder.
import { parseArgs } from "node:util";
import v1 from "../data/suites/v1.json" with { type: "json" };
import v2 from "../data/suites/v2.json" with { type: "json" };
import v3 from "../data/suites/v3.json" with { type: "json" };
import v4 from "../data/suites/v4.json" with { type: "json" };
import v5 from "../data/suites/v5.json" with { type: "json" };
import v6 from "../data/suites/v6.json" with { type: "json" };
import { CUSTOM_SUITE, LEGACY_SUITE } from "../static/js/bench/suite-version.js";
import { canonicalJson } from "../static/js/brain/recording.js";
import { isMain, markdownCell as cell, readJson } from "./cli_tools.mjs";
import { isRecord, manifestPackIssue } from "./recording_artifacts.mjs";
import { benchSelectionIssue } from "./run_manifest.mjs";

function freeze(value) {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

// Every numbered definition stays loadable, so an artifact that declares an earlier version is
// still checked against the definition it declares. The Node writers label new runs with the
// active one. v2 has v1's members: it exists because the lane joins traffic follows changed
// (docs/validation/lane-join-parity-2026-11-26.md), which changed results under v1's conditions.
// v3 has the same members again: the city traffic and emergency fixes of 5 December 2026 changed
// results under v2's conditions (docs/validation/city-traffic-faults-2026-12-05.md).
// v4 has the same members: the other-maps soak fixes of 6 December 2026 changed results under
// v3's conditions (docs/validation/other-maps-soak-2026-12-06.md).
// v5 has the same members: the third round of city fixes of 7 December 2026 changed results under
// v4's conditions (docs/validation/city-faults-round-3-2026-12-07.md).
// v6 uses pack v7, revised routing and corrected traffic, stopping and yield behavior.
export const SUITES = freeze({ v1, v2, v3, v4, v5, v6 });
export const activeSuite = SUITES.v6;
export const suiteDefinition = (version) => (Object.hasOwn(SUITES, version) ? SUITES[version] : null);
export const submissionSuiteMatches = (declared, eligible) =>
  declared === CUSTOM_SUITE || (suiteDefinition(declared) !== null && declared === eligible);
// The definition an artifact is checked against: the one it declares, or the active one when it
// declares none (legacy, custom, or a run still being written).
export const definitionFor = (artifact) => suiteDefinition(artifact?.suite_version) ?? activeSuite;
// The definition a set of shards may be merged into: the numbered suite they declare, or the one
// their writer was recording for (`suite_target`, written beside the `custom` label of a partial
// run). Shards with neither predate suite v2 and may have been driven before the change that made
// it, so their merge stays custom.
export const mergeDefinition = (header) =>
  suiteDefinition(header?.suite_version) ?? suiteDefinition(header?.suite_target);

export const authoredDrive = (challenge) => ({
  map: challenge.map,
  seed: challenge.seed,
  version: challenge.version === undefined ? 1 : challenge.version,
});

const same = (a, b) => canonicalJson(a) === canonicalJson(b);
const versionFor = (issues, canonical) => (issues.length ? CUSTOM_SUITE : canonical.version);
const issue = (path, expected, actual) => ({ path, expected: expected ?? null, actual: actual ?? null });

export function suiteLabelIssues({ manifest, suite_version: label }, results) {
  const issues = [];
  if (manifest?.format === "jev-run-manifest/2" && (label === undefined || label === LEGACY_SUITE))
    issues.push(issue("suite_version", "numbered or custom", label));
  if (manifest && manifest.suite_version !== label)
    issues.push(issue("manifest.suite_version", label, manifest.suite_version));
  const mismatch = results?.find((row) => isRecord(row) && row.suite_version !== label);
  if (mismatch) issues.push(issue("results.suite_version", label, mismatch.suite_version));
  return issues;
}

export function arenaSuiteIssues({ set, drives, maps }, results, canonical = activeSuite) {
  const issues = [];
  if (set !== "all") issues.push(issue("set", "all", set));
  const expected = canonical.arena.drives;
  for (const [id, drive] of Object.entries(expected))
    if (!same(drives?.[id], drive)) issues.push(issue(`drives.${id}`, drive, drives?.[id]));
  for (const id of Object.keys(drives || {}).sort())
    if (!Object.hasOwn(expected, id)) issues.push(issue(`drives.${id}`, null, drives[id]));
  for (const [id, sha] of Object.entries(canonical.maps))
    if (maps?.[id] !== sha) issues.push(issue(`maps.${id}`, sha, maps?.[id]));
  for (const id of Object.keys(maps || {}).sort())
    if (!Object.hasOwn(canonical.maps, id)) issues.push(issue(`maps.${id}`, null, maps[id]));

  const ids = new Set();
  for (const r of results) {
    const id = r?.challenge;
    if (!Object.hasOwn(expected, id)) {
      issues.push(issue("results.challenge", "authored challenge ID", id));
      continue;
    }
    if (ids.has(id)) issues.push(issue(`results.${id}.duplicate`, false, true));
    ids.add(id);
    if (r.stopped) issues.push(issue(`results.${id}.stopped`, false, true));
    const actual = authoredDrive(r);
    if (!same(actual, expected[id])) issues.push(issue(`results.${id}.authored`, expected[id], actual));
  }
  for (const id of Object.keys(expected))
    if (!ids.has(id)) issues.push(issue(`results.${id}`, "completed drive", null));
  return issues;
}

export function arenaSuiteVersion(metadata, results, canonical = activeSuite) {
  return versionFor(arenaSuiteIssues(metadata, results, canonical), canonical);
}

export function benchSuiteIssues(
  { config, ids, route_sha, map_sha },
  results,
  canonical = activeSuite,
  { aggregateOnly = false } = {},
) {
  const { bench, maps } = canonical;
  const issues = [];
  const check = (key, wanted, actual) => {
    if (!same(wanted, actual)) issues.push(issue(key, wanted, actual));
  };
  for (const [key, value] of Object.entries(bench.config))
    if (!config.heldout || !["count", "seed"].includes(key)) check(`config.${key}`, value, config[key]);
  if (!bench.weathers.includes(config.weather)) issues.push(issue("config.weather", bench.weathers, config.weather));
  check("map_sha", maps[bench.config.map], map_sha);
  if (config.park) issues.push(issue("config.park", false, config.park));
  if (config.hour !== undefined) issues.push(issue("config.hour", "omitted", config.hour));
  if (config.cover !== undefined) issues.push(issue("config.cover", "omitted", config.cover));
  if (config.without?.length) issues.push(issue("config.without", [], config.without));
  if (config.track && config.track !== "guarded") issues.push(issue("config.track", "guarded", config.track));
  if (config.stopped) issues.push(issue("config.stopped", false, config.stopped));

  const { seeds, count } = bench.heldout;
  const expectedCount = config.heldout ? seeds.length * count : bench.ids.length;
  if (config.heldout) {
    check("config.seed", seeds[0], config.seed);
    check("config.count", expectedCount, config.count);
    check("config.seeds", seeds, config.seeds);
  }
  check("route_sha", config.heldout ? bench.heldout.route_sha : bench.route_sha, route_sha);
  if (aggregateOnly) {
    check("ids.length", expectedCount, ids?.length);
    return issues;
  }
  const expected = config.heldout
    ? seeds.flatMap((seed) => Array.from({ length: count }, (_, i) => `s${seed}-${i + 1}`))
    : bench.ids;
  check("ids", expected, ids);
  check(
    "results.ids",
    expected,
    results.map((result) => (result?.stopped ? null : result?.id)),
  );
  return issues;
}

export function benchSuiteVersion(metadata, results, canonical = activeSuite) {
  return versionFor(benchSuiteIssues(metadata, results, canonical), canonical);
}

// These declarations must agree even for a deliberately partial run, such as a hard city leg.
export function reportProvenanceIssues(report) {
  const { manifest, config, results } = report;
  const { format, suite } = manifest;
  const versioned = format === "jev-run-manifest/2";
  const legacy = format === "jev-run-manifest/1" && report.suite_version === undefined;
  const issues = [];
  if (suite.kind === "bench" && config && (suite.config !== undefined || versioned) && !same(config, suite.config))
    issues.push(issue("config", suite.config, config));
  const pack = manifestPackIssue(manifest, results, suite.config === undefined ? config : undefined);
  if (pack) issues.push(pack);
  if (format !== undefined && !versioned && !legacy)
    issues.push(issue("manifest.format", "jev-run-manifest/2", format));
  // Older no-format fixtures give the suite on the report alone.
  if (versioned || manifest.suite_version !== undefined || results.some((row) => row?.suite_version !== undefined))
    issues.push(...suiteLabelIssues(report, results));
  if (versioned && suite.kind === "bench") {
    const selection = benchSelectionIssue(suite);
    if (selection) issues.push(issue(`manifest.suite.${selection.field}`, selection.message, suite[selection.field]));
  }
  return issues;
}

// An artifact may be custom even when its drives match, for example when it was produced
// by only/skip filters. Report that distinction alongside the actual input mismatches.
export function explainSuite(report) {
  const { suite, maps } = report?.manifest || {};
  if (!suite || !maps || !Array.isArray(report.results))
    throw new Error("Expected a completed benchmark or arena report with a run manifest and results.");
  const canonical = definitionFor(report);
  let issues;
  if (suite.kind === "bench") {
    if (!suite.config) throw new Error("Benchmark manifest is missing its config.");
    issues = benchSuiteIssues({ ...suite, map_sha: maps[suite.config.map]?.fingerprint }, report.results, canonical);
  } else if (suite.kind === "arena") {
    issues = arenaSuiteIssues(
      { ...suite, maps: Object.fromEntries(Object.entries(maps).map(([id, map]) => [id, map?.fingerprint])) },
      report.results,
      canonical,
    );
  } else throw new Error(`Unknown suite kind "${suite.kind}".`);
  issues.push(...reportProvenanceIssues(report));
  if (suite.only) issues.push(issue("manifest.suite.only", false, suite.only));
  if (report.stopped) issues.push(issue("stopped", false, report.stopped));
  return {
    declared: report.suite_version ?? "legacy",
    eligible: versionFor(issues, canonical),
    issues,
  };
}

// The explanations as a Markdown table for a validation record: each report's declared and
// eligible suite and the first issues that keep it from a numbered one.
export function explanationsMarkdown(explanations, { issues = 5 } = {}) {
  const lines = ["| Report | Declared | Eligible | Qualifies | Issues |", "|---|---|---|---|---|"];
  for (const [file, e] of explanations) {
    if (e.error) {
      lines.push(`| ${cell(file)} | — | — | no | ${cell(e.error)} |`);
      continue;
    }
    const qualifies = Boolean(suiteDefinition(e.eligible)) && e.declared === e.eligible;
    const listed = e.issues.slice(0, issues).map((i) => i.path);
    const more = e.issues.length > issues ? ` and ${e.issues.length - issues} more` : "";
    lines.push(
      `| ${cell(file)} | ${cell(e.declared)} | ${cell(e.eligible)} | ${qualifies ? "yes" : "no"} | ${listed.length ? cell(listed.join(", ") + more) : "—"} |`,
    );
  }
  return `${lines.join("\n")}\n`;
}

if (isMain(import.meta.url)) {
  try {
    const { values, positionals } = parseArgs({
      options: {
        check: { type: "boolean" },
        markdown: { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
      allowPositionals: true,
    });
    const usage =
      "Usage: node scripts/canonical_suite.mjs [--check] [--markdown] REPORT.json[.gz] [REPORT.json[.gz] ...]";
    if (values.help) console.log(usage);
    else {
      if (!positionals.length) throw new Error(usage);
      if (new Set(positionals).size !== positionals.length) throw new Error("Name each report once.");
      // (one report prints its explanation; several print one per file, keyed by path, and a report
      // that cannot be read is listed with its error so the rest are still explained)
      const explanations = positionals.map((file) => {
        try {
          return [file, explainSuite(readJson(file))];
        } catch (error) {
          if (positionals.length === 1 && !values.markdown) throw error;
          return [file, { error: error.message }];
        }
      });
      const qualifies = ([, e]) => !e.error && suiteDefinition(e.eligible) && e.declared === e.eligible;
      if (values.markdown) process.stdout.write(explanationsMarkdown(explanations));
      else
        console.log(
          JSON.stringify(positionals.length === 1 ? explanations[0][1] : Object.fromEntries(explanations), null, 2),
        );
      if (values.check && !explanations.every(qualifies)) process.exitCode = 1;
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
