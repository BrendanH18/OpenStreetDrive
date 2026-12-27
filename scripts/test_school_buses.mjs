// Stopping for school buses with flashing red lights (BC MVA s. 149).
import assert, { assertFields } from "./safe_assert.mjs";
import { fixtureMap, names, strictMap } from "./drive_lab_maps.mjs";
import { test } from "./named_checks.mjs";
const { cumulative, projectPoint } = await import("../static/js/map/mapdata.js");
const { World } = await import("../static/js/sim/world.js");
const { NpcFleet } = await import("../static/js/sim/npc.js");
const { CAR, Vehicle, SCHOOL_BUS } = await import("../static/js/sim/vehicle.js");
const { setWeather } = await import("../static/js/sim/weather.js");
const { decide } = await import("./drive_checks.mjs");
const { stepWithInput: step } = await import("./drive_steps.mjs");
const { BEHIND_M, ONCOMING_M, SIDE_M, firstStop, isSchoolBus, redsOn, schoolBusHold, schoolBusRelation, stopRange } =
  await import("../static/js/sim/school-bus.js");
const { buildSnapshot } = await import("../static/js/brain/sensors.js");
const { sampleCandidates, simulateAll } = await import("../static/js/brain/candidates.js");
const { toJevState, buildQuestions, situationClauses } = await import("../static/js/brain/state.js");
const { Autopilot } = await import("../static/js/brain/brain.js");
const { CHALLENGES } = await import("../static/js/lab/challenges.js");
const { queueCar } = await import("../static/js/lab/challenges/shared/kit.js");
const { setupChallenge } = await import("../static/js/lab/evaluation.js");
const { DriveRecorder } = await import("../static/js/lab/recorder.js");
const { Route } = await import("../static/js/map/route.js");
const { routeFromLanes } = await import("../static/js/demo/routing.js");

const KITS = fixtureMap(names.kitsilano, { layers: ["transit", "crossings"], versions: [1] });
const idle = { enabled: false, step() {} };
const front = (v) => {
  const spec = v.spec || v;
  return spec.length - spec.rearOverhang;
};
const twin = (map, e) => [...map.edges.values()].find((o) => o.from === e.to && o.to === e.from);

test("a school bus stops only mid-block on a two-way street with one lane each way, 50 km/h or less", () => {
  let streets = 0;
  for (const e of KITS.edges.values()) {
    const range = stopRange(KITS, e);
    if (!range) continue;
    streets++;
    assert.ok(e.lanes === 1 && !e.ring && e.limit <= 50 / 3.6 + 0.05, `${e.id} qualifies`);
    assert.equal(twin(KITS, e)?.lanes, 1, `${e.id}: one lane coming the other way`);
    const L = e.cum.at(-1);
    assert.ok(
      range.lo >= SCHOOL_BUS.length + 15 - 1e-9 && range.hi <= L - 20 + 1e-9,
      `${e.id}: clear of both junctions`,
    );
    if (e.control) assert.ok(range.hi <= e.control.s_line - 20 + 1e-9);
  }
  assert.ok(streets > 50, `${streets} streets in Kitsilano`);
  const winnipeg = strictMap("winnipeg");
  const single = winnipeg.edges.get("e17"),
    multi = twin(winnipeg, single);
  assert.deepEqual([single.lanes, multi.id, multi.lanes], [1, "e16", 2]);
  assert.equal(stopRange(winnipeg, multi), null, "two lanes going the bus's way");
  assert.equal(stopRange(winnipeg, single), null, "two lanes coming the other way");
  // (and clear of a marked crosswalk)
  const range = {
    lo: 20,
    hi: 100,
    blocked: [
      [30, 60],
      [55, 70],
    ],
  };
  assert.equal(firstStop(range, 0), 20);
  assert.equal(firstStop(range, 35), 70);
  assert.equal(firstStop(range, 95), 95);
  assert.equal(firstStop(range, 101), null);
});

// A straight path along +x and a school bus somewhere about it.
const PATH = {
  pts: [
    [0, 0],
    [300, 0],
  ],
};
PATH.cum = cumulative(PATH.pts);
const busAt = (x, y, psi) =>
  Object.assign(new Vehicle(x, y, psi, 0, SCHOOL_BUS), {
    kind: "school_bus",
    id: "sb",
    school: { lights: "red", stops: 1 },
  });

test("who stops, and where: behind it, 5 m behind its rear; coming toward it, 10 m short of its front", () => {
  const ahead = busAt(100, 0, 0),
    h = schoolBusHold(PATH.pts, PATH.cum, 20, ahead);
  assert.equal(h.relation, "behind");
  assert.ok(
    Math.abs(h.gap_m - (100 - SCHOOL_BUS.rearOverhang - 20)) < 1e-6 && Math.abs(h.gap_m - h.stop_m - BEHIND_M) < 1e-9,
  );
  // in the next lane over, or coming the other way in the far lane
  assert.equal(schoolBusHold(PATH.pts, PATH.cum, 20, busAt(100, 3.5, 0)).relation, "behind");
  const toward = schoolBusHold(PATH.pts, PATH.cum, 20, busAt(100, 3.4, Math.PI));
  assert.equal(toward.relation, "oncoming");
  assert.ok(
    Math.abs(toward.gap_m - (100 - front(SCHOOL_BUS) - 20)) < 1e-6 &&
      Math.abs(toward.gap_m - toward.stop_m - ONCOMING_M) < 1e-9,
  );
  assert.equal(
    schoolBusHold(PATH.pts, PATH.cum, 20, busAt(100, 20, Math.PI / 2)),
    null,
    "not one on a street crossing the path",
  );
  assert.equal(
    schoolBusHold(PATH.pts, PATH.cum, 20, busAt(100, SIDE_M + 3, Math.PI)),
    null,
    "nor one off the path's street",
  );
  assert.equal(schoolBusHold(PATH.pts, PATH.cum, 99, ahead), null, "nor once level with it");
  // (the audit and the HUD, straight on as the car heads)
  const car = new Vehicle(10, 0, 0, 10),
    r = schoolBusRelation(car, busAt(100, -3.4, Math.PI));
  assert.equal(r.relation, "oncoming");
  assert.ok(
    Math.abs(r.ahead_m - (100 - front(SCHOOL_BUS) - 10 - front(car))) < 1e-6 && Math.abs(r.right_m - 3.4) < 1e-6,
  );
});

// A free drive with school buses, the car standing still in the middle of Kitsilano.
function soak(seconds, { schoolBuses = 3, seed = 4, count = 25 } = {}) {
  setWeather("dry");
  const world = new World(KITS, { seed, pedestrians: 20 });
  const fleet = new NpcFleet(world, { count, bikes: 6, seed, schoolBuses });
  const log = {
    stops: new Map(),
    ambers: new Set(),
    kids: new Map(),
    crossed: new Set(),
    obligedCars: new Set(),
    passes: [],
    waiting: 0,
    cleared: new Set(),
  };
  const ctx = { world, fleet, autopilot: idle };
  const owed = new Map();
  for (let k = 0; k < 60 * seconds; k++) {
    step(ctx);
    for (const bus of fleet.schoolBuses.list) {
      const sb = bus.school,
        key = `${bus.id}:${sb.stops}`;
      if (sb.lights === "amber") log.ambers.add(`${bus.id}:${sb.stops + 1}`);
      if (redsOn(bus) && !log.stops.has(key)) log.stops.set(key, { bus, edge: sb.stop.edge, at: sb.stop.s });
      // (a stop's reds off again, the bus still out on the road)
      if (!redsOn(bus)) {
        if (log.stops.has(key)) log.cleared.add(key);
        continue;
      }
      // traffic that owes the stop never draws level with the bus while the reds flash
      for (const n of fleet.vehicles) {
        if (n === bus || n.kind === "ambulance" || n.kind === "fire_truck" || !n.schoolOwed?.[key]) continue;
        const r = schoolBusRelation(n, bus),
          was = owed.get(`${key}:${n.id}`);
        if (r && Math.abs(r.right_m) < SIDE_M) {
          if ((n.kind ?? n.spec.kind) === "car") log.obligedCars.add(n.id);
          if (was !== undefined && was > 0 && r.ahead_m <= 0 && n.v > 1) log.passes.push(`${n.id} past ${key}`);
          owed.set(`${key}:${n.id}`, r.ahead_m);
        }
      }
    }
    for (const p of world.crowd.list) {
      if (!p.child) continue;
      if (!log.kids.has(p.id)) log.kids.set(p.id, p);
      if (p.crossing) {
        log.crossed.add(p.id);
        const bus = fleet.vehicles.find((v) => v.id === p.crossing.school);
        if (!redsOn(bus)) log.waiting++;
      }
    }
  }
  return { world, fleet, log };
}
const free = soak(240);

test("in a free drive school buses stop where they may, ambers first, then reds", () => {
  const { log } = free;
  assert.ok(log.stops.size >= 3, `${log.stops.size} stops in 4 minutes`);
  for (const [key, { edge, at }] of log.stops) {
    const range = stopRange(KITS, KITS.edges.get(edge));
    assert.ok(range && at >= range.lo && at <= range.hi, `${key} stops where it may`);
    assert.ok(log.ambers.has(key), `${key} showed its ambers first`);
  }
});

test("children get off; some cross in front of the bus, only while its reds flash; all go home", () => {
  const { world, log } = free;
  assert.ok(log.kids.size >= log.stops.size, `${log.kids.size} children off ${log.stops.size} stops`);
  assert.ok(log.crossed.size >= 1, `${log.crossed.size} crossed`);
  assert.equal(log.waiting, 0, "nobody steps off with the reds off");
  for (const kid of log.kids.values()) {
    const cross = kid.path.find((w) => w.cross)?.cross;
    if (cross) assert.ok(cross.school && cross.jaywalk, "a mid-block crossing in front of its bus");
  }
  const left = world.crowd.list.filter((p) => p.child).length;
  assert.ok(left <= 6, `children go home (${left} still about)`);
});

test("traffic stops for a school bus with its reds flashing, and it moves off once they go off", () => {
  const { fleet, log } = free;
  assert.ok(log.obligedCars.size > 0, "ordinary traffic owed a stop during the soak");
  assert.deepEqual(log.passes, []);
  assert.ok(log.cleared.size >= 1, "reds off again");
  assert.ok(
    fleet.schoolBuses.list.every((b) => b.school.phase !== "red" || b.school.t < 45 + 1e-6),
    "never held for good",
  );
});

// A school bus standing on West 2nd Avenue with its reds on, nobody else about.
function standing({ t = 0, red = 20, end = "lo" } = {}) {
  setWeather("dry");
  const world = new World(KITS, { seed: 1, parked: 0, pedestrians: 0 });
  const fleet = new NpcFleet(world, { count: 0, bikes: 0, seed: 1 });
  const e = [...KITS.edges.values()].find(
    (x) => x.name === "West 2nd Avenue" && stopRange(KITS, x) && x.cum.at(-1) > 150,
  );
  const lane = KITS.lane(e.id, 0),
    s = stopRange(KITS, e)[end],
    busS = s * (lane.length / e.cum.at(-1)) - front(SCHOOL_BUS);
  const bus = fleet.schoolBuses.add(lane, busS, 0);
  Object.assign(bus.school, {
    phase: "red",
    lights: "red",
    arm: true,
    doors: true,
    t,
    red,
    stops: 1,
    stop: { edge: e.id, s },
    every: Infinity,
  });
  // (the car standing nearby, behind it: school buses far from it leave)
  if (end === "lo") world.placeOnLane(lane, 1);
  return { world, fleet, bus, e, lane, busS, ctx: { world, fleet, autopilot: idle } };
}

test("the reds never go off with a child in the street", () => {
  const { world, bus, e, ctx } = standing({ t: 100, red: 10 });
  const kid = world.crowd.alight(bus, e, true, () => 0.5);
  kid.x = kid.path[0].p[0];
  kid.y = kid.path[0].p[1];
  kid.path.shift();
  kid.crossing = kid.path[0].cross;
  for (let k = 0; k < 60 * 3; k++) {
    step(ctx);
    if (kid.crossing) assert.ok(redsOn(bus), "reds on while the child is in the street, long past 45 s");
  }
  for (let k = 0; k < 60 * 15 && redsOn(bus); k++) step(ctx);
  assert.ok(!kid.crossing && !redsOn(bus), "off once the child is across");
});

// Observe the approach independently of whether traffic recorded an obligation.
function checkWait(ctx, bus, driver, clearance) {
  let waiting = 0;
  for (let k = 0; k < 60 * 21 && redsOn(bus); k++) {
    step(ctx);
    const gap = schoolBusRelation(driver, bus)?.ahead_m;
    assert.ok(Number.isFinite(gap) && gap > clearance - 1.5, `${driver.id ?? "ego"}: ${gap} m from the bus on red`);
    waiting = gap < clearance + 4 && Math.abs(driver.v) < 0.1 ? waiting + 1 : 0;
    if (waiting === 60 && driver !== ctx.world.ego) assert.equal(driver.schoolOwed?.[`${bus.id}:1`], true);
  }
  assert.ok(waiting >= 60 && !redsOn(bus), `waited ${waiting} ticks near the stop before release`);
  const { x, y, psi } = driver;
  for (let k = 0; k < 60 * 15; k++) step(ctx);
  const forward = (driver.x - x) * Math.cos(psi) + (driver.y - y) * Math.sin(psi);
  assert.ok(forward > 10, `the waiting driver went ${forward} m forward once the reds cleared`);
}

test("ordinary traffic stops both ways for flashing reds, as does an oncoming school bus", () => {
  for (const [relation, spec] of [
    ["behind", CAR],
    ["oncoming", CAR],
    ["oncoming", SCHOOL_BUS],
  ]) {
    const behind = relation === "behind";
    const { world, fleet, bus, lane, e, busS, ctx } = standing({ end: behind ? "hi" : "lo" });
    if (behind) world.placeOnLane(lane, 1);
    const approach = behind ? lane : KITS.lane(twin(KITS, e).id, 0);
    const near = behind ? busS - bus.spec.rearOverhang : projectOnLane(approach, [bus.x, bus.y]) - front(bus);
    const s = near - 60 - front(spec);
    let other;
    if (spec === SCHOOL_BUS) other = fleet.schoolBuses.add(approach, s, 8);
    else {
      const id = queueCar(KITS, fleet, fleet.random, approach, s, 1, []);
      other = fleet.vehicles.find((v) => v.id === id);
      Object.assign(other, { v: 8, frozen: 0 });
    }
    const start = schoolBusRelation(other, bus);
    assert.equal(start.relation, relation);
    assert.ok(start.ahead_m > 50, "ample stopping room at 8 m/s");
    checkWait(ctx, bus, other, behind ? 5 : 10);
    assert.ok(fleet.vehicles.includes(other));
  }
});

test("a school bus never takes a parking bay, nor leaves when a parked car pulls out", () => {
  setWeather("dry");
  // (the parking bays laid out, all but empty)
  const world = new World(KITS, { seed: 1, parked: 1e-9, pedestrians: 0 });
  const fleet = new NpcFleet(world, { count: 0, bikes: 0, seed: 1 });
  const slot = world.parked.slots.find(
    (x) =>
      x.curb === "right" && KITS.edges.get(x.edge).lanes === 1 && projectOnLane(KITS.lane(x.edge, 0), [x.x, x.y]) > 40,
  );
  const lane = KITS.lane(slot.edge, 0),
    bus = fleet.schoolBuses.add(lane, projectOnLane(lane, [slot.x, slot.y]) - 35, 5);
  assert.ok(!fleet.maybePark() && !bus.parking, "not parking");
  // (a parked car pulling out takes the place of the farthest car once there are too many)
  // (with the car far off, and a car to spare)
  world.ego.x = bus.x + 600;
  world.ego.y = bus.y;
  const car = Object.assign(new Vehicle(slot.x, slot.y, slot.psi, 0), {
    id: "parked_test",
    curb: slot.curb,
    edge: slot.edge,
    slot,
    color: 0,
  });
  world.parked.add(car);
  fleet.target = 0;
  assert.ok(fleet.startPullOut(car), "the parked car pulls out");
  assert.ok(fleet.vehicles.includes(bus), "the school bus is still there");
});

test("without school buses, traffic runs exactly as before", () => {
  setWeather("dry");
  const run = (opts) => {
    const world = new World(KITS, { seed: 2, pedestrians: 20 }),
      fleet = new NpcFleet(world, { count: 20, seed: 2, ...opts });
    for (let k = 0; k < 60 * 30; k++) step({ world, fleet, autopilot: idle });
    return fleet.vehicles.map((v) => `${v.id}:${v.x.toFixed(6)},${v.y.toFixed(6)}`).join(" ");
  };
  assert.equal(run({}), run({ schoolBuses: 0 }));
});

// Flashing reds, set up as the challenge: the school bus coming toward the car on West 2nd Avenue,
// stopped with its reds on, the child beside it. With `still`, nothing starts (the challenge does not
// trigger).
const challenge = CHALLENGES.find((c) => c.id === "school-bus");
const challengeMap = strictMap(challenge.map);
function reds({ back = 60, v = 11, still = false } = {}) {
  const ctx = setupChallenge(challengeMap, challenge);
  const { world, fleet, scenario } = ctx;
  if (still) world.challenge = null;
  const bus = fleet.vehicles.find((n) => isSchoolBus(n));
  const lane = world.map.lane(scenario.start.edge, scenario.start.lane);
  // (the car's front `back` metres short of where it stops for the bus)
  const sFront = projectOnLane(lane, [bus.x + Math.cos(bus.psi) * front(bus), bus.y + Math.sin(bus.psi) * front(bus)]);
  world.placeOnLane(lane, sFront - ONCOMING_M - back - front(world.ego));
  world.ego.v = v;
  world.resetContactHistory();
  world._road = world.roadInfo();
  const child = world.crowd.list.find((c) => c.id === "challenge_child");
  return { ...ctx, bus, child };
}
function projectOnLane(lane, pt) {
  return projectPoint(lane.pts, lane.cum, pt).s;
}

test("challenge: a school bus coming the other way on West 2nd Avenue, its reds on and its arm out", () => {
  const { world, bus, child, scenario } = reds();
  assert.equal(world.map.zoneOnLane(world.map.lane("e131", 0), 60, world.clock)?.zone.kind, "school");
  assert.equal(world.map.edges.get(scenario.start.edge).name, "West 2nd Avenue");
  assert.ok(bus && redsOn(bus) && bus.school.arm && bus.doors, "standing with its reds on");
  assert.equal(
    world.map.edges.get(scenario.schoolBus.edge).from,
    world.map.edges.get(scenario.start.edge).to,
    "on the same street, coming the other way",
  );
  assert.ok(
    child?.child && child.path.some((w) => w.cross?.school === bus.id),
    "a child by its door, to cross in front of it",
  );
  assert.equal(schoolBusRelation(world.ego, bus).relation, "oncoming");
});

function checkStopOutcome(world, gap) {
  const snap = buildSnapshot(world);
  const candidates = sampleCandidates(snap, world);
  simulateAll(candidates, snap, world);
  const stop = candidates.find((c) => c.id === "stop_for_school_bus");
  assert.ok(stop?.eligible, "stop_for_school_bus on offer");
  const atMark = { ...stop, sim: { ...stop.sim, progress_m: snap.school_bus.bumper_to_stop_m, end_speed: 0 } };
  const state = toJevState(snap, [atMark], {});
  assert.ok(state.candidates[0].outcome.endsWith(`ends ${gap} m short of the school bus at 0 m/s`));
  return snap.school_bus;
}

test("the car is told to stop, offered a stop short of the bus, and driving on is rejected", () => {
  const { world } = reds({ back: 40, v: 11 });
  const sb = checkStopOutcome(world, 10);
  assert.ok(sb && sb.lights === "red" && sb.relation === "oncoming", "sensed");
  assert.ok(
    Math.abs(sb.bumper_to_stop_m - 40) < 1 && Math.abs(sb.gap_m - sb.bumper_to_stop_m - ONCOMING_M) < 1e-6,
    "stops 10 m short of its front",
  );
  const { snap: s2, candidates: c2 } = decide(reds({ back: 9, v: 6 }).world);
  const keep = c2.find((c) => c.id === "keep_lane_target");
  assert.ok(keep && keep.reject === "passes_stopped_school_bus", `driving on is rejected (${keep?.reject})`);
  assert.ok(s2.target.v < 7 && s2.target.reasons.includes("school bus stopped, red lights flashing"));
});

test("decision models and LLMs are told about the school bus", () => {
  const { world } = reds({ back: 25, v: 9 });
  const { snap, candidates, eligible } = decide(world);
  const state = toJevState(snap, candidates, {});
  assert.ok(
    state.school_bus?.stop === true && state.school_bus.coming_toward_car === true && state.school_bus.lights === "red",
  );
  assert.ok(
    situationClauses(snap).some(
      (c) => c.includes("red lights flashing") && c.includes("both ways") && c.includes("stop_for_school_bus"),
    ),
  );
  const { questions } = buildQuestions(snap, eligible);
  assert.ok(questions.motion.criteria.stop.includes("school_bus.wait_in_m"));
  assert.ok(questions.vector.criteria.stop_for_school_bus.includes("short of the school bus"));
});

test("a car that cannot stop in time when it first sees the reds is not held", () => {
  const { world } = reds({ back: 4, v: 13 });
  assert.equal(buildSnapshot(world).school_bus, null);
});

test("with its ambers on, the car slows down, ready to stop, but is not held", () => {
  const { world, bus } = reds({ back: 15, v: 10 });
  Object.assign(bus.school, { lights: "amber", phase: "approach" });
  const snap = buildSnapshot(world);
  assert.equal(snap.school_bus?.lights, "amber");
  assert.ok(
    snap.target.v < 9 && snap.target.reasons.includes("school bus about to stop"),
    `target ${snap.target.v.toFixed(1)} m/s`,
  );
  const candidates = sampleCandidates(snap, world);
  simulateAll(candidates, snap, world);
  assert.ok(!candidates.some((c) => c.id === "stop_for_school_bus" || c.reject === "passes_stopped_school_bus"));
  assert.ok(toJevState(snap, candidates, {}).school_bus.about_to_stop);
});

test("a child crosses in front of the bus only while its reds flash and what is coming can stop", () => {
  const { world, bus, child } = reds({ back: 4, v: 12, still: true });
  const cross = child.path.find((w) => w.cross).cross;
  assert.ok(!world.crowd.mayCross(cross, world.t), "the car is too close to stop: wait");
  world.ego.v = 0;
  assert.ok(world.crowd.mayCross(cross, world.t), "it has stopped");
  Object.assign(bus.school, { lights: null, phase: "leaving" });
  bus.v = 3;
  assert.ok(!world.crowd.mayCross(cross, world.t), "not once the reds are off and the bus moves off");
});

test("the audit: passing it at speed fails to yield, once", () => {
  const { world, fleet } = reds({ back: 50, v: 11, still: true });
  const ctx = { world, fleet, autopilot: idle };
  const failed = [];
  for (let k = 0; k < 60 * 8; k++) {
    step(ctx, { throttle: world.ego.v < 11 ? 0.5 : 0, brake: 0, steer: 0 });
    for (const e of world.events) if (e.type === "failed_to_yield") failed.push(e.to);
  }
  assert.deepEqual(failed, ["school bus"]);
});

test("Rules stops short of the bus coming the other way, waits for the child and the reds, then goes on", () => {
  const ctx = setupChallenge(challengeMap, challenge),
    { world, fleet } = ctx;
  const bus = fleet.vehicles.find(isSchoolBus);
  let stoppedAt = null,
    minGap = Infinity,
    wentOnWithReds = false,
    crossedInFront = false,
    passed = false,
    moving = false;
  for (let k = 0; k < 60 * 70 && !passed && ctx.autopilot.enabled; k++) {
    step(ctx);
    const r = schoolBusRelation(world.ego, bus);
    if (world.ego.v > 1) moving = true;
    if (r && redsOn(bus)) {
      minGap = Math.min(minGap, r.ahead_m);
      if (moving && Math.abs(world.ego.v) < 0.1 && stoppedAt === null) stoppedAt = r.ahead_m;
      if (stoppedAt !== null && world.ego.v > 0.5) wentOnWithReds = true;
    }
    const child = world.crowd.list.find((p) => p.id === "challenge_child");
    if (child?.crossing) crossedInFront = true;
    if (!r || r.ahead_m < -SCHOOL_BUS.length) passed = true;
  }
  assert.ok(
    stoppedAt !== null && stoppedAt > ONCOMING_M - 2 && stoppedAt < ONCOMING_M + 2,
    `stopped ${stoppedAt?.toFixed(1)} m short of its front`,
  );
  assert.ok(minGap > ONCOMING_M - 2, "and never closer while its reds flashed");
  assert.ok(!wentOnWithReds, "it waited for the reds to go off");
  assert.ok(crossedInFront, "the child crossed in front of the bus");
  assert.ok(passed, "then it went on past the bus");
  assertFields(world.violations, { failed_to_yield: 0, collisions: 0 });
});

test("Rules stops behind a school bus that stops in its lane, and follows it once it moves off", () => {
  const { world, fleet, lane, bus, busS } = standing({ end: "hi" });
  const startS = busS - SCHOOL_BUS.rearOverhang - 70;
  assert.ok(startS > 1, "room behind it");
  world.placeOnLane(lane, startS);
  world.ego.v = 10;
  world.resetContactHistory();
  // (a route straight on along the street)
  world.route = new Route(routeFromLanes(KITS, [lane], startS, lane.length - 5), KITS, world.ego.spec);
  const autopilot = new Autopilot(world);
  autopilot.setBrain("rules");
  autopilot.setEnabled(true);
  const ctx = { world, fleet, autopilot };
  for (let k = 0; k < 60; k++) step(ctx); // Bring the bus within sensing range.
  assert.equal(checkStopOutcome(world, 5).relation, "behind");
  checkWait(ctx, bus, world.ego, 5);
  assert.ok(bus.v > 1, "the bus moved off");
  assertFields(world.violations, { failed_to_yield: 0, collisions: 0 });
});

test("a checkpoint and restore brings back the children that had gone home", () => {
  const ctx = setupChallenge(challengeMap, challenge);
  const recorder = new DriveRecorder();
  recorder.record({ world: ctx.world, fleet: ctx.fleet, autopilot: ctx.autopilot, drive: {}, clock: {} }, true);
  const before = ctx.world.crowd.list.map((p) => p.id);
  ctx.world.crowd.list.length = 0;
  const target = {
    world: ctx.world,
    fleet: ctx.fleet,
    autopilot: ctx.autopilot,
    clock: { setHour() {}, update() {} },
    setDrive() {},
  };
  recorder.restore(0, target);
  assert.deepEqual(
    target.world.crowd.list.map((p) => p.id),
    before,
  );
});

process.exit(0);
