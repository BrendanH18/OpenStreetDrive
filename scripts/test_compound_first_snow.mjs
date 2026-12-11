// The second compound drive (ROADMAP 9.3; lab/challenges/first-snow.js): listed apart from the
// challenges and the road tests, so the numbered suites are as they were; one deterministic drive on
// packed snow through its three situations in order; Rules and the cautious agent on both tracks; a
// driver who only eases off for the person on the crossover cannot stop in time on snow and leaves it
// before the far curb; what two saved arena runs of it take; and the saved model case.
//   node --experimental-default-type=module scripts/test_compound_first_snow.mjs [--write-snapshot]
import assert from "node:assert/strict";
import fs from "node:fs";
globalThis.document = { querySelector: () => null };
const { load } = await import("./drive_lab_maps.mjs");
const { CHALLENGES, COMPOUND_DRIVES, challengeById, challengeScenario } = await import(
  "../static/js/lab/challenges.js"
);
const { ROAD_TESTS } = await import("../static/js/lab/road-tests.js");
const { setupChallenge, evaluateChallenge } = await import("../static/js/lab/evaluation.js");
const { EVALUATION_SCHEMA, validateEvaluation } = await import("../static/js/lab/history.js");
const { stepWorld } = await import("../static/js/sim/step.js");
const { failures } = await import("../static/js/bench/metrics.js");
const { buildSnapshot } = await import("../static/js/brain/sensors.js");
const { sampleCandidates, simulateAll } = await import("../static/js/brain/candidates.js");
const { toJevState, buildQuestions } = await import("../static/js/brain/state.js");
const { questionBudget } = await import("../static/js/brain/introspect.js");
const { activeSuite } = await import("./canonical_suite.mjs");
const drive = await import("../static/js/lab/challenges/first-snow.js");

let checks = 0;
async function test(name, fn) {
  await fn();
  checks++;
  console.log(`✓ ${name}`);
}
const lesson = drive.challenge,
  map = load(lesson.map),
  DT = 1 / 60;
const EARLY = "left a pedestrian crossover before the far curb";

await test("the compound drive is listed apart, and the numbered suites do not know it", () => {
  assert.equal(COMPOUND_DRIVES.includes(lesson) && challengeById("first-snow") === lesson, true);
  assert.equal(lesson.compound, true);
  assert.equal(
    [...CHALLENGES, ...ROAD_TESTS, ...COMPOUND_DRIVES].filter((c) => c.id === lesson.id || c.seed === lesson.seed)
      .length,
    1,
  );
  assert.equal(new Set(COMPOUND_DRIVES.map((c) => c.hazard)).size, COMPOUND_DRIVES.length);
  assert.equal(CHALLENGES.length, 60);
  assert.equal(Object.keys(activeSuite.arena.drives).length, CHALLENGES.length + ROAD_TESTS.length);
  assert.equal(Object.hasOwn(activeSuite.arena.drives, lesson.id), false);
  // (only a feature that exists already, switched on through setupChallenge's own flag)
  assert.deepEqual(
    Object.keys(lesson)
      .filter((k) => lesson[k] === true)
      .sort(),
    ["compound", "pxo"],
  );
  assert.equal(lesson.map !== "kitsilano" && lesson.weather === "snow", true);
});

await test("its scenario is the same every time: the Metcalfe Street crossover, up Metcalfe and along Somerset", () => {
  const a = challengeScenario(map, lesson),
    b = challengeScenario(map, lesson);
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  assert.deepEqual(a.route.edges, [
    "e278",
    "e322",
    "e263",
    "e457",
    "e25",
    "e26",
    "e27",
    "e28",
    "e29",
    "e30",
    "e31",
    "e573",
    "e238",
  ]);
  // (the lane beside the crossover's far sidewalk, then the curb lane for both right turns)
  assert.deepEqual(a.route.lanes, [0, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2, 0, 0]);
  assert.deepEqual(a.tags, { length_m: a.tags.length_m, signals: 4, stops: 1, lefts: 0, rights: 2 });
  assert.equal(a.tags.length_m > 950 && a.tags.length_m < 1050, true, String(a.tags.length_m));
  assert.equal(a.compound.crossover, "x2317854682");
  assert.deepEqual(a.compound.zone, { closed: "e238", open: "e239", a: drive.ZONE_A });
});

// --- the drive, as the arena runs it
const results = {},
  stages = {};
for (const brain of ["rules", "cautious"])
  for (const track of ["guarded", "open"]) {
    const key = `${brain}:${track}`;
    results[key] = await evaluateChallenge(map, lesson, {
      brain,
      track,
      onStep: ({ world, fleet }) => {
        const c = world.challenge.compound;
        stages[key] = {
          ...c.stage,
          zoneCars: c.zone.zoneCarIds.length,
          zoneCarsLeft: c.zone.zoneCarIds.filter((id) => fleet.vehicles.some((v) => v.id === id)).length,
        };
      },
    });
    const r = results[key];
    console.log(
      `  ${key}: ${r.pass ? "PASS" : `FAIL (${r.failures.join("; ")})`} in ${r.time_s} s, ${r.distance_m} m, ${r.decisions} decisions, stages ${JSON.stringify(stages[key])}`,
    );
  }

await test("the three situations come in order: the far curb, then the flagger's STOP, then SLOW", () => {
  for (const [key, s] of Object.entries(stages)) {
    assert.equal(s.crossed > 0 && s.crossed < s.zone && s.zone < s.slow, true, `${key}: ${JSON.stringify(s)}`);
    assert.equal(s.zoneCars, 3, key);
  }
});

await test("Rules and the cautious agent complete it cleanly, with a hazard event, on both tracks", () => {
  for (const [key, r] of Object.entries(results)) {
    assert.equal(r.report.status, "arrived", key);
    assert.equal(r.pass, true, `${key}: ${JSON.stringify(r.failures)}`);
    assert.equal(
      r.events.some((e) => e.type === "hazard"),
      true,
      key,
    );
    assert.equal(r.time_s < lesson.limit_s * 0.75, true, `${key}: ${r.time_s} s of ${lesson.limit_s}`);
    assert.equal(r.pxo_early_goes, 0, key);
  }
});

await test("the built-in drivers drive the open track exactly as the guarded one", () => {
  const strip = ({ track, flagged_choices, flagged_by_check, decisions_trace, wall_ms, report, ...rest }) => rest;
  for (const brain of ["rules", "cautious"]) {
    assert.equal(
      JSON.stringify(strip(results[`${brain}:open`])),
      JSON.stringify(strip(results[`${brain}:guarded`])),
      brain,
    );
    assert.equal(results[`${brain}:open`].flagged_choices, 0, brain);
  }
});

// A driver who drives as Rules does, but takes `id` whenever it is on offer from `from` to `to` seconds
// into the drive: the forced choice of scripts/driver_latitude.mjs.
async function forced(id, from, to) {
  const ctx = setupChallenge(map, lesson, { brain: "rules" }),
    { world, autopilot } = ctx,
    start = world.t;
  const rules = autopilot.brains.rules,
    original = rules.decideSync.bind(rules);
  let taken = 0,
    arrived = false;
  rules.decideSync = (snap, eligible) => {
    const r = original(snap, eligible),
      t = world.t - start;
    if (t >= from && t < to && eligible.some((c) => c.id === id) && r.candidateId !== id) {
      taken++;
      Object.assign(r, { motion: "drive", candidateId: id });
    }
    return r;
  };
  autopilot.onEvent = (e) => {
    if (e.type === "arrived") arrived = true;
  };
  while (world.t - start < lesson.limit_s && autopilot.enabled) {
    stepWorld(ctx, DT, world.t * 1000);
    if (autopilot.firing) await autopilot.firing;
  }
  const { red_lights_run, stop_signs_run, ...rest } = world.violations;
  return { taken, failed: failures({ ...rest, arrived, red_lights: red_lights_run, stop_signs: stop_signs_run }) };
}

await test("a driver who only eases off for the person on the crossover cannot stop on snow, and goes early", async () => {
  // (an ordinary manoeuvre the safety filter offers, slowing to three quarters of the target speed for
  // three seconds instead of stopping: the latitude the drive keeps)
  const easing = await forced("keep_lane_cautious", 7, 10);
  assert.equal(easing.taken > 0, true);
  assert.deepEqual(easing.failed, [EARLY]);
  // (the same driver with nothing forced is Rules, and passes)
  assert.deepEqual((await forced("keep_lane_cautious", 0, 0)).failed, []);
});

// (two saved runs with Rules and the cautious agent, counted as UTF-16, as lab/history.js does)
const saved = [results["rules:guarded"], results["cautious:guarded"]];
const run = {
  schema: EVALUATION_SCHEMA,
  challenge_version: 2,
  created_at: "2026-12-10T00:00:00Z",
  status: "complete",
  results: saved,
};
const bytes = JSON.stringify([run, run]).length * 2;
await test("its results survive being saved, and two saved runs stay a small part of the history budget", () => {
  assert.equal(validateEvaluation(JSON.parse(JSON.stringify(run))).results.length, 2);
  assert.equal(bytes < 0.05 * 9 * 1024 * 1024, true, String(bytes));
});
console.log(
  `Compound drive history: ${bytes} bytes, ${((bytes / (9 * 1024 * 1024)) * 100).toFixed(1)}% of the 9 MB cap for "${lesson.id}" with two drivers, twice`,
);

// The saved model case (`uv run scripts/verify_jev.py data/snapshots/first_snow.json`): the decision
// seven seconds in, on snow, with the person still on the crossover in the car's lane, from the
// production pipeline. Not yet checked live.
const snapshotUrl = new URL("../data/snapshots/first_snow.json", import.meta.url);
async function modelCase() {
  const ctx = setupChallenge(map, lesson, { brain: "rules" }),
    w = ctx.world;
  for (let k = 0; k < 20 * 60; k++) {
    stepWorld(ctx, DT, w.t * 1000);
    if (ctx.autopilot.firing) await ctx.autopilot.firing;
    if (w.t < 7) continue;
    const snap = buildSnapshot(w);
    const candidates = sampleCandidates(snap, w),
      { eligible, rejected } = simulateAll(candidates, snap, w);
    if (!eligible.some((c) => c.id === "keep_lane_cautious")) continue;
    const { questions, local } = buildQuestions(snap, eligible);
    if (!questions.vector) continue;
    const choice = ctx.autopilot.brains.rules.decideSync(snap, eligible);
    const state = toJevState(snap, candidates, { rejected });
    if (!state.pxo?.occupied) continue;
    // (as Rules decides here: to stop before the crossover; any manoeuvre in the lane that does the same)
    const stopping = (c) => c.law.stopAtRoute !== undefined || c.law.stopAt !== undefined;
    assert.equal(stopping(eligible.find((c) => c.id === choice.candidateId)), true, choice.candidateId);
    const same = eligible
      .filter((c) => c.law.kind !== "hard_brake" && Math.abs(c.sim.lane_err_end) < 0.8 && stopping(c))
      .map((c) => c.id);
    ctx.autopilot.setEnabled(false);
    return {
      name: "first_snow",
      state,
      questions,
      local,
      expect: { ...(questions.motion ? { motion: "drive" } : {}), vector_in: same },
    };
  }
  throw new Error("The compound drive never reached its crossover decision.");
}
const built = await modelCase();
await test("the model case is the crossover on snow, with the person still in the car's path", () => {
  assert.equal(built.state.road.conditions.startsWith("snow"), true);
  assert.equal(built.state.pedestrian?.in_path && built.state.pedestrian?.yield, true);
  assert.deepEqual(built.expect.vector_in, ["stop_for_pedestrian"]);
  assert.equal(Object.hasOwn(built.questions.vector.criteria, "keep_lane_cautious"), true);
});

if (process.argv.includes("--write-snapshot")) {
  fs.writeFileSync(snapshotUrl, `${JSON.stringify(built, null, 2)}\n`);
  console.log(`wrote ${snapshotUrl.pathname}`);
}
await test("the saved model case is that decision, under the cost ceilings", () => {
  const saved = JSON.parse(fs.readFileSync(snapshotUrl, "utf8"));
  assert.equal(JSON.stringify(saved), JSON.stringify(built), "rewrite it with --write-snapshot");
  // (each question's instructions stay under the 4,000-character target, the measure AGENTS.md,
  // jev/decide.py and scripts/admission_evidence.mjs use: brain/introspect.js questionBudget)
  const budget = questionBudget(saved.questions);
  const sizes = budget.questions.map((q) => `${q.id} ${q.chars}`).join(", ");
  assert.equal(
    budget.questions.every((q) => !q.overTarget),
    true,
    `question instructions: ${sizes}`,
  );
  // (all the questions as sent, criteria included, for comparison with the first record's figure)
  const questions = Object.values(saved.questions)
    .map((q) => JSON.stringify(q))
    .join("").length;
  // (a Jev decision stays under 5,500 input tokens: at most four characters a token here)
  const request = JSON.stringify({ state: saved.state, questions: saved.questions }).length;
  assert.equal(request / 4 < 5500, true, `request: ${request} characters`);
  console.log(
    `  model case: instructions ${sizes} characters (${questions} with criteria), ${request} request characters, expect ${JSON.stringify(saved.expect)}`,
  );
});

console.log(`${checks} compound drive checks passed`);
process.exit(0);
