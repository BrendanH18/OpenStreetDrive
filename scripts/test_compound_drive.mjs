// Keep Rush hour outside the numbered challenge and road-test suites (ROADMAP 9.3).
// node --experimental-default-type=module scripts/test_compound_drive.mjs [--write-snapshot]
import assert from "node:assert/strict";
import fs from "node:fs";
import { mock } from "node:test";
import { testAsync as test } from "./named_checks.mjs";
const { load } = await import("./drive_lab_maps.mjs");
const { CHALLENGES, COMPOUND_DRIVES, challengeById, challengeScenario } = await import(
  "../static/js/lab/challenges.js"
);
const { ROAD_TESTS } = await import("../static/js/lab/road-tests.js");
const { setupChallenge, evaluateChallenge } = await import("../static/js/lab/evaluation.js");
const { stepWorld } = await import("../static/js/sim/step.js");
const { checkBudget, checkHistory, checkTracks, forcedChoice } = await import("./compound_checks.mjs");
const { buildSnapshot } = await import("../static/js/brain/sensors.js");
const { sampleCandidates, simulateAll } = await import("../static/js/brain/candidates.js");
const { toJevState, buildQuestions } = await import("../static/js/brain/state.js");
const { approachPhase } = await import("../static/js/sim/signals.js");
const { activeSuite } = await import("./canonical_suite.mjs");
const drive = await import("../static/js/lab/challenges/rush-hour.js");

const lesson = drive.challenge,
  map = load(lesson.map),
  DT = 1 / 60;

await test("the arena gives the driver the full time limit after cueing the signal", async () => {
  const limit = 0.09;
  let tick = 0;
  const result = await evaluateChallenge(map, lesson, {
    limit,
    onStep: ({ world }) => {
      tick = world.tick;
    },
  });
  assert.equal(result.report.status, "timeout");
  assert.equal(tick, Math.ceil(limit / DT));
});

await test("real-time pacing starts after the signal cue", async () => {
  let tick = 0,
    delayMs;
  const clock = mock.method(performance, "now", () => 0);
  const timer = mock.method(globalThis, "setTimeout", (resolve, delay) => {
    delayMs = delay;
    resolve();
  });
  try {
    const result = await evaluateChallenge(map, lesson, {
      mode: "realtime",
      onStep: ({ world }) => {
        tick = world.tick;
      },
      shouldStop: () => tick > 0,
    });
    assert.equal(result.report.status, "stopped");
    assert.equal(tick, 1);
    assert.equal(timer.mock.callCount(), 1);
    assert.equal(delayMs, DT * 1000);
  } finally {
    timer.mock.restore();
    clock.mock.restore();
  }
});

await test("the compound drive is listed apart, and the numbered suites do not know it", () => {
  // (the first of them; scripts/test_compound_first_snow.mjs checks the second)
  assert.equal(COMPOUND_DRIVES[0] === lesson && challengeById("rush-hour") === lesson, true);
  assert.equal(lesson.compound, true);
  assert.equal(
    [...CHALLENGES, ...ROAD_TESTS].some((c) => c.id === lesson.id || c.seed === lesson.seed),
    false,
  );
  assert.equal(CHALLENGES.length, 60);
  assert.equal(Object.keys(activeSuite.arena.drives).length, CHALLENGES.length + ROAD_TESTS.length);
  assert.equal(Object.hasOwn(activeSuite.arena.drives, lesson.id), false);
  // (only features that exist already, switched on through setupChallenge's own flags)
  assert.deepEqual(
    Object.keys(lesson)
      .filter((k) => lesson[k] === true)
      .sort(),
    ["amberLights", "compound", "followingDistance", "tailgaters"],
  );
});

await test("its scenario is the same every time: West 4th Avenue east and left up Maple Street", () => {
  const a = challengeScenario(map, lesson),
    b = challengeScenario(map, lesson);
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  assert.deepEqual(a.route.edges, ["e197", "e199", "e201", "e163", "e436", "e434"]);
  // (the curb lane, and the left lane on the block before the left turn)
  assert.deepEqual(a.route.lanes, [1, 1, 1, 0, 0, 0]);
  assert.deepEqual(a.tags, { length_m: a.tags.length_m, signals: 4, stops: 1, lefts: 1, rights: 0 });
  assert.equal(a.tags.length_m > 800 && a.tags.length_m < 900, true, String(a.tags.length_m));
  assert.equal(a.compound.bus.edge, "e201");
  assert.equal(a.compound.stop.cars.length, 2);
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
      onStep: ({ world }) => {
        const c = world.challenge.compound,
          s = (stages[key] ||= { amberAt: c.amberAt, start: world.t });
        if (world.tailgatersSeen) s.tailgater ??= world.t;
        Object.assign(s, c.stage);
        s.oncoming = c.oncomingIds?.length ?? 0;
        s.through = c.throughIds?.length ?? 0;
      },
    });
    const r = results[key];
    console.log(
      `  ${key}: ${r.pass ? "PASS" : `FAIL (${r.failures.join("; ")})`} in ${r.time_s} s, ${r.distance_m} m, ${r.decisions} decisions`,
    );
  }

await test("the five situations come in order, from the unchanged signal plan", () => {
  assert.equal(Object.keys(stages).length, 4);
  for (const [key, s] of Object.entries(stages)) {
    assert.ok(s.tailgater > s.start && s.tailgater < s.amberAt, `${key}: the tailgater closed up before amber`);
    assert.equal(Math.abs(s.amberAt - s.start - drive.AMBER_IN_S) < 0.02, true, `${key}: the amber's cue`);
    assert.equal(s.amberAt < s.bus && s.bus < s.left && s.left < s.stop, true, `${key}: ${JSON.stringify(s)}`);
    assert.equal(s.oncoming, 2, key);
    assert.equal(s.through, 2, key);
  }
  const ctx = setupChallenge(map, lesson, { brain: "rules" }),
    vine = map.intersections.get(map.edges.get("e197").control.id),
    at = ctx.world.challenge.compound.amberAt;
  assert.equal(approachPhase(vine, "e197", at - 0.05), "green");
  assert.equal(approachPhase(vine, "e197", at + 0.05), "yellow");
  ctx.autopilot.setEnabled(false);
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
    // (the tailgater's metric is reported, as it has followed the car)
    assert.equal(r.brake_checks, 0, key);
    assert.equal(r.report.brake_checks, 0, key);
    assert.equal(r.amber_lights_run, 0, key);
  }
});

await checkTracks(test, results);

await test("a driver who brakes for the stale green is caught short by the amber and enters on red", async () => {
  const forced = forcedChoice.bind(null, map, lesson);
  // (an ordinary manoeuvre the safety filter offers: this is the latitude the drive was built for)
  const hesitant = await forced("stop_at_line", 6, 9);
  assert.equal(hesitant.taken > 0, true);
  assert.deepEqual(hesitant.failed, ["red light"]);
  // (the same driver with nothing forced is Rules, and passes)
  const control = await forced("stop_at_line", 0, 0);
  assert.equal(control.taken, 0);
  assert.deepEqual(control.failed, []);
});

await checkHistory(test, results, lesson, "2026-11-26");

// The saved model case (`uv run scripts/verify_jev.py data/snapshots/rush_hour.json`): the decision at
// the Vine Street amber with the tailgater close behind, from the production pipeline.
const snapshotUrl = new URL("../data/snapshots/rush_hour.json", import.meta.url);
async function modelCase() {
  const ctx = setupChallenge(map, lesson, { brain: "rules" }),
    w = ctx.world,
    vine = map.intersections.get(map.edges.get("e197").control.id);
  for (let k = 0; k < 30 * 60; k++) {
    stepWorld(ctx, DT, w.t * 1000);
    if (ctx.autopilot.firing) await ctx.autopilot.firing;
    if (approachPhase(vine, "e197", w.t) !== "yellow") continue;
    const snap = buildSnapshot(w);
    if (!snap.tailgater) continue;
    const candidates = sampleCandidates(snap, w),
      { eligible, rejected } = simulateAll(candidates, snap, w);
    if (eligible.length < 3) continue;
    const { questions, local } = buildQuestions(snap, eligible);
    if (!questions.vector) continue;
    const choice = ctx.autopilot.brains.rules.decideSync(snap, eligible);
    // (as Rules decides here: to stop at the line, or to go on; any manoeuvre in the lane that does the same)
    const stopping = (c) => c.law.stopAtRoute !== undefined || c.law.stopAt !== undefined;
    const stops = stopping(eligible.find((c) => c.id === choice.candidateId));
    const same = eligible
      .filter((c) => c.law.kind !== "hard_brake" && Math.abs(c.sim.lane_err_end) < 0.8 && stopping(c) === stops)
      .map((c) => c.id);
    ctx.autopilot.setEnabled(false);
    return {
      name: "rush_hour",
      state: toJevState(snap, candidates, { rejected }),
      questions,
      local,
      expect: { ...(questions.motion ? { motion: "drive" } : {}), vector_in: same },
    };
  }
  throw new Error("The compound drive never reached its amber with the tailgater behind.");
}
const built = await modelCase();
await test("a safe amber stop takes priority over letting the tailgater pass", () => {
  assert.equal(built.state.intersection.signal, "yellow");
  assert.equal(built.state.intersection.amber.stop, true);
  assert.equal(built.state.tailgater?.id, "challenge_tailgater");
  assert.equal(built.state.tailgater.behind_m, 7.8);
  assert.deepEqual(built.expect.vector_in, ["stop_at_line"]);
  const { instructions, criteria } = built.questions.vector;
  assert.equal(Object.hasOwn(criteria, "ease_off_for_tailgater"), true);
  assert.match(instructions, /choose `stop_at_line` when offered/);
  assert.doesNotMatch(instructions, /`(?:ease_off_for_tailgater|let_tailgater_pass)`/);
});

if (process.argv.includes("--write-snapshot")) {
  fs.writeFileSync(snapshotUrl, `${JSON.stringify(built, null, 2)}\n`);
  console.log(`wrote ${snapshotUrl.pathname}`);
}
await test("the saved amber decision matches and its instructions fit the per-question budget", () => {
  const saved = JSON.parse(fs.readFileSync(snapshotUrl, "utf8"));
  assert.equal(JSON.stringify(saved), JSON.stringify(built), "rewrite it with --write-snapshot");
  checkBudget(saved, lesson);
});

process.exit(0);
