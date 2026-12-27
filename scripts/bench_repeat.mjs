// Drive the same benchmark several times and report the spread (ROADMAP 7.5): a wrapper around
// bench_node.mjs, which it runs once per repeat with the options after `--`, each repeat saving its
// own report, and around run_spread.mjs, which reads them back. The server must be running, as for
// bench_node.mjs.
//
//   node --experimental-default-type=module scripts/bench_repeat.mjs --repeats 3 --dir repeats -- --features city
//   node --experimental-default-type=module scripts/bench_repeat.mjs --repeats 2 --dir twice --check -- --brain rules
//
// For Rules, which is deterministic in lockstep, two repeats with --check are a determinism check:
// any verdict that varies fails. For a model driver the repeats are the declared runs of a
// comparison; --resume skips the repeats already saved complete, so an interrupted study continues
// instead of paying again. --dry-run prints the commands without driving.
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { format } from "node:path";
import { fileURLToPath } from "node:url";
import { isHeldoutRun } from "../static/js/bench/heldout.js";
import { driverKind } from "../static/js/brain/recording.js";
import { completeBenchmark } from "./bench_baseline.mjs";
import { checkFiles, isMain, parseOptions, readJson, runCliSync, showHelp, wholeNumber } from "./cli_tools.mjs";
import { appendText, loadReports, writeJsonReport } from "./run_groups.mjs";
import { runCost } from "./run_manifest.mjs";
import { repeatSpread, spreadIssues, spreadMarkdown, spreadText } from "./run_spread.mjs";

const RUNNER = fileURLToPath(new URL("./bench_node.mjs", import.meta.url));
const MAX_REPEATS = 20;
// Options the wrapper owns or that do not make a repeatable suite run.
export const RESERVED = Object.freeze([
  "json",
  "record",
  "replay",
  "list",
  "list-format",
  "trace",
  "trace-from",
  "checkpoint",
  "summary",
  "check",
  "baseline",
  "only-failed",
  "fail-fast",
  "max-failures",
  "max-minutes",
  "min-score",
  "help",
]);

// The forwarded bench_node.mjs options the wrapper cannot pass on, as `--name`.
export function reservedOptions(forwarded) {
  return [
    ...new Set(
      forwarded
        .filter((token) => token.startsWith("--") && token.length > 2)
        .map((token) => token.slice(2).split("=")[0])
        .filter((name) => RESERVED.includes(name)),
    ),
  ].map((name) => `--${name}`);
}

// Keep ".." after a symlink intact even when the study directory has yet to be created.
export const repeatFile = (dir, index) => format({ dir, base: `repeat-${index}.json` });

// Whether `file` already holds a complete saved run (for --resume).
export function completeRepeat(file) {
  if (!statSync(file, { throwIfNoEntry: false })?.isFile()) return false;
  try {
    return completeBenchmark(readJson(file));
  } catch {
    return false;
  }
}

// The bench_node.mjs options a directory's repeats were driven with, beside them (and not named .json,
// so that the directory still reads as a set of reports).
export const optionsFile = (dir) => format({ dir, base: "repeat-options.txt" });

// Refuse to mix two studies in one directory, before anything is driven or paid for.
function requireSameStudy(dir, plan, forwarded, resume) {
  const saved = plan.filter((step) => statSync(step.file, { throwIfNoEntry: false }));
  if (!saved.length) return;
  if (!resume) throw new Error(`${dir} already holds repeats: pass --resume to continue them, or name another --dir.`);
  const file = optionsFile(dir);
  const options = statSync(file, { throwIfNoEntry: false }) ? readFileSync(file, "utf8").trim() : "unknown options";
  if (options !== JSON.stringify(forwarded))
    throw new Error(`The repeats in ${dir} were driven with ${options}, not ${JSON.stringify(forwarded)}.`);
}

// The value of a forwarded bench_node.mjs option, given as `--name value` or `--name=value`.
function forwardedValue(forwarded, name) {
  const at = forwarded.findLastIndex((token) => token === `--${name}` || token.startsWith(`--${name}=`));
  return at < 0 ? undefined : forwarded[at].includes("=") ? forwarded[at].split("=")[1] : forwarded[at + 1];
}

// The repeats to run: each one's file, its bench_node.mjs arguments and whether --resume skips it.
export function repeatPlan({ repeats, dir, forwarded = [], resume = false }) {
  const reserved = reservedOptions(forwarded);
  if (reserved.length)
    throw new Error(
      `bench_repeat.mjs sets ${reserved.join(", ")} itself or cannot repeat with ${reserved.length === 1 ? "it" : "them"}: drop ${reserved.join(", ")}.`,
    );
  const heldout = forwardedValue(forwarded, "heldout") === "1";
  if (isHeldoutRun({ config: { heldout, seed: Number(forwardedValue(forwarded, "seed")) } }))
    throw new Error("Held-out routes are not repeated (docs/rules-baseline.md): use a tuned seed.");
  const plan = Array.from({ length: repeats }, (_, i) => {
    const file = repeatFile(dir, i + 1);
    return {
      index: i + 1,
      file,
      skip: resume && completeRepeat(file),
      argv: ["--experimental-default-type=module", RUNNER, ...forwarded, "--json", file],
    };
  });
  requireSameStudy(dir, plan, forwarded, resume);
  return plan;
}

const USAGE = [
  "Usage: node --experimental-default-type=module scripts/bench_repeat.mjs --repeats N --dir DIRECTORY [options] -- [bench_node options]",
  `  --repeats <N>          how many times to drive the suite (2 to ${MAX_REPEATS})`,
  "  --dir <directory>      where each repeat's report goes (repeat-1.json, repeat-2.json, ...); created if absent",
  "  --resume               skip the repeats already saved complete in the directory",
  "  --until-varied         stop as soon as a drive's verdict has varied between the repeats so far",
  "  --max-cost <usd>       forecast the total using the mean of all completed repeats in the directory",
  "                         the first paid repeat needs a positive allowance and has no estimate",
  "                         use the server spend limit for a hard cap",
  "  --dry-run              print the commands and stop",
  "  --markdown             print the spread as Markdown",
  "  --json <path|->        save the spread as jev-run-spread/1 (- for stdout, .gz to compress)",
  "  --summary <path>       append the Markdown to a file (for example GITHUB_STEP_SUMMARY)",
  "  --check                exit 1 when any route's verdict varied between repeats",
  "  --max-score-range <N>  exit 1 when the repeats' mean scores range over more than N points",
  "  --help, -h             show this help",
  `The wrapper sets --json itself; it refuses ${RESERVED.filter((name) => name !== "help" && name !== "json")
    .map((name) => `--${name}`)
    .join(", ")}.`,
].join("\n");

export function main(argv, { spawn = spawnSync, out = (text) => process.stdout.write(text) } = {}) {
  const split = argv.indexOf("--");
  const own = split < 0 ? argv : argv.slice(0, split);
  const forwarded = split < 0 ? [] : argv.slice(split + 1);
  const parsed = parseOptions(
    own,
    ["repeats", "dir", "max-cost", "max-score-range", "json", "summary"],
    ["resume", "until-varied", "dry-run", "markdown", "check"],
  );
  if (parsed.help) return showHelp(USAGE);
  const { args } = parsed;
  if (args.repeats === undefined || !args.dir)
    throw new Error("Give --repeats N and --dir DIRECTORY. Use --help for usage.");
  if (args.markdown && args.json === "-") throw new Error("Choose either --markdown or --json - for stdout.");
  const repeats = wholeNumber("repeats", args.repeats, 0, { min: 2, max: MAX_REPEATS });
  let maxScoreRange = null;
  if (args["max-score-range"] !== undefined) {
    if (!/^\d+(?:\.\d+)?$/.test(args["max-score-range"]))
      throw new Error("--max-score-range needs a number of points.");
    maxScoreRange = Number(args["max-score-range"]);
  }
  const maxCost = args["max-cost"] === undefined ? null : Number(args["max-cost"]);
  if (maxCost !== null && (!/^\d+(?:\.\d+)?$/.test(args["max-cost"]) || !Number.isFinite(maxCost)))
    throw new Error("--max-cost needs an amount in US dollars.");
  const dir = statSync(args.dir, { throwIfNoEntry: false }) ? realpathSync.native(args.dir) : args.dir;
  // A shorter resume still owns every study file and owes the cost of all completed repeats.
  const study = repeatPlan({ repeats: MAX_REPEATS, dir, forwarded, resume: Boolean(args.resume) });
  const plan = study.slice(0, repeats);
  const paid = driverKind(forwardedValue(forwarded, "brain"));
  const budgeted = maxCost !== null && plan.some((step) => !step.skip);
  if (budgeted && maxCost === 0 && paid) throw new Error("--max-cost must be positive to start a paid repeat.");
  if (args["dry-run"]) {
    for (const step of plan)
      out(
        `${step.skip ? "# already complete: " : ""}node ${step.argv.map((token) => (/^[\w./:=,@+-]+$/.test(token) ? token : JSON.stringify(token))).join(" ")}\n`,
      );
    return 0;
  }
  mkdirSync(dir, { recursive: true });
  checkFiles(
    {},
    {
      "repeat-options": optionsFile(dir),
      ...Object.fromEntries(study.map((step) => [`repeat-${step.index}`, step.file])),
      json: args.json === "-" ? undefined : args.json,
      summary: args.summary,
    },
  );
  const completed = new Map();
  let spentMicros = 0;
  let counted = 0;
  const include = (step) => {
    const [entry] = loadReports([step.file]);
    if (step.index <= repeats) completed.set(step.index, entry);
    if (!budgeted) return;
    const { results, summary, manifest } = entry.report;
    const totals = [summary, manifest].filter((row) => row?.cost_usd != null);
    if (paid && !totals.length && results.some((result) => result.cost_usd == null))
      throw new Error(`${step.file} lacks a complete cost for --max-cost.`);
    // A saved total can include costs absent from individual drives. Never charge both.
    const cost = Math.max(runCost(results), ...totals.map((row) => runCost([row])));
    spentMicros += Math.round(cost * 1e6);
    counted++;
  };
  for (const step of study) if (step.skip && (budgeted || step.index <= repeats)) include(step);
  const spreadSoFar = () => repeatSpread(plan.map((step) => completed.get(step.index)).filter(Boolean));
  writeFileSync(optionsFile(dir), `${JSON.stringify(forwarded)}\n`);
  for (const step of plan) {
    if (step.skip) {
      console.error(`[repeat ${step.index}/${repeats}] already complete: ${step.file}`);
      continue;
    }
    if (args["until-varied"] && completed.size > 1 && spreadSoFar().drives.varied) {
      console.error(`[repeat ${step.index}/${repeats}] not needed: a verdict has already varied`);
      break;
    }
    // Compare the mean projection in one division, without adding floating-point dollar amounts.
    const projected = spentMicros * (counted + 1);
    if (!Number.isSafeInteger(projected)) throw new Error("Projected repeat cost exceeds the supported range.");
    if (counted && projected / (counted * 1e6) > maxCost) {
      const message = `[repeat ${step.index}/${repeats}] not started: ${counted} cost $${(spentMicros / 1e6).toFixed(2)} and --max-cost is $${args["max-cost"]}`;
      if (!completed.size) throw new Error(message);
      console.error(message);
      break;
    }
    console.error(`[repeat ${step.index}/${repeats}] driving into ${step.file}`);
    // (the runner's own lines go to stderr, so stdout carries the spread alone)
    const run = spawn(process.execPath, step.argv, { stdio: ["ignore", 2, 2] });
    if (run.error) throw new Error(`Repeat ${step.index} could not start: ${run.error.message}`);
    if (run.status !== 0)
      throw new Error(
        `Repeat ${step.index} ended with status ${run.status ?? run.signal}: the spread needs every repeat.`,
      );
    if (!completeRepeat(step.file)) throw new Error(`Repeat ${step.index} left no complete report at ${step.file}.`);
    include(step);
  }
  const spread = spreadSoFar();
  if (args.json) writeJsonReport(args.json, spread);
  if (args.summary) appendText(args.summary, spreadMarkdown(spread));
  if (args.json !== "-") out(args.markdown ? spreadMarkdown(spread) : spreadText(spread));
  const issues = spreadIssues(spread, { check: Boolean(args.check), maxScoreRange });
  for (const issue of issues) console.error(`bench_repeat: ${issue}.`);
  return issues.length ? 1 : 0;
}

if (isMain(import.meta.url)) runCliSync(() => main(process.argv.slice(2)));
