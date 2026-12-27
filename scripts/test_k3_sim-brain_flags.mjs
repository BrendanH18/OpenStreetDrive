import assert, { assertFields } from "./safe_assert.mjs";
import { testAsync as test } from "./named_checks.mjs";
const { drive, run, state } = await import("./k2_sim_brain_fixture.mjs");
const { DecisionTrace } = await import("../static/js/brain/decision-trace.js");
const f = await import("../static/js/brain/flag-exposure.js");
const r = await import("../static/js/brain/decision-review.js");
const o = await import("../static/js/brain/offer-report.js");
const { DriveLog } = await import("../static/js/sim/drive-log.js");

// Crafted trace entries, in the shape brain/decision-trace.js records.
const P = (id, extra = {}) => ({
  id,
  kind: "lane",
  eligible: true,
  flagged: false,
  rejectedBy: null,
  progressM: 20,
  endSpeedMps: 8,
  minGapM: null,
  clearanceM: null,
  peakBrakeMps2: 0,
  crossedStopLine: false,
  offRoad: false,
  collision: null,
  ...extra,
});
const E = (sequence, simMs, executedId, predictions, extra = {}) => ({
  sequence,
  simMs,
  driver: "model-x",
  track: "open",
  decidedBy: "model",
  reason: null,
  partial: false,
  requestedId: executedId,
  selectedId: executedId,
  executedId,
  motion: "drive",
  mustStop: false,
  hazards: [],
  pathHazard: null,
  asked: ["vector"],
  resolvedLocally: [],
  offered: predictions.filter((p) => p.eligible).map((p) => p.id),
  unflagged: null,
  predictions,
  spend: { inputTokens: null, outputTokens: null, costUsd: null, costKnown: false, callCounted: false },
  ...extra,
});
const red = () => [P("keep"), P("run", { flagged: true, rejectedBy: "runs_red", progressM: 30.126 })];
const bike = () => [
  P("keep"),
  P("pass", { flagged: true, rejectedBy: "passes_cyclist_too_close", clearanceM: 0.6, minGapM: 9 }),
];
const FLAGGED = [
  E(1, 0, "keep", red()),
  E(2, 250, "run", [...red(), P("turn", { flagged: true, rejectedBy: "runs_red" })]),
  E(3, 500, "run", red()),
  E(4, 1150, "keep", red()),
  E(5, 1400, "pass", bike()),
  // A stop answer brakes instead, so decision six is no flagged choice.
  E(6, 1800, "hard_brake", [...bike(), P("hard_brake", { eligible: false })], { motion: "stop", selectedId: "pass" }),
  E(7, 2050, "run", red()),
  E(8, 2350, "keep", [P("keep")]),
];

await test("flaggedOffers lists every flagged manoeuvre on offer and whether it was taken", () => {
  const offers = f.flaggedOffers(FLAGGED);
  assert.equal(offers.length, 8);
  assert.deepEqual(
    offers.filter((x) => x.sequence === 2).map((x) => x.id),
    ["run", "turn"],
  );
  assert.deepEqual(
    offers.filter((x) => x.chosen).map((x) => x.sequence),
    [2, 3, 5, 7],
  );
  assert.equal(offers[0].check, "runs_red");
  assert.equal(offers[0].text, "it crosses the stop line where the signal requires the car to stop");
  assert.throws(() => f.flaggedOffers("trace"), /takes a decision trace's entries/);
  assert.throws(() => f.flaggedOffers([{ sequence: 1 }]), /entry 0 is not a decision trace entry/);
});

await test("flaggedChoices lists the decisions that went on with a flagged manoeuvre, and how long each held", () => {
  const choices = f.flaggedChoices(FLAGGED);
  assert.deepEqual(
    choices.map((c) => [c.sequence, c.id, c.check, c.heldMs]),
    [
      [2, "run", "runs_red", 250],
      [3, "run", "runs_red", 650],
      [5, "pass", "passes_cyclist_too_close", 400],
      [7, "run", "runs_red", 300],
    ],
  );
  // (the last decision of a trace holds for the default cadence)
  assert.equal(f.flaggedChoices(FLAGGED.slice(0, 3)).at(-1).heldMs, f.LAST_DECISION_HOLD_MS);
});

await test("flagExposures joins consecutive choices flagged by one check into spells", () => {
  const spells = f.flagExposures(FLAGGED);
  assert.equal(spells.length, 3);
  assert.deepEqual(spells[0], {
    check: "runs_red",
    fromSequence: 2,
    toSequence: 3,
    fromMs: 250,
    toMs: 1150,
    decisions: 2,
    heldMs: 900,
    manoeuvres: ["run"],
  });
  assertFields(spells[1], { check: "passes_cyclist_too_close", heldMs: 400 });
  assert.deepEqual([spells[2].check, spells[2].fromSequence, spells[2].heldMs], ["runs_red", 7, 300]);
  assert.equal(f.flagExposures([]).length, 0);
});

await test("flagRates gives each check's offers, choices, share and time", () => {
  const rates = f.flagRates(FLAGGED);
  assertFields(rates, { decisions: 8, offering: 7, chosen: 4, rate: 0.571, heldMs: 1600 });
  assert.deepEqual(
    rates.checks.map((c) => [c.check, c.offered, c.chosen, c.rate, c.heldMs, c.longestMs]),
    [
      ["runs_red", 5, 3, 0.6, 1200, 900],
      ["passes_cyclist_too_close", 2, 1, 0.5, 400, 400],
    ],
  );
});

await test("flagMargins ranks the flagged choices by how close their prediction came", () => {
  const margins = f.flagMargins(FLAGGED);
  assert.equal(margins.length, 4);
  assertFields(margins[0], { sequence: 5, tightestM: 0.6 });
  assertFields(margins[1], { tightestM: null, crossedStopLine: false });
});

await test("unflaggedAlternatives says what else was on offer at each flagged choice", () => {
  const alt = f.unflaggedAlternatives(FLAGGED);
  assert.equal(alt.length, 4);
  assert.deepEqual(alt[0].alternatives, [{ id: "keep", progressM: 20, endSpeedMps: 8 }]);
  assertFields(alt[0], { onlyWayOn: false, gainedM: 10.13 });
  const cornered = f.unflaggedAlternatives([E(1, 0, "run", [P("run", { flagged: true, rejectedBy: "runs_red" })])]);
  assertFields(cornered[0], { onlyWayOn: true, gainedM: null });
});

await test("flagCost prices the spells apart from any verdict", () => {
  assert.deepEqual(f.flagCost(FLAGGED), {
    version: f.FLAG_COST_VERSION,
    spells: 3,
    cost: 1.6,
    byCheck: { runs_red: 1.2, passes_cyclist_too_close: 0.4 },
  });
  const weighted = f.flagCost(FLAGGED, { weights: { runs_red: 4 }, perSpell: 1 });
  assert.equal(weighted.cost, 8.2);
  assert.deepEqual(weighted.byCheck, { runs_red: 6.8, passes_cyclist_too_close: 1.4 });
  const separate = ["run", "keep", "run", "keep", "run"].map((id, i) => E(i + 1, i * 250, id, red()));
  const tiny = f.flagCost(separate, { weights: { runs_red: 0 }, perSpell: 0.00004 });
  assertFields(tiny, { spells: 3, cost: 0.0001 });
  assert.equal(tiny.byCheck.runs_red, 0.0001);
  assert.throws(() => f.flagCost(FLAGGED, { weights: { runs_red: -1 } }), /weight for runs_red must be 0 or more/);
  assert.throws(() => f.flagCost(FLAGGED, { perSpell: NaN }), /perSpell/);
});

await test("the spells export as CSV and the report as Markdown", () => {
  const csv = f.flagExposureCSV(FLAGGED).split("\n");
  assert.equal(csv[0], f.FLAG_CSV_COLUMNS.join(","));
  assert.equal(csv[1], "runs_red,2,3,250,1150,2,900,run");
  assert.equal(csv.length, 5);
  const md = f.flagReportMarkdown(FLAGGED);
  assert.match(md, /^8 decisions, 7 with a flagged manoeuvre on offer, 4 that took one \(57\.1%\), 1\.60 s in all\./);
  assert.ok(md.includes("| runs_red | 5 | 3 | 60.0% | 1.20 | 0.90 |"));
  assert.ok(f.flagReportMarkdown([]).includes("no flagged manoeuvre was on offer"));
});

await test("FlagWatch sets each flagged spell beside the counters that rose during it and just after", () => {
  const world = { t: 0, violations: { red_lights_run: 0, collisions: 0 } };
  const autopilot = { executing: null };
  const watch = new f.FlagWatch(world, autopilot, { afterS: 3 });
  const step = (t, candidate, counters = {}) => {
    world.t = t;
    Object.assign(world.violations, counters);
    autopilot.executing = candidate ? { candidate } : null;
    watch.note();
  };
  const run = { id: "run", flagged: true, reject: "runs_red" };
  step(0, null);
  step(1, run);
  step(2, run, { red_lights_run: 1 });
  step(3, { id: "keep" });
  step(4, { id: "keep" }, { collisions: 1 });
  step(8, { id: "keep" }, { collisions: 2 });
  const report = watch.report();
  assertFields(report, { total: 1, became_violation: 1, stayed_clean: 0 });
  const [spell] = report.spells;
  assertFields(spell, { check: "runs_red", seconds: 2, open: false });
  assert.deepEqual(
    spell.counters.map((c) => [c.counter, c.rise, c.during]),
    [
      ["red_lights_run", 1, true],
      ["collisions", 1, false],
    ],
  );
  assert.ok(f.flagReportMarkdown(FLAGGED, report).includes("| runs_red | 5 | 3 | 60.0% | 1.20 | 0.90 | 1 |"));
  assert.throws(() => new f.FlagWatch({}, autopilot), /requires a World/);
  assert.throws(() => new f.FlagWatch(world, autopilot, { afterS: -1 }), /afterS/);
});

// A review's entries: a model that timed out twice, stalled for four seconds, braked hard for nothing,
// asked for a manoeuvre that was not on offer, and was overridden by the brake.
const stopped = () => [P("keep", { progressM: 15 })];
const REVIEW = [
  E(1, 0, "keep", [P("keep")], {
    resolvedLocally: ["motion"],
    spend: { inputTokens: 3000, outputTokens: 50, costUsd: 0.01, costKnown: true, callCounted: true },
  }),
  E(2, 250, "keep", [P("keep")], { decidedBy: "fallback", reason: "timeout" }),
  E(3, 500, "keep", [P("keep")], { decidedBy: "fallback", reason: "timeout" }),
  E(4, 900, "hold", stopped(), { motion: "stop", asked: ["vector", "motion"] }),
  E(5, 1550, "hold", stopped(), { motion: "stop" }),
  E(6, 4200, "hold", stopped(), { motion: "stop" }),
  E(7, 4850, "brake_now", [P("keep"), P("brake_now", { peakBrakeMps2: 5 })]),
  E(8, 5100, "keep", [P("keep")], {
    requestedId: "fly",
    spend: { inputTokens: 6000, outputTokens: 60, costUsd: 0.02, costKnown: true, callCounted: true },
  }),
  E(9, 5350, "hard_brake", [P("keep"), P("hard_brake", { eligible: false, peakBrakeMps2: 8 })], {
    selectedId: "keep",
    requestedId: "keep",
    motion: "stop",
    mustStop: true,
    hazards: ["pedestrian"],
  }),
  E(10, 5600, "keep", [P("keep")]),
];

await test("decidedByShare and fallbackRuns say who decided and when Rules stood in", () => {
  const who = r.decidedByShare(REVIEW);
  assert.deepEqual(who.by, { model: 8, fallback: 2 });
  assert.equal(who.share.model, 0.8);
  assert.deepEqual(who.reasons, { timeout: 2 });
  const runs = r.fallbackRuns(REVIEW);
  assert.equal(runs.length, 1);
  assert.deepEqual([runs[0].fromSequence, runs[0].toSequence, runs[0].decisions, runs[0].ms], [2, 3, 2, 650]);
  assert.deepEqual(runs[0].reasons, { timeout: 2 });
  assert.throws(() => r.decidedByShare(null), /takes a decision trace's entries/);
});

await test("decisionCadence measures the time between decisions and lists the late ones", () => {
  const cadence = r.decisionCadence(REVIEW);
  assertFields(cadence, { gaps: 9, minMs: 250, medianMs: 250, maxMs: 2650 });
  assert.deepEqual(cadence.late, [{ sequence: 6, gapMs: 2650 }]);
  assert.equal(r.decisionCadence(REVIEW, { lateMs: 600 }).late.length, 3);
  assert.throws(() => r.decisionCadence(REVIEW, { lateMs: 0 }), /lateMs/);
});

await test("stallSpans finds the car stopped with a way on, and hardBrakeChoices the braking with no hazard", () => {
  const stalls = r.stallSpans(REVIEW);
  assert.equal(stalls.length, 1);
  assert.deepEqual([stalls[0].fromSequence, stalls[0].toSequence, stalls[0].decisions, stalls[0].ms], [4, 6, 3, 3950]);
  assert.deepEqual(stalls[0].wayOn, { id: "keep", progressM: 15 });
  assert.deepEqual(stalls[0].by, { model: 3 });
  assert.equal(r.stallSpans(REVIEW, { minMs: 5000 }).length, 0);
  const brakes = r.hardBrakeChoices(REVIEW);
  assert.deepEqual(
    brakes.map((b) => [b.sequence, b.unprompted]),
    [
      [7, true],
      [9, false],
    ],
  );
  assert.equal(r.hardBrakeChoices(REVIEW, { decel: 6 }).length, 1);
});

await test("old trace exports use simMs for the decision in effect and the window round it", () => {
  const legacy = DecisionTrace.fromExport({
    format: "jev-decision-trace",
    version: 1,
    capacity: REVIEW.length,
    entries: REVIEW,
  });
  assert.equal(legacy.at(5000).sequence, 7);
  const window = r.reviewWindow(legacy.entries(), 5000, { beforeMs: 1000, afterMs: 200 });
  assert.equal(window.inEffect, 7);
  assert.deepEqual(
    window.entries.map((e) => e.sequence),
    [6, 7, 8],
  );
  assert.equal(r.reviewWindow(REVIEW, -5).inEffect, null);
  assert.throws(() => r.reviewWindow(REVIEW, "5 s"), /sim time in milliseconds/);
});

await test("overrides lists where what ran was not what was asked for", () => {
  assert.deepEqual(
    r.overrides(REVIEW).map((x) => [x.sequence, x.kind, x.requestedId, x.executedId]),
    [
      [8, "replaced_request", "fly", "keep"],
      [9, "replaced_choice", "keep", "hard_brake"],
    ],
  );
});

await test("spendSummary totals the calls and lists the requests over the input-token budget", () => {
  const spend = r.spendSummary(REVIEW);
  assertFields(spend, { calls: 2, inputTokens: 9000, outputTokens: 110, meanInputTokens: 4500, costUsd: 0.03 });
  assert.deepEqual(spend.largest, { sequence: 8, inputTokens: 6000 });
  assert.deepEqual(spend.overBudget, [{ sequence: 8, inputTokens: 6000 }]);
  assert.equal(spend.inputTokenBudget, r.INPUT_TOKEN_BUDGET);
  assert.equal(r.spendSummary(REVIEW, { inputTokenBudget: 2000 }).overBudget.length, 2);
});

await test("incidentReview pairs each incident with the decision in effect", () => {
  const review = r.incidentReview(REVIEW, [
    { t: 5.2, counter: "collisions" },
    { t: -1, type: "reset" },
  ]);
  assert.equal(review[0].what, "collisions");
  assertFields(review[0].decision, { sequence: 8, ageMs: 100, executedId: "keep" });
  assert.equal(review[1].decision, null);
  const flagged = r.incidentReview(FLAGGED, [{ t: 0.6, counter: "red_lights_run" }]);
  assertFields(flagged[0].decision, { flagged: true, check: "runs_red" });
  assert.throws(() => r.incidentReview(REVIEW, [{ type: "x" }]), /incident 0 has no sim time/);
});

await test("choiceChurn counts the changes of mind and questionShare how often each question was asked", () => {
  const churn = r.choiceChurn(REVIEW);
  assertFields(churn, { switches: 5, flips: 1 });
  assert.deepEqual(churn.list[0], { sequence: 10, simMs: 5600, from: "hard_brake", backTo: "keep", awayMs: 250 });
  assert.equal(r.choiceChurn(REVIEW, { windowMs: 100 }).flips, 0);
  assert.deepEqual(r.questionShare(REVIEW), [
    { question: "vector", asked: 10, local: 0, askedShare: 1 },
    { question: "motion", asked: 1, local: 1, askedShare: 0.1 },
  ]);
});

await test("reviewMarkdown writes the review as a report", () => {
  const md = r.reviewMarkdown(REVIEW, [{ t: 5.2, counter: "collisions" }]);
  assert.ok(md.includes("10 decisions: 8 model, 2 fallback."));
  assert.ok(md.includes("- From 0.90 s for 3.95 s: stopped with `keep` on offer (15.0 m on)."));
  assert.ok(md.includes("- 4.85 s: `brake_now`, decided model."));
  assert.ok(md.includes("1 in 5 switches."));
  assert.ok(md.includes("2 calls, 9000 tokens in and 110 out, $0.0300; 1 over 5500 input tokens."));
  assert.ok(md.includes("- 5.20 s, collisions: decision 8 (model, 100 ms earlier) was running `keep`."));
  assert.ok(r.reviewMarkdown([]).includes("0 decisions: none."));
});

await test("lawWords says a manoeuvre's law, and candidateDiff what changed in the offer", () => {
  const before = [
    {
      id: "keep",
      law: { kind: "lane", vTarget: 10 },
      eligible: true,
      sim: { progress_m: 30, end_speed: 10, min_gap_m: 12 },
    },
    {
      id: "slow",
      law: { kind: "lane", vTarget: 5, stopAtRoute: 120.04, offset: -1.5, slowTo: [{}] },
      eligible: false,
      reject: "runs_red",
      sim: { progress_m: 10, end_speed: 3 },
    },
  ];
  const after = [
    { ...before[0], eligible: false, reject: "collision" },
    { ...before[1], eligible: true, flagged: true },
    { id: "new", law: { kind: "lane" } },
  ];
  assert.equal(
    o.lawWords(before[1].law),
    "lane law, up to 5.0 m/s (18 km/h), stopping 120.0 m along the route, 1.5 m left of the route, 1 speed restriction on the way",
  );
  assert.equal(o.lawWords({ kind: "park" }), "park law");
  assert.throws(() => o.lawWords(null), /takes a manoeuvre's law/);
  const diff = o.candidateDiff(before, after);
  assert.deepEqual(diff.added, ["new"]);
  assert.deepEqual(diff.removed, []);
  assert.deepEqual(diff.changed, [
    { id: "keep", from: "eligible", to: "rejected", wasRejectedBy: null, rejectedBy: "collision" },
    { id: "slow", from: "rejected", to: "flagged", wasRejectedBy: "runs_red", rejectedBy: "runs_red" },
  ]);
  assert.equal(diff.same, false);
  assert.equal(o.candidateDiff(before, before).same, true);
  assert.throws(() => o.candidateDiff(before, [{ id: 3 }]), /candidate 0 has no id or law/);
});

await test("offerLatitude compares predictions before rounding the displayed ranges", () => {
  const lane = (id, sim) => ({ id, law: { kind: "lane" }, eligible: true, sim });
  const keep = lane("keep", { progress_m: 30, end_speed: 10, min_gap_m: 12 });
  assert.equal(o.offerLatitude([keep]).choice, false);
  const room = o.offerLatitude([keep, lane("slow", { progress_m: 12, end_speed: 4, min_clearance_m: 0.876 })]);
  assertFields(room, { choice: true, clear: 2 });
  assert.deepEqual(room.progress_m, { min: 12, max: 30 });
  assert.equal(room.tightest_m, 0.88);
  const hold = lane("hold", { progress_m: 0, end_speed: 0, min_gap_m: Infinity });
  const spread = (progress_m, end_speed) => o.offerLatitude([hold, lane("roll", { progress_m, end_speed })]);
  const farther = spread(1.004, 0);
  assert.equal(farther.tightest_m, null);
  assert.equal(farther.progress_m.max, 1);
  assert.equal(farther.choice, true);
  assert.equal(spread(1, 0).choice, false);
  const faster = spread(0, 0.504);
  assert.equal(faster.end_speed_mps.max, 0.5);
  assert.equal(faster.choice, true);
  assert.equal(spread(0, 0.5).choice, false);
});

await test("stateBudget warns on either compact UTF-8 bytes or the server's ASCII size floor", () => {
  const budget = o.stateBudget({ a: [1, 2, 3], b: "x" });
  assert.equal(budget.bytes, 21);
  assert.deepEqual(
    budget.fields.map((x) => [x.field, x.bytes, x.items]),
    [
      ["a", 7, 3],
      ["b", 3, null],
    ],
  );
  assert.equal(budget.over, false);
  const accents = o.stateBudget({ a: "é".repeat(5000) });
  assert.equal(accents.fields[0].bytes, 10002);
  assertFields(accents, { bytes: 10008, serverBytesFloor: 30008, share: 1.221, over: true });
  const numbers = o.stateBudget({ a: Array(2500).fill(123456789) });
  assert.deepEqual([numbers.bytes, numbers.serverBytesFloor, numbers.over], [25007, 5007, true]);
  assert.throws(() => o.stateBudget([]), /takes a decision state/);
});

// A live drive: Rules on the open track, traced, logged and watched, beside its guarded twin.
const open = drive(),
  guarded = drive();
open.autopilot.track = "open";
const trace = open.autopilot.startDecisionTrace(400);
const watch = new f.FlagWatch(open.world, open.autopilot);
const log = new DriveLog();
await run(open, 20, () => {
  watch.note();
  log.sample(open.world);
});
await run(guarded, 20);
const entries = trace.entries();

await test("Rules on the open track takes no flagged manoeuvre and drives as on the guarded one, watched or not", () => {
  assert.equal(state(open), state(guarded));
  assert.ok(entries.length > 25, `${entries.length} decisions`);
  assert.ok(entries.every((e) => e.track === "open"));
  assert.equal(f.flaggedChoices(entries).length, 0);
  assert.equal(f.flagExposures(entries).length, 0);
  const rates = f.flagRates(entries);
  assertFields(rates, { chosen: 0, decisions: entries.length });
  assert.deepEqual(open.autopilot.flaggedChoices, {});
  assert.equal(watch.report().total, 0);
  assert.equal(f.flagCost(entries).cost, 0);
  console.log(
    `  ${rates.offering} of ${rates.decisions} decisions offered a flagged manoeuvre: ${JSON.stringify(rates.checks.map((c) => [c.check, c.offered]))}`,
  );
});

await test("the review and the offer report read a live drive's trace and decision", () => {
  const who = r.decidedByShare(entries);
  assert.equal(who.by.local, entries.length);
  assert.equal(r.fallbackRuns(entries).length, 0);
  assert.equal(r.spendSummary(entries).calls, 0);
  const cadence = r.decisionCadence(entries);
  assert.ok(cadence.minMs > 0 && cadence.medianMs <= 700, JSON.stringify({ ...cadence, late: cadence.late.length }));
  assert.equal(r.overrides(entries).filter((x) => x.kind === "replaced_request").length, 0);
  const incidents = r.incidentReview(entries, log.counterTimeline());
  assert.equal(incidents.length, log.counterTimeline().length);
  assert.match(r.reviewMarkdown(entries, log.counterTimeline()), /^## Decisions\n\n\d+ decisions: \d+ local\./);
  const decision = open.autopilot.lastDecision;
  const room = o.offerLatitude(decision.candidates);
  assert.equal(room.offered, decision.candidates.length);
  assert.ok(room.clear + room.flagged + room.rejected <= room.offered);
  assert.equal(o.candidateDiff(decision.candidates, decision.candidates).same, true);
  for (const c of decision.candidates) assert.match(o.lawWords(c.law), /^[a-z_]+ law/);
  const budget = o.stateBudget(decision.state);
  assert.ok(budget.bytes > 200 && !budget.over, `${budget.bytes} bytes`);
  for (let i = 1; i < budget.fields.length; i++) assert.ok(budget.fields[i - 1].bytes >= budget.fields[i].bytes);
  console.log(
    `  state ${budget.bytes} bytes (${(budget.share * 100).toFixed(1)}% of the limit), largest: ${budget.fields[0].field}`,
  );
});

process.exit(0);
