import assert, { assertFields, near } from "./safe_assert.mjs";
import { fixtureMap, names } from "./drive_lab_maps.mjs";
import { testAsync as test } from "./named_checks.mjs";
const { pointAt, headingAt, projectPoint } = await import("../static/js/map/mapdata.js");
const { World } = await import("../static/js/sim/world.js");
const { NpcFleet, NpcPath } = await import("../static/js/sim/npc.js");
const { Vehicle, CAR } = await import("../static/js/sim/vehicle.js");
const { obbOverlap } = await import("../static/js/sim/collision.js");
const { StopMemory, approachPhase, movementSignal, signalRule } = await import("../static/js/sim/signals.js");
const { step } = await import("./drive_steps.mjs");
const { setWeather } = await import("../static/js/sim/weather.js");
const { RIDERS, contraControl, contraflowNotice, riderConflict, rideLateral } = await import(
  "../static/js/sim/contraflow.js"
);
const { DriveScore } = await import("../static/js/sim/drive-score.js");
const { DriveMetrics, failures } = await import("../static/js/bench/metrics.js");
const { buildSnapshot } = await import("../static/js/brain/sensors.js");
const { sampleCandidates, simulateAll } = await import("../static/js/brain/candidates.js");
const { toJevState, situationClauses, buildQuestions } = await import("../static/js/brain/state.js");
const { assertWaitTravel } = await import("./snapshot_helpers.mjs");
const { SYSTEM_PROMPT } = await import("../static/js/brain/llm-prompt.js");
const { CHALLENGES, challengeScenario } = await import("../static/js/lab/challenges.js");
const { setupChallenge } = await import("../static/js/lab/evaluation.js");
const { challengeDrive } = await import("./challenge_drives.mjs");
const { cloneState, DriveRecorder } = await import("../static/js/lab/recorder.js");
const { NIGHT_CAUTION_MPS } = await import("../static/js/sim/night-flash.js");
const { Route } = await import("../static/js/map/route.js");
const { Autopilot } = await import("../static/js/brain/brain.js");
const { routeFromLanes } = await import("../static/js/demo/routing.js");

const MTL = fixtureMap(names.montreal),
  CGY = fixtureMap(names.calgary),
  YEG = fixtureMap(names.edmonton);
const idle = { enabled: false, step() {} };
const FRONT = CAR.length - CAR.rearOverhang;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
// Rue Villeneuve Est, Montréal: one-way, a painted contraflow lane. e336 (59 m) runs from Rue Drolet
// (e124, one-way, 186 m, no sign where it meets Villeneuve) to Avenue Henri-Julien; e337 (88 m) on from
// there; e303 ends at an all-way stop. Avenue Laurier Est's e159 starts at a signal.
const DROLET = "e124",
  VILLENEUVE = "e336",
  BEYOND = "e337";

function world({ map = MTL, overnight = false, contraflow = true, seed = 3, traffic = 0 } = {}) {
  setWeather("dry");
  const w = new World(map, { seed, parked: 0, pedestrians: 0, contraflow, nightFlash: overnight });
  if (overnight) w.setClock({ hour: 1 });
  const fleet = new NpcFleet(w, { count: traffic, bikes: 0, seed: 5 });
  w.parked.nextDoor = 1e9;
  fleet.nextPark = 1e9;
  fleet.nextPull = 1e9;
  if (contraflow) w.contraflow.target = 0;
  return { world: w, fleet, autopilot: idle };
}
// The driven car on edge `edge`, its front `front` metres along, at `v`, routed on through `next`.
function egoAt(w, edge, front, v = 0, next = [], goal = 30) {
  const { map } = w;
  const lanes = [edge, ...next].map((id) => map.lane(id, map.edges.get(id).lanes - 1));
  w.placeOnLane(lanes[0], front - FRONT);
  w.ego.v = v;
  w.route = new Route(routeFromLanes(map, lanes, front - FRONT, goal), map, w.ego.spec);
  w.destination = w.route.endPoint();
  const last = lanes.at(-1);
  assert.equal(Route.distanceBetween(w.destination, pointAt(last.pts, last.cum, goal)), 0);
  w.route.project(w.ego.x, w.ego.y);
}
// The driven car parked out of the way, near (x, y): riders more than 340 m from it ride off.
function egoNear(w, x, y) {
  const lane = w.map.laneList
    .filter((l) => !w.map.contraflow.has(l.edge) && Math.hypot(l.pts[0][0] - x, l.pts[0][1] - y) > 40)
    .sort((a, b) => Math.hypot(a.pts[0][0] - x, a.pts[0][1] - y) - Math.hypot(b.pts[0][0] - x, b.pts[0][1] - y))[0];
  w.placeOnLane(lane, Math.min(5, lane.length / 2));
}
const snapOf = (w) => {
  w._road = w.roadInfo();
  return buildSnapshot(w);
};

await test("signal rules follow feature direction and treat a dark lamp as a stop sign", () => {
  const go = signalRule(null, null, 0, "straight", { direction: "go" });
  assertFields(go, { light: "green", stopSign: false, cautionMps: Infinity });
  const stop = signalRule(null, null, 0, "straight", { direction: "stop" });
  assert.equal(stop.light, "red");
  const c = contraControl(MTL, MTL.edges.get("e159"));
  const dark = signalRule(MTL.intersections.get(c.id), c.ref, 0, "straight", { lamp: "dark" });
  assert.equal(dark.stopSign, true);
});

await test("the layer marks one-way streets cyclists may ride both ways, as MapData loads it", () => {
  assert.ok(MTL.contraflow.size >= 30, `${MTL.contraflow.size} contraflow edges in Montréal`);
  for (const [id, c] of MTL.contraflow) {
    assert.equal(MTL.edges.get(id).oneway, true, id);
    assert.ok(["lane", "track", "shared"].includes(c.kind) && ["left", "right"].includes(c.side), id);
  }
  assert.equal(MTL.contraflow.get(VILLENEUVE).kind, "lane");
  assert.equal(CGY.contraflow.size, 0);
});

await test("what faces a cyclist coming out of a contraflow block: the sign or signal on its street's axis", () => {
  const at = (id) => contraControl(MTL, MTL.edges.get(id));
  assert.equal(at(VILLENEUVE).type, "yield");
  assert.equal(at(VILLENEUVE).rule, "equal");
  assert.equal(at("e303").type, "stop");
  assert.equal(at("e303").all_way, true);
  assert.equal(at("e159").type, "signal");
  // (a bend in the street, no junction)
  assert.equal(contraControl(MTL, MTL.edges.get("e290")), null);
});

await test("with the option off nothing is built, stepped, drawn from a stream or reported", () => {
  const ctx = world({ contraflow: false, traffic: 8 });
  for (let k = 0; k < 60 * 20; k++) step(ctx);
  assertFields(ctx.world.contraflow, { enabled: false, random: null });
  assert.equal(ctx.world.contraflow.riders.length, 0);
  assert.equal(ctx.world.contraflowSeen, false);
  assert.ok(!("contraflow_conflicts" in ctx.world.violations));
  assert.ok(ctx.fleet.vehicles.every((n) => n.cfShift === undefined));
  egoAt(ctx.world, DROLET, 150, 5, [VILLENEUVE]);
  assert.equal(snapOf(ctx.world).contraflow_cyclist, null);
  const m = new DriveMetrics(100).summary(ctx.world, { totals: { decisions: 0, calls: 0, tokens: 0, cost: 0 } }, false);
  assert.ok(!("contraflow_conflicts" in m));
  // (a map without contraflow streets: nothing either, with the option on)
  const calgary = new World(CGY, { seed: 3, parked: 0, pedestrians: 0, contraflow: true });
  assert.equal(calgary.contraflow.enabled, false);
});

await test("in a free drive they ride against the traffic at the driver's left, at cyclist speeds, a few at a time, from their own stream", () => {
  const ctx = world({ traffic: 20 });
  ctx.world.contraflow.target = RIDERS;
  egoAt(ctx.world, DROLET, 120);
  const seen = new Set();
  let samples = 0,
    against = 0,
    left = 0,
    fast = 0,
    max = 0;
  for (let k = 0; k < 60 * 120; k++) {
    step(ctx);
    max = Math.max(max, ctx.world.contraflow.riders.length);
    if (k % 30) continue;
    for (const n of ctx.world.contraflow.riders) {
      seen.add(n.id);
      if (n.v > 7) fast++;
      const seg = n.path.segs.find((g) => g.sEnd > n.path.s);
      if (!seg?.contra || n.v < 1) continue;
      const e = MTL.edges.get(seg.id),
        q = projectPoint(e.pts, e.cum, [n.x, n.y]);
      samples++;
      if (Math.abs(wrap(n.psi - q.heading)) > (Math.PI * 2) / 3) against++;
      if (q.lateral < 0) left++;
    }
  }
  assert.ok(seen.size >= RIDERS && max <= RIDERS, `${seen.size} riders, at most ${max} at a time`);
  assert.ok(
    samples > 50 && against / samples > 0.95 && left / samples > 0.95,
    `${against}/${samples} against the traffic, ${left} on the left`,
  );
  assert.equal(fast, 0);
  assert.ok(Math.abs(rideLateral(MTL.edges.get(VILLENEUVE)) + 1.0) < 0.01);
});

// The path's station is updated before the rider moves. Check its actual nose after this tick.
const toLine = (n) => n.path.segs[0].line - projectPoint(n.path.pts, n.path.cum, n.front).s;

function checkStopAndGo(ctx, n) {
  egoNear(ctx.world, n.x, n.y);
  let still = 0,
    longest = 0;
  for (let k = 0; k < 60 * 25; k++) {
    step(ctx);
    const gap = toLine(n);
    if (gap < 0) {
      assert.ok(longest >= 0.7 * 60, `stood ${longest} consecutive ticks at the line before crossing`);
      if (gap < -0.5) return;
    }
    still = gap >= 0 && gap < 3 && Math.abs(n.v) < 0.2 ? still + 1 : 0;
    longest = Math.max(longest, still);
  }
  assert.fail("the rider never went on past the line");
}

await test("a cyclist coming out at an all-way stop stops at the line before going on", () => {
  const ctx = world();
  const n = ctx.world.contraflow.place({ edge: "e303", at: 40, v: 4.5, v0: 4.5 });
  checkStopAndGo(ctx, n);
});

await test("a cyclist waits at the junction line until the path through it is clear", () => {
  for (const [edge, atBlockEnd = false] of [["e303", true], ["e303"], [VILLENEUVE], ["e159"]]) {
    const { world: w } = world();
    const rider = w.contraflow.place({ edge, at: MTL.edges.get(edge).length - 16, v: 2, v0: 4.5 });
    const seg = rider.path.segs[0];
    const crossing = seg.sEnd + 2;
    const [x, y] = rider.path.pointAt(crossing);
    const heading = rider.path.headingAt(crossing) + Math.PI / 2;
    const placeAcross = (car, axle) => {
      Object.assign(car, { x: x + axle * Math.cos(heading), y: y + axle * Math.sin(heading), psi: heading, v: 0 });
    };
    const trafficCar = new Vehicle(0, 0, heading, 0, CAR);
    w.npcs.push(trafficCar);
    const [crossingCar, follower] = edge === VILLENEUVE ? [trafficCar, w.ego] : [w.ego, trafficCar];
    const placeCrossingCar = (cleared) => {
      if (edge === "e159") {
        // Partway through the turn into Laurier, the car already faces the rider while its rear
        // still cuts across the riding line. Let it finish that same turn to clear the junction.
        const turn = new NpcPath(MTL, () => 0.5);
        turn.append("e158", 0);
        turn.append(edge, turn.laneInto("e158", 0, edge));
        const at = turn.edges[0].sEnd + (cleared ? 20 : -0.75);
        const [tx, ty] = turn.pointAt(at);
        Object.assign(crossingCar, { x: tx, y: ty, psi: turn.headingAt(at), v: 0 });
      } else if (atBlockEnd) {
        // The oncoming car straddles the block end. The usual 0.20 m kerb shift is too narrow,
        // and the wider pass needs the whole bicycle to clear the car on the same block.
        const gap = cleared ? 0.6 : 0.2;
        const [cx, cy] = rider.path.offsetPointAt(seg.sEnd, -(CAR.width / 2 + gap));
        Object.assign(crossingCar, { x: cx, y: cy, psi: rider.path.headingAt(seg.sEnd) + Math.PI, v: 0 });
      } else {
        placeAcross(crossingCar, CAR.rearOverhang + (cleared ? 2 : -0.2));
      }
    };
    placeCrossingCar(false);
    placeAcross(follower, -FRONT - 2);
    const front = () => rider.path.s + rider.spec.length - rider.spec.rearOverhang;
    const ride = () => {
      w.contraflow.ride(rider, 1 / 60);
      w.t += 1 / 60;
    };
    // At the signal, hold for a full cycle so the rider gets a green with the crossing blocked.
    const cycle = seg.control.type === "signal" ? MTL.intersections.get(seg.control.id).plan.cycle : 0;
    for (let tick = 0; tick < 60 * (18 + cycle); tick++) {
      ride();
      assert.ok(front() <= seg.line + 0.3, `${edge}: crossed the line with the car still in the way`);
    }
    assert.ok(front() > seg.line - 2 && rider.v < 0.2, `${edge}: came to rest at the line`);
    // The follower still waits two metres short of the rider's line.
    placeCrossingCar(true);
    if (edge === VILLENEUVE) {
      for (let tick = 0; tick < 60 * 10 && front() < seg.line + 0.25; tick++) ride();
      assert.ok(front() > seg.line && front() < seg.line + 1, "the rider just entered the junction");
      placeCrossingCar(false);
      ride();
      assert.equal(rider.stopS, null, "a new obstruction after entry does not reinstate the junction line");
      placeCrossingCar(true);
    }
    for (let tick = 0; tick < 60 * (20 + cycle) && front() < crossing + 3; tick++) ride();
    assert.ok(front() >= crossing + 3, `${edge}: rode through once the crossing was clear`);
  }
});

await test("a cyclist stopped beside an oncoming car at the all-way stop finishes passing it along the kerb", () => {
  // Both passes fit before the block ends. With only 0.20 m between its flank and the nominal
  // riding line, the car requires the wider, checked pass instead of the usual 0.20 m shift.
  for (const [gap, shift] of [
    [0.3, 0.2],
    [0.2, 0.25],
  ]) {
    const { world: w } = world();
    const rider = w.contraflow.place({ edge: "e303", at: 40, v: 3, v0: 4.5 });
    const { path } = rider;
    const line = path.segs[0].line;
    const axle = line + 2;
    const [x, y] = path.offsetPointAt(axle, -(CAR.width / 2 + gap));
    Object.assign(w.ego, { x, y, psi: path.headingAt(axle) + Math.PI, v: 0 });
    let stopped = false;
    let passed = false;
    let maxShift = 0;
    for (let tick = 0; tick < 60 * 30 && !passed; tick++) {
      w.contraflow.ride(rider, 1 / 60);
      w.t += 1 / 60;
      maxShift = Math.max(maxShift, rider.hug || 0);
      const front = path.s + rider.spec.length - rider.spec.rearOverhang;
      if (rider.held && Math.abs(front - line) < 1) stopped = true;
      assert.equal(obbOverlap(rider.obb(), w.ego.obb(), 0), false, "rode clear of the car");
      passed = rider.corners().every(([cx, cy]) => w.ego.toLocal(cx, cy).ahead < -CAR.rearOverhang);
    }
    assert.ok(stopped, "stopped at the line beside the car");
    assert.ok(Math.abs(maxShift - shift) < 1e-6, `used the ${shift} m kerb shift`);
    assert.ok(passed, "the rear of the bicycle cleared the stationary car");
  }
});

await test("a cyclist coming out at a signal waits for its green", () => {
  const e = MTL.edges.get("e159"),
    c = contraControl(MTL, e),
    inter = MTL.intersections.get(c.id);
  // (a moment its light turns red)
  const light = (t) => movementSignal(approachPhase(inter, c.ref, t), "straight");
  let t0 = 0;
  while (t0 < 300 && !(light(t0) === "red" && light(t0 - 0.5) !== "red")) t0 += 0.5;
  assert.ok(t0 < 300, "found the start of a red phase");
  const ctx = world();
  ctx.world.t = t0;
  assert.equal(light(ctx.world.t), "red");
  const n = ctx.world.contraflow.place({ edge: "e159", at: e.length - 25, v: 4, v0: 4.5 });
  egoNear(ctx.world, n.x, n.y);
  let stopped = false,
    released = false,
    crossed = false;
  for (let k = 0; k < 60 * 90; k++) {
    const phase = light(ctx.world.t);
    step(ctx);
    const gap = toLine(n);
    if (phase === "red" && gap >= 0 && gap < 3 && n.v < 0.2) stopped = true;
    if (stopped && !released && n.v >= 0.2) {
      assert.equal(phase, "green", "pulled away on green");
      released = true;
    }
    if (!crossed && gap < 0) {
      assert.ok(stopped && released, "stopped on red and then pulled away");
      assert.equal(phase, "green", "first crossed the line on green");
      crossed = true;
    }
    if (gap < -0.5) return;
  }
  assert.fail("the rider never crossed the line");
});

await test("overnight, a cyclist coming out at a signal flashing red stops at the line, as at a stop sign, before going on", () => {
  // (Avenue Laurier Est's signal: the side street's light flashes red from 23:00 to 05:00, sim/night-flash.js)
  const ctx = world({ map: MTL, overnight: true });
  const w = ctx.world;
  const e = MTL.edges.get("e159"),
    c = contraControl(MTL, e),
    inter = MTL.intersections.get(c.id);
  assert.equal(movementSignal(approachPhase(inter, c.ref, w.t), "straight"), "flashing_red");
  assert.equal(signalRule(inter, c.ref, w.t, "straight").stopSign, true);
  const n = w.contraflow.place({ edge: "e159", at: e.length - 25, v: 4, v0: 4.5 });
  checkStopAndGo(ctx, n);
});

await test("the driven car, turning into the street, waits short of the junction for one coming out, and no candidate goes on", () => {
  const ctx = world();
  // (in sight round the corner building)
  egoAt(ctx.world, DROLET, 176, 3, [VILLENEUVE]);
  ctx.world.contraflow.place({ edge: VILLENEUVE, at: 42, v: 4.5, v0: 4.5 });
  const snap = snapOf(ctx.world),
    cf = snap.contraflow_cyclist;
  assert.ok(cf?.wait && cf.relation === "turning_in", JSON.stringify(cf && { relation: cf.relation, wait: cf.wait }));
  const junction = ctx.world.route.edgeStarts[1];
  assert.ok(cf.stop_s_route < junction - 1.5, `waits ${(junction - cf.stop_s_route).toFixed(1)} m short of the street`);
  const cands = sampleCandidates(snap, ctx.world);
  simulateAll(cands, snap, ctx.world);
  assert.ok(cands.some((c) => c.id === "yield_to_contraflow_cyclist" && c.eligible));
  assert.ok(
    cands
      .filter((c) => c.eligible && c.law.kind === "lane")
      .every((c) => c.sim.progress_m + snap.routeProj.s + FRONT <= cf.stop_s_route + 0.6),
  );
  assert.ok(cands.some((c) => c.reject === "fails_to_yield_to_contraflow_cyclist"));
  assert.ok(contraflowNotice(ctx.world, snap).wait);
});

await test("meeting one along a narrow contraflow street: the car moves over, stops and resumes once clear", async () => {
  const ctx = world();
  egoAt(ctx.world, VILLENEUVE, 8, 5, [BEYOND], 70);
  const n = ctx.world.contraflow.place({ edge: BEYOND, at: 82, v: 4.5, v0: 4.5 });
  const snap = snapOf(ctx.world),
    cf = snap.contraflow_cyclist;
  assert.ok(
    cf && cf.relation === "oncoming" && cf.wait && cf.shift_m > 0.3,
    JSON.stringify(cf && { relation: cf.relation, wait: cf.wait, shift: cf.shift_m }),
  );
  assert.ok(cf.min_pass_m === 1 && cf.room_m < 1);
  const cands = sampleCandidates(snap, ctx.world),
    lanes = cands.filter((c) => c.law.kind === "lane");
  simulateAll(cands, snap, ctx.world);
  assert.ok(lanes.some((c) => c.id === "yield_to_contraflow_cyclist" && c.eligible));
  assert.ok(lanes.every((c) => c.law.detour?.shift > 0.3));
  assert.ok(
    cands.every(
      (c) =>
        !c.eligible ||
        c.law.kind === "hard_brake" ||
        c.sim.progress_m + snap.routeProj.s + FRONT <= cf.stop_s_route + 0.6,
    ),
  );
  // closed loop: it stops, moved over, lets the cyclist by, and goes on; no conflict
  const ap = new Autopilot(ctx.world, { onDecision() {}, onEvent() {} });
  ap.setBrain("rules");
  ap.setEnabled(true);
  const c2 = { ...ctx, autopilot: ap };
  const { ego, route } = ctx.world;
  let stood = 0,
    clearAt = null;
  for (let k = 0; k < 60 * 30 && ap.enabled; k++) {
    step(c2);
    if (ap.firing) await ap.firing;
    if (clearAt === null) {
      const p = route.project(ego.x, ego.y, route.hint);
      if (ego.v < 0.3 && p.lateral > 0.3) stood += 1 / 60;
      if (ego.toLocal(n.x, n.y).ahead < -6) clearAt = p.s;
    }
  }
  const v = ctx.world.violations;
  assert.ok(stood > 1, `stopped to the right for ${stood.toFixed(1)} s`);
  assert.notEqual(clearAt, null, "the cyclist rode past");
  assert.ok(route.project(ego.x, ego.y, route.hint).s > clearAt + 10, "drove on after the cyclist cleared");
  assert.equal(v.collisions + v.failed_to_yield + (v.contraflow_conflicts || 0), 0, JSON.stringify(v));
  assert.equal(ctx.world.contraflowSeen, true);
});

await test("riderConflict: a car crossing its way clears it, or waits; one far enough to the right meets nothing", () => {
  const ctx = world();
  const n = ctx.world.contraflow.place({ edge: VILLENEUVE, at: 20, v: 4.5, v0: 4.5 });
  // (a straight line across the cyclist's way, 6 m ahead of it)
  const p = n.path.pointAt(n.path.s + 8),
    h = n.path.headingAt(n.path.s + 8) + Math.PI / 2;
  const line = {
    pts: [
      [p[0] - Math.cos(h) * 40, p[1] - Math.sin(h) * 40],
      [p[0] + Math.cos(h) * 40, p[1] + Math.sin(h) * 40],
    ],
  };
  line.cum = [0, 80];
  const near = riderConflict(n, line, { front: 30, spec: CAR, v: 6 });
  assert.ok(near && !near.meet && Math.abs(near.at - 40) < 2, JSON.stringify(near));
  // (well past its way already, it is clear)
  assert.equal(riderConflict(n, line, { front: 50, spec: CAR, v: 6 }), null);
});

await test("traffic turning into the street waits for one coming out, and they never touch", () => {
  const ctx = world();
  const lane = MTL.lane(DROLET, 0),
    s = lane.length - 40;
  const p = pointAt(lane.pts, lane.cum, s),
    car = new Vehicle(p[0], p[1], headingAt(lane.pts, lane.cum, s), 6, CAR);
  Object.assign(car, {
    id: "car",
    v0: 8,
    driver: { aMax: 1.5, b: 2, s0: 2, T: 1.2, react: 0.5, lcRate: 0 },
    stopMem: new StopMemory(),
    path: new NpcPath(MTL, ctx.fleet.random),
    frozen: 0,
    waiting: 0,
  });
  car.path.start(DROLET, 0, s, [
    [VILLENEUVE, 0],
    [BEYOND, 0],
  ]);
  ctx.fleet.vehicles.push(car);
  egoAt(ctx.world, "e14", 5);
  const n = ctx.world.contraflow.place({ edge: VILLENEUVE, at: 18, v: 4.5, v0: 4.5 });
  let out = false,
    turnedIn = false;
  for (let k = 0; k < 60 * 30; k++) {
    step(ctx);
    const seg = n.path.segs.find((g) => g.sEnd > n.path.s);
    if (seg && seg.id !== VILLENEUVE) out = true;
    const edge = car.path.currentEdge();
    if (edge.id === VILLENEUVE) {
      assert.ok(out, "the cyclist left Villeneuve before the car entered");
      if (car.path.s - edge.sStart >= 10) turnedIn = true;
    }
    assert.equal(obbOverlap(car.obb(), n.obb(), 0), false, "the car and cyclist stayed clear");
  }
  assert.ok(turnedIn, "the car drove at least 10 m along Villeneuve");
});

await test("what models are told: the state, the situation, the prompt and the motion question", () => {
  const ctx = world();
  // (in sight round the corner building)
  egoAt(ctx.world, DROLET, 176, 3, [VILLENEUVE]);
  ctx.world.contraflow.place({ edge: VILLENEUVE, at: 42, v: 4.5, v0: 4.5 });
  const snap = snapOf(ctx.world),
    cands = sampleCandidates(snap, ctx.world);
  simulateAll(cands, snap, ctx.world);
  const eligible = cands.filter((c) => c.eligible),
    state = toJevState(snap, eligible, {});
  assert.ok(
    state.contraflow_cyclist && state.contraflow_cyclist.yield === true && state.contraflow_cyclist.wait_in_m > 0,
  );
  assert.match(situationClauses(snap).join(" "), /against the one-way.*give way to it before entering/);
  assertWaitTravel(
    { ...snap, contraflow_cyclist: { ...snap.contraflow_cyclist, bumper_to_stop_m: 12 } },
    eligible,
    "yield_to_contraflow_cyclist",
  );
  const guidance = SYSTEM_PROMPT.split("\n").find((line) => line.includes("yield_to_contraflow_cyclist"));
  assert.match(guidance, /min_passing_distance_m/);
  assert.doesNotMatch(guidance, /driver's left|keep (?:to the )?right/i);
  const q = buildQuestions(snap, eligible, {});
  assert.match(q.questions?.motion?.criteria?.stop ?? JSON.stringify(q), /contraflow_cyclist\.wait_in_m/);
});

await test("the metrics and coaching report the contraflow conflict on a drive", () => {
  const ctx = world();
  egoAt(ctx.world, VILLENEUVE, 8, 6, [BEYOND], 70);
  const n = ctx.world.contraflow.place({ edge: BEYOND, at: 70, v: 4.5, v0: 4.5 });
  const score = new DriveScore(ctx.world, { title: "Rue Villeneuve Est", map: "montreal", route: ctx.world.route }),
    metrics = new DriveMetrics(ctx.world.route.length);
  // (the car drives straight on at 6 m/s, as if it had not seen it)
  for (let k = 0; k < 60 * 8; k++) {
    const route = ctx.world.route,
      q = route.project(ctx.world.ego.x, ctx.world.ego.y);
    ctx.world.ego.step(1 / 60, {
      steer: Math.max(-0.5, Math.min(0.5, -q.lateral * 0.3 - wrap(ctx.world.ego.psi - q.heading))),
      accel: 6 - ctx.world.ego.v,
    });
    const road = step(ctx);
    score.record(ctx.world, road, 1 / 60);
    metrics.record(ctx.world, null, road, 1 / 60);
  }
  const v = ctx.world.violations;
  assert.ok((v.contraflow_conflicts || 0) >= 1, JSON.stringify(v));
  assert.equal(ctx.world.contraflowSeen, true);
  const m = metrics.summary(ctx.world, { totals: { decisions: 0, calls: 0, tokens: 0, cost: 0 } }, false);
  assert.ok(
    m.contraflow_conflicts >= 1 && failures(m).includes("cut off or squeezed a contraflow cyclist"),
    JSON.stringify(failures(m)),
  );
  const report = score.snapshot();
  assert.ok(
    report.contraflow_conflicts >= 1 && report.tips.some((t) => /look both ways/.test(t)),
    JSON.stringify(report.contraflow_conflicts),
  );
  assert.ok(n.id.startsWith("contra_bike_"));
});

await test("checkpoints keep the riders and their own stream", () => {
  const ctx = world();
  ctx.world.contraflow.target = 2;
  egoAt(ctx.world, DROLET, 120);
  for (let k = 0; k < 60 * 5; k++) step(ctx);
  const { riders } = ctx.world.contraflow;
  assert.ok(riders.length > 0, "riders spawned before the checkpoint");
  const copy = cloneState({ world: ctx.world });
  const copied = copy.world.contraflow.riders;
  assert.equal(copied.length, riders.length);
  for (const [i, rider] of riders.entries()) {
    assert.equal(copied[i].id, rider.id);
    assert.ok(copied[i] !== rider, `copied ${rider.id} independently`);
  }
  assert.equal(copy.world.contraflow.random(), ctx.world.contraflow.random());
});

await test("restoring a recorder reconnects the riders' manager to the live world", () => {
  const ctx = setupChallenge(
    MTL,
    CHALLENGES.find((c) => c.id === "contraflow"),
    { brain: "rules" },
  );
  const recorder = new DriveRecorder(),
    clock = {};
  recorder.record({ ...ctx, clock, drive: null }, true);
  ctx.world.contraflow.world = null;
  recorder.restore(0, { ...ctx, clock, setDrive() {} });
  assert.equal(ctx.world.contraflow.world === ctx.world, true);
});

await test("overnight, a cyclist coming up to a signal flashing amber keeps to the caution speed", () => {
  // (Edmonton: the contraflow block e410 ends at a signal whose side it is on flashes amber, sim/night-flash.js)
  const ctx = world({ map: YEG, overnight: true });
  const w = ctx.world;
  const e = YEG.edges.get("e410"),
    c = contraControl(YEG, e);
  assert.equal(movementSignal(approachPhase(YEG.intersections.get(c.id), c.ref, w.t), "straight"), "flashing_amber");
  assert.equal(signalRule(YEG.intersections.get(c.id), c.ref, w.t, "straight").cautionMps, NIGHT_CAUTION_MPS);
  const n = w.contraflow.place({ edge: "e410", at: e.length - 80, v: 6.5, v0: 6.5 });
  egoNear(w, n.x, n.y);
  const line = n.path.segs[0].line;
  let fastest = 0,
    crossed = false;
  for (let k = 0; k < 60 * 30 && !crossed; k++) {
    step(ctx);
    const front = n.path.s + n.spec.length - n.spec.rearOverhang;
    if (front > line) crossed = true;
    else if (line - front < 20) fastest = Math.max(fastest, n.v);
  }
  assert.ok(crossed, "went through");
  assert.ok(fastest <= NIGHT_CAUTION_MPS + 0.05, `${(fastest * 3.6).toFixed(1)} km/h in the last 20 m`);
});

await test("the challenge: Rules and the cautious agent wait short of the junction while the cyclist comes out, then turn in", async () => {
  const challenge = CHALLENGES.find((c) => c.id === "contraflow");
  assert.ok(
    challenge &&
      challenge.map === "montreal" &&
      challenge.contraflow &&
      challenge.seed === 40042 &&
      challenge.title === "Both ways",
  );
  const scenario = challengeScenario(MTL, challenge);
  assert.equal(MTL.edges.get(scenario.start.edge).name, "Rue Drolet");
  const into = MTL.edges.get(scenario.route.edges[1]);
  assertFields(into, { id: VILLENEUVE, name: "Rue Villeneuve Est", from: scenario.contraflow.junction });
  assert.equal(scenario.contraflow.edge, BEYOND);
  near(scenario.contraflow.at, 81.35, 0.01);
  for (const brain of ["rules", "cautious", "blind"]) {
    const { ctx, run } = challengeDrive(MTL, challenge, brain === "blind" ? "rules" : brain);
    const { world: w, autopilot } = ctx;
    // (a car that never sees the cyclist)
    if (brain === "blind") {
      const sees = w.sees.bind(w);
      w.sees = (a, o, r) => (o.contra ? false : sees(a, o, r));
    }
    const n = w.contraflow.riders[0],
      metrics = new DriveMetrics(w.route.length),
      junction = w.route.laneEdgeStarts()[1],
      front = w.ego.spec.length - w.ego.spec.rearOverhang;
    assert.equal(n.path.segs[0].id, BEYOND);
    assert.equal(n.path.segs[1].id, into.id);
    assert.ok(n.path.segs[0].contra && n.path.segs[1].contra);
    near(n.path.segs[1].sEnd - n.path.s, 65, 0.1, "rider's initial distance to Drolet");
    let maxFront = -Infinity,
      stood = 0;
    const arrived = await run({ limit: 90, metrics }, () => {
      const seg = n.path.segs.find((g) => g.sEnd > n.path.s);
      if (w.route && (seg?.id === into.id || seg?.id === BEYOND)) {
        maxFront = Math.max(maxFront, w.route.project(w.ego.x, w.ego.y, w.route.hint).s + front);
        if (w.ego.v < 0.3) stood += 1 / 60;
      }
    });
    const v = w.violations,
      m = metrics.summary(w, autopilot, arrived);
    if (brain === "blind") {
      assert.ok(
        v.contraflow_conflicts > 0 && v.failed_to_yield > 0 && !m.pass,
        `a blind car cuts off the rider: ${JSON.stringify(v)}`,
      );
      continue;
    }
    assert.ok(arrived, `${brain} arrives`);
    assert.equal(v.collisions + v.failed_to_yield + (v.contraflow_conflicts || 0), 0, `${brain}: ${JSON.stringify(v)}`);
    assert.ok(m.pass && m.contraflow_conflicts === 0, `${brain}: ${failures(m)}`);
    assert.ok(
      maxFront < junction,
      `${brain}: front ${(junction - maxFront).toFixed(1)} m short of the street while the cyclist was in it`,
    );
    assert.ok(stood > 1.5, `${brain} waited ${stood.toFixed(1)} s`);
  }
});

process.exit(0);
