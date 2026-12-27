import assert, { assertFields } from "./safe_assert.mjs";
import { test } from "./named_checks.mjs";
import { fixtureWorld } from "../static/tests/jev-fixtures.js";
import { BIKE, Vehicle } from "../static/js/sim/vehicle.js";
import { followingPolicy } from "../static/js/sim/following.js";
import { buildSnapshot, drivenMetricSnapshot } from "../static/js/brain/sensors.js";
import { HORIZON_S } from "../static/js/brain/candidates.js";
import { decide as decision } from "./drive_checks.mjs";
import { toJevState } from "../static/js/brain/state.js";
import { RulesBrain } from "../static/js/brain/rules.js";
import { CautiousAgent } from "../static/js/agents/cautious.js";
import { DriveScore } from "../static/js/sim/drive-score.js";
import { DriveMetrics } from "../static/js/bench/metrics.js";
import { cloneState } from "../static/js/lab/recorder.js";
import { EvaluationTrace } from "../static/js/lab/trace.js";
import { NpcFleet, NpcPath } from "../static/js/sim/npc.js";
import { StopMemory } from "../static/js/sim/signals.js";

function setup(weather = "dry", gap = 16, speed = 8) {
  const w = fixtureWorld({ weather });
  w.followingDistance = true;
  w.ego.v = 10;
  const front = w.ego.spec.length - w.ego.spec.rearOverhang;
  const lead = new Vehicle(w.ego.x + front + gap + w.ego.spec.rearOverhang, 0, 0, speed);
  lead.id = "leader";
  w.npcs = [lead];
  return w;
}
function recoversGap({ law, sim }, speed) {
  return (
    law.kind === "lane" &&
    sim.end_speed > 0.5 &&
    sim.end_speed < speed &&
    sim.progress_m < speed * HORIZON_S &&
    Math.abs(sim.lane_err_end) < 0.8
  );
}
test("weather targets reach sensing, model state and both local drivers", () => {
  for (const weather of ["dry", "rain", "snow"]) {
    const w = setup(weather),
      { snap, candidates, eligible } = decision(w);
    const expected = followingPolicy(w.ego, snap.following);
    assert.equal(snap.following.policy.target_gap_m, expected.target_gap_m);
    assert.equal(snap.target.v <= expected.safe_speed_mps, true);
    const state = toJevState(snap, candidates, {});
    assert.equal(state.following.target_gap_m > state.following.gap_m, true);
    assert.equal(state.following.gap, "short");
    assert.equal(
      candidates.some((c) => c.reject === "following_distance"),
      true,
    );
    for (const brain of [new RulesBrain(), new CautiousAgent()]) {
      const choice = brain.decideSync(snap, eligible),
        picked = eligible.find((c) => c.id === choice.candidateId);
      assert.equal(!!picked, true);
      assert.equal(picked.sim.end_speed < w.ego.v, true);
      if (weather === "dry") {
        assert.equal(choice.motion, "drive");
        assert.ok(recoversGap(picked, 8), choice.candidateId);
      }
    }
  }
});
test("feature off preserves legacy observation and candidate shape", () => {
  const w = setup();
  w.followingDistance = false;
  const { snap, candidates } = decision(w),
    state = toJevState(snap, candidates, {});
  assert.equal("policy" in snap.following, false);
  assert.equal("target_gap_m" in state.following, false);
  assert.equal(
    candidates.some((c) => c.reject === "following_distance"),
    false,
  );
  assert.equal("following_policy" in new DriveScore(w).snapshot(), false);
});
test("manual following measures a cyclist ahead until the car moves beside their line", () => {
  const w = setup();
  const rider = new Vehicle(w.ego.x + 10, w.ego.y, 0, 4, BIKE);
  rider.id = "cyclist";
  w.npcs = [rider];
  const hint = w.route.hint;
  assert.equal(drivenMetricSnapshot(w).following?.id, rider.id);
  assert.ok(drivenMetricSnapshot(w).following.gap_m > 0);
  w.ego.y += 1.5;
  assert.equal(drivenMetricSnapshot(w).following, null);
  assert.equal(w.route.hint, hint);
});
test("manual benchmark progress stays at the last point sampled on the route", () => {
  const w = setup();
  const metrics = new DriveMetrics(w.route.length);
  metrics.record(w, drivenMetricSnapshot(w), null, 0.1);
  const progress = metrics.maxProgress;
  w.ego.x += 20;
  w.ego.y += 50;
  assert.equal(drivenMetricSnapshot(w), null);
  metrics.record(w, drivenMetricSnapshot(w), null, 0.1);
  assertFields(metrics, { maxProgress: progress, t: 0.2 });
});
function follower(w, id, x, v) {
  const fleet = new NpcFleet(w, { count: 0, bikes: 0, seed: 1 });
  const car = new Vehicle(x, 0, 0, v);
  Object.assign(car, {
    id,
    v0: 12,
    driver: { aMax: 1.5, b: 2, s0: 2, T: 1.5, react: 0.5, lcRate: 0 },
    path: new NpcPath(w.map, fleet.random),
    stopMem: new StopMemory(),
    frozen: 0,
    waiting: 0,
  });
  car.path.start("street", 0, x);
  fleet.vehicles.push(car);
  return { fleet, car };
}
test("traffic brakes for an approaching leader and accelerates behind a departing one at the same gap", () => {
  function observe(separation, psi, ego = false) {
    const w = fixtureWorld();
    const { fleet, car } = follower(w, "follower", 40, 10);
    car.v0 = 15;
    const x = car.x + separation;
    if (ego) Object.assign(w.ego, { x, psi, v: 10 });
    else fleet.vehicles.push(Object.assign(new Vehicle(x, 0, psi, 10), { id: "other", holdFor: 1 }));
    fleet.step(1 / 60);
    return { gap: car.lead.gap, speed: car.lead.v, accel: car.a };
  }
  const away = observe(24.5, 0);
  const toward = observe(27.2, Math.PI);
  assert.ok(Math.abs(away.gap - 20) < 1e-9 && Math.abs(toward.gap - 20) < 1e-9);
  assert.equal(away.speed, 10);
  assert.equal(toward.speed, -10);
  assert.ok(away.accel > 0 && toward.accel < 0);
  assert.ok(Math.abs(observe(27.2, (2 * Math.PI) / 3).speed + 5) < 1e-9);
  const near = observe(27.2, Math.PI, true);
  assert.ok(near.gap < 20, "the body sweep refines the nearby ego gap");
  assert.equal(near.speed, -10);
  const far = observe(47.2, Math.PI, true);
  assert.ok(Math.abs(far.gap - 40) < 1e-9);
  assert.equal(far.speed, -10);
  assert.ok(far.accel < 0);
});
test("ordinary traffic rebuilds more room under the shared wet-road policy", () => {
  function run(enabled) {
    const w = fixtureWorld({ weather: "rain" });
    w.followingDistance = enabled;
    w.ego.x = 60;
    w.ego.v = 8;
    const { fleet, car } = follower(w, "follower", 40, 10);
    for (let k = 0; k < 180; k++) {
      w.ego.x += w.ego.v / 60;
      fleet.step(1 / 60);
      w.t += 1 / 60;
    }
    return w.ego.x - car.x;
  }
  assert.equal(run(true) > run(false) + 1, true);
});
test("an open door keeps sensing and approaching traffic finite", () => {
  const w = fixtureWorld();
  w.followingDistance = true;
  const parked = new Vehicle(38, -2.6, 0, 0);
  parked.id = "parked_test";
  parked.curb = "right";
  w.parked.add(parked);
  const door = w.parked.openDoor(parked);
  door.t = 1;
  w.parked.poseDoor(door);
  const snap = buildSnapshot(w);
  assert.equal(snap.following.id, door.id);
  assert.equal(Object.values(snap.following.policy).every(Number.isFinite), true);
  assert.equal(Number.isFinite(snap.target.v), true);
  w.ego.x = 100;
  const { fleet, car } = follower(w, "door_follower", 20, 5);
  for (let k = 0; k < 120; k++) {
    fleet.step(1 / 60);
    w.t += 1 / 60;
    assert.equal([car.x, car.y, car.v].every(Number.isFinite), true);
  }
  assert.equal(car.lead?.v, 0);
  assert.equal(car.v < 5, true);
  assert.equal(car.x < parked.x, true);
});
function scoreSteps(w, score, seconds, dt = 0.1) {
  for (let i = 0; i < Math.round(seconds / dt); i++) {
    w.t += dt;
    score.record(w, w.roadInfo(), dt);
  }
}
test("a cut-in gets recovery time; sustained short following then costs points", () => {
  const w = setup("dry", 16, 10),
    lead = w.npcs[0];
  lead.y = 3.5;
  const score = new DriveScore(w);
  scoreSteps(w, score, 0.2);
  lead.y = 0;
  scoreSteps(w, score, 4);
  assert.equal(score.closeFollowing, 0);
  assert.equal(score.followingRecovery > 3.8, true);
  assert.equal(score.coach.includes("Rebuild space"), true);
  const saved = cloneState(score),
    t = w.t;
  scoreSteps(w, score, 4);
  const first = score.snapshot();
  w.t = t;
  scoreSteps(w, saved, 4);
  assert.equal(first.close_following_s, saved.snapshot().close_following_s);
  assert.equal(first.close_following_s > 2, true);
  assert.equal(first.categories.safety < 100, true);
  const trace = new EvaluationTrace();
  trace.measurements(w, score);
  assert.equal(
    trace.events.some((e) => e.type === "following_gap"),
    true,
  );
  w.npcs = [];
  scoreSteps(w, score, 0.2);
  w.npcs = [lead];
  const before = score.closeFollowing;
  scoreSteps(w, score, 0.2);
  assert.equal(score.closeFollowing > before, true, "reacquiring the same leader does not renew grace");
});
test("rebuilding a cut-in gap avoids following deductions", () => {
  const w = setup("rain", 16, 10),
    lead = w.npcs[0];
  lead.y = 3.5;
  const score = new DriveScore(w);
  scoreSteps(w, score, 0.2);
  lead.y = 0;
  scoreSteps(w, score, 1);
  lead.x += 35;
  scoreSteps(w, score, 4);
  assert.equal(score.closeFollowing, 0);
  assert.equal(score.snapshot().categories.safety, 100);
});
test("coaching sees gaps beyond the old 35 m radius and skips adjacent traffic", () => {
  const w = setup("snow", 39, 10),
    lead = w.npcs[0],
    score = new DriveScore(w);
  scoreSteps(w, score, 1);
  assert.equal(score.closeFollowing > 0.9, true);
  assert.equal(score.coach.includes("target for speed and grip"), true);
  lead.y = 3.5;
  const before = score.closeFollowing;
  scoreSteps(w, score, 1);
  assert.equal(score.closeFollowing, before);
});
test("the driver's own move into a short gap does not earn recovery grace", () => {
  const w = setup("dry", 16, 10),
    lead = w.npcs[0];
  lead.y = 3.5;
  const score = new DriveScore(w);
  scoreSteps(w, score, 0.2);
  w.ego.y = 3.5;
  scoreSteps(w, score, 1);
  assert.equal(score.followingRecovery, 0);
  assert.equal(score.closeFollowing > 0.9, true);
});
test("a stopped queue costs nothing until the driver closes on it", () => {
  const w = setup("dry", 6, 0);
  w.ego.v = 0;
  const score = new DriveScore(w);
  scoreSteps(w, score, 5);
  assert.equal(score.closeFollowing, 0);
  w.ego.v = 10;
  scoreSteps(w, score, 0.1);
  assert.equal(score.coach.includes("gap is closing"), true);
  assert.equal(score.lastTtc < 1.5, true);
  assertFields(score, { followingRecovery: 0, danger: 0.1 });
});
process.exit(0);
