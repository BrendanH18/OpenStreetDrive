import assert, { assertFields } from "./safe_assert.mjs";
import { parkingPack, westRoutes } from "./junction_fixtures.mjs";
import { approachingCar, westApproach } from "./junction_drives.mjs";
const { MapData, pointAt } = await import("../static/js/map/mapdata.js");
const { Vehicle, CAR, BIKE } = await import("../static/js/sim/vehicle.js");
const { StopMemory } = await import("../static/js/sim/signals.js");
const { decide, drive, withFleet } = await import("./drive_checks.mjs");
const { toJevState, buildQuestions, situationClauses } = await import("../static/js/brain/state.js");
const { buildLlmPrompt } = await import("../static/js/brain/llm-prompt.js");
const { RulesBrain } = await import("../static/js/brain/rules.js");
const { LEADER_MARGIN_M, NpcPath, stripOffset } = await import("../static/js/sim/npc.js");
const { boxGap, obbOverlap } = await import("../static/js/sim/collision.js");
const { rng } = await import("../static/js/common.js");

// Two-way streets crossing at the origin, one lane each way 3.2 m wide with a 2.1 m parking lane
// beside it. West to east is the larger road, so the car (from the west, travel +x, its lane at
// y = -1.6) has the right of way and turns right, south, without a sign. Arms: w, e, n, s.
const ARM = 150,
  HALF = 1.6;
function junction({ parking = 2.1 } = {}) {
  const map = new MapData(parkingPack(ARM, { parking }));
  return { map, routeData: westRoutes(map, ARM) };
}
const FRONT = CAR.length - CAR.rearOverhang;
const BIKE_FRONT = BIKE.length - BIKE.rearOverhang;

function setup(j, { front = -30, v = 6, exit = "s_out" } = {}) {
  return westApproach(j.map, j.routeData(exit), front - FRONT, v, HALF);
}
// A cyclist on the car's street with its front wheel at x = `front`, riding `side` metres right of
// its lane's centre (the parking lane, unless given), straight on to the east.
function cyclist(world, id, front, { v = 5, side = null, fleet = null } = {}) {
  const e = world.map.edges.get("w_in"),
    lane = world.map.lane("w_in", 0),
    s = ARM + front - BIKE_FRONT;
  const d = side ?? stripOffset(e, 0),
    p = pointAt(lane.pts, lane.cum, s);
  const b = new Vehicle(p[0], p[1] - d, 0, v, BIKE);
  Object.assign(b, {
    id,
    kind: "bike",
    v0: v || 5,
    side: d,
    strip: side === null,
    driver: { aMax: 0.9, b: 2, s0: 2, T: 1.5, react: 0.5, lcRate: 0 },
    stopMem: new StopMemory(),
    frozen: 0,
    waiting: 0,
  });
  b.path = new NpcPath(world.map, fleet?.random || rng(1), { bike: true });
  b.path.start("w_in", 0, s, [["e_out", 0]]);
  (fleet ? fleet.vehicles : world.npcs).push(b);
  return b;
}

function frozenCar(fleet, car, id, s, exit) {
  Object.assign(car, {
    id,
    v0: 0,
    driver: { aMax: 1.5, b: 2, s0: 2, T: 1.2, react: 0.5, lcRate: 0 },
    stopMem: new StopMemory(),
    frozen: 1e6,
    waiting: 0,
  });
  car.path = new NpcPath(fleet.map, fleet.random);
  car.path.start("w_in", 0, s, exit ? [[exit, 0]] : []);
  fleet.vehicles.push(car);
  return car;
}

function bikeTraffic() {
  const world = setup(J, { front: -140, v: 0, exit: "e_out" });
  world.route = null;
  return { world, fleet: withFleet(world) };
}

const rules = new RulesBrain();
const J = junction();

{
  // where a cyclist rides in the parking lane: 2.6 m right of the lane's centre, clear of the curb;
  // nowhere on a street without one, or in a lane away from the curb
  const e = J.map.edges.get("w_in");
  assert.ok(Math.abs(stripOffset(e, 0) - 2.6) < 1e-9, `${stripOffset(e, 0)}`);
  assert.equal(stripOffset(junction({ parking: 0 }).map.edges.get("w_in"), 0), null);
  assert.equal(stripOffset(junction({ parking: 1.499 }).map.edges.get("w_in"), 0), null, "too narrow");
  const boundary = stripOffset(junction({ parking: 1.5 }).map.edges.get("w_in"), 0);
  assert.ok(Math.abs(boundary - 2.475) < 1e-9, `curb clearance at 1.5 m: ${boundary}`);
  assert.equal(
    stripOffset({ ...e, lanes: 2, lane_offsets: [1.6, 4.8], asphalt: [-3.2, 8.5] }, 0),
    null,
    "not the curb lane",
  );
}

{
  // turning right: a cyclist coming up in the parking lane on the right holds the car short of its
  // line; one following the car in its lane, or one too far back, does not
  const world = setup(J, { front: -30, v: 8 });
  cyclist(world, "rider", -34, { v: 5.5 });
  const { snap, eligible, rejected } = decide(world);
  const h = snap.right_hook;
  assert.equal(h?.id, "rider");
  assert.ok(h.eta_s < h.need_s, `${h.eta_s} < ${h.need_s}`);
  assert.ok(h.bumper_to_yield_m > 15 && h.bumper_to_yield_m < 30, `waits ${h.bumper_to_yield_m} m ahead`);
  assert.ok(rejected.fails_to_yield_to_cyclist > 0, JSON.stringify(rejected));
  assert.ok(
    eligible.some((c) => c.id === "stop_for_cyclist"),
    eligible.map((c) => c.id).join(),
  );
  assert.ok(eligible.every((c) => c.sim.progress_m < h.bumper_to_yield_m + 0.6));
  const follower = setup(J, { front: -30, v: 8 });
  cyclist(follower, "behind", -38, { v: 5.5, side: 0.85 });
  assert.equal(decide(follower).snap.right_hook, null, "a cyclist following in the lane is not passing on the right");
  const far = setup(J, { front: -30, v: 8 });
  cyclist(far, "far", -70, { v: 5.5 });
  assert.equal(decide(far).snap.right_hook, null, "too far back to reach the corner first");
  const straight = setup(J, { front: -30, v: 8, exit: "e_out" });
  cyclist(straight, "rider", -34, { v: 5.5 });
  assert.equal(decide(straight).snap.right_hook, null, "going straight on, the car does not cross its line");
  const left = setup(J, { front: -30, v: 8, exit: "n_out" });
  cyclist(left, "rider", -34, { v: 5.5 });
  assert.equal(decide(left).snap.right_hook, null, "nor turning left");
  // standing still at the corner (at a light, say), it is not waited for until it moves off
  const still = setup(J, { front: -12, v: 3 });
  cyclist(still, "still", -9, { v: 0 });
  assert.equal(decide(still).snap.right_hook, null);
}

{
  // too late to stop short of its line: the car carries on
  const world = setup(J, { front: -7.5, v: 7 });
  cyclist(world, "rider", -9, { v: 5.5 });
  assert.equal(decide(world).snap.right_hook, null);
  // at the point where it waits, the Rules driver holds still
  const at = setup(J, { front: -30, v: 0 });
  const rider = cyclist(at, "rider", -36, { v: 5.5 });
  const h = decide(at).snap.right_hook;
  Object.assign(at.ego, { x: at.ego.x + h.bumper_to_yield_m - 0.5 });
  at.resetContactHistory();
  at._road = at.roadInfo();
  rider.x += h.bumper_to_yield_m - 3;
  const d = decide(at);
  assert.ok(d.snap.right_hook && d.snap.right_hook.bumper_to_yield_m < 2);
  assert.equal(d.snap.target.v, 0);
  assert.ok(d.snap.target.reasons.includes("cyclist on the right"), d.snap.target.reasons.join());
  assert.equal(rules.decideSync(d.snap, d.eligible).motion, "stop");
}

{
  // what decision models and LLMs see
  const world = setup(J, { front: -30, v: 8 });
  cyclist(world, "rider", -34, { v: 5.5 });
  const { snap, candidates, eligible } = decide(world);
  const state = toJevState(snap, candidates, {}, "test");
  assertFields(state.cyclist_on_right, { id: "rider", yield: true });
  assert.ok(state.cyclist_on_right.wait_in_m > 15);
  assert.ok(
    state.candidates.some((c) => c.id === "stop_for_cyclist" && c.outcome.includes("short of the cyclist's path")),
  );
  const clause = situationClauses(snap).find((c) => c.includes("cyclist `rider`"));
  assert.ok(clause?.includes("right of way") && clause.includes("`stop_for_cyclist`"), clause);
  const { questions } = buildQuestions(snap, eligible);
  assert.ok(questions.motion.criteria.stop.includes("`cyclist_on_right.wait_in_m` under 2"));
  const { messages } = buildLlmPrompt(snap, { state, questions });
  assert.ok(messages[0].content.includes("`stop_for_cyclist`"));
  assert.ok(JSON.parse(messages[1].content).observed.cyclist_on_right);
}

{
  // the audit: turning across the line of a cyclist that rode on the car's right, due within 2 s,
  // fails to yield, seen or not; turning behind it, or across one following the car, does not
  const run = ({ riderFront, side = null, v = 5.5 } = {}) => {
    const world = setup(J, { front: -25, v: 5 });
    world.visibility.sees = () => false;
    const rider = cyclist(world, "rider", riderFront, { v, side });
    const out = [];
    let s = world.route.project(world.ego.x, world.ego.y).s;
    for (let k = 0; k < 150; k++) {
      s += 5 / 30;
      const [x, y] = world.route.pointAt(s);
      Object.assign(world.ego, { x, y, psi: world.route.headingAt(s + 1.2), v: 5 });
      rider.path.s += v / 30;
      const [bx, by] = rider.path.offsetPointAt(rider.path.s, rider.side);
      Object.assign(rider, { x: bx, y: by, psi: rider.path.headingAt(rider.path.s) });
      world.tick++;
      world.t += 1 / 30;
      world.audit(1 / 30, world.roadInfo());
      out.push(...world.events.filter((e) => e.type === "failed_to_yield").map((e) => [e.to, e.with]));
    }
    return out;
  };
  assert.deepEqual(run({ riderFront: -32 }), [["cyclist", "rider"]], "a right hook");
  assert.deepEqual(run({ riderFront: -8 }), [], "the cyclist was past the corner first");
  assert.deepEqual(run({ riderFront: -70 }), [], "far enough back");
  assert.deepEqual(run({ riderFront: -34, side: 0.85 }), [], "following the car in its lane");
  // resetting the car (to its lane, say) forgets which cyclists it has been counted for
  const reset = setup(J);
  reset.hookCounted.set("rider", reset.t);
  reset.besideRight.set("rider", reset.t);
  reset.resetContactHistory();
  assert.ok(reset.hookCounted.size === 0 && reset.besideRight.size === 0, "cleared on reset");
}

const counts = (world) => [
  world.violations.collisions,
  world.violations.failed_to_yield,
  world.violations.deadlock_overrides,
];

{
  // the car catches up a cyclist in the parking lane before its right turn, lets it go by, then turns
  const world = setup(J, { front: -60, v: 9 });
  const fleet = withFleet(world);
  const rider = cyclist(world, "rider", -48, { v: 5.5, fleet });
  let waited = false,
    riderAcross = null,
    egoTurned = null;
  drive(world, fleet, {
    seconds: 30,
    watch: (w, a) => {
      if (a.executing?.candidate?.id === "stop_for_cyclist" || a.snap?.right_hook) waited = true;
      if (riderAcross === null && rider.x > 4) riderAcross = w.t;
      if (egoTurned === null && w.ego.y < -9) egoTurned = w.t;
    },
  });
  assert.ok(world.route === null, "arrives");
  assert.ok(waited, "it waited for the cyclist");
  assert.ok(
    riderAcross !== null && egoTurned !== null && riderAcross < egoTurned,
    `cyclist across at ${riderAcross}, car turned at ${egoTurned}`,
  );
  assert.deepEqual(counts(world), [0, 0, 0], counts(world).join());
  assert.ok(rider.v > 4, "the cyclist kept going");
}

{
  // traffic does the same: a traffic car turning right waits for a cyclist on its right, whether it
  // starts level with it or comes up behind it at the limit
  const checkTurn = (start) => {
    const { carFront, carV, riderFront } = start;
    const world = setup(J, { front: -120, v: 0, exit: "e_out" });
    world.route = null;
    const fleet = withFleet(world);
    const car = approachingCar(world, "turner", "w", ARM + carFront - FRONT, { v: carV, exit: "s_out", fleet });
    car.v0 = carV;
    const rider = cyclist(world, "rider", riderFront, { v: 5.5, fleet });
    let riderAcross = null,
      carTurned = null,
      closest = Infinity,
      slowest = Infinity;
    for (let i = 0; i < 25 * 30; i++) {
      fleet.step(1 / 30);
      world.t += 1 / 30;
      world.tick++;
      if (riderAcross === null && rider.x > 4) riderAcross = world.t;
      if (carTurned === null && car.y < -9) carTurned = world.t;
      closest = Math.min(closest, Math.hypot(car.x - rider.x, car.y - rider.y));
      if (riderAcross === null) slowest = Math.min(slowest, rider.v);
    }
    const detail = JSON.stringify(start);
    assert.ok(riderAcross !== null && carTurned !== null && riderAcross < carTurned, `cyclist first (${detail})`);
    assert.ok(closest > 1.5 && slowest > 5, `closest ${closest}, cyclist slowed to ${slowest} (${detail})`);
    return { fleet, car, world };
  };
  checkTurn({ carFront: -40, carV: 11.1, riderFront: -30 });
  const { fleet, car, world } = checkTurn({ carFront: -40, carV: 8, riderFront: -44 });
  // a cyclist going the same way on another street, 100 m to the right, is not on the car's right
  const lane = world.map.lane("w_in", 0),
    s = ARM - 30 - FRONT,
    p = pointAt(lane.pts, lane.cum, s);
  Object.assign(car, { x: p[0], y: p[1], psi: 0, v: 8 });
  const far = cyclist(world, "parallel", -32, { v: 5.5 });
  far.y -= 100;
  fleet.vehicles = [car, far];
  assert.equal(fleet.cyclistOnRight(car, "c", 30, 5.3), false);
  far.y += 100;
  assert.equal(fleet.cyclistOnRight(car, "c", 30, 5.3), true, "on its own street it is");
}

{
  // cyclists in traffic: one in the lane takes the empty parking lane to the end of the block and
  // keeps it past the junction; before a parked car it moves back into the lane, waiting in the
  // parking lane while a car is beside it
  const { world, fleet } = bikeTraffic();
  const rider = cyclist(world, "rider", -60, { v: 5, side: 0.85, fleet });
  let maxSide = 0;
  for (let i = 0; i < 6 * 30; i++) {
    fleet.step(1 / 30);
    world.t += 1 / 30;
    world.tick++;
    maxSide = Math.max(maxSide, rider.side);
  }
  assert.ok(rider.strip && maxSide > 2.5, `in the parking lane (${maxSide})`);
  // a car parked on the next block, 20 m past the junction, with a car alongside in the lane
  const e = world.map.edges.get("e_out"),
    plane = world.map.lane("e_out", 0);
  const at = (s, d) => {
    const q = pointAt(plane.pts, plane.cum, s);
    return [q[0], q[1] - d];
  };
  const [px, py] = at(20 + 0.9, stripOffset(e, 0));
  const parked = new Vehicle(px, py, 0, 0);
  Object.assign(parked, { id: "parked_test", edge: "e_out", curb: "right" });
  world.parked.add(parked);
  // (standing in the lane at the junction, where the cyclist moves back across)
  const bl = world.map.lane("w_in", 0),
    [ax, ay] = pointAt(bl.pts, bl.cum, ARM - 7);
  const beside = frozenCar(fleet, new Vehicle(ax, ay), "beside", ARM - 7, "e_out");
  let held = false,
    passing = 0,
    touched = false;
  for (let i = 0; i < 30 * 30; i++) {
    fleet.step(1 / 30);
    world.t += 1 / 30;
    world.tick++;
    if (rider.stripHold != null) held = true;
    // (where it passes the parked car)
    if (rider.front[0] > px - 1 && rider.x < px + 3.6) passing = Math.max(passing, rider.side);
    if (obbOverlap(rider.obb(), parked.obb()) || obbOverlap(rider.obb(), beside.obb())) touched = true;
  }
  assert.ok(held, "it waited in the parking lane while the car was beside it");
  assert.ok(passing > 0 && passing < 1.2, `back in the lane past the parked car (${passing})`);
  assert.ok(rider.x > px + 6 && !touched, `and past it (${rider.x})`);
  assert.ok(rider.strip, "then back in the empty parking lane beyond it");
}

{
  // waiting in the parking lane behind a parked car while a car stands beside it, then moving out
  // round the parked car from rest once that car has gone, without touching it
  const { world, fleet } = bikeTraffic();
  const e = world.map.edges.get("w_in"),
    plane = world.map.lane("w_in", 0);
  const q = pointAt(plane.pts, plane.cum, ARM - 20),
    parked = new Vehicle(q[0], q[1] - stripOffset(e, 0), 0, 0);
  Object.assign(parked, { id: "parked_test", edge: "w_in", curb: "right" });
  world.parked.add(parked);
  const rider = cyclist(world, "rider", -32, { v: 2, fleet });
  rider.v0 = 5;
  const b = pointAt(plane.pts, plane.cum, ARM - 33);
  const beside = frozenCar(fleet, new Vehicle(...b), "beside", ARM - 33, "e_out");
  let stoppedFor = 0,
    touched = false;
  for (let i = 0; i < 25 * 30; i++) {
    fleet.step(1 / 30);
    world.t += 1 / 30;
    world.tick++;
    if (rider.v < 0.1 && rider.stripHold != null) stoppedFor += 1 / 30;
    if (stoppedFor > 1 && beside.frozen > 0) {
      beside.frozen = 0;
      beside.v0 = 8;
    }
    if (obbOverlap(rider.obb(), parked.obb())) touched = true;
  }
  assert.ok(stoppedFor > 1, "it stopped in the parking lane");
  assert.ok(!touched, "and did not touch the parked car");
  assert.ok(rider.x > parked.x + 8, `it got round it (${rider.x})`);
  // stopped closer than that, it shuffles across before it rolls on
  for (const back of [3, 0.5, "angled"]) {
    const { world: w, fleet: f } = bikeTraffic();
    const car = new Vehicle(q[0], q[1] - stripOffset(e, 0), 0, 0);
    Object.assign(car, { id: "parked_test", edge: "w_in", curb: "right" });
    w.parked.add(car);
    const angled = back === "angled";
    const front = angled ? -22.85 + BIKE_FRONT : -20 - 0.9 - back;
    const r = cyclist(w, "rider", front, { v: 0, fleet: f });
    if (angled) Object.assign(r, { x: -22.85, y: -4.2, psi: -0.2 });
    assert.ok(!obbOverlap(r.obb(), car.obb()), "clear to start with");
    let hit = false;
    for (let i = 0; i < 30 * 30; i++) {
      f.step(1 / 30);
      w.t += 1 / 30;
      w.tick++;
      if (obbOverlap(r.obb(), car.obb())) hit = true;
    }
    assert.ok(!hit && r.x > car.x + 8, `${angled ? back : `${back} m behind`}: touched ${hit}, at ${r.x}`);
  }
  // and shuffling across never brings it into another cyclist standing beside it
  {
    const { world: w, fleet: f } = bikeTraffic();
    const a1 = cyclist(w, "a", -70, { v: 0, side: 0.85, fleet: f }),
      a2 = cyclist(w, "b", -70, { v: 0, side: 1.55, fleet: f });
    a2.frozen = 1e6;
    assert.ok(!obbOverlap(a1.obb(), a2.obb()), "clear to start with");
    let hit = false;
    for (let i = 0; i < 10 * 30; i++) {
      f.step(1 / 30);
      w.t += 1 / 30;
      w.tick++;
      if (obbOverlap(a1.obb(), a2.obb())) hit = true;
    }
    assert.ok(!hit, "the two cyclists never touch");
  }
}

{
  // A wide vehicle at the kerb leaves less than the usual following margin even after the rider
  // has left the parking lane. Wait for space to the left, then ride past within the travel lane.
  const { world, fleet } = bikeTraffic();
  const { vehicle: truck, car } = world.roadside.place({ edge: "w_in", from: 70, to: 84 });
  const rider = cyclist(world, "rider", truck.x - truck.spec.rearOverhang - 2, { v: 0, side: 0.85, fleet });
  const start = rider.y;
  const beside = frozenCar(fleet, new Vehicle(rider.x, start + 1.4), "beside", ARM + rider.x, "e_out");
  let closest = Infinity;
  for (let i = 0; i < 12 * 60; i++) {
    if (i === 60) beside.x -= 60;
    fleet.step(1 / 60);
    world.t += 1 / 60;
    world.tick++;
    if (i < 60) {
      assert.equal(rider.y, start, "no move into the vehicle alongside");
      assert.equal(rider.v, 0, "the parked vehicle still blocks the rider");
    }
    closest = Math.min(closest, boxGap(rider.obb(), truck.obb()), boxGap(rider.obb(), car.obb()));
    if (rider.x - BIKE.rearOverhang <= truck.front[0]) {
      assert.ok(!rider.strip, "the rear clears before returning");
      assert.ok(
        rider.corners().every(([, y]) => y < 0 && y > -2 * HALF),
        "the rider stays in the travel lane",
      );
    }
  }
  assert.ok(closest >= LEADER_MARGIN_M, `the bicycle clears both parked vehicles by ${closest} m`);
  assert.ok(rider.x > truck.front[0] + 8 && rider.strip, "past the truck and back in the empty parking lane");
}

for (const parked of [false, true]) {
  // A vehicle stopped in the queue is no reason to move over for a parked car farther up the street.
  // A parked car too far into the lane to pass on the rider's half of it also keeps the rider still.
  const { world, fleet } = bikeTraffic();
  world.parked.add(Object.assign(new Vehicle(-85, -HALF - 2.3), { id: "ahead", edge: "w_in", curb: "right" }));
  const car = new Vehicle(-90, -HALF - 1.3);
  Object.assign(car, { id: "blocker", edge: "w_in", curb: "right" });
  const rider = cyclist(world, "rider", car.x - CAR.rearOverhang - 1.5, { v: 0, side: 0.85, fleet });
  const start = rider.y;
  if (parked) world.parked.add(car);
  else frozenCar(fleet, car, car.id, ARM + car.x, "e_out");
  for (let i = 0; i < 2 * 60; i++) {
    fleet.step(1 / 60);
    world.t += 1 / 60;
    world.tick++;
    assert.equal(rider.y, start, "no shift around a queue or into the other half of the lane");
    assert.equal(rider.v, 0, "the rider waits");
  }
}

{
  // a cyclist stops for a car body across its way, even when the car's middle is out of its path
  const { world, fleet } = bikeTraffic();
  const rider = cyclist(world, "rider", -30, { v: 5, side: 0.85, fleet });
  // a car standing across the lane 6 m ahead, nose first across the cyclist's path: its middle is 1 m
  // to the right of it and its rear axle 2.2 m
  const blocker = new Vehicle(
    rider.x + 1.45 + 6 - 1.35 * Math.cos(1.1),
    -1.6 - 0.85 - 1 - 1.35 * Math.sin(1.1),
    1.1,
    0,
  );
  frozenCar(fleet, blocker, "across", 10);
  let touched = false;
  for (let i = 0; i < 6 * 30; i++) {
    fleet.step(1 / 30);
    world.t += 1 / 30;
    world.tick++;
    if (obbOverlap(rider.obb(), blocker.obb())) touched = true;
  }
  assert.ok(rider.v < 0.3, `stopped (${rider.v})`);
  assert.ok(!touched, "short of the car");
}

process.exit(0);
