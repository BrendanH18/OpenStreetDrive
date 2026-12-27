// Markdown summaries of a finished Node benchmark or arena run, for a CI job summary
// (GITHUB_STEP_SUMMARY) or a pull request comment. Display only: nothing here enters a saved report.
// The text itself is built in static/js/bench/report.js, which the /bench page's Markdown export
// shares. Run on its own, it summarises saved reports without driving anything:
//
//   node --experimental-default-type=module scripts/run_summary.mjs data/runs/20261127-091927-rules.json
//   node --experimental-default-type=module scripts/run_summary.mjs --output summary.md a.json b.json.gz
//
// Several reports get an overview table first (driver, conditions, passes, score and suite per
// report), then each report's own summary.
import { appendFileSync, statSync } from "node:fs";
import { basename } from "node:path";
import { driverScores } from "../static/js/bench/scores.js";
import { checkAnalysisFiles, isMain, parseOptions, readJson, reportPaths, showHelp, splitCli } from "./cli_tools.mjs";

export {
  benchConditions,
  failureCounts,
  lowestScores,
  markdownCell,
  runSummaryMarkdown,
  savedRunHeading,
  savedRunMarkdown,
  scoreDistributionLine,
  SUMMARY_ROWS,
  weakestHabitLine,
} from "../static/js/bench/report.js";
import { markdownCell, savedRunHeading, savedRunMarkdown } from "../static/js/bench/report.js";

export function appendSummary(file, text) {
  try {
    appendFileSync(file, text);
  } catch (error) {
    throw new Error(`Cannot append the run summary to ${file}: ${error.message}`, { cause: error });
  }
}

// Older Arena reports lack distance and ride measurements. Missing headway can mean no leader.
export const hasScoreMeasurements = (result) =>
  Number.isFinite(result.distance_m) && Number.isFinite(result.rms_jerk) && Number.isFinite(result.max_lat_accel);

export function requireVerdicts(report, name) {
  if (report.results.some((result) => !result.stopped && typeof result.pass !== "boolean"))
    throw new Error(`${name} needs a boolean pass verdict for each completed drive.`);
}

// One row per saved report: its file, driver, conditions, passes, mean score and suite label.
export function overviewMarkdown(entries) {
  const lines = [
    "## Saved runs",
    "",
    "| Report | Driver | Conditions | Passed | Score | Suite |",
    "|---|---|---|---:|---:|---|",
  ];
  for (const { name, report, error } of entries) {
    if (error) {
      lines.push(`| ${markdownCell(name)} | — | ${markdownCell(error)} | — | — | — |`);
      continue;
    }
    const heading = savedRunHeading(report);
    const driver = report.config?.brain ?? report.summary?.brain ?? "unknown";
    const completed = report.results.filter((result) => !result.stopped);
    const score = completed.every(hasScoreMeasurements) ? driverScores(completed).score : null;
    lines.push(
      `| ${markdownCell(name)} | ${markdownCell(driver)} | ${markdownCell(heading.conditions.join(" · "))} | ${completed.filter((result) => result.pass === true).length}/${report.results.length} | ${score ?? "—"} | ${markdownCell(report.suite_version ?? "legacy")} |`,
    );
  }
  return `${lines.join("\n")}\n\n`;
}

const USAGE = [
  "Usage: node --experimental-default-type=module scripts/run_summary.mjs [--output FILE] [--score-breakdown] REPORT [REPORT...]",
  "  REPORT            a saved bench_node.mjs or arena_node.mjs --json report (.json or .json.gz), or a directory of them",
  "  --output <path>   append the Markdown to this file (for example GITHUB_STEP_SUMMARY) instead of printing it",
  "  --score-breakdown include the score distribution sparkbar and weakest measure",
  "  --help, -h        show this help",
].join("\n");

function main(argv) {
  const { options, paths } = splitCli(argv, ["output"]);
  let parsed;
  try {
    parsed = parseOptions(options, ["output"], ["score-breakdown"]);
  } catch (error) {
    console.error(error.message);
    return 2;
  }
  if (parsed.help) return showHelp(USAGE);
  if (!paths.length) {
    console.error("Name at least one saved report. Use --help for usage.");
    return 2;
  }
  // (a directory stands for the reports in it, by file name: a before or after tree's outputs)
  const files = paths.flatMap((path) =>
    statSync(path, { throwIfNoEntry: false })?.isDirectory() ? reportPaths(path) : [path],
  );
  checkAnalysisFiles(files, parsed.args);
  const entries = files.map((path) => {
    try {
      const report = readJson(path);
      if (!savedRunHeading(report)) throw new Error("not a saved benchmark or arena report");
      requireVerdicts(report, path);
      return { name: basename(path), report };
    } catch (error) {
      return { name: basename(path), error: error.message };
    }
  });
  const scoreBreakdown = Boolean(parsed.args["score-breakdown"]);
  const text =
    (entries.length > 1 ? overviewMarkdown(entries) : "") +
    entries.map((entry) => (entry.report ? savedRunMarkdown(entry.report, { scoreBreakdown }) : "")).join("\n");
  if (parsed.args.output) appendSummary(parsed.args.output, text);
  else process.stdout.write(text);
  const broken = entries.filter((entry) => entry.error);
  for (const entry of broken) console.error(`${entry.name}: ${entry.error}`);
  return broken.length ? 1 : 0;
}

if (isMain(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
