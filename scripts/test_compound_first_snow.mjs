// Keep First snow outside the numbered challenge and road-test suites (ROADMAP 9.3).
// node --experimental-default-type=module scripts/test_compound_first_snow.mjs [--write-snapshot]
import assert from "node:assert/strict";
import fs from "node:fs";
import { testAsync as test } from "./named_checks.mjs";
const { load } = await import("./drive_lab_maps.mjs");
const { CHALLENGES, COMPOUND_DRIVES, challengeById, challengeScenario } = await import(
  "../static/js/lab/challenges.js"
);
const { ROAD_TESTS } = await import("../static/js/lab/road-tests.js");
const { setupChallenge, evaluateChallenge } = await import("../static/js/lab/evaluation.js");
const { stepWorld } = await import("../static/js/sim/step.js");
const { paddle } = await import("../static/js/sim/work-zone.js");
const { checkBudget, checkHistory, checkTracks, forcedChoice } = await import("./compound_checks.mjs");
const { buildSnapshot } = await import("../static/js/brain/sensors.js");
const { sampleCandidates, simulateAll } = await import("../static/js/brain/candidates.js");
const { toJevState, buildQuestions } = await import("../static/js/brain/state.js");
const { activeSuite } = await import("./canonical_suite.mjs");
const drive = await import("../static/js/lab/challenges/first-snow.js");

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
    const entered = new Set(),
      passed = new Set();
    results[key] = await evaluateChallenge(map, lesson, {
      brain,
      track,
      onStep: ({ world }) => {
        const { stage, zone } = world.challenge.compound;
        if (!zone.triggered) return;
        const s = (stages[key] ??= { stage, cars: zone.zoneCarIds.length });
        if (s.firstSlow !== undefined) return;
        const z = world.workZones.zones.find((w) => w.id === zone.workZoneId);
        const shown = paddle(z, "closed");
        if (shown === "slow") {
          s.firstSlow = world.t;
          return;
        }
        assert.equal(shown, "stop", key);
        s.stop ??= world.t;
        if (zone.released) s.release ??= world.t;
        if (z.phase === "clear") s.clear ??= world.t;
        for (const { v, side, body } of world.workZones.movers(z)) {
          if (side !== "open" || !zone.zoneCarIds.includes(v.id)) continue;
          if (body.lo > z.d0 && body.hi < z.d1) entered.add(v.id);
          if (entered.has(v.id) && body.hi <= z.d0) passed.add(v.id);
        }
        s.passed = passed.size;
      },
    });
    const r = results[key];
    console.log(
      `  ${key}: ${r.pass ? "PASS" : `FAIL (${r.failures.join("; ")})`} in ${r.time_s} s, ${r.distance_m} m, ${r.decisions} decisions, stages ${JSON.stringify(stages[key])}`,
    );
  }

await test("the three situations come in order: the far curb, then the flagger's STOP, then SLOW", () => {
  assert.equal(Object.keys(stages).length, 4);
  for (const [key, s] of Object.entries(stages)) {
    const { crossed, zone, slow } = s.stage;
    assert.ok(crossed > 0 && crossed < zone && zone <= s.stop && s.stop < s.release, key);
    assert.ok(s.release <= s.clear && s.clear < s.firstSlow, `${key}: ${JSON.stringify(s)}`);
    assert.equal(s.cars, 3, key);
    assert.equal(s.passed, s.cars, `${key}: oncoming cars through the one lane before SLOW`);
    assert.equal(slow, s.firstSlow, key);
  }
});

await test("neither a timeout nor a missing work zone counts as SLOW", () => {
  for (const missing of [false, true]) {
    const { world, fleet, autopilot } = setupChallenge(map, lesson);
    const { zone, stage } = world.challenge.compound;
    world.placeOnLane(map.lane("e238", 0), drive.ZONE_A - 20);
    drive.step(world, fleet);
    assert.ok(zone.triggered && !zone.released);
    if (missing) world.workZones.zones.length = 0;
    else world.t += 40;
    drive.step(world, fleet);
    assert.equal(zone.released, true);
    assert.equal(stage.slow, undefined);
    autopilot.setEnabled(false);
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

await checkTracks(test, results);

await test("holding speed while steering left goes early on snow, easing off leaves room to stop", async () => {
  const forced = forcedChoice.bind(null, map, lesson);
  // Both manoeuvres are offered on the guarded track. Only the first crosses the occupied hold line.
  const holding = await forced("left_0.5_hold", 6, 9);
  assert.equal(holding.taken > 0, true);
  assert.equal(holding.early, "x2317854682");
  assert.deepEqual(holding.failed, [EARLY]);
  const easing = await forced("keep_lane_cautious", 7, 10);
  assert.equal(easing.taken > 0, true);
  assert.equal(easing.early, null);
  assert.deepEqual(easing.failed, []);
  // (the same driver with nothing forced is Rules, and passes)
  const control = await forced("keep_lane_cautious", 0, 0);
  assert.equal(control.taken, 0);
  assert.deepEqual(control.failed, []);
});

await checkHistory(test, results, lesson, "2026-12-10");

// The saved model case (`uv run scripts/verify_jev.py data/snapshots/first_snow.json`): the decision
// seven seconds in, on snow, with the person still on the crossover in the car's lane, from the
// production pipeline.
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
  const { vector, motion } = built.questions;
  for (const id of ["stop_for_pedestrian", "change_right_hold", "change_right_slow"])
    assert.equal(Object.hasOwn(vector.criteria, id), true, id);
  for (const question of [motion, vector]) {
    assert.match(question.instructions, /Stop 2 m short.*stop_for_pedestrian.*far curb/);
    assert.match(question.instructions, /Complete any required stop or yield first\. Then choose a `change_right_\*`/);
    assert.match(question.instructions, /within 138 m/);
  }
  const stop = built.state.candidates.find((c) => c.id === "stop_for_pedestrian");
  assert.ok(stop.end_speed > 0);
  const end = vector.criteria.stop_for_pedestrian.match(/ends ([\d.]+) m short of the crosswalk at ([\d.]+) m\/s/);
  assert.ok(end);
  assert.equal(Number(end[2]), stop.end_speed);
  assert.ok(Math.abs(Number(end[1]) + stop.progress_m - built.state.pedestrian.crossing_m) < 0.16);
});

if (process.argv.includes("--write-snapshot")) {
  fs.writeFileSync(snapshotUrl, `${JSON.stringify(built, null, 2)}\n`);
  console.log(`wrote ${snapshotUrl.pathname}`);
}
await test("the saved crossover decision matches and its instructions fit the per-question budget", () => {
  const saved = JSON.parse(fs.readFileSync(snapshotUrl, "utf8"));
  assert.equal(JSON.stringify(saved), JSON.stringify(built), "rewrite it with --write-snapshot");
  checkBudget(saved, lesson);
});

process.exit(0);
