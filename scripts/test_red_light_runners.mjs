import assert, { assertFields } from "./safe_assert.mjs";
import { fixtureMap } from "./drive_lab_maps.mjs";
import { testAsync as test } from "./named_checks.mjs";
import { resample, signalGrid } from "./junction_fixtures.mjs";
const { MapData, joinLanes, pointAt } = await import("../static/js/map/mapdata.js");
const { Route } = await import("../static/js/map/route.js");
const { Vehicle, CAR } = await import("../static/js/sim/vehicle.js");
const { World } = await import("../static/js/sim/world.js");
const { NpcFleet, NpcPath } = await import("../static/js/sim/npc.js");
const { StopMemory, approachPhase } = await import("../static/js/sim/signals.js");
const { obbOverlap } = await import("../static/js/sim/collision.js");
const { stepWorld } = await import("../static/js/sim/step.js");
const { advance } = await import("./drive_steps.mjs");
const { buildSnapshot } = await import("../static/js/brain/sensors.js");
const { sampleCandidates } = await import("../static/js/brain/candidates.js");
const { decideWithDriver: decide } = await import("./drive_checks.mjs");
const { toJevState, situationClauses, needsMotionQuestion } = await import("../static/js/brain/state.js");
const { assertWaitTravel } = await import("./snapshot_helpers.mjs");
const { RulesBrain } = await import("../static/js/brain/rules.js");
const { CautiousAgent } = await import("../static/js/agents/cautious.js");
const { DriveMetrics, failures } = await import("../static/js/bench/metrics.js");
const { DriveScore } = await import("../static/js/sim/drive-score.js");
const { CHALLENGES, challengeById, challengeScenario } = await import("../static/js/lab/challenges.js");
const { setupChallenge, evaluateChallenge } = await import("../static/js/lab/evaluation.js");
const { assertCheckpointReplay } = await import("./challenge_drives.mjs");
const { canStopAt, commitRunner, runnerThreat, runsLight, RUNNER_COOLDOWN_S } = await import(
  "../static/js/sim/red-light-runner.js"
);

// A four-way signal: west and east arms in group A, north and south in group B.
const ARM = 150,
  LINE = 142,
  FRONT = CAR.length - CAR.rearOverhang;
const grid = new MapData(signalGrid(ARM, LINE));
const sig = grid.intersections.get("sig");
const greenA = sig.plan.cycle + 0.3; // group A has just turned green; B is red
const yellowB = sig.plan.B.start + sig.plan.B.green + 0.05; // B has just turned amber
const straight = (a, b) => {
  const polyline = resample(joinLanes(grid.lane(a, 0).pts, grid.lane(b, 0).pts));
  return { id: `${a}-${b}`, polyline, edges: [a, b], turns: [], start_s: 0, goal_s: 290 };
};
// The driven car on the west arm heading east, `toLine` short of its line.
function gridWorld({ toLine = 1, v = 0, t = greenA, enabled = true, parkers = false } = {}) {
  const world = new World(grid, { parked: 0, pedestrians: 0, redRunners: enabled, parkers });
  Object.assign(world.ego, { x: -8 - FRONT - toLine, y: -1.6, psi: 0, v });
  world.t = t;
  world.route = new Route(straight("w_in", "e_out"), grid);
  world.destination = world.route.endPoint();
  return world;
}
// Traffic on arm `edge`, `toLine` short of its line (front bumper), going on to `exit`.
function npc(_world, fleet, edge, exit, toLine, v, id) {
  const lane = grid.lane(edge, 0),
    s = LINE - toLine - FRONT,
    p = pointAt(lane.pts, lane.cum, s);
  const car = new Vehicle(
    p[0],
    p[1],
    Math.atan2(lane.pts[1][1] - lane.pts[0][1], lane.pts[1][0] - lane.pts[0][0]),
    v,
    CAR,
  );
  Object.assign(car, {
    id,
    color: 0,
    v0: Math.max(v, 11),
    driver: { aMax: 1.5, b: 2, s0: 2, T: 1.2, react: 0.5, lcRate: 0 },
    stopMem: new StopMemory(),
    path: new NpcPath(grid, fleet.random),
    frozen: 0,
    waiting: 0,
    lcCooldown: 1e6,
  });
  car.path.start(edge, 0, s, [[exit, 0]]);
  fleet.vehicles.push(car);
  return car;
}

await test("can-stop test: amber stopping distance, or visibly braking hard enough", () => {
  const car = new Vehicle(0, 0, 0, 11, CAR);
  assert.equal(canStopAt(car, 10), false);
  assert.equal(canStopAt(car, 45), true);
  car.ax = -6.5;
  assert.equal(canStopAt(car, 10.5), true);
  car.ax = -1;
  assert.equal(canStopAt(car, 10.5), false);
});

await test("the shared test finds crossing traffic that cannot stop for its red, and nothing else", () => {
  const world = gridWorld(),
    fleet = new NpcFleet(world, { count: 0, seed: 3 });
  assert.equal(approachPhase(sig, "w_in", world.t), "green");
  assert.equal(approachPhase(sig, "n_in", world.t), "red");
  const runner = npc(world, fleet, "n_in", "s_out", 12, 11, "cross");
  const threat = runnerThreat(world, world.ego, sig, 0, [runner]);
  assert.equal(threat?.relation, "cannot_stop");
  assert.equal(threat.side, "left");
  // (far enough back to stop, or braking hard enough to, or slow: none is a threat)
  const far = npc(world, fleet, "s_in", "n_out", 60, 11, "far");
  assert.equal(runnerThreat(world, world.ego, sig, 0, [far]), null);
  runner.ax = -7;
  assert.equal(runnerThreat(world, world.ego, sig, 0, [runner]), null);
  runner.ax = 0;
  const crawl = npc(world, fleet, "s_in", "n_out", 2, 1.5, "crawl");
  assert.equal(runnerThreat(world, world.ego, sig, 0, [crawl]), null);
  // (oncoming traffic on the car's own green is not crossing its way)
  const oncoming = npc(world, fleet, "e_in", "w_out", 5, 11, "oncoming");
  assert.equal(runnerThreat(world, world.ego, sig, 0, [oncoming]), null);
  // (a committed runner inside the junction is a threat until it is through)
  commitRunner(world, runner, "n_in", "sig");
  runner.runner.entered = true;
  assert.equal(runnerThreat(world, world.ego, sig, 0, [runner])?.relation, "in_junction");
});

await test("sensing, wording, candidates, Rules and the cautious agent wait at the line on a fresh green", () => {
  for (const brain of [new RulesBrain(), new CautiousAgent()]) {
    const world = gridWorld({ toLine: 20, v: 6 }),
      fleet = new NpcFleet(world, { count: 0, seed: 3 });
    world.npcs = fleet.vehicles;
    npc(world, fleet, "n_in", "s_out", 14, 11, "cross");
    const d = decide(world, brain),
      rr = d.snap.red_light_runner;
    assert.equal(rr?.id, "cross");
    assertFields(rr, { wait: true, relation: "cannot_stop" });
    assert.equal(rr.green_for_s < 1, true);
    const wait = d.candidates.find((c) => c.id === "wait_for_runner");
    assert.equal(!!wait && wait.eligible, true);
    const go = d.candidates.find((c) => c.id === "keep_lane_target" || c.id === "keep_lane_limit");
    assert.equal(go.eligible, false);
    assert.equal(["enters_ahead_of_red_light_runner", "collision"].includes(go.reject), true, go.reject);
    assert.equal(
      d.eligible.every((c) => c.sim.end_speed < 6.5),
      true,
    );
    assert.equal(d.choice.candidateId, "wait_for_runner");
    const state = toJevState(d.snap, d.eligible, {});
    assert.equal(state.red_light_runner.wait, true);
    assertWaitTravel({ ...d.snap, red_light_runner: { ...rr, bumper_to_stop_m: 12 } }, d.eligible, "wait_for_runner");
    assert.equal(state.red_light_runner.cannot_stop_before_its_line, true);
    assert.equal(
      situationClauses(d.snap).some((s) => s.includes("look both ways") && s.includes("wait_for_runner")),
      true,
    );
    assert.equal(needsMotionQuestion(d.snap), true);
  }
  // with the option off: no key, no candidate
  const off = gridWorld({ toLine: 20, v: 6, enabled: false }),
    fleet = new NpcFleet(off, { count: 0, seed: 3 });
  off.npcs = fleet.vehicles;
  npc(off, fleet, "n_in", "s_out", 14, 11, "cross");
  const d = decide(off);
  assert.equal("red_light_runner" in d.snap, false);
  assert.equal(
    d.candidates.some((c) => c.id === "wait_for_runner"),
    false,
  );
});

await test("too close to stop, the car is not asked to wait at the line", () => {
  const world = gridWorld({ toLine: 3, v: 12 }),
    fleet = new NpcFleet(world, { count: 0, seed: 3 });
  world.npcs = fleet.vehicles;
  npc(world, fleet, "n_in", "s_out", 14, 11, "cross");
  const rr = buildSnapshot(world).red_light_runner;
  assert.equal(rr?.wait, false);
  assert.equal(
    sampleCandidates(buildSnapshot(world), world).some((c) => c.id === "wait_for_runner"),
    false,
  );
});

await test("a runner wait lasts through the crossing tick but never carries over to the next visit", () => {
  for (const [speed, conflicts] of [
    [8, 0], // first visible too late to stop
    [0, 1], // stopped, then drove through while the runner was still visible
  ]) {
    const world = gridWorld(),
      fleet = new NpcFleet(world, { count: 0, seed: 3 });
    world.route = null;
    world.npcs = fleet.vehicles;
    const audit = (toLine, v) => {
      Object.assign(world.ego, { x: -8 - FRONT - toLine, v });
      world.audit(1 / 60, world.roadInfo());
    };
    npc(world, fleet, "n_in", "s_out", 14, 11, "first");
    audit(1, 0);
    assert.equal(world.runnerCall?.owed, true);
    world.npcs.length = 0;
    audit(-0.1, 2);
    assert.equal(world.violations.fresh_green_conflicts ?? 0, 0);
    // Return via unsigned roads without resetting contact history or passing another signal.
    audit(-60, 8);
    assert.equal(world.lastRoad.edgeId, "e_out");
    world.t += sig.plan.cycle;
    npc(world, fleet, "n_in", "s_out", 14, 11, "second");
    audit(1, speed);
    audit(0.1, speed || 2);
    audit(-0.1, speed || 2);
    assert.equal(world.violations.fresh_green_conflicts ?? 0, conflicts);
    assert.equal(world.events.find((e) => e.type === "fresh_green_conflict")?.with, conflicts ? "second" : undefined);
    assert.ok(!world.runnerCall?.owed);
  }
});

await test("a driver draws once per approach, only when it could stop, and commitments are spaced out", () => {
  const greenB = sig.plan.B.start + 0.05,
    world = gridWorld({ t: greenB, parkers: true }),
    fleet = new NpcFleet(world, { count: 0, seed: 3 });
  let draws = 0;
  world.redRunners.random = () => {
    draws++;
    return draws === 1 ? 0.9 : 0;
  };
  const attempt = (n, { toLine = LINE - n.path.s - FRONT, canStop = true, busy = false } = {}) => {
    const edge = n.path.edges[0],
      signal = approachPhase(sig, edge.id, world.t);
    return runsLight(world, n, edge, edge.control, signal, toLine, canStop, () => busy);
  };
  const car = npc(world, fleet, "n_in", "s_out", 35, 8, "late");
  assert.ok(attempt(car) === null);
  world.t = yellowB;
  assert.ok(attempt(car, { canStop: false }) === null);
  assert.equal(draws, 0);
  assert.ok(attempt(car) === null, "first draw loses");
  assert.equal(draws, 1);
  world.t += 0.1;
  assert.equal(approachPhase(sig, "n_in", world.t), "yellow");
  assert.ok(attempt(car) === null, "no second chance on the same amber");
  assert.equal(draws, 1);
  world.t = greenB + sig.plan.cycle;
  assert.ok(attempt(car) === null);
  assert.equal(draws, 1);
  world.t = yellowB + sig.plan.cycle;
  // This draw will win, but a car already committed to the bay must never draw.
  for (const [key, plan] of [
    ["parking", { end: car.path.s + 26 }],
    ["parker", { phase: "approach", toStop: 26 }],
  ]) {
    car[key] = plan;
    assert.ok(attempt(car) === null, key);
    assert.ok(!car.runDrawn && !car.runner, key);
    assert.equal(draws, 1, key);
    car[key] = null;
  }
  assertFields(world.redRunners, { committed: 0, next: 0 });
  assert.equal(world.redRunnersSeen, false);
  const r = attempt(car);
  assert.equal(draws, 2, "green rearms the next approach");
  assert.equal(r?.speed, 8);
  assert.equal(world.redRunnersSeen, true);
  const other = npc(world, fleet, "s_in", "n_out", 30, 11, "other");
  assert.ok(attempt(other) === null);
  assert.equal(draws, 2, "cooldown");
  world.t = r.at + sig.plan.B.yellow;
  assert.equal(approachPhase(sig, "n_in", world.t), "red");
  assert.ok(attempt(car, { toLine: 18 }) === r, "keep the original commitment through red");
  assert.equal(draws, 2);
  world.t = r.at + RUNNER_COOLDOWN_S;
  const busy = npc(world, fleet, "e_in", "w_out", 30, 11, "busy");
  assert.equal(approachPhase(sig, "e_in", world.t), "yellow");
  assert.ok(attempt(busy, { busy: true }) === null);
  assert.equal(draws, 2, "never into an occupied junction");
  world.t = r.at + sig.plan.cycle;
  assert.equal(approachPhase(sig, "s_in", world.t), "yellow");
  const bike = npc(world, fleet, "s_in", "n_out", 30, 11, "bike");
  bike.kind = "bike";
  assert.ok(attempt(bike) === null, "cyclists never run");
  assert.equal(draws, 2);
  assert.equal(attempt(other)?.speed, 11, "an ordinary car can commit on the same amber");
  assert.equal(draws, 3);
});

await test("a runner holds its speed through the red, and still stops for a car already in its path", () => {
  for (const blocked of [false, true]) {
    const world = gridWorld({ t: yellowB + 2.5, toLine: 60 }),
      fleet = new NpcFleet(world, { count: 0, seed: 3 });
    world.npcs = fleet.vehicles;
    const runner = npc(world, fleet, "n_in", "s_out", 25, 10, "runner");
    commitRunner(world, runner, "n_in", "sig");
    // (a car stopped across the runner's way inside the junction)
    const stuck = blocked ? npc(world, fleet, "w_in", "e_out", -7, 0, "stuck") : null;
    if (stuck) {
      stuck.v0 = 0;
      stuck.frozen = 1e6;
    }
    let crossedRed = false,
      fastest = 0,
      overlap = false;
    for (let k = 0; k < 8 * 60; k++) {
      fleet.step(1 / 60);
      world.t += 1 / 60;
      if (runner.runner) fastest = Math.max(fastest, runner.v);
      if (runner.runner?.entered && approachPhase(sig, "n_in", world.t) === "red") crossedRed = true;
      if (stuck && obbOverlap(runner.obb(), stuck.obb(), 0)) overlap = true;
    }
    assert.equal(fastest <= 10 + 1e-6, true, `sped up to ${fastest}`);
    assert.equal(overlap, false);
    if (!blocked) assert.equal(crossedRed, true);
    else assert.equal(runner.v < 0.5 && runner.y > stuck.y, true, "stopped short of the car in its path");
  }
});

await test("traffic on a fresh green waits at the line for the runner, then goes", () => {
  const world = gridWorld({ toLine: 60 }),
    fleet = new NpcFleet(world, { count: 0, seed: 3 });
  world.npcs = fleet.vehicles;
  Object.assign(world.ego, { x: -120, y: 40 }); // (out of the way)
  const runner = npc(world, fleet, "n_in", "s_out", 16, 11, "runner");
  commitRunner(world, runner, "n_in", "sig");
  const waiting = npc(world, fleet, "w_in", "e_out", 6, 0, "waiting");
  let heldWhileRunning = true,
    overlap = false,
    crossed = false;
  for (let k = 0; k < 10 * 60; k++) {
    fleet.step(1 / 60);
    world.t += 1 / 60;
    const front = waiting.x + Math.cos(waiting.psi) * FRONT;
    if (runner.runner && front > -8 + 0.2) heldWhileRunning = false;
    if (front > 0) crossed = true;
    if (obbOverlap(runner.obb(), waiting.obb(), 0)) overlap = true;
  }
  assert.equal(heldWhileRunning, true);
  assert.equal(overlap, false);
  assert.equal(crossed, true);
});

// The real map, as the Lab loads it.
const map = fixtureMap("3e794edbefcb.v7.pack.json"),
  lesson = challengeById("fresh-green");

await test("Fresh green: the real junction, its plan unchanged, starts on red with the runner committed", () => {
  assert.ok(CHALLENGES.some((c) => c.id === "fresh-green"));
  assert.equal(CHALLENGES.filter((c) => c.icon === lesson.icon).length, 1);
  const before = JSON.stringify(map.intersections.get("sig3").plan);
  const a = challengeScenario(map, lesson),
    b = challengeScenario(map, lesson);
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  const ctx = setupChallenge(map, lesson);
  assert.equal(ctx.world.redRunners.enabled, true);
  assert.equal(ctx.world.redRunnersSeen, true);
  assert.equal(approachPhase(map.intersections.get("sig3"), "e220", ctx.world.t), "red");
  assert.equal(ctx.fleet.vehicles.length, 1);
  assert.equal(ctx.fleet.vehicles[0].runner?.edge, "e309");
  assert.equal(JSON.stringify(map.intersections.get("sig3").plan), before);
});

for (const brain of ["rules", "cautious"])
  await test(`Fresh green, ${brain}: waits for the runner, then goes, and passes`, async () => {
    const ctx = setupChallenge(map, lesson, { brain }),
      { world, autopilot } = ctx,
      runner = ctx.fleet.vehicles[0];
    const line = world.route.controls[0].sRoute,
      front = world.ego.spec.length - world.ego.spec.rearOverhang;
    let sawRunner = false,
      enteredEarly = false,
      enteredAt = null;
    for (let k = 0; k < 20 * 60; k++) {
      stepWorld(ctx, 1 / 60, world.t * 1000);
      if (autopilot.firing) await autopilot.firing;
      if (autopilot.snap?.red_light_runner?.wait) sawRunner = true;
      const bumper = world.route.project(world.ego.x, world.ego.y, 0).s + front;
      if (bumper > line + 0.2 && enteredAt === null) {
        enteredAt = world.t;
        if (runner.runner) enteredEarly = true;
      }
    }
    assert.equal(sawRunner, true);
    assert.equal(enteredEarly, false);
    assert.equal(enteredAt !== null, true);
    assert.equal(world.violations.fresh_green_conflicts || 0, 0);
    const result = await evaluateChallenge(map, lesson, { brain });
    assert.equal(result.pass, true, JSON.stringify(result.failures));
    assertFields(result, { fresh_green_conflicts: 0, collisions: 0 });
    assert.equal(result.report.fresh_green_conflicts, 0);
  });

await test("Fresh green: a driver who just goes on green enters ahead of the runner and fails", () => {
  const ctx = setupChallenge(map, lesson);
  ctx.autopilot.setEnabled(false);
  const { world } = ctx,
    { greenAt, runnerId } = world.challenge.freshGreen,
    metrics = new DriveMetrics(world.route.length),
    score = new DriveScore(world, { title: lesson.title });
  let conflictWith = null;
  for (let k = 0; k < 12 * 60; k++) {
    // The car starts stopped. Holding the manual brake would put it in reverse.
    const throttle = world.t >= greenAt;
    const road = stepWorld({ ...ctx, input: { throttle } }, 1 / 60, world.t * 1000);
    if (!throttle) assert.equal(world.ego.v, 0, "stay stopped until green");
    for (const event of world.events) if (event.type === "fresh_green_conflict") conflictWith = event.with;
    metrics.record(world, null, road, 1 / 60);
    score.record(world, road, 1 / 60);
  }
  assert.equal(conflictWith, runnerId);
  const summary = metrics.summary(world, ctx.autopilot, true);
  assert.equal(summary.fresh_green_conflicts, 1);
  assert.equal(failures(summary).includes("entered on green ahead of a car running the red"), true);
  const report = score.finish();
  assert.equal(report.fresh_green_conflicts, 1);
  assert.equal(report.score <= 69, true);
});

await test("Fresh green: a replay checkpoint keeps the runner's commitment and reproduces the drive", async () => {
  const ctx = setupChallenge(map, lesson);
  await advance(ctx, 120);
  await assertCheckpointReplay(ctx, {
    run: () => advance(ctx, 600),
    signature: () => ({
      ego: [ctx.world.ego.x, ctx.world.ego.y, ctx.world.ego.v],
      runner: ctx.fleet.vehicles.map((n) => [n.x, n.y, n.v, !!n.runner]),
      v: ctx.world.violations,
      t: ctx.world.t,
    }),
    checkRestored: () => assert.equal(!!ctx.fleet.vehicles[0].runner, true),
  });
});

await test("free drive traffic: runners now and then, never into anyone, and nothing at all with the option off", () => {
  const run = (enabled) => {
    const world = new World(map, { seed: 7, parked: 0, pedestrians: 0, redRunners: enabled });
    const fleet = new NpcFleet(world, { count: 45, seed: 13 });
    world.npcs = fleet.vehicles;
    let overlaps = 0,
      held = 0;
    for (let k = 0; k < 360 * 60; k++) {
      fleet.step(1 / 60);
      world.t += 1 / 60;
      if (k % 6) continue;
      for (const r of fleet.vehicles)
        if (r.runner) {
          const box = r.obb();
          for (const o of fleet.vehicles)
            if (o !== r && Math.abs(o.x - r.x) < 8 && Math.abs(o.y - r.y) < 8 && obbOverlap(box, o.obb(), 0))
              overlaps++;
        }
    }
    for (const n of fleet.vehicles) if (n.runDrawn || n.runner) held++;
    return { world, overlaps, touched: held, committed: world.redRunners.committed };
  };
  const on = run(true);
  assert.equal(on.committed > 0, true, "no runner in 6 minutes of traffic");
  assert.equal(on.overlaps, 0);
  const off = run(false);
  assert.equal(off.world.redRunners.random, null);
  assertFields(off, { committed: 0, touched: 0 });
  const metrics = new DriveMetrics(100).summary(off.world, { totals: {} }, false);
  assert.equal("fresh_green_conflicts" in metrics, false);
  assert.equal("fresh_green_conflicts" in new DriveScore(off.world).finish(), false);
  console.log(`  (${on.committed} runners committed in 6 minutes of traffic)`);
});

process.exit(0);
