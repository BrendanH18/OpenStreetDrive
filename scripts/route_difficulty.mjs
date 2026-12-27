// Which drives tell drivers apart (ROADMAP Phase 9: a test that separates drivers by judgment), offline,
// from saved bench_node.mjs or arena_node.mjs --json reports of two or more drivers:
//
//   node --experimental-default-type=module scripts/route_difficulty.mjs rules.json jev.json haiku.json
//   node --experimental-default-type=module scripts/route_difficulty.mjs --slice 5 runs/
//
// A drive every driver passes, or every driver fails, says nothing about which one drives better. The
// report ranks the drives by how far the drivers' results on them are apart, lists the hardest, and
// for benchmark routes says which kind of route goes with a lower score. Several reports of one driver
// are its repeats. Held-out runs are refused: their routes are never looked at one by one.
import { markdownCell, markdownTable } from "../static/js/bench/report.js";
import { unroundedScores } from "../static/js/bench/scores.js";
import { spearman } from "../static/js/bench/stats.js";
import { isMain, parseOptions, runCliSync, wholeNumber } from "./cli_tools.mjs";
import { driveKey } from "./compare_runs.mjs";
import {
  appendText,
  DRIVER_CONDITIONS,
  differingConditions,
  groupByDriver,
  loadReports,
  matchedDrives,
  requireScores,
  splitCli,
  writeJsonReport,
} from "./run_groups.mjs";

export const DIFFICULTY_FORMAT = "jev-route-difficulty/1";
const TAGS = {
  length_m: "length",
  signals: "signals",
  stops: "stop signs",
  lefts: "left turns",
  rights: "right turns",
};
const round = (x, d = 1) => Math.round(x * 10 ** d) / 10 ** d;
const mean = (values) => values.reduce((a, b) => a + b, 0) / values.length;

// Keep mixed verdicts distinct from unanimous ones even at the limits of the display precision.
function shownRate(rate) {
  const rounded = round(rate, 2);
  return rounded === 0 || rounded === 1 ? rate : rounded;
}

// Every matched drive with each driver's pass rate and mean score on it, most telling first.
export function routeDifficulty(entries, { anyConditions = false } = {}) {
  const held = entries.filter((entry) => entry.heldout);
  if (held.length)
    throw new Error(`${held.map((entry) => entry.name).join(", ")} is held out: its routes are not ranked one by one.`);
  const groups = groupByDriver(entries);
  if (groups.size < 2)
    throw new Error(`Give the reports of at least two drivers: found ${[...groups.keys()].join(", ")}.`);
  if (entries.some((entry) => entry.kind !== entries[0].kind))
    throw new Error("Benchmark and arena reports cannot be ranked together.");
  const differ = differingConditions(entries, DRIVER_CONDITIONS);
  if (differ.length && !anyConditions)
    throw new Error(`The reports were made under other conditions (${differ.join(", ")}): pass --any-conditions.`);
  requireScores(entries);
  const ids = matchedDrives(entries);
  if (!ids.length) throw new Error("The reports share no drive.");
  const key = driveKey(entries[0].kind);
  const tables = [...groups].map(([driver, reports]) => ({
    driver,
    runs: reports.map(({ report }) => new Map(report.results.map((result) => [key(result), result]))),
  }));
  const drives = ids.map((id) => {
    const drivers = tables.map(({ driver, runs }) => {
      const results = runs.map((run) => run.get(id));
      return {
        driver,
        pass_rate: results.filter((result) => result.pass).length / results.length,
        score: mean(results.map((result) => unroundedScores(result).score)),
      };
    });
    const rates = drivers.map((d) => d.pass_rate);
    const scores = drivers.map((d) => d.score);
    return {
      id,
      pass_rate: mean(rates),
      score: mean(scores),
      pass_gap: Math.max(...rates) - Math.min(...rates),
      score_gap: Math.max(...scores) - Math.min(...scores),
      drivers,
      tags: tables[0].runs[0].get(id).tags ?? null,
    };
  });
  const telling = [...drives].sort(
    (a, b) => b.pass_gap - a.pass_gap || b.score_gap - a.score_gap || a.id.localeCompare(b.id),
  );
  const hardest = [...drives].sort(
    (a, b) => a.pass_rate - b.pass_rate || a.score - b.score || a.id.localeCompare(b.id),
  );
  return {
    format: DIFFICULTY_FORMAT,
    drivers: tables.map((t) => t.driver),
    drives: drives.length,
    telling: telling.filter((drive) => drive.pass_gap > 0).length,
    all_passed: drives.filter(({ drivers }) => drivers.every((driver) => driver.pass_rate === 1)).length,
    all_failed: drives.filter(({ drivers }) => drivers.every((driver) => driver.pass_rate === 0)).length,
    ranked: telling.map((drive) => ({
      id: drive.id,
      pass_rate: shownRate(drive.pass_rate),
      score: round(drive.score),
      pass_gap: shownRate(drive.pass_gap),
      score_gap: round(drive.score_gap),
      drivers: drive.drivers.map(({ driver, pass_rate, score }) => ({
        driver,
        pass_rate: shownRate(pass_rate),
        score: round(score),
      })),
    })),
    hardest: hardest.map((drive) => drive.id),
    // (the rank correlation of a route's mean score with each of its tags: negative where more of it
    // goes with a lower score)
    tags: Object.entries(TAGS)
      .map(([tag, name]) => ({
        tag: name,
        correlation: spearman(
          drives.map((drive) => drive.tags?.[tag] ?? null),
          drives.map((drive) => drive.score),
        ),
      }))
      .filter((row) => row.correlation !== null)
      .sort((a, b) => a.correlation - b.correlation),
  };
}

const pct = (x) => (x < 0.01 ? "<1%" : x > 0.99 ? ">99%" : `${Math.round(x * 100)}%`);
const headline = (d) =>
  `${d.drivers.join(", ")} on ${d.drives} drives: ${d.telling} tell them apart by verdict, ${d.all_passed} every driver passed, ${d.all_failed} every driver failed`;
const tagLine = (d) =>
  d.tags.length
    ? `Score against route tags (rank correlation): ${d.tags.map((t) => `${t.tag} ${t.correlation}`).join(", ")}`
    : null;

export function difficultyMarkdown(d, { top = 10 } = {}) {
  const row = (drive) => [
    drive.id,
    ...d.drivers.map((name) => {
      const { pass_rate: rate, score } = drive.drivers.find((x) => x.driver === name);
      return `${rate === 1 ? "PASS" : rate === 0 ? "FAIL" : pct(rate)} ${score}`;
    }),
    drive.score_gap,
  ];
  const table = (drives) =>
    markdownTable(["Drive", ...d.drivers.map((name) => `${name} (result, score)`), "Score gap"], drives.map(row), {
      numeric: ["Score gap"],
    });
  const byId = new Map(d.ranked.map((drive) => [drive.id, drive]));
  const tags = tagLine(d);
  return `${[
    "## Drives that tell drivers apart",
    "",
    `${markdownCell(headline(d))}.`,
    "",
    table(d.ranked.slice(0, top)),
    "Hardest drives:",
    "",
    table(d.hardest.slice(0, top).map((id) => byId.get(id))),
    ...(tags ? [`${tags}.`, ""] : []),
  ].join("\n")}\n`;
}

const USAGE = [
  "Usage: node --experimental-default-type=module scripts/route_difficulty.mjs [options] REPORT REPORT [REPORT...]",
  "  REPORT             saved bench_node.mjs or arena_node.mjs --json reports of two or more drivers, or a directory",
  "  --top <N>          list at most N drives per table (default: 10)",
  "  --slice <N>        print only the N most telling drives, as the runners' --only option",
  "  --json <path|->    save the ranking as jev-route-difficulty/1 (- for stdout, .gz to compress)",
  "  --summary <path>   append the Markdown to a file (for example GITHUB_STEP_SUMMARY)",
  "  --any-conditions   rank reports made under other conditions together anyway",
  "  --help, -h         show this help",
].join("\n");
const VALUED = ["top", "slice", "json", "summary"];

export function main(argv, { out = (text) => process.stdout.write(text) } = {}) {
  const { options, paths } = splitCli(argv, VALUED);
  const { help, args } = parseOptions(options, VALUED, ["any-conditions"]);
  if (help) {
    out(`${USAGE}\n`);
    return 0;
  }
  if (!paths.length) throw new Error("Name the saved reports of at least two drivers. Use --help for usage.");
  const top = wholeNumber("top", args.top, 10, { min: 1 });
  const slice = args.slice === undefined ? null : wholeNumber("slice", args.slice, 0, { min: 1 });
  if (slice && args.json === "-") throw new Error("Choose either --slice or --json - for stdout.");
  const difficulty = routeDifficulty(loadReports(paths, args), { anyConditions: Boolean(args["any-conditions"]) });
  if (args.json) writeJsonReport(args.json, difficulty);
  if (args.summary) appendText(args.summary, difficultyMarkdown(difficulty, { top }));
  if (slice) {
    const ids = difficulty.ranked.slice(0, slice).map((drive) => drive.id);
    out(`--only ${ids.join(",")}\n`);
  } else if (args.json !== "-") out(difficultyMarkdown(difficulty, { top }));
  return 0;
}

if (isMain(import.meta.url)) runCliSync(() => main(process.argv.slice(2)));
