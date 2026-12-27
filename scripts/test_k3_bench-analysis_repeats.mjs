import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { asHeldout, printed, savedEntry, savedPath } from "./bench_analysis_fixtures.mjs";
import { completeRepeat, main as repeatMain, repeatPlan, reservedOptions } from "./bench_repeat.mjs";
import { finish, jsonFixtureWriter, SCRIPTS, tempTree, test } from "./check_support.mjs";
import { allMargins, driverMargin, main as marginMain, marginReasons, marginText } from "./driver_margin.mjs";
import { driverRanking, main as rankingMain } from "./driver_ranking.mjs";
import { describeReport, groupByDriver, loadReports } from "./run_groups.mjs";
import { main as spreadMain, repeatSpread, spreadIssues, spreadText } from "./run_spread.mjs";
import assert, { assertFields } from "./safe_assert.mjs";

// Rules in city rain on two commits: s1-12 failed on the first.
const RAIN = ["20261112-190003-rules", "20261114-210003-rules"];
// Rules in the dry city on three commits: 12 of 12 each time.
const DRY = ["20261112-190001-rules", "20261114-210001-rules", "20261121-075044-rules"];
// Jev passed 2 and 7 of 12 in the dry city, Claude Haiku 3 and 10.
const JEV = ["20261121-075524-jev", "20261203-233248-jev"];
const HAIKU = ["20261121-092730-llmclaudehaiku55", "20261204-002204-llmclaudehaiku55"];
const [rainRuns, dryRuns, jevRuns, haikuRuns] = [RAIN, DRY, JEV, HAIKU].map((names) => names.map(savedEntry));
const [jevA, jevB] = jevRuns.map((entry) => entry.report);
const [rulesArena, deepseek] = ["2026-11-11/rules-arena", "2026-11-11/deepseek-arena"].map(savedEntry);
const paths = (names) => names.map(savedPath);
const heldout = ({ name, report }) => describeReport(asHeldout(report), `heldout ${name}`);
const dir = tempTree();
const archive = tempTree();
const copy = jsonFixtureWriter(archive)("copy.json.gz", jevA);
await test("repeat spreads count distinct routes and distinguish identical repeats from changed verdicts", () => {
  const empty = tempTree();
  for (const group of [[], ["--by-driver"]])
    assert.throws(() => spreadMain(["--check", ...group, empty]), /at least one saved report/);
  const rain = repeatSpread(rainRuns);
  assert.equal(rain.varied[0].id, "s1-12");
  assert.deepEqual([rain.passed.min, rain.passed.max], [11, 12]);
  assert.ok(rain.score.range > 1 && rain.score.range < 1.2);
  assert.match(spreadText(rain), /varied s1-12: passed 1 of 2 · braked hard with a tailgater close behind \(1\)/);
  // (three repeats of twelve routes are twelve routes: the interval is as wide as one run's)
  const dry = repeatSpread(dryRuns);
  const once = repeatSpread([dryRuns[0]]);
  assertFields(dry.pass_rate, { n: 12, low: once.pass_rate.low });
  // Identical repeats are pointed out, and only those.
  const copied = repeatSpread(loadReports([savedPath(JEV[0]), copy]));
  assert.equal(copied.all_identical, true);
  assert.match(spreadText(copied), /every repeat played out identically/);
  assert.deepEqual(repeatSpread(jevRuns).identical_repeats, []);
  // --check and --max-score-range fail on a difference, and on a single run, which shows none.
  assert.equal(spreadMain(["--check", ...paths(RAIN)]), 1);
  assert.equal(spreadMain(["--check", ...paths(DRY)]), 0);
  assert.equal(spreadMain(["--max-score-range", "1", ...paths(RAIN)]), 1);
  assert.equal(spreadMain(["--max-score-range", "2", ...paths(RAIN)]), 0);
  assert.equal(spreadMain(["--check", savedPath(DRY[0])]), 1);
  assert.equal(spreadIssues(once, { maxScoreRange: 5 }).length, 1);
  const drivers = printed(spreadMain, ["--by-driver", ...paths([...JEV, ...HAIKU])]).text;
  assert.ok(/^jev: 2 repeats/m.test(drivers) && /^llm:claude-haiku-5-5: 2 repeats/m.test(drivers));
  assert.throws(() => repeatSpread([dryRuns[0], rainRuns[0]]), /other conditions \(weather\)/);
  assert.throws(() => repeatSpread([dryRuns[0], jevRuns[0]]), /one driver/);
});

await test("held-out results remain whole and aggregate even with --any-conditions", () => {
  const held = repeatSpread(rainRuns.map(heldout));
  assert.equal(held.drives.varied, 1);
  assert.deepEqual([held.varied, held.always_failed], [[], []]);
  const part = asHeldout(rainRuns[0].report);
  part.results = part.results.slice(0, 2);
  assert.throws(() => repeatSpread([describeReport(part, "part")]), /only some of the held-out routes/);
});

await test("repeat plans reject reserved options and held-out routes, including on resume", () => {
  assert.deepEqual(reservedOptions(["--features", "city", "--json=x", "--min-score", "50"]), ["--json", "--min-score"]);
  for (const option of ["--max-failures", "--max-minutes", "--baseline"])
    assert.throws(() => repeatPlan({ repeats: 2, dir, forwarded: [option, "1"] }), new RegExp(`drop ${option}`));
  for (const forwarded of [["--heldout", "1"], ["--seed", "101"], ["--seed=103"]])
    for (const resume of [true, false])
      assert.throws(() => repeatPlan({ repeats: 2, dir, forwarded, resume }), /Held-out routes are not repeated/);
  assert.equal(repeatPlan({ repeats: 2, dir, forwarded: ["--heldout", "0", "--seed", "2"] }).length, 2);
});

// Supply saved reports in place of the runner. An empty list forbids any launch.
const city = ["--brain", "jev", "--features", "city"];
const runner = ["--experimental-default-type=module", join(SCRIPTS, "bench_node.mjs")];
function repeat(folder, reports, count, options = [], forwarded = city) {
  let driven = 0;
  const spawn = (command, args) => {
    if (!reports.length) assert.fail("unexpected repeat launch");
    assert.equal(command, process.execPath);
    assert.deepEqual(args.slice(0, -1), [...runner, ...forwarded, "--json"]);
    writeFileSync(args.at(-1), JSON.stringify(reports[driven++ % reports.length]));
    return { status: 0 };
  };
  const argv = ["--dir", `${dir}/${folder}`, "--repeats", String(count), ...options, "--", ...forwarded];
  return { ...printed((args, { out }) => repeatMain(args, { spawn, out }), argv), driven };
}

await test("repeats respect the study options, verdict changes and budget before launching", () => {
  const plan = repeat("study", [], 2, ["--dry-run"]);
  assert.match(plan.text, /^node .*bench_node\.mjs --brain jev --features city --json .*repeat-1\.json\n/);
  const study = repeat("study", [jevA, jevB], 2, ["--check"]);
  assert.deepEqual([study.status, study.driven], [1, 2]);
  assert.match(study.text, /^jev: 2 repeats of 12 routes/);
  assert.equal(completeRepeat(join(dir, "study", "repeat-2.json")), true);
  // --resume drives only what is missing, and only into a study with the same options.
  assert.equal(repeat("study", [jevB], 3, ["--resume"]).driven, 1);
  assert.throws(() => repeat("study", [], 4, ["--resume"], ["--brain", "jev"]), /not \["--brain"/);
  assert.throws(() => repeat("study", [], 4), /already holds repeats/);
  // --until-varied stops at the first changed verdict; --max-cost before the third $2.45 run passes $6.
  assert.equal(repeat("until", [jevA, jevA, jevB], 4, ["--until-varied"]).driven, 3);
  assert.equal(repeat("paid", [jevA], 4, ["--max-cost", "6"]).driven, 2);
  assert.equal(repeat("one", [jevA], 4, ["--max-cost", "3", "--check"]).status, 1);
  const zero = ["--max-cost", "0"];
  for (const brain of [["--brain", "jev"], ["--brain=llm:claude-haiku-5-5"], ["--brain=decision:test"]])
    assert.throws(() => repeat("zero", [], 2, zero, brain), /positive to start a paid repeat/);
  assert.equal(repeat("zero", [dryRuns[0].report], 2, zero, ["--brain", "rules"]).driven, 2);
  assert.equal(repeat("study", [], 2, [...zero, "--resume"]).status, 0);
});

const report = (cost, total = cost) => ({
  config: { brain: "jev", features: "city" },
  summary: { cost_usd: total },
  results: [{ id: "s1-1", pass: true, cost_usd: cost }],
});
const resume = (cap) => ["--resume", "--max-cost", cap];
await test("resume budgets use saved totals and reject unknown costs", () => {
  for (const source of ["summary", "manifest"]) {
    repeat(source, [{ ...report(null), [source]: { cost_usd: 2 } }], 2);
    rmSync(join(dir, source, "repeat-1.json"));
    assert.equal(repeat(source, [], 2, resume("2")).driven, 0);
    assert.equal(repeat(source, [report(2)], 2, resume("4")).driven, 1);
  }
  // A missing price on a paid run cannot establish a zero cost. Offline drivers are free.
  repeat("unknown", [report(null)], 2);
  assert.throws(() => repeat("unknown", [], 3, resume("1")), /lacks a complete cost/);
  const free = { ...report(null), config: { brain: "rules" } };
  assert.equal(repeat("free", [free], 2, ["--max-cost", "0"], []).driven, 2);
});

await test("driver margins explain a clear lead and overlapping scores across repeats", () => {
  const apart = driverMargin(dryRuns.slice(0, 2), jevRuns);
  assert.equal(apart.separated, true);
  assert.equal(apart.passes.margin, 5);
  assert.match(marginText(apart), /separated: rules passed at least 5 more of 12 drives/);
  assertFields(apart.verdicts, { only_a: 4, unsettled: 7, p: 0.125 });
  const why = marginReasons(apart).join("\n");
  assert.match(why, /rules alone passed 4 drives, which jev failed with .*collision \(2\)/);
  assert.match(why, /the widest gap in driving measures is/);
  // Jev against Claude Haiku: not separated, with the paired score difference, effect size and rank correlation.
  const close = driverMargin(jevRuns, haikuRuns);
  assert.equal(close.separated, false);
  const { paired, effect_size: effect, rank_correlation: rank } = close.score;
  assert.ok(paired.low < paired.mean && paired.mean < paired.high && Math.abs(paired.mean) < 1);
  assert.ok(effect > 0 && effect < 0.1 && rank > 0.4 && rank < 0.5);
  const text = marginText(close);
  const reasons = marginReasons(close).join("\n");
  assert.match(text, /per-drive difference .* \(95% interval -.* to .*\)/);
  assert.match(text, /effect size of the repeats' scores 0\.\d+ · they find some of the same drives hard/);
  assert.ok(close.drives_needed > 100);
  assert.match(reasons, /about \d+ different drives of each driver: this set has 12/);
  assert.equal(close.extra_pass_cost.extra_passes, 2);
  assert.match(reasons, /each drive llm:claude-haiku-5-5 passed beyond jev's costs \$2\./);
  // A page-saved model run names its endpoint and can still be compared; arena reports save only shares.
  const page = { ...jevA, config: { ...jevA.config, endpoint: "https://example.com/v1" } };
  assert.equal(driverMargin([dryRuns[0]], [describeReport(page, "page")]).drives, 12);
  const results = deepseek.report.results.map((result) => ({ ...result, fallback_share: 0.3 }));
  const old = driverMargin([rulesArena], [describeReport({ ...deepseek.report, results }, "arena")]);
  assert.match(marginReasons(old).join("\n"), /Rules decided 30% of llm:deepseek's decisions as fallbacks/);
  assert.equal(old.score.difference, null);
  // The command line: every pair with an overview first, each drive, and the margins to hold.
  const all = printed(marginMain, ["--all-pairs", "--per-drive", ...paths([...DRY, ...JEV, ...HAIKU])]);
  assert.match(all.text, /^## Driver margins\n[\s\S]*\| rules against jev \| 12 \| yes, rules ahead \| 5 \|/);
  assert.match(all.text, /\| s1-1 \| PASS \| [\d.]+ \| FAIL \| [\d.]+ \|/);
  assert.equal(allMargins(groupByDriver([...dryRuns, ...jevRuns, ...haikuRuns])).length, 3);
  const pair = paths([...DRY, ...JEV]);
  const check = (...flags) => printed(marginMain, [...flags, ...pair]).status;
  assert.equal(check("--check-margin", "5"), 0);
  assert.equal(check("--check-margin", "6"), 1);
  assert.equal(check("--check-score-margin", "3"), 0);
  assert.equal(check("--check-score-margin", "30"), 1);
});

await test("rankings include confidence, cost and the effect of score weights", () => {
  const ranking = driverRanking([savedEntry("20261127-090850-rules"), jevRuns[1], haikuRuns[1]]);
  const [first, second, third] = ranking.drivers;
  assert.deepEqual([first.driver, second.driver, third.driver], ["rules", "llm:claude-haiku-5-5", "jev"]);
  assert.ok(first.first_share > 0.9 && first.first_share < 1);
  assert.ok(Math.abs(first.first_share + second.first_share + third.first_share - 1) < 0.01);
  assert.deepEqual([first.beaten_by, third.beaten_by], [null, "rules"]);
  assert.deepEqual(ranking.reordered_by, []);
  const rankText = printed(rankingMain, paths(["20261127-090850-rules", JEV[1]])).text;
  assert.match(rankText, /jev costs more than rules and does no better/);
  assert.match(rankText, /The order by score stays the same if pace, comfort or margin counts twice/);
  // (in snow the cautious agent scores higher than Rules, unless pace counts twice)
  const snow = driverRanking(["20261114-210004-rules", "20261111-172003-cautious"].map(savedEntry));
  assert.deepEqual(snow.score_order, ["cautious", "rules"]);
  assert.deepEqual(snow.reordered_by, [{ part: "pace", order: ["rules", "cautious"] }]);
  assert.throws(() => driverRanking([rulesArena, deepseek]), /no scores/);
});

finish();
