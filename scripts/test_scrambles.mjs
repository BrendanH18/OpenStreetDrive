import assert, { assertFields } from "./safe_assert.mjs";
import { fixtureMap } from "./drive_lab_maps.mjs";
import { testAsync as test } from "./named_checks.mjs";
import { trackEntry } from "./red_turn_fixtures.mjs";
const { pointAt, headingAt, projectPoint } = await import("../static/js/map/mapdata.js");
const { World } = await import("../static/js/sim/world.js");
const { NpcFleet, NpcPath } = await import("../static/js/sim/npc.js");
const { Vehicle, CAR } = await import("../static/js/sim/vehicle.js");
const S = await import("../static/js/sim/signals.js");
const { runUntil, step } = await import("./drive_steps.mjs");
const { rng } = await import("../static/js/common.js");
const { Pedestrian } = await import("../static/js/sim/pedestrians.js");
const { DriveScore } = await import("../static/js/sim/drive-score.js");
const { buildSnapshot } = await import("../static/js/brain/sensors.js");
const { toJevState, situationClauses } = await import("../static/js/brain/state.js");
const { SYSTEM_PROMPT } = await import("../static/js/brain/llm-prompt.js");
const { DriveRecorder } = await import("../static/js/lab/recorder.js");
const { CHALLENGES } = await import("../static/js/lab/challenges.js");
const { setupChallenge, evaluateChallenge } = await import("../static/js/lab/evaluation.js");

const VIC = fixtureMap("d7454a9751b7", { utc: -7 });
const PLAIN = fixtureMap("d7454a9751b7", { utc: -7, layers: ["transit", "crossings", "zones", "rail", "calming"] });
const idle = { enabled: false, step() {} };
// Government Street at Wharf Street and Humboldt Street, by the Empress: Wharf (group A) is the car's
// approach, turning right onto Government Street southbound.
const SIG = "sig32",
  WHARF = "e28",
  GOVT_S = "e145";
const inter = VIC.intersections.get(SIG);
const wharf = VIC.edges.get(WHARF),
  lane = VIC.lane(WHARF, wharf.lanes - 1),
  line = (wharf.control.s_line * lane.length) / wharf.length;
const toLine = (car) => line - projectPoint(lane.pts, lane.cum, car.front).s;
const CH = CHALLENGES.find((c) => c.id === "scramble");

await test("a scramble's plan adds the all-walk to the end of the cycle; the plan of every other signal is as before", () => {
  assert.deepEqual([...VIC.scrambles], [SIG]);
  const sp = inter.scramblePlan,
    p = inter.plan;
  assert.ok(sp.scramble && !p.scramble);
  assert.deepEqual(sp.A, p.A);
  assert.deepEqual(sp.B, p.B);
  assertFields(sp.scramble, { start: p.cycle, walk: S.SCRAMBLE_WALK_S });
  assert.ok(sp.scramble.flash >= S.WALK_S);
  assert.equal(sp.cycle, p.cycle + sp.scramble.walk + sp.scramble.flash + sp.scramble.allRed);
  for (const [id, i] of VIC.intersections) if (id !== SIG) assert.equal(i.scramblePlan, undefined, id);
});

await test("with scrambles off every signal, scramble or not, shows exactly what it did without the file", () => {
  assert.equal("scrambles" in PLAIN.servedPack, false);
  new World(VIC, { seed: 1, parked: 0, pedestrians: 0 });
  assert.equal(S.isScramble(inter), false);
  for (const [id, i] of VIC.intersections) {
    const j = PLAIN.intersections.get(id);
    for (let t = 0; t < 200; t += 0.7) {
      for (const a of i.approaches) assert.equal(S.approachPhase(i, a.edge, t), S.approachPhase(j, a.edge, t));
      for (const g of ["A", "B"]) assert.equal(S.pedPhase(i, g, t), S.pedPhase(j, g, t));
      assert.equal(S.secondsToGreen(i, "A", t), S.secondsToGreen(j, "A", t));
    }
    assert.equal(S.scrambleState(i, 0), null);
  }
});

await test("on, every approach is red through the all-walk, and nobody walks alongside a green", () => {
  new World(VIC, { seed: 1, parked: 0, pedestrians: 0, scrambles: true });
  assert.equal(S.isScramble(inter), true);
  const sc = inter.scramblePlan.scramble,
    c = inter.scramblePlan.cycle;
  let walks = 0;
  for (let t = 0; t < 2 * c; t += 0.25) {
    const u = (((t + inter.offset_s) % c) + c) % c,
      d = u - sc.start,
      all = d >= 0 && d < sc.walk + sc.flash + sc.allRed;
    const st = S.scrambleState(inter, t);
    for (const a of inter.approaches) if (all) assert.equal(S.approachPhase(inter, a.edge, t), "red", `t=${t}`);
    for (const g of ["A", "B"]) {
      const ped = S.pedPhase(inter, g, t);
      assert.equal(ped, d >= 0 && d < sc.walk ? "walk" : d >= 0 && d < sc.walk + sc.flash ? "flash" : "dont");
      if (ped === "walk") walks++;
    }
    assert.equal(st.phase, d >= 0 && d < sc.walk ? "walk" : d >= 0 && d < sc.walk + sc.flash ? "flash" : "dont");
    if (st.phase === "walk") assert.equal(st.walk_in_s, 0);
  }
  assert.ok(walks > 0);
  new World(VIC, { seed: 1, parked: 0, pedestrians: 0 });
});

// The challenge's car, stopped at Wharf Street's line on red before the all-walk, after a full stop.
function atTheLine(scrambles) {
  const ctx = setupChallenge(VIC, { ...CH, scrambles });
  ctx.autopilot.setEnabled(false);
  const { world } = ctx;
  world.placeOnLane(lane, line - (CAR.length - CAR.rearOverhang) - 0.5);
  while (world.t < 16) step(ctx);
  return ctx;
}

await test("the driven car is offered no right turn on red at a scramble, and is told so; off, it is", () => {
  const on = atTheLine(true),
    snap = buildSnapshot(on.world, null);
  const i = snap.intersection;
  assertFields(i, { signal: "red", turn: "right", right_on_red: null });
  assert.equal(i.scramble.right_on_red, false);
  const state = toJevState(snap, [], {});
  assert.equal(state.intersection.scramble.right_on_red, false);
  assert.ok(situationClauses(snap).some((c) => /scramble crossing.*no right turn on red here/.test(c)));
  assert.match(SYSTEM_PROMPT, /intersection\.scramble/);
  const notice = S.scrambleNotice(on.world);
  assert.equal(notice?.text, "SCRAMBLE CROSSING · NO RIGHT TURN ON RED");
  const off = atTheLine(false),
    snap0 = buildSnapshot(off.world, null);
  assert.ok(snap0.intersection.right_on_red, "offered with scrambles off");
  assert.equal("scramble" in snap0.intersection, false);
  assert.equal(S.scrambleNotice(off.world), null);
});

await test("during the all-walk the car is told every light is red and people cross every way", () => {
  const ctx = atTheLine(true);
  assert.ok(runUntil(ctx, () => S.scrambleState(inter, ctx.world.t).phase === "walk", inter.scramblePlan.cycle));
  const snap = buildSnapshot(ctx.world, null);
  assert.equal(snap.intersection.scramble.phase, "walk");
  assert.equal(toJevState(snap, [], {}).intersection.scramble.all_walk, true);
  assert.ok(situationClauses(snap).some((c) => /all-walk is on: every light is red/.test(c)));
  assert.equal(S.scrambleNotice(ctx.world)?.text, "SCRAMBLE CROSSING · ALL WALK · EVERY LIGHT RED");
});

await test("turning right on red at a scramble is a red light, flagged, and coached; off, it is legal after a stop", () => {
  for (const scrambles of [true, false]) {
    const ctx = atTheLine(scrambles),
      { world } = ctx,
      score = new DriveScore(world, { title: "t" }),
      entry = trackEntry(inter, wharf.control.group, 60);
    assert.ok(world.egoStop.completed && toLine(world.ego) > 0);
    let s = world.route.project(world.ego.x, world.ego.y).s,
      pending = null;
    for (let k = 0; k < 60 * 15; k++) {
      s += 4 / 60;
      const p = world.route.pointAt(s),
        h = world.route.headingAt(s);
      Object.assign(world.ego, { x: p[0], y: p[1], psi: h, v: 4 });
      score.record(world, step(ctx), 1 / 60);
      entry.sample(world.t, world.ego.v, toLine(world.ego));
      pending ??= world.lastSignal?.rightOnRed;
      if (world.violations.red_lights_run || (pending && !world.lastSignal)) break;
    }
    assert.equal(entry.light, "red", "entered from Wharf on red");
    if (scrambles) {
      assert.equal(world.violations.red_lights_run, 1);
      assert.ok(score.snapshot().tips.some((t) => /scramble crossing there is no right turn on red/.test(t)));
    } else {
      assert.equal(pending?.turned, true, "judged a right turn on leaving the junction");
      assert.ok(world.lastSignal === null);
      assert.equal(world.violations.red_lights_run, 0);
    }
  }
});

await test("traffic waits for the green at a scramble instead of turning right on red; off, it turns on red", () => {
  for (const scrambles of [true, false]) {
    const world = new World(VIC, { seed: 2, parked: 0, pedestrians: 0, scrambles });
    const fleet = new NpcFleet(world, { count: 0, bikes: 0, seed: 3 });
    world.placeOnLane(VIC.lane("e185", 0), 40); // (the car out of the way)
    const sStart = 5,
      p = pointAt(lane.pts, lane.cum, sStart);
    const car = new Vehicle(p[0], p[1], headingAt(lane.pts, lane.cum, sStart), 0, CAR);
    Object.assign(car, {
      id: "rtor",
      kind: "car",
      color: 0x777777,
      v0: 11,
      driver: { aMax: 1.5, b: 2, s0: 2, T: 1.2, react: 0.8, lcRate: 0 },
      stopMem: new S.StopMemory(),
      path: new NpcPath(VIC, rng(4)),
      frozen: 0,
      waiting: 0,
    });
    car.path.start(WHARF, lane.idx, sStart, [[GOVT_S, 0]]);
    fleet.vehicles.push(car);
    world.t = 14;
    const entry = trackEntry(inter, wharf.control.group, 60);
    for (let k = 0; k < 60 * 60 && car.path.currentEdge().id !== GOVT_S; k++) {
      step({ world, fleet, autopilot: idle });
      entry.sample(world.t, car.v, toLine(car));
    }
    assert.ok(entry.stoppedFor >= 0.7, `stopped for ${entry.stoppedFor.toFixed(2)} s`);
    assert.equal(entry.light, scrambles ? "green" : "red", "signal at first bumper crossing");
    assert.equal(car.path.currentEdge().id, GOVT_S, "turned onto Government Street within a minute");
  }
});

await test("at a scramble some people at a corner cross diagonally, on the all-walk; off, nobody does", () => {
  const { start, walk } = inter.scramblePlan.scramble,
    walkAt = start - inter.offset_s;
  for (const scrambles of [true, false]) {
    const world = new World(VIC, { seed: 7, parked: 0, pedestrians: 0, scrambles });
    const node = [...VIC.junctionNodes(inter)].find((n) => world.crowd.legsAt.get(n)?.inter === inter);
    const info = world.crowd.legsAt.get(node),
      leg = info.list[0];
    let diagonal = 0;
    for (let k = 0; k < 60; k++) {
      const [x, y] = leg.ends[1];
      const ped = new Pedestrian({
        id: `p${k}`,
        x,
        y,
        psi: 0,
        v: 0,
        speed: 1.3,
        path: [],
        crossing: null,
        waiting: 0,
        phase: 0,
        look: k,
        at: { node, st: leg.st, side: 1, s: leg.s, dir: leg.out ? -1 : 1 },
      });
      world.crowd.plan(ped);
      const cross = ped.path.find((w) => w.cross)?.cross;
      if (cross?.diagonal) {
        diagonal++;
        assert.ok(Math.hypot(cross.to[0] - cross.from[0], cross.to[1] - cross.from[1]) > 10);
        assert.equal(world.crowd.mayCross(cross, walkAt - 1), false, "don't walk");
        assert.equal(world.crowd.mayCross(cross, walkAt + 1), true, "walk");
        assert.equal(world.crowd.mayCross(cross, walkAt + walk + 1), false, "flashing hand");
      }
    }
    if (scrambles) assert.ok(diagonal > 10 && diagonal < 40, `${diagonal} of 60`);
    else assert.equal(diagonal, 0);
  }
  new World(VIC, { seed: 1, parked: 0, pedestrians: 0 });
});

await test("restoring a checkpoint reconnects the captured world's scramble signal plan", () => {
  const { world, fleet, autopilot } = setupChallenge(VIC, CH);
  const recorder = new DriveRecorder();
  recorder.record({ world, fleet, autopilot, drive: {}, clock: {} }, true);
  new World(VIC, { parked: 0, pedestrians: 0, scrambles: false });
  assert.equal(S.isScramble(inter), false);
  recorder.restore(0, {
    world,
    fleet,
    autopilot,
    clock: { setHour() {}, update() {} },
    setDrive() {},
  });
  assert.equal(S.isScramble(inter), true);
});

await test("All walk: Rules and the cautious agent wait through the scramble, let the slow walker finish, and turn on green", async () => {
  assert.ok(CH?.scrambles);
  for (const brain of ["rules", "cautious"]) {
    const r = await evaluateChallenge(VIC, CH, { brain });
    assert.equal(r.pass, true, `${brain}: ${r.failures}`);
    assertFields(r, { red_lights: 0, collisions: 0 });
    assert.ok(r.time_s > 66, `${brain} arrived at ${r.time_s} s: it should have waited for the green`);
  }
  // (and with the scramble off, Rules turns right on red at once: it is the scramble that holds it)
  const off = await evaluateChallenge(VIC, { ...CH, scrambles: false }, { brain: "rules" });
  assert.ok(off.pass && off.time_s < 60, `${off.time_s}`);
});

process.exit(0);
