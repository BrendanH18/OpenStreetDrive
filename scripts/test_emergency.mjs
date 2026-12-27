import { parkingPack, resample } from "./junction_fixtures.mjs";
import assert, { assertFields, near } from "./safe_assert.mjs";
const { MapData, joinLanes, pointAt } = await import("../static/js/map/mapdata.js");
const { Route } = await import("../static/js/map/route.js");
const { World } = await import("../static/js/sim/world.js");
const { Vehicle, CAR, AMBULANCE, BIKE, DELIVERY_VAN } = await import("../static/js/sim/vehicle.js");
const { reserveSlot } = await import("../static/js/sim/parking.js");
const { setWeather } = await import("../static/js/sim/weather.js");
const { StopMemory } = await import("../static/js/sim/signals.js");
const { stepWorld } = await import("../static/js/sim/step.js");
const { buildSnapshot } = await import("../static/js/brain/sensors.js");
const { decide, driveForYields } = await import("./drive_checks.mjs");
const { toJevState, buildQuestions, situationClauses } = await import("../static/js/brain/state.js");
const { buildLlmPrompt } = await import("../static/js/brain/llm-prompt.js");
const { RulesBrain } = await import("../static/js/brain/rules.js");
const { NpcFleet, NpcPath } = await import("../static/js/sim/npc.js");
const { emergencyCall, evOffset, pullOverOffset } = await import("../static/js/sim/emergency.js");
const { obbOverlap } = await import("../static/js/sim/collision.js");

// Two-way streets crossing at the origin, one lane each way 3.2 m wide with a 2.1 m parking lane
// beside it, arms 200 m long: w, e, n, s. West Street (w-e) is the larger road; nothing has a sign.
const ARM = 200,
  HALF = 1.6;
function junction({ lanes: count = 1 } = {}) {
  const offsets = Array.from({ length: count }, (_, i) => HALF + i * 3.2);
  const map = new MapData(parkingPack(ARM, { offsets }));
  const routeData = {
    id: "east",
    polyline: resample(joinLanes(map.lane("w_in", 0).pts, map.lane("e_out", 0).pts)),
    edges: ["w_in", "e_out"],
    turns: [],
    start_s: 0,
    goal_s: 190,
  };
  return { map, routeData };
}
const FRONT = CAR.length - CAR.rearOverhang;
const J = junction();

// The car with its front at x = `front` going east at `v`, on its route along West Street (in its
// inner lane, on `j` with several).
function setup({ front = -120, v = 10, j = J } = {}) {
  setWeather("dry");
  const world = new World(j.map, { parked: 0, pedestrians: 0 });
  Object.assign(world.ego, { x: front - FRONT, y: -HALF, psi: 0, v });
  world.resetContactHistory();
  world.route = new Route(j.routeData, j.map);
  world.destination = world.route.endPoint();
  const fleet = new NpcFleet(world, { count: 0, bikes: 0, seed: 3 });
  world._road = world.roadInfo();
  return { world, fleet };
}
const J2 = junction({ lanes: 2 });
const rules = new RulesBrain();

{
  // where it drives and where others pull over to
  const e = J.map.edges.get("w_in");
  assert.ok(Math.abs(evOffset(e, 0, { width: 2.15 }) + 1.6) < 1e-9, "astride the centre line");
  assert.ok(Math.abs(pullOverOffset(e, 0, 1.9, false) - 0.3) < 1e-9, "to 0.35 m short of the lane's edge");
  assert.ok(Math.abs(pullOverOffset(e, 0, 1.9, true) - 1.5) < 1e-9, "into an empty parking lane");
  const oneway = { ...e, oneway: true, lanes: 2, lane_offsets: [-1.6, 1.6], asphalt: [-5.3, 5.3] };
  assert.ok(
    Math.abs(evOffset(oneway, 1, { width: 2.15 }) - (-3.2 + 1.075 + 0.2 - 1.6)) < 1e-9,
    "one-way: along the left",
  );
  assert.ok(Math.abs(pullOverOffset(oneway, 0, 1.9, true) - 0.3) < 1e-9, "not the curb lane: the lane's edge");
}

{
  // who it calls on: a car ahead of it in either direction, one on a side street heading for its
  // path, not one it has passed, one following it, or one well away
  const { world, fleet } = setup({ front: -60, v: 10 });
  const ev = fleet.emergency.dispatch({ relation: "behind", kind: "ambulance", distance: 60 });
  assert.ok(ev?.siren && ev.kind === "ambulance", "dispatched");
  assert.ok(Math.abs(world.ego.x - ev.x - 60) < 0.5, `${ev.x}`);
  assert.equal(emergencyCall(world.ego, ev)?.relation, "behind");
  const oncoming = new Vehicle(-40, HALF, Math.PI, 8);
  assert.equal(emergencyCall(oncoming, ev)?.relation, "ahead", "coming the other way");
  const follower = new Vehicle(ev.x - 15, -HALF, 0, 8);
  assert.equal(emergencyCall(follower, ev), null, "following it");
  const passed = new Vehicle(ev.x - 8, -HALF + 2.4, 0, 0);
  assert.equal(emergencyCall(passed, ev), null, "behind its tail: passed");
  const far = new Vehicle(-HALF, -150, Math.PI / 2, 8);
  assert.equal(emergencyCall(far, ev), null, "too far");
  const other = setup({ front: -20, v: 10 });
  const ev2 = other.fleet.emergency.dispatch({ relation: "behind", kind: "ambulance", distance: 60 });
  const side = new Vehicle(-HALF, -25, Math.PI / 2, 8);
  assert.equal(
    emergencyCall(side, ev2)?.relation,
    "left",
    "on a side street, heading for its path, it comes from the left",
  );
  ev.siren = false;
  assert.equal(emergencyCall(world.ego, ev), null, "no siren");
}

{
  // the car hears it coming up behind, plans to pull over and stop, and Rules does
  const { world, fleet } = setup({ front: -120, v: 10 });
  const ev = fleet.emergency.dispatch({ relation: "behind", kind: "ambulance", distance: 70 });
  ev.v = 15;
  const { snap, eligible } = decide(world);
  const e = snap.emergency;
  assert.ok(e && e.id === ev.id && e.from === "behind" && e.kind === "ambulance", JSON.stringify(e && { ...e }));
  assert.ok(Math.abs(e.bumper_to_stop_m - 100 / 3) < 0.01, `stops ${e.bumper_to_stop_m} m on`);
  assert.ok(Math.abs(e.offset_m - 1.5) < 1e-9, `${e.offset_m}`);
  assert.ok(!e.clearing && !e.lead);
  assert.ok(
    eligible.some((c) => c.id === "pull_over"),
    eligible.map((c) => c.id).join(),
  );
  assert.equal(rules.decideSync(snap, eligible).candidateId, "pull_over");
  // nearer the stop, carrying on past it is ruled out
  world.ego.x += 18;
  const near = decide(world);
  assert.ok(near.rejected.fails_to_yield_to_emergency > 0, JSON.stringify(near.rejected));
  assert.ok(near.eligible.every((c) => c.sim.progress_m < near.snap.emergency.bumper_to_stop_m + 1.6));
  world.ego.x -= 18;
  // the stop is kept as the car slows (not pushed on each decision)
  world.ego.v = 6;
  world.ego.x += 5;
  const later = buildSnapshot(world);
  assert.ok(Math.abs(later.emergency.bumper_to_stop_m - (e.bumper_to_stop_m - 5)) < 0.01);
  assert.ok(later.target.reasons.includes("pulling over for the ambulance"), later.target.reasons.join());
  // stopped well past it (an overshoot), the car stops where it is rather than rolling on to a new stop
  world.evYield.stop -= later.emergency.bumper_to_stop_m + 3;
  world.ego.v = 0;
  const over = buildSnapshot(world).emergency;
  assert.ok(Math.abs(over.bumper_to_stop_m) < 0.01, `stops where it is: ${over.bumper_to_stop_m}`);
}

{
  // near a junction: stop short of it, or clear it when too close to stop
  const near = setup({ front: -40, v: 10 });
  near.fleet.emergency.dispatch({ relation: "behind", kind: "ambulance", distance: 70 });
  const a = buildSnapshot(near.world).emergency;
  assert.ok(
    !a.clearing &&
      a.stop_s_route - near.world.route.project(near.world.ego.x, near.world.ego.y).s - FRONT <= 40 - 5.3 - 2.5 + 0.01,
    `${a.bumper_to_stop_m}`,
  );
  const close = setup({ front: -10, v: 10 });
  close.fleet.emergency.dispatch({ relation: "behind", kind: "ambulance", distance: 70 });
  const b = buildSnapshot(close.world).emergency;
  assert.ok(b.clearing && b.bumper_to_stop_m > 10 + 5.3, `${b.bumper_to_stop_m}`);
  const inside = setup({ front: 2, v: 6 });
  inside.fleet.emergency.dispatch({ relation: "behind", kind: "ambulance", distance: 70 });
  const c = buildSnapshot(inside.world).emergency;
  assert.ok(c.clearing && c.bumper_to_stop_m > 5.3 + 4.5 - 2, `${c.bumper_to_stop_m}`);
  // (its rear past the junction's centre, still in it)
  const past = setup({ front: 4, v: 1 });
  past.fleet.emergency.dispatch({ relation: "behind", kind: "ambulance", distance: 70 });
  const d = buildSnapshot(past.world).emergency;
  assert.ok(
    d.clearing && d.bumper_to_stop_m >= 5.3 + 1 - 4 + FRONT - 0.01,
    `clears it: stops ${d.bumper_to_stop_m} m on`,
  );
}

{
  // what decision models and LLMs are told
  const { world, fleet } = setup({ front: -120, v: 10 });
  fleet.emergency.dispatch({ relation: "behind", kind: "fire_truck" });
  const { snap, candidates, eligible, rejected } = decide(world);
  const state = toJevState(snap, candidates, { rejected });
  assertFields(state.emergency_vehicle, { kind: "fire truck", pull_over: true, coming_from: "behind" });
  const clause = situationClauses(snap).find((c) => c.includes("fire truck"));
  assert.ok(clause?.includes("`pull_over`") && clause.startsWith("A fire truck"), clause);
  const { questions } = buildQuestions(snap, eligible);
  assert.ok(questions.motion.criteria.stop.includes("emergency_vehicle.stop_in_m"));
  assert.ok(
    questions.vector.criteria.pull_over.includes("pulls over to the right"),
    questions.vector.criteria.pull_over,
  );
  const prompt = buildLlmPrompt(snap, { state, questions });
  assert.ok(prompt.messages[0].content.includes("Choose `pull_over`"));
  assert.ok(prompt.expect.candidate.includes("pull_over"));
}

// Run the world with Rules driving the route; returns what happened.
function drive(world, fleet, seconds, each) {
  const out = { minV: Infinity, maxRight: 0, failed: 0, collisions: 0, overlaps: 0 };
  out.arrived = driveForYields(world, fleet, seconds, out, each);
  out.t = world.t;
  return out;
}

{
  // closed loop: the ambulance comes up behind; the car pulls over and stops, it goes by, and the
  // car carries on, keeping back from it, and arrives
  const { world, fleet } = setup({ front: -110, v: 10 });
  const ev = fleet.emergency.dispatch({ relation: "behind", kind: "ambulance", distance: 70 });
  let passedAt = null,
    stoppedAt = null,
    pulled = 0,
    touched = false;
  const out = drive(world, fleet, 60, (w) => {
    if (w.ego.v < 0.05 && stoppedAt === null && w.t > 1) {
      stoppedAt = w.t;
      pulled = w.roadInfo().lateral;
    }
    if (ev.x > w.ego.x + 8 && passedAt === null) passedAt = w.t;
    if (fleet.vehicles.includes(ev) && obbOverlap(ev.obb(), w.ego.obb(), 0)) touched = true;
  });
  assert.ok(pulled > 1.2, `pulled over ${pulled} m`);
  assert.ok(
    stoppedAt !== null && passedAt !== null && stoppedAt < passedAt,
    `stopped ${stoppedAt}, passed ${passedAt}`,
  );
  assert.equal(touched, false, "never touched");
  assertFields(out, { failed: 0, collisions: 0 });
  assert.ok(out.arrived, `arrived by ${out.t}`);
  assert.equal(world.violations.deadlock_overrides, 0);
  console.log(
    `✓ Rules pulls over and stops (${stoppedAt.toFixed(1)} s), the ambulance goes by (${passedAt.toFixed(1)} s), and the car arrives (${out.t.toFixed(1)} s)`,
  );
}

{
  // City s1-12: the siren reaches a stationary car (waiting for a parallel parker). With cars
  // parked at the kerb it can move only 0.3 m right. Four metres of forward travel stopped it
  // before pure pursuit had completed even that small shift, so the ambulance passed a car
  // still in the lane. Leave steering room in the low-speed stop plan.
  const { world, fleet } = setup({ front: -120, v: 0 });
  for (let x = -150; x < -60; x += 6.5)
    world.parked.add(
      Object.assign(new Vehicle(x, -HALF - 2.65, 0, 0), { id: `kerb_${x}`, edge: "w_in", curb: "right" }),
    );
  const ev = fleet.emergency.dispatch({ relation: "behind", kind: "ambulance", distance: 70 });
  assert.equal(ev?.kind, "ambulance");
  let stoppedRight = null,
    fastest = 0;
  const out = drive(world, fleet, 8, (w) => {
    if (stoppedRight === null) fastest = Math.max(fastest, w.ego.v);
    if (w.t > 2 && w.ego.v < 0.05 && stoppedRight === null) stoppedRight = w.roadInfo().lateral;
  });
  assert.ok(stoppedRight >= 0.25, `pulled toward the 0.3 m lane-edge target before stopping: ${stoppedRight}`);
  assert.ok(fastest < 3, `only crawls forward to steer over: ${fastest} m/s`);
  assertFields(out, { failed: 0, collisions: 0 });
}

// A traffic car with its rear axle at x (on West Street, going east unless `west`), straight on.
function trafficCar(world, fleet, id, x, { v = 9, west = false, preplan = true } = {}) {
  const edge = !west ? "w_in" : x > 0 ? "e_in" : "w_out",
    lane = world.map.lane(edge, 0),
    s = !west ? ARM + x : x > 0 ? ARM - x : -x;
  const p = pointAt(lane.pts, lane.cum, s);
  const car = new Vehicle(p[0], p[1], west ? Math.PI : 0, v);
  Object.assign(car, {
    id,
    v0: v,
    driver: { aMax: 1.5, b: 2, s0: 2, T: 1.2, react: 0.5, lcRate: 0 },
    stopMem: new StopMemory(),
    frozen: 0,
    waiting: 0,
  });
  car.path = new NpcPath(world.map, fleet.random);
  car.path.start(edge, 0, s, !preplan || edge === "w_out" ? [] : [[west ? "w_out" : "e_out", 0]]);
  fleet.vehicles.push(car);
  return car;
}

function respondingAmbulance(world, fleet, s) {
  const lane = world.map.lane("w_in", 0),
    p = pointAt(lane.pts, lane.cum, s);
  const amb = new Vehicle(p[0], 0, 0, 13, AMBULANCE);
  Object.assign(amb, {
    id: "ambulance_t",
    kind: "ambulance",
    siren: true,
    side: -HALF,
    age: 0,
    v0: 15,
    driver: { aMax: 2.2, b: 3, s0: 3, T: 0.9, react: 0.3, lcRate: 0 },
    stopMem: new StopMemory(),
    frozen: 0,
    waiting: 0,
    blockedBy: null,
    blockedFor: 0,
  });
  amb.path = new NpcPath(world.map, fleet.random);
  amb.path.start("w_in", 0, s, [["e_out", 0]]);
  fleet.vehicles.push(amb);
  return amb;
}

{
  const { featureObstacle } = await import("../static/js/sim/features/index.js");
  for (const [siren, transferred] of [
    [true, false],
    [false, true],
  ]) {
    const { world, fleet } = setup();
    const amb = fleet.emergency.dispatch({ relation: "behind", kind: "ambulance", distance: 70 });
    const slot = { edge: "w_in", curb: "right", x: amb.x + 35, y: -HALF - 2.65, reserved: null, occupant: null };
    world.parked.slots.push(slot);
    const schedule = () => {
      fleet.nextPark = 0;
      fleet.manageTraffic(1 / 60);
    };
    amb.siren = siren;
    schedule();
    assert.ok(fleet.vehicles.includes(amb) && !amb.parking && !slot.reserved, `parking with siren=${siren}`);
    assert.equal(featureObstacle(amb)?.noParking?.(amb), true);
    // A stale reservation may already have changed hands when the vehicle leaves.
    reserveSlot(world.map, slot, amb);
    amb.parking = { slot };
    if (transferred) reserveSlot(world.map, slot, world.ego);
    world.ego.x = amb.x + 221;
    amb.age = 11;
    fleet.emergency.retire();
    assert.equal(fleet.vehicles.includes(amb), false);
    if (transferred) assert.equal(slot.reserved?.owner === world.ego, true);
    else {
      assert.equal(slot.reserved === null, true);
      const car = trafficCar(world, fleet, "parking", amb.x, { v: amb.v });
      schedule();
      assert.equal(slot.reserved?.owner === car, true, "the same bay is available to an ordinary car");
    }
  }
}

for (const [kind, target, withCar] of [
  ["ambulance", 0, false],
  ["fire_truck", 0, true],
  ["ambulance", 2, true],
]) {
  const { world, fleet } = setup({ front: -20, v: 0 });
  fleet.target = target;
  const ev = fleet.emergency.dispatch({ relation: "behind", kind, distance: 160 });
  near(world.ego.x - ev.x, 160);
  const van = Object.assign(new Vehicle(-HALF, 152, -Math.PI / 2, 8, DELIVERY_VAN), {
    id: "van_away",
    kind: "delivery_van",
  });
  fleet.vehicles.push(van);
  const far = withCar && trafficCar(world, fleet, "far", world.ego.x + 151, { west: true });
  world.parked.add(Object.assign(new Vehicle(40, -HALF - 2.65), { id: "leaving", edge: "e_out", curb: "right" }));
  const leaving = fleet.maybePullOut();
  assert.ok(leaving?.pull && fleet.vehicles.includes(leaving));
  assert.ok(ev.age < 10 && ev.siren && fleet.vehicles.includes(ev), `a pull-out cancelled the ${kind}`);
  assert.ok(fleet.vehicles.includes(van), "a released delivery van stays in traffic");
  if (withCar) assert.equal(fleet.vehicles.includes(far), target === 2, "only ordinary cars count toward the target");
}

for (const followingDistance of [false, true]) {
  // traffic gives way too: a car ahead going the same way and one coming the other way pull over
  // and stop, and the ambulance threads between them without touching either
  const { world, fleet } = setup({ front: -190, v: 0 });
  world.followingDistance = followingDistance;
  // Off the streets but near enough to keep the ambulance active. A remote ego retires it
  // after 10 s, even while it is still moving through this fixture.
  world.ego.x = -120;
  world.ego.y = 40;
  const ahead = trafficCar(world, fleet, "ahead", -120, { v: 9 });
  const oncoming = trafficCar(world, fleet, "oncoming", -20, { v: 9, west: true });
  const ev = fleet.emergency.dispatch({ relation: "behind", kind: "ambulance", distance: 1 });
  assert.equal(ev === null, true, "nothing to dispatch past with the car off the streets");
  const amb = respondingAmbulance(world, fleet, 10);
  let aheadStopped = false,
    oncomingStopped = false,
    aheadRight = 0,
    oncomingRight = 0,
    touched = false,
    passedBoth = false;
  // Include moving off within the existing 40 s budget. The following car must first leave
  // the responding ambulance its 150 m gap, which can take longer than six seconds.
  for (let k = 0; k < 40 * 60; k++) {
    fleet.step(1 / 60);
    world.t += 1 / 60;
    if (ahead.v < 0.05) {
      aheadStopped = true;
      aheadRight = Math.max(aheadRight, -HALF - ahead.y);
    }
    if (oncoming.v < 0.05) {
      oncomingStopped = true;
      oncomingRight = Math.max(oncomingRight, oncoming.y - HALF);
    }
    for (const o of [ahead, oncoming]) if (obbOverlap(amb.obb(), o.obb(), 0)) touched = true;
    if (!passedBoth && amb.x - amb.spec.rearOverhang > Math.max(ahead.x, oncoming.x) + 5) {
      assert.equal(fleet.vehicles.includes(amb), true, "the ambulance passes while active in the fleet");
      assert.equal(amb.siren, true, "passes both while responding");
      passedBoth = true;
    }
    if (passedBoth && ahead.v > 2 && oncoming.v > 2) break;
  }
  assert.ok(aheadStopped && oncomingStopped, `stopped: ahead ${aheadStopped}, oncoming ${oncomingStopped}`);
  assert.ok(
    aheadRight > 1.2 && oncomingRight > 0.4,
    `pulled over ${aheadRight.toFixed(2)} and ${oncomingRight.toFixed(2)} m`,
  );
  assert.ok(passedBoth, `the ambulance got past both (at x = ${amb.x.toFixed(1)})`);
  assert.equal(touched, false);
  assert.ok(ahead.v > 2 && oncoming.v > 2, `moving again: ${ahead.v.toFixed(1)}, ${oncoming.v.toFixed(1)}`);
  console.log(
    `✓ traffic both ways pulls over and stops, the ambulance threads between, and traffic carries on (followingDistance=${followingDistance})`,
  );
}

{
  // the audit: a car that keeps going fails to yield, once; a car stopped in the lane holding the
  // ambulance up does too; Rules pulling over does not (above)
  const keeps = setup({ front: -120, v: 10 });
  keeps.fleet.emergency.dispatch({ relation: "behind", kind: "ambulance", distance: 70 });
  let failed = 0,
    to = null;
  for (let k = 0; k < 15 * 60; k++) {
    const autopilot = { enabled: false, step() {} };
    stepWorld(
      { world: keeps.world, fleet: keeps.fleet, autopilot, input: { throttle: keeps.world.ego.v < 9 } },
      1 / 60,
      keeps.world.t * 1000,
    );
    for (const e of keeps.world.events)
      if (e.type === "failed_to_yield") {
        failed++;
        to = e.to;
      }
  }
  assert.equal(failed, 1);
  assert.equal(to, "emergency vehicle");
  // (a car stopped the other way beside it, and one parked beyond that, leave no gap a fire truck
  // fits through)
  const blocks = setup({ front: -120, v: 0 });
  trafficCar(blocks.world, blocks.fleet, "beside", blocks.world.ego.x + 2, { v: 0, west: true }).frozen = 1e9;
  blocks.world.parked.add(
    Object.assign(new Vehicle(blocks.world.ego.x + 4, HALF + 2.65, Math.PI, 0), {
      id: "parked_left",
      edge: "w_out",
      curb: "right",
    }),
  );
  const amb = blocks.fleet.emergency.dispatch({ relation: "behind", kind: "fire_truck", distance: 60 });
  let blockFails = 0;
  for (let k = 0; k < 20 * 60; k++) {
    stepWorld(
      { world: blocks.world, fleet: blocks.fleet, autopilot: { enabled: false, step() {} }, input: {} },
      1 / 60,
      blocks.world.t * 1000,
    );
    for (const e of blocks.world.events) if (e.type === "failed_to_yield") blockFails++;
  }
  assert.ok(amb.blockedFor > 6 || !amb.siren, "held up behind the car");
  assert.equal(blockFails, 1, "standing in the lane, it held the fire truck up");
}

{
  // too narrow to get by: with cars parked along its curb the car can pull over only to the edge of
  // its lane, and a car stopped the other way beside it (one parked beyond that) leaves a fire truck
  // no room, so once it has been held up for 3 s, the car drives on ahead of it: no failure to yield
  const { world, fleet } = setup({ front: -110, v: 8 });
  for (let x = -160; x <= 40; x += 6.5)
    if (Math.abs(x) > 12)
      world.parked.add(
        Object.assign(new Vehicle(x, -HALF - 2.65, 0, 0), {
          id: `parked_${x}`,
          edge: x < 0 ? "w_in" : "e_out",
          curb: "right",
        }),
      );
  const truck = fleet.emergency.dispatch({ relation: "behind", kind: "fire_truck", distance: 60 });
  let led = false,
    stopped = null,
    touched = false,
    pulled = 0;
  const out = drive(world, fleet, 70, (w) => {
    const e = buildSnapshot(w).emergency;
    if (e?.lead) led = true;
    if (w.ego.v < 0.05 && stopped === null && w.t > 1) {
      stopped = w.ego.x;
      pulled = w.roadInfo().lateral;
      const beside = trafficCar(w, fleet, "beside", w.ego.x + 2, { v: 0, west: true });
      beside.frozen = 1e9;
      w.parked.add(
        Object.assign(new Vehicle(w.ego.x + 4, HALF + 2.65, Math.PI, 0), {
          id: "parked_left",
          edge: "w_out",
          curb: "right",
        }),
      );
    }
    if (fleet.vehicles.includes(truck) && obbOverlap(truck.obb(), w.ego.obb(), 0)) touched = true;
  });
  assert.ok(stopped !== null && pulled > 0.2 && pulled < 0.5, `stopped at the lane's edge (${pulled.toFixed(2)} m)`);
  assert.ok(led, "told to drive on ahead");
  assert.equal(out.failed, 0);
  assert.equal(touched, false);
  assert.equal(out.collisions, 0);
  assert.ok(out.arrived, `arrived by ${out.t.toFixed(1)} s`);
}

{
  // on a street with two lanes each way, the car in the inner lane moves across into the curb lane
  // and pulls over there; an ambulance it let go by along the middle of the road is kept 150 m ahead
  const { world, fleet } = setup({ front: -120, v: 10, j: J2 });
  const amb = fleet.emergency.dispatch({ relation: "behind", kind: "ambulance", distance: 70 });
  const e = buildSnapshot(world).emergency;
  assert.ok(Math.abs(e.offset_m - (3.2 + 1.5)) < 1e-9, `across and over: ${e.offset_m}`);
  let right = 0,
    ahead = null;
  const out = drive(world, fleet, 40, (w) => {
    right = Math.max(right, -w.ego.y - HALF);
    if (ahead === null && amb.x - w.ego.x > 25 && fleet.vehicles.includes(amb))
      ahead = buildSnapshot(w).emergency_ahead;
  });
  assert.ok(right > 3.2 + 1.2, `moved ${right.toFixed(2)} m right`);
  assert.ok(ahead && ahead.id === amb.id, "the ambulance on the centre line is ahead of it");
  assertFields(out, { failed: 0, collisions: 0 });
}

{
  // The ambulance has passed, still responding at 10 m/s along the centre line.
  const front = -170;
  const options = { front, v: 0, j: J2 };
  const free = buildSnapshot(setup(options).world).target.v;
  assert.ok(free > 10, "free to drive faster than the ambulance");
  for (const [gap, target] of [
    [25, 0],
    [90, 5],
    [151, free],
  ]) {
    const { world, fleet } = setup(options);
    const amb = respondingAmbulance(world, fleet, ARM + front + gap + AMBULANCE.rearOverhang);
    amb.v = 10;
    const snap = buildSnapshot(world);
    assert.equal(snap.emergency === null, true);
    if (gap > 150) assert.equal(snap.emergency_ahead === null, true);
    else near(snap.emergency_ahead?.gap_m, gap);
    near(snap.target.v, target, 1e-9, `${gap} m behind the ambulance`);
  }
}

for (const joined of [true, false]) {
  // The next block starts 153 m from the rear axle, just beyond the ordinary plan.
  // At a dead end the same two blocks touch on the map but have no shared node.
  const pack = parkingPack(ARM, { offsets: [0], parking: 0 });
  pack.edges = pack.edges.filter((e) => e.id === "w_in" || e.id === "e_out");
  pack.lanes = pack.lanes.filter((l) => l.edge === "w_in" || l.edge === "e_out");
  for (const e of pack.edges) e.oneway = true;
  if (!joined) {
    pack.nodes.push({ id: "end", x: 0, y: 0 });
    pack.edges.find((e) => e.id === "w_in").to = "end";
  }
  const world = new World(new MapData(pack), { parked: 0, pedestrians: 0 });
  const fleet = new NpcFleet(world, { count: 0, bikes: 0 });
  Object.assign(world.ego, { x: 61.8, y: 0, psi: 0, v: 0 });
  const state = fleet.random.getState();
  const car = trafficCar(world, fleet, "follower", -153, { preplan: false });
  const amb = fleet.emergency.dispatch({ relation: "behind", kind: "ambulance", distance: 60 });
  world.ego.x = 10.2; // hold the ambulance still on the second block
  car.v = amb.v = 0;
  const gap = () => amb.x - amb.spec.rearOverhang - car.front[0];
  near(gap(), 149.6);
  for (let k = 0; k < 240; k++) {
    fleet.step(1 / 60);
    world.t += 1 / 60;
  }
  near(amb.x, 1.8);
  if (joined) {
    near(gap(), 149.6, 1e-9, "traffic stays back across the edge boundary");
    amb.x += 0.41;
    assert.equal(fleet.emergency.ahead(car, car.path, car.path.s + FRONT) === null, true, "150.01 m across the join");
  } else assert.ok(car.x > -150, "an ambulance beyond a dead end is off our path");
  assert.equal(car.path.edges.length, 1, "looking ahead does not commit the next turn");
  assert.equal(fleet.random.getState(), state, "looking ahead leaves the next turn draw untouched");
}

{
  // traffic in the inner lane moves into the curb lane to pull over, and traffic behind an ambulance
  // it let go by hangs back
  const { world, fleet } = setup({ front: -190, v: 0, j: J2 });
  world.ego.x = -400;
  world.ego.y = 400;
  const car = trafficCar(world, fleet, "inner", 120 - ARM);
  const amb = respondingAmbulance(world, fleet, 20);
  fleet.emergency.retire = () => {}; // (the driven car is off the streets)
  let right = 0,
    clear = false,
    closest = Infinity;
  for (let k = 0; k < 30 * 60; k++) {
    fleet.step(1 / 60);
    world.t += 1 / 60;
    right = Math.max(right, -car.y - HALF);
    const gap = amb.x - amb.spec.rearOverhang - (car.x + FRONT);
    if (gap > 40) clear = true;
    if (clear) closest = Math.min(closest, gap);
  }
  assert.ok(right > 3.2 - 0.2, `moved ${right.toFixed(2)} m right, into the curb lane`);
  assert.ok(clear && closest > 30, `hung back: ${closest.toFixed(1)} m at closest once it was 40 m ahead`);
  // and does not close in on one standing 123 m ahead
  amb.frozen = 1e9;
  amb.v = 0;
  car.x = amb.x - amb.spec.rearOverhang - 123 - FRONT;
  car.y = -HALF - 3.2;
  car.v = 0;
  car.path.start("w_in", 1, ARM + car.x, [["e_out", 1]]);
  const start = car.x;
  for (let k = 0; k < 15 * 60; k++) {
    fleet.step(1 / 60);
    world.t += 1 / 60;
  }
  assert.ok(car.x - start < 0.5, `stayed back: moved ${(car.x - start).toFixed(2)} m`);
}

{
  // a car that stands in its lane without pulling over fails to yield when the ambulance gets past
  // it anyway
  const { world, fleet } = setup({ front: -120, v: 0 });
  const amb = fleet.emergency.dispatch({ relation: "behind", kind: "ambulance", distance: 70 });
  let failed = 0,
    passed = false;
  for (let k = 0; k < 25 * 60; k++) {
    const behind = amb.center[0] < world.ego.center[0];
    stepWorld({ world, fleet, autopilot: { enabled: false, step() {} }, input: {} }, 1 / 60, world.t * 1000);
    for (const e of world.events) {
      if (e.type !== "failed_to_yield") continue;
      assertFields(e, { to: "emergency vehicle", with: amb.id });
      assert.ok(behind && amb.center[0] >= world.ego.center[0], "counted when the centres crossed");
      assert.ok(amb.siren && fleet.vehicles.includes(amb));
      failed++;
    }
    if (!passed && amb.x - amb.spec.rearOverhang > world.ego.front[0]) {
      assert.ok(amb.siren && fleet.vehicles.includes(amb), "still responding as its rear clears the car");
      passed = true;
    }
  }
  assert.equal(failed, 1);
  assert.ok(passed, "the ambulance got past the stopped car");
  assert.equal(world.violations.collisions, 0);
}

{
  // a contraflow cyclist (sim/contraflow.js) riding on along an ordinary street is in its way too
  const { world, fleet } = setup({ front: -120, v: 0 });
  Object.assign(world.ego, { x: 0, y: -150, psi: -Math.PI / 2 });
  const amb = respondingAmbulance(world, fleet, 10);
  const rider = Object.assign(new Vehicle(amb.x + 50, 0, 0, 0, BIKE), { id: "contra_t", kind: "bike", contra: true });
  world.contraflow.riders.push(rider);
  let approached = false;
  for (let k = 0; k < 12 * 60; k++) {
    fleet.step(1 / 60);
    world.t += 1 / 60;
    assert.ok(amb.siren && fleet.vehicles.includes(amb), "the ambulance is still responding");
    if (amb.v > 1 && amb.x > rider.x - 25 && amb.x < rider.x) approached = true;
    assert.equal(obbOverlap(amb.obb(), rider.obb(), 0), false, "the ambulance never touches the cyclist");
  }
  assert.ok(approached, "the ambulance closed at least half the distance to the cyclist");
  const stoppedShort = amb.v < 0.1 && amb.front[0] < rider.x - rider.spec.rearOverhang;
  assert.ok(stoppedShort || amb.x - amb.spec.rearOverhang > rider.front[0], "stopped short or passed clear");
}

{
  // City rain s1-9: route lookahead has rounded away, but the physical
  // approach still leads across the siren's path until the car begins its turn.
  const { world } = setup({ front: -20, v: 0 });
  const ev = Object.assign(new Vehicle(0, 30, -Math.PI / 2, 4, AMBULANCE), {
    id: "crossing_siren",
    kind: "ambulance",
    siren: true,
    path: {
      pts: [
        [0, 100],
        [0, -100],
      ],
      cum: [0, 200],
      length: 200,
      s: 70,
    },
  });
  world.npcs.push(ev);
  const offsetPoint = world.route.offsetPointAt.bind(world.route);
  const turn = world.route.project(world.ego.x, world.ego.y, 0).s;
  world.route.offsetPointAt = (s, offset) => (s > turn + 5 ? [world.ego.x, -50] : offsetPoint(s, offset));
  assert.equal(emergencyCall(world.ego, ev) !== null, true, "the physical approach still intersects the siren's way");
  assert.equal(buildSnapshot(world).emergency?.id, ev.id, "planned corners must not release the obligation early");
  world.ego.psi = -Math.PI / 2;
  assert.equal(buildSnapshot(world).emergency === null, true, "turning away physically ends the call");
}

{
  const { holdsUp, leadsEmergency, emergencyLead } = await import("../static/js/sim/emergency.js");
  const { auditEmergency } = await import("../static/js/sim/emergency-audit.js");
  for (const pulled of [false, true]) {
    const { world, fleet } = setup({ front: -60, v: 0 });
    const ev = fleet.emergency.dispatch({ relation: "behind", kind: "fire_truck", distance: 60 });
    ev.v = 0;
    const first = trafficCar(world, fleet, "first", ev.x + 12, { west: true, v: 0 });
    // A car across both lanes further ahead closes the passing gap, outside the 15 m blocking window.
    const crossing = new Vehicle(ev.x + 30, -1, Math.PI / 2, 0);
    const hz = 64; // Exact fractions of a second at the 3 s and 6 s boundaries.
    const wait = (ticks = 1) => {
      for (let i = 0; i < ticks; i++) {
        fleet.emergency.step(ev, 1 / hz, [world.ego, ...fleet.vehicles, crossing]);
        world.t += 1 / hz;
      }
      auditEmergency(world, world.roadInfo());
    };
    const ego = world.ego;
    wait(7 * hz);
    assert.equal(holdsUp(ev, first, 6), true);
    assert.equal(holdsUp(ev, ego, 0), false);
    ego.x = ev.x + 9;
    if (pulled) ego.y -= 0.3;
    wait();
    assert.equal(holdsUp(ev, ego, 0), true);
    first.x = ev.x - 20;
    wait(3 * hz - 1);
    assert.equal(ev.blockedFor, 10, "the truck's wait continues across a change of blockers");
    assert.equal(ev.blockedBy.length, 1);
    assert.equal(holdsUp(ev, first, 0), false);
    assert.equal(leadsEmergency(ev, ego), false, "exactly 3 s");
    assert.equal(emergencyLead(world, ev), false);
    wait();
    assert.equal(leadsEmergency(ev, ego), true);
    assert.equal(emergencyLead(world, ev), pulled);
    wait(3 * hz - 1);
    assert.equal(holdsUp(ev, ego, 6), false, "exactly 6 s");
    assert.equal(world.violations.failed_to_yield, 0);
    wait();
    assert.equal(holdsUp(ev, ego, 6), true);
    assert.equal(world.violations.failed_to_yield, pulled ? 0 : 1);
  }
}
process.exit(0);
