import { linkSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { asHeldout, printed, savedEntry, savedPath } from "./bench_analysis_fixtures.mjs";
import { finish, jsonFixtureWriter, tempTree, test } from "./check_support.mjs";
import { readJson } from "./cli_tools.mjs";
import { freshTunedSeed, heldoutGap, main as heldoutMain } from "./heldout_report.mjs";
import { gateMeasures, gateReport, gateThresholds, main as gateMain, THRESHOLDS } from "./run_gate.mjs";
import { describeReport } from "./run_groups.mjs";
import assert from "./safe_assert.mjs";

// Rules passed 12 of 12 tuned routes in the dry city; Jev's 7 of 12 stand for its held-out run.
const RULES = "20261127-090850-rules";
const JEV = "20261203-233248-jev";
const [rules, jev] = [RULES, JEV].map(savedEntry);
const jevHeldout = asHeldout(jev.report);
const tuned = describeReport({ ...rules.report, config: { ...rules.report.config, brain: "jev" } }, "tuned.json");
const heldout = describeReport(jevHeldout, "heldout.json");

const dir = tempTree();
const runs = tempTree();
const compare = (...args) => printed(heldoutMain, ["--runs", runs, ...args]);
const check = (...args) => printed(gateMain, args);
const save = jsonFixtureWriter(dir);
const tunedPath = save(tuned.name, tuned.report);
const heldoutPath = save(heldout.name, jevHeldout);
function protect(run, option, path, ...args) {
  const before = readFileSync(path);
  assert.throws(() => run(option, path, ...args), /need different files/);
  assert.ok(readFileSync(path).equals(before), `changed ${path}`);
}
const roster = (passed, brain = "jev", seed = 1) => ({
  config: { brain, map: "kitsilano", seed },
  results: Array.from({ length: 12 }, (_, i) => ({ id: `s${seed}-${i + 1}`, pass: i < passed })),
});
const study = tempTree();
const saveStudy = jsonFixtureWriter(study);
const first = saveStudy("jev-tuned.json", roster(12));
const second = saveStudy("jev-heldout.json", asHeldout(roster(7)));

const part = { ...jevHeldout, results: jevHeldout.results.slice(0, 6) };

await test("the held-out gap compares whole sets without disclosing route IDs", () => {
  const gap = heldoutGap(tuned, heldout);
  assert.deepEqual([gap.tuned.passed, gap.heldout.passed], [12, 7]);
  assert.equal(gap.gap_points, 41.7);
  assert.ok(gap.p > 0.03 && gap.p < 0.05 && !gap.within_noise);
  assert.equal(gap.tuned.route_mix.length_m, gap.heldout.route_mix.length_m);
  assert.ok(gap.tuned.route_mix.length_m > 500 && gap.tuned.route_mix.signals > 0);
  const jerk = gap.measures.find((row) => row.label === "jerk");
  assert.ok(jerk.tuned > 0.5 && jerk.heldout < 0.4 && jerk.difference < 0);
  for (const format of [[], ["--markdown"]]) {
    const { text } = compare(...format, tunedPath, heldoutPath);
    assert.match(text, format.length ? /\| mean length\\?_m \| \d/ : /route mix \(tuned, held out\): length_m \d/);
    assert.match(text, format.length ? /\| jerk \| 0\.5\d* \| 0\.3/ : /driving measures .*jerk 5\d%, 3\d%/);
    for (const { id } of jevHeldout.results) assert.ok(!text.includes(id), `names held-out route ${id}`);
  }
  // Only the map's whole held-out set is read, also as the page saves it (the map by its pack's hash).
  assert.throws(() => heldoutGap(tuned, describeReport(part, "part.json")), /only some of the held-out routes/);
  const fromPage = { ...jevHeldout, config: { ...jevHeldout.config, map: "623b012bc8b5" } };
  assert.equal(heldoutGap(tuned, describeReport(fromPage, "page.json")).heldout.passed, 7);
  assert.throws(() => heldoutGap(heldout, tuned), /the first report is the tuned run/);
});

await test("directory inputs are protected and count toward the next unused seed", () => {
  const hard = join(dir, "hard-link");
  linkSync(second, hard);
  protect(compare, "--summary", hard, study);

  const bare = JSON.parse(compare(study, "--json", "-").text);
  assert.match(bare.next.join(" "), /--seed 2,/);
  const other = roster(12, "rules", "2");
  saveStudy("rules-tuned.json", other);
  saveStudy("rules-heldout.json", asHeldout(other));
  const both = compare("--markdown", study).text;
  assert.match(both, /^## Held-out gaps\n/);
  assert.match(both, /\| jev \| 12\/12 \| 7\/12 \| 41\.7 \|/);
  assert.match(both, /\| rules \| 12\/12 \| 12\/12 \| 0 \|/);
  assert.match(both, /## Held-out gap: rules/);
  assert.match(both, /--seed 3,/);
  jsonFixtureWriter(runs)("inventory.json", { config: { seeds: ["3"] } });
  assert.match(compare(study).text, /--seed 4,/);
  const absent = printed(heldoutMain, ["--runs", join(dir, "absent"), study]).text;
  assert.match(absent, /directory could not be read/);
  assert.doesNotMatch(absent, /--seed /);
  assert.equal(freshTunedSeed(Array.from({ length: 100 }, (_, i) => i + 1)), 104);
  assert.throws(() => compare(tunedPath), /found 1 tuned and 0 held out/);
});

await test("gap and score limits use the difference before rounding for display", () => {
  const maxGap = (limit, left = first, right = second) => compare("--max-gap", String(limit), left, right);
  assert.equal(maxGap(500 / 12).status, 0);
  assert.equal(maxGap(41.666666).status, 1);
  assert.equal(maxGap(8.31, first, save("eleven.json", asHeldout(roster(11)))).status, 1);
  const lower = maxGap(16.6, save("four.json", roster(4)), save("two.json", asHeldout(roster(2))));
  assert.equal(lower.status, 1);
  assert.match(lower.text, /16\.7 points lower/);
  assert.equal(compare("--max-score-drop", "6", tunedPath, heldoutPath).status, 1);
  assert.equal(compare("--max-score-drop", "7", tunedPath, heldoutPath).status, 0);
});

const arena = (...results) => ({ summary: { brain: "jev" }, results });
const finished = { challenge: "done", pass: true };
await test("thresholds fail on missing measurements and stopped runs", () => {
  assert.equal(THRESHOLDS.length, 16);
  assert.throws(() => gateThresholds({ nope: 1 }), /Unknown threshold/);
  assert.throws(() => gateThresholds({ "min-score": -1 }), /at least 0/);
  const measures = gateMeasures(jev);
  assert.deepEqual([measures.passed, measures.violations, measures.violations_per_km], [7, 4, 0.33]);
  assert.ok(measures.model_share > 0.5 && measures.cost_usd > 1.9 && measures.cost_usd < 2);
  const gate = (entry, thresholds, options) => gateReport(entry, gateThresholds(thresholds), options);
  assert.equal(gate(jev, { min_passed: 7, min_pace: 20, max_cost: 2, max_violations: 4 }).ok, true);
  for (const failing of [{ min_passed: 8 }, { max_cost: 1.9 }, { max_violations: 3 }, { min_pace: 60 }])
    assert.equal(gate(jev, failing).ok, false, Object.keys(failing)[0]);

  const shares = (model_share, fallback_share) =>
    describeReport(arena({ ...finished, decisions: 2, model_share, fallback_share }), "shares.json");
  // A number the report does not hold fails: a model share for Rules, the red lights of an arena report whose
  // failures do not rule them out, and the scores of one that saved no distance or ride.
  const deepseek = savedEntry("2026-11-11/deepseek-arena");
  for (const [entry, threshold] of [
    [rules, { min_model_share: 0.1 }],
    [deepseek, { max_violations: 99 }],
    [deepseek, { min_score: 1 }],
    [shares(1, null), { max_fallback_share: 0 }],
  ]) {
    const held = gate(entry, threshold);
    assert.equal(held.ok, false);
    assert.equal(held.checks[0].value, null);
  }
  // An arena report saves its model share and rules out violations when every drive passed.
  assert.equal(gate(deepseek, { min_model_share: 0.9, max_fallback_share: 0.1 }).ok, true);
  assert.equal(gate(shares(1, 0), { max_fallback_share: 0 }).ok, true);
  assert.equal(gateMeasures(shares(null, 0.5)).fallback_share, 0.5);
  assert.equal(gate(savedEntry("2026-11-11/rules-arena"), { max_violations: 0 }).ok, true);
  const stopped = describeReport({ ...jev.report, stopped: "budget" }, "stopped.json");
  assert.equal(gate(stopped, { min_passed: 1 }).ok, false);
  assert.equal(gate(stopped, { min_passed: 1 }, { allowStopped: true }).ok, true);
  assert.equal(gate(jev, {}, { requirePass: ["s1-3", "s1-4"] }).ok, true);
  assert.equal(gate(jev, {}, { requirePass: ["s1-1"] }).ok, false);
  assert.throws(() => gate(heldout, {}, { requirePass: ["s101-1"] }), /totals only/);
});

await test("gate files, overrides, filters and reference comparisons", () => {
  const [rulesPath, jevPath] = [RULES, JEV].map(savedPath);
  const file = save("gate.json", { min_passed: 12, max_cost: 1 });
  assert.equal(check("--gate", file, rulesPath).status, 0);
  assert.equal(check("--gate", file, jevPath).status, 1);
  assert.equal(check("--gate", file, "--min-passed", "7", "--max-cost", "2", jevPath).status, 0);
  const written = join(dir, "written.json");
  assert.equal(check("--write-gate", written, rulesPath, jevPath).status, 0);
  assert.equal(readJson(written).min_passed, 7);
  assert.equal(check("--gate", written, rulesPath, jevPath).status, 0);
  protect(check, "--write-gate", first, first);
  protect(check, "--json", file, "--gate", file, first);
  // The filters, which find a run saved by the page by its map's name as well.
  const picked = check("--min-passed", "7", "--driver", "jev", rulesPath, jevPath);
  assert.match(picked.text, /^\S+jev\.json \(jev\): passed the gate\n {2}ok {3}min-passed: 7 \(at least 7\)\n$/);
  const pageRun = savedPath("20261022-092538-rules");
  assert.equal(check("--min-passed", "12", "--map", "kitsilano", pageRun).status, 0);
  // --no-worse-than: the reference's results, never loosened by another threshold, on the same drives.
  const [old, worse] = ["20261114-210003-rules", "20261112-190003-rules"].map(savedPath);
  const noWorse = (...argv) => check("--no-worse-than", old, ...argv);
  assert.equal(noWorse(old).status, 0);
  assert.equal(noWorse(worse).status, 1);
  assert.match(noWorse("--min-passed", "1", worse).text, /FAIL min-passed: 11/);
  assert.throws(() => noWorse(rulesPath), /differ in their weather/);
  const rain = readJson(old);
  const few = save("few.json", { ...rain, results: rain.results.slice(0, 2) });
  assert.throws(() => noWorse(few), /differ in their drives/);
  assert.equal(noWorse("--any-conditions", few).status, 1);

  // Held-out runs are gated on the whole set's totals.
  assert.throws(() => check("--min-passed", "1", save("part.json", part)), /only some of the held-out routes/);
  assert.equal(check("--min-passed", "7", heldoutPath).status, 0);
});

finish();
