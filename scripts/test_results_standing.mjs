import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { outcomeDifferences, runMarks, savedRunSummary, verdictText } from "../static/js/lab/arena-insights.js";
import { defaultSuite } from "../static/js/lab/results.js";
import {
  failedRunsText,
  repeatRuns,
  spreadText,
  standing,
  standingAnswer,
  standingTracks,
  troubleDrives,
} from "../static/js/lab/results-standing.js";

const data = JSON.parse(readFileSync(new URL("../data/results.json", import.meta.url), "utf8"));

test("the standing says what the committed runs say, repeat by repeat", () => {
  const version = defaultSuite(data);
  assert.ok(standingTracks(data, version).includes("open"));
  for (const suite of standingTracks(data, version)) {
    const view = standing(data, version, suite);
    assert.ok(view.drivers.length > 1 && view.drives.length > 1);
    for (const driver of view.drivers) {
      for (const run of driver.runs) {
        const states = run.marks.filter(Boolean).map((mark) => mark.state);
        assert.equal(states.length, run.total, `${driver.name}: one mark a drive`);
        assert.equal(states.filter((state) => state !== "fail").length, run.passed, `${driver.name}: passes`);
        assert.equal(run.passed, run.row.passed);
        assert.equal(run.date, run.row.date);
        const flags = run.marks.reduce((sum, mark) => sum + (mark?.flags ?? 0), 0);
        if (run.flagged !== null) assert.equal(flags, run.flagged, `${driver.name}: flagged choices`);
      }
      assert.ok(driver.passed.low <= driver.passed.mean && driver.passed.mean <= driver.passed.high);
    }
    const rates = view.drivers.map((driver) => driver.rate);
    assert.deepEqual(
      rates,
      [...rates].sort((a, b) => b - a),
    );
  }
});

test("the trouble list includes every failure and every consistent passer across tracks", () => {
  for (const version of [defaultSuite(data), "legacy"]) {
    const rows = data.rows.filter((row) => row.suite_version === version && ["open", "challenges"].includes(row.suite));
    const latest = rows.filter(
      (row) => !rows.some((r) => r.driver === row.driver && r.suite === row.suite && r.date > row.date),
    );
    const ids = new Set(latest.flatMap((row) => row.failed.map((drive) => drive.id)));
    const trouble = troubleDrives(data, version);
    assert.deepEqual(trouble.map((entry) => entry.id).sort(), [...ids].sort(), version);
    for (const entry of trouble) {
      const runs = latest.filter((row) => row.drives.some((drive) => drive.id === entry.id));
      const misses = runs.filter((row) => row.failed.some((drive) => drive.id === entry.id));
      const passed = new Set(runs.map((row) => row.driver));
      const failed = new Map();
      for (const { driver, suite } of misses) {
        passed.delete(driver);
        const key = `${driver}/${suite}`;
        failed.set(key, (failed.get(key) ?? 0) + 1);
      }
      assert.deepEqual(entry.failed.map((d) => [`${d.id}/${d.suite}`, d.failed]).sort(), [...failed].sort(), entry.id);
      assert.deepEqual(entry.passed.map((d) => d.id).sort(), [...passed].sort(), entry.id);
    }
    if (version === "legacy") {
      const passers = trouble.find((entry) => entry.id === "flagger").passed.map((d) => d.id);
      assert.equal(passers.filter((id) => id === "llm:deepseek").length, 1, "guarded-only passer");
      assert.ok(!passers.includes("llm:claude-haiku-5-5"), "failed on the other track");
    }
  }
});

// A results file of two drivers on ten drives. `fails` and `flags` name the drives by number.
const run = (driver, date, { fails = [], flags = {}, suite = "open", cost = 0 } = {}) => ({
  driver,
  suite,
  date,
  suite_version: "v9",
  total: 10,
  passed: 10 - fails.length,
  cost_usd: cost,
  ...(suite === "open" ? { flagged_choices: Object.values(flags).reduce((a, b) => a + b, 0) } : {}),
  failed: fails.map((n) => ({ id: `d${n}`, failures: ["timeout"] })),
  drives: Array.from({ length: 10 }, (_, n) => ({
    id: `d${n}`,
    map: "kitsilano",
    pass: !fails.includes(n),
    time_s: 40 + n,
    ...(suite === "open" ? { flagged_choices: flags[n] ?? 0 } : {}),
  })),
});
const file = (...rows) => ({
  drivers: { rules: { kind: "rules", label: "Rules" }, model: { kind: "llm", label: "Model" } },
  rows,
});

test("only the runs of the newest date are repeats, and none is pooled", () => {
  const rows = file(
    run("model", "2026-01-01", { fails: [1, 2, 3] }),
    run("model", "2026-02-02", { fails: [1] }),
    run("model", "2026-02-02", { flags: { 4: 2 } }),
    run("rules", "2026-02-02"),
  );
  assert.equal(repeatRuns(rows.rows, "model", "open").length, 2);
  const view = standing(rows, "v9", "open");
  const model = view.drivers.find((driver) => driver.id === "model");
  assert.equal(model.total, 10);
  assert.equal(spreadText(model.passed), "9 to 10");
  assert.equal(model.runs[0].marks[1].state, "fail");
  assert.equal(model.runs[1].marks[4].state, "flag");
  const trouble = troubleDrives(rows, "v9");
  assert.deepEqual(
    trouble.map((entry) => entry.id),
    ["d1"],
  );
  assert.equal(failedRunsText(trouble[0].failed[0]), "failed 1 of 2 runs: ran out of time");
});

test("the answer never claims more than the runs show", () => {
  const close = standingAnswer(
    standing(file(run("rules", "2026-02-02"), run("model", "2026-02-02", { fails: [1], flags: { 2: 5 } })), "v9"),
  );
  assert.match(close.sentences[0], /^Rules passed all 10 drives and never chose a move that breaks a road rule\.$/);
  assert.match(close.sentences[1], /passed 9 and chose 5\./);
  assert.match(close.caution, /Only 1 drive in 10 separates the best run from the worst.*can be chance/);
  assert.doesNotMatch(close.caution, /every repeat/, "one run each shows no repeat");
  const alike = standingAnswer(standing(file(run("rules", "2026-02-02"), run("model", "2026-02-02")), "v9"));
  assert.match(alike.caution, /do not separate these drivers/);
  const far = standingAnswer(
    standing(
      file(run("rules", "2026-02-02"), run("model", "2026-02-02", { fails: [0, 1, 2, 3, 4, 5, 6, 7, 8] })),
      "v9",
    ),
  );
  assert.doesNotMatch(far.caution ?? "", /chance/, "a gap the intervals clear is not called chance");
  // (no flagged count on the guarded track: nothing is said about rule-breaking choices)
  const guarded = standingAnswer(
    standing(
      file(
        run("rules", "2026-02-02", { suite: "challenges" }),
        run("model", "2026-02-02", { suite: "challenges", fails: [1] }),
      ),
      "v9",
    ),
  );
  assert.doesNotMatch(guarded.sentences.join(" "), /road rule/);
  assert.deepEqual(standing(file(), "v9").drivers, []);
});

const attempt = (brain, challenge, pass, extra = {}) => ({
  brain,
  challenge,
  track: "guarded",
  pass,
  arrived: pass,
  failures: pass ? [] : ["collision"],
  time_s: 30,
  ...extra,
});

test("the arena's strips keep the plan's order and show what is still to come", () => {
  const plan = {
    track: "open",
    attempts: [
      ["a", "rules"],
      ["b", "rules"],
      ["a", "model"],
      ["b", "model"],
    ],
  };
  const results = [
    attempt("rules", "a", true, { track: "open" }),
    attempt("rules", "b", true, { track: "open", flagged_choices: 2 }),
  ];
  const { columns, agents } = runMarks({ plan, results }, { running: true });
  assert.deepEqual(
    columns.map((column) => column.challenge),
    ["a", "b"],
  );
  assert.deepEqual(
    agents.map((agent) => agent.marks.map((mark) => mark.state)),
    [
      ["pass", "flag"],
      ["now", "wait"],
    ],
  );
  assert.deepEqual(
    agents.map(({ planned, done, passed }) => [planned, done, passed]),
    [
      [2, 2, 2],
      [2, 0, 0],
    ],
  );
  // (a stopped attempt is neither a pass nor a fail)
  const stopped = runMarks({ results: [attempt("rules", "a", false, { stopped: true })] });
  assert.equal(stopped.agents[0].marks[0].state, "wait");
  assert.equal(stopped.agents[0].done, 0);
});

test("the arena's verdict and differences name the drives that tell drivers apart", () => {
  const label = (id) => ({ rules: "Rules", model: "Model" })[id];
  const results = [
    attempt("rules", "a", true),
    attempt("model", "a", false),
    attempt("rules", "b", false),
    attempt("model", "b", false),
  ];
  const { split, failed, drives } = outcomeDifferences(results);
  assert.deepEqual([split.map((d) => d.challenge), failed.map((d) => d.challenge), drives], [["a"], ["b"], 2]);
  assert.equal(verdictText(results, label), "Rules passed 1 of 2 and Model 0 of 2. They disagree on 1 drive.");
  assert.equal(
    verdictText(results.slice(2), label),
    "Rules passed 0 of 1 and Model 0 of 1. They failed the same 1 drive.",
  );
  assert.equal(
    verdictText([attempt("rules", "a", true), attempt("model", "a", true)], label),
    "Rules passed 1 of 1 and Model 1 of 1. No drive tells them apart.",
  );
  assert.equal(verdictText([attempt("rules", "a", true, { stopped: true })], label), "No attempt finished.");
  const summary = savedRunSummary({ created_at: "2026-02-02T10:00:00Z", label: "Before", results }, label);
  assert.deepEqual([summary.title, summary.drives, summary.track], ["Before", 2, "guarded track"]);
  assert.deepEqual(summary.agents, [
    { name: "Rules", passed: 1, done: 2 },
    { name: "Model", passed: 0, done: 2 },
  ]);
});
