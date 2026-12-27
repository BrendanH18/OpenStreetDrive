// Stopping for passengers boarding a streetcar in The Annex (Ontario HTA s. 166).
import assert, { assertFields } from "./safe_assert.mjs";
import { names, strictMap, v1Map } from "./drive_lab_maps.mjs";
import { test } from "./named_checks.mjs";
const { cumulative } = await import("../static/js/map/mapdata.js");
const { decide } = await import("./drive_checks.mjs");
const { World } = await import("../static/js/sim/world.js");
const { NpcFleet } = await import("../static/js/sim/npc.js");
const { Vehicle, STREETCAR } = await import("../static/js/sim/vehicle.js");
const { setWeather } = await import("../static/js/sim/weather.js");
const { runUntil, stepWithInput: step } = await import("./drive_steps.mjs");
const { obbOverlap } = await import("../static/js/sim/collision.js");
const {
  DOOR_M,
  HOLD_M,
  STOP_M,
  SIDE_M,
  IN_LANE_M,
  canStopFor,
  doorPoints,
  doorsOpen,
  isStreetcar,
  streetcarHold,
  streetcarRelation,
} = await import("../static/js/sim/streetcar.js");
const { buildSnapshot } = await import("../static/js/brain/sensors.js");
const { featureObstacle } = await import("../static/js/sim/features/index.js");
const { sampleCandidates, simulateAll } = await import("../static/js/brain/candidates.js");
const { toJevState, buildQuestions, situationClauses } = await import("../static/js/brain/state.js");
const { CHALLENGES } = await import("../static/js/lab/challenges.js");
const { queueCar } = await import("../static/js/lab/challenges/shared/kit.js");
const { setupChallenge } = await import("../static/js/lab/evaluation.js");
const { DriveRecorder } = await import("../static/js/lab/recorder.js");

const ANNEX = v1Map(names.toronto);
const idle = { enabled: false, step() {} };
const front = (v) => {
  const spec = v.spec || v;
  return spec.length - spec.rearOverhang;
};
const doorGap = (car, tram) => DOOR_M - tram.spec.rearOverhang - tram.toLocal(car.x, car.y).ahead - front(car);

test("The Annex's 511 Bathurst runs both ways along Bathurst Street, in the inner lane, stopping at Lennox and Harbord", () => {
  const trams = ANNEX.transit.routes.filter((r) => r.mode === "tram");
  assert.deepEqual(
    trams.map((r) => r.ref),
    ["511", "511"],
  );
  const directions = trams.map((route) => {
    assert.equal(route.runs.length, 1);
    const run = route.runs[0];
    assert.equal(run.lane, 0);
    assert.ok(run.length > 700, `${route.name}: ${run.length} m`);
    for (const id of run.edges) assert.equal(ANNEX.edges.get(id).name, "Bathurst Street");
    for (let i = 1; i < run.edges.length; i++)
      assert.equal(ANNEX.edges.get(run.edges[i - 1]).to, ANNEX.edges.get(run.edges[i]).from, "joined end to end");
    return run.stops.map((st) => ANNEX.transit.stops.find((x) => x.id === st.id).name).join(" → ");
  });
  assert.deepEqual(directions.sort(), ["Harbord Street → Lennox Street", "Lennox Street → Harbord Street"]);
  // (the bus routes are as they were)
  assert.equal(ANNEX.transit.routes.filter((r) => r.mode !== "tram").length, 15);
});

// A straight path along +x and a streetcar on it.
const PATH = {
  pts: [
    [0, 0],
    [300, 0],
  ],
};
PATH.cum = cumulative(PATH.pts);
const tramAt = (x, y, psi = 0) =>
  Object.assign(new Vehicle(x, y, psi, 0, STREETCAR), {
    kind: "streetcar",
    id: "sc",
    transit: { doors: true, departures: 0, phase: "dwell" },
  });

test("who stops, and where: beside it, 4 m behind its rear doors; behind it in its lane, 4 m behind it", () => {
  // (the path 3.5 m right of its centreline: the lane beside it, on the curb side)
  const beside = tramAt(100, 3.5),
    h = streetcarHold(PATH.pts, PATH.cum, 20, beside);
  const rear = 100 - STREETCAR.rearOverhang;
  assert.ok(h.beside && Math.abs(h.gap_m - (rear - 20)) < 1e-6, "its rear, along the path");
  assert.ok(Math.abs(h.stop_m - (rear + DOOR_M - STOP_M - 20)) < 1e-6, "4 m behind its rear doors");
  const behind = streetcarHold(PATH.pts, PATH.cum, 20, tramAt(100, 0));
  assert.ok(!behind.beside && Math.abs(behind.stop_m - (rear - STOP_M - 20)) < 1e-6, "4 m behind it in its lane");
  // not on the far side from its riders, nor coming the other way, nor once past where it must stop
  assert.equal(streetcarHold(PATH.pts, PATH.cum, 20, tramAt(100, -3.5)), null, "the lane on its left");
  assert.equal(streetcarHold(PATH.pts, PATH.cum, 20, tramAt(100, 3.5, Math.PI)), null, "coming the other way");
  assert.equal(streetcarHold(PATH.pts, PATH.cum, 20, tramAt(100, SIDE_M + 2)), null, "a street over");
  assert.ok(streetcarHold(PATH.pts, PATH.cum, rear + 1, beside).stop_m < 0, "just past where it stops, still held");
  assert.equal(streetcarHold(PATH.pts, PATH.cum, rear + DOOR_M + 0.1, beside), null, "not once level with its doors");
  // (the audit and the HUD, by where the driver is now)
  const car = new Vehicle(40, -3.5, 0, 10),
    r = streetcarRelation(car, tramAt(100, 0));
  assert.ok(
    r.beside &&
      Math.abs(r.right_m - 3.5) < 1e-6 &&
      Math.abs(r.ahead_m - (rear + DOOR_M - STOP_M - 40 - front(car))) < 1e-6,
  );
  assert.ok(Math.abs(streetcarRelation(new Vehicle(40, 0.5, 0, 10), tramAt(100, 0)).right_m) < IN_LANE_M);
});

// A free drive with streetcars, the car far off so that nothing is taken off for being near it.
function soak(seconds, { seed = 3, count = 25, streetcars = true, buses = true } = {}) {
  setWeather("dry");
  const world = new World(ANNEX, { seed, pedestrians: 30, buses });
  world.ego.x = -3000;
  world.ego.y = -3000;
  const fleet = new NpcFleet(world, { count, bikes: 6, seed, buses, streetcars });
  const log = {
    stops: new Set(),
    off: new Set(),
    on: new Set(),
    outOfLane: 0,
    hits: new Set(),
    passes: [],
    early: [],
    spawned: new Set(),
  };
  const ctx = { world, fleet, autopilot: idle };
  const seen = new Map();
  for (let k = 0; k < 60 * seconds; k++) {
    step(ctx);
    for (const car of fleet.streetcars.list) {
      log.spawned.add(car.id);
      const t = car.transit,
        pe = car.path.currentEdge();
      if (pe.lane !== 0 || Math.abs(t.shift) > 1e-9) log.outOfLane++;
      for (const o of [...fleet.vehicles, ...world.crowd.list])
        if (o !== car && obbOverlap(car.obb(), o.obb(), 0)) log.hits.add(`${car.id}/${o.id}`);
      // nobody owing it gets past its rear doors while they are open
      if (!doorsOpen(car)) continue;
      const key = `${car.id}:${t.departures}`;
      log.stops.add(key);
      for (const n of fleet.vehicles) {
        if (n === car || n.kind === "ambulance" || n.kind === "fire_truck") continue;
        const r = streetcarRelation(n, car);
        if (!r || r.right_m < -IN_LANE_M || r.right_m > SIDE_M || r.behind_m > 90) continue;
        const id = `${key}:${n.id}`;
        if (!seen.has(id)) seen.set(id, canStopFor(n.v, r.ahead_m));
        if (seen.get(id) && r.ahead_m <= HOLD_M - STOP_M && n.v > 1) {
          log.passes.push(`${n.id} past ${key}`);
          seen.set(id, false);
        }
      }
    }
    for (const p of world.crowd.list) {
      if (!p.streetcar) continue;
      (p.boarding ? log.on : log.off).add(p.id);
      // (a rider steps into the street only with the doors open)
      const car = fleet.vehicles.find((v) => v.id === p.streetcar);
      if (p.crossing && p.boarding && !doorsOpen(car)) log.early.push(p.id);
    }
  }
  return { world, fleet, log };
}
const free = soak(300);

test("in a free drive streetcars keep to their track, stop with their doors open, and are replaced", () => {
  const { fleet, log } = free;
  assert.equal(log.outOfLane, 0, "always in the lane their track is laid in");
  assert.ok(log.stops.size >= 3, `${log.stops.size} stops in 5 minutes`);
  assert.ok(log.spawned.size >= 4, `${log.spawned.size} streetcars came and went`);
  assert.ok(fleet.streetcars.list.length <= 2 && fleet.streetcars.list.every((c) => c.transit.tram), "two at a time");
  assert.ok(fleet.buses.list.every((b) => !b.transit.tram));
  assert.deepEqual([...log.hits], [], "they hit nothing");
});

test("riders get off and on across the lane beside it, only while its doors are open", () => {
  const { log } = free;
  assert.ok(log.off.size >= 2 && log.on.size >= 2, `${log.off.size} off, ${log.on.size} on`);
  assert.deepEqual(log.early, []);
});

test("without streetcars, traffic runs exactly as before", () => {
  setWeather("dry");
  const run = (opts) => {
    const world = new World(ANNEX, { seed: 2, pedestrians: 20, buses: true }),
      fleet = new NpcFleet(world, { count: 20, seed: 2, buses: true, ...opts });
    for (let k = 0; k < 60 * 30; k++) step({ world, fleet, autopilot: idle });
    return fleet.vehicles.map((v) => `${v.id}:${v.x.toFixed(6)},${v.y.toFixed(6)}`).join(" ");
  };
  assert.equal(run({}), run({ streetcars: false }));
});

// Behind the doors, set up as the challenge: the streetcar at its stop on Bathurst Street, doors open,
// the rider at the curb abreast of its rear doors. `back`: the car's front that far short of where it
// stops; with `still`, nothing starts.
const challenge = CHALLENGES.find((c) => c.id === "streetcar");
const challengeMap = strictMap(challenge.map);
function doors({ back = 40, v = 11, still = false } = {}) {
  const ctx = setupChallenge(challengeMap, challenge);
  const { world, fleet, scenario } = ctx;
  if (still) world.challenge = null;
  const tram = fleet.vehicles.find(isStreetcar);
  const lane = world.map.lane(scenario.start.edge, scenario.start.lane);
  const r = streetcarRelation(world.ego, tram);
  world.placeOnLane(lane, scenario.start.s + r.ahead_m - back);
  world.ego.v = v;
  world.resetContactHistory();
  world._road = world.roadInfo();
  return { ...ctx, tram, rider: world.crowd.list.find((p) => p.id === "challenge_rider") };
}

test("stoppable traffic waits behind the open doors and passes once they shut", () => {
  assert.deepEqual(free.log.passes, []);
  const { world, fleet, tram, scenario } = doors({ back: 70, v: 0, still: true });
  const ctx = { world, fleet, autopilot: idle };
  const { edge, lane, s } = scenario.start;
  const id = queueCar(world.map, fleet, fleet.random, world.map.lane(edge, lane), s + 35, 1, []);
  const car = fleet.vehicles.find((n) => n.id === id);
  Object.assign(car, { v: 8, frozen: 0 });
  assert.ok(doorGap(car, tram) > 35, "ample room to stop from 8 m/s");
  let waiting = 0;
  for (let k = 0; k < 60 * 12; k++) {
    step(ctx);
    const gap = doorGap(car, tram);
    assert.ok(doorsOpen(tram) && gap > 2, `front ${gap.toFixed(1)} m from the open doors`);
    if (gap < 8 && car.v < 0.1) waiting++;
  }
  assert.ok(waiting >= 60, "the follower reached the stop and waited at least a second");
  tram.transit.doors = tram.doors = false;
  tram.frozen = 1e6;
  assert.ok(runUntil(ctx, () => doorGap(car, tram) < 0, 8));
});

test("challenge: a 511 at its stop on Bathurst Street in the lane beside the car, doors open, a rider at the curb", () => {
  const { world, tram, rider, scenario } = doors();
  assert.equal(world.map.pack.crossings.crossings_version, "2");
  assert.equal(world.map.edges.get(scenario.start.edge).name, "Bathurst Street");
  assert.ok(tram && doorsOpen(tram) && tram.ref === "511" && tram.v === 0, "standing with its doors open");
  assert.ok(scenario.start.lane === world.map.edges.get(scenario.start.edge).lanes - 1, "the car in the curb lane");
  const r = streetcarRelation(world.ego, tram);
  assert.ok(r.beside && r.ahead_m > 0, "beside its track, behind it");
  assert.ok(rider?.held && rider.path[0].cross.streetcar === tram.id, "a rider waiting to walk out to its doors");
  const door = doorPoints(tram)[3];
  assert.ok(Math.hypot(rider.path[0].p[0] - door[0], rider.path[0].p[1] - door[1]) < 1e-6, "to its rear doors");
});

test("the car is told to stop, offered a stop behind the doors, and driving on is rejected", () => {
  const { world } = doors({ back: 40, v: 11 });
  const snap = buildSnapshot(world),
    sc = snap.streetcar;
  assert.ok(sc?.doors && sc.beside, "sensed");
  assert.ok(
    Math.abs(sc.bumper_to_stop_m - 40) < 1,
    `stops 4 m behind its rear doors (${sc.bumper_to_stop_m.toFixed(1)} m)`,
  );
  const candidates = sampleCandidates(snap, world);
  simulateAll(candidates, snap, world);
  const stop = candidates.find((c) => c.id === "stop_for_streetcar");
  assert.ok(stop?.eligible, "stop_for_streetcar on offer");
  const atMark = { ...stop, sim: { ...stop.sim, progress_m: sc.bumper_to_stop_m, end_speed: 0 } };
  for (const beside of [true, false]) {
    const state = toJevState({ ...snap, streetcar: { ...sc, beside } }, [atMark], {});
    const landmark = beside ? "rear doors" : "rear";
    assert.ok(state.candidates[0].outcome.endsWith(`ends 4 m short of the streetcar's ${landmark} at 0 m/s`));
  }
  const { snap: s2, candidates: c2 } = decide(doors({ back: 6, v: 5 }).world);
  const keep = c2.find((c) => c.id === "keep_lane_target");
  assert.ok(keep && keep.reject === "passes_streetcar_doors", `driving on is rejected (${keep?.reject})`);
  assert.ok(s2.target.v < 6 && s2.target.reasons.includes("streetcar stopped, doors open"));
});

test("decision models and LLMs are told about the streetcar", () => {
  const { world } = doors({ back: 25, v: 9 });
  const { snap, candidates, eligible } = decide(world);
  const state = toJevState(snap, candidates, {});
  assert.ok(
    state.streetcar?.doors_open === true &&
      state.streetcar.stop === true &&
      state.streetcar.beside_it === true &&
      state.streetcar.route === "511",
  );
  assert.ok(
    situationClauses(snap).some(
      (c) => c.includes("doors open") && c.includes("2 m of its rear doors") && c.includes("stop_for_streetcar"),
    ),
  );
  const { questions } = buildQuestions(snap, eligible);
  assert.ok(questions.motion.criteria.stop.includes("streetcar.wait_in_m"));
  assert.ok(questions.vector.criteria.stop_for_streetcar.includes("rear doors"));
});

test("a car that cannot stop in time when it first sees the doors open is not held", () => {
  const { world } = doors({ back: 4, v: 13 });
  assert.equal(buildSnapshot(world).streetcar, null);
});

test("slowing for its stop, the car slows down, ready to stop, but is not held", () => {
  // (close enough that it, not the school zone's 30 km/h there, slows the car)
  const { world, tram } = doors({ back: 8, v: 7 });
  Object.assign(tram.transit, { phase: "in", doors: false });
  tram.doors = false;
  const snap = buildSnapshot(world);
  assert.ok(snap.streetcar?.stopping && !snap.streetcar.doors);
  assert.ok(
    snap.target.v < 7 && snap.target.reasons.includes("streetcar stopping"),
    `target ${snap.target.v.toFixed(1)} m/s (${snap.target.reasons})`,
  );
  const candidates = sampleCandidates(snap, world);
  simulateAll(candidates, snap, world);
  assert.ok(!candidates.some((c) => c.id === "stop_for_streetcar" || c.reject === "passes_streetcar_doors"));
  assert.ok(toJevState(snap, candidates, {}).streetcar.stopping);
});

test("a rider steps into the street only with the doors open and what is coming able to stop", () => {
  const { world, tram, rider } = doors({ back: 3, v: 12, still: true });
  const cross = rider.path[0].cross;
  assert.ok(!world.crowd.mayCross(cross, world.t), "the car is too close to stop: wait");
  world.ego.v = 0;
  assert.ok(world.crowd.mayCross(cross, world.t), "it has stopped");
  tram.transit.doors = false;
  assert.ok(!world.crowd.mayCross(cross, world.t), "not to get on once the doors have shut");
});

test("its doors never close with a rider in the street", () => {
  const { world, fleet, tram } = doors({ back: 60, v: 0, still: true });
  Object.assign(tram.transit, { held: false, t: 100, dwell: 0, off: 0, on: 0 });
  const e = world.map.edges.get(tram.path.currentEdge().id);
  const rider = world.crowd.rideOff(tram, e, () => 0.5);
  rider.crossing = rider.path[0].cross;
  const ctx = { world, fleet, autopilot: idle };
  for (let k = 0; k < 60 * 10 && rider.crossing; k++) {
    step(ctx);
    if (rider.crossing) assert.ok(doorsOpen(tram), "open while the rider crosses");
  }
  for (let k = 0; k < 60 * 5 && doorsOpen(tram); k++) step(ctx);
  assert.ok(!doorsOpen(tram), "and shut once they are across");
});

test("the audit: passing its open doors at speed fails to yield, once", () => {
  const { world, fleet } = doors({ back: 50, v: 11, still: true });
  const ctx = { world, fleet, autopilot: idle };
  const failed = [];
  for (let k = 0; k < 60 * 8; k++) {
    step(ctx, { throttle: world.ego.v < 11 ? 0.5 : 0, brake: 0, steer: 0 });
    for (const e of world.events) if (e.type === "failed_to_yield") failed.push(e.to);
  }
  assert.deepEqual(failed, ["streetcar"]);
});

// The challenge, driven by Rules, with the streetcar's doors open (as authored) or shut.
function drive({ shut = false } = {}) {
  setWeather("dry");
  const ctx = setupChallenge(challengeMap, challenge),
    { world, fleet } = ctx;
  const tram = fleet.vehicles.find(isStreetcar);
  const { x, y, psi } = tram;
  const along = (v) => (v.x - x) * Math.cos(psi) + (v.y - y) * Math.sin(psi);
  if (shut) {
    Object.assign(tram.transit, { doors: false, phase: "drive" });
    tram.doors = false;
    tram.frozen = 1e6;
  }
  let stoppedAt = null,
    minGap = Infinity,
    crossed = false,
    boardedAt,
    closedAt,
    departed = false,
    moving = false,
    speedAtTrigger = null;
  for (let k = 0; k < 60 * 60 && ctx.autopilot.enabled; k++) {
    step(ctx);
    if (world.ego.v > 1) moving = true;
    if (world.challenge.triggered && speedAtTrigger === null) speedAtTrigger = world.ego.v;
    if (doorsOpen(tram)) {
      const gap = doorGap(world.ego, tram);
      minGap = Math.min(minGap, gap);
      if (moving && Math.abs(world.ego.v) < 0.1 && stoppedAt === null) stoppedAt = gap;
    } else {
      closedAt ??= world.t;
      if (tram.v > 0.5 && along(tram) > 1) departed = true;
    }
    const rider = world.crowd.list.find((p) => p.id === "challenge_rider");
    if (rider?.crossing) crossed = true;
    if (world.challenge.triggered && !rider) boardedAt ??= world.t;
    if (world.violations.collisions || (departed && along(world.ego) > front(tram))) break;
  }
  const pastStop = along(world.ego) > front(tram);
  const hit = world.events.find((e) => e.type === "collision")?.with;
  return { world, stoppedAt, minGap, crossed, boardedAt, closedAt, departed, pastStop, hit, speedAtTrigger };
}

test("Rules stops behind the open doors, never within 2 m of them, lets the rider cross, and goes on once they shut", () => {
  const { world, stoppedAt, minGap, crossed, boardedAt, closedAt, departed, pastStop } = drive();
  assert.ok(stoppedAt > 2 && stoppedAt < STOP_M + 2.5, `stopped ${stoppedAt?.toFixed(1)} m behind the doors`);
  assert.ok(minGap > 2, `never within 2 m of them while they were open (${minGap.toFixed(1)} m)`);
  assert.ok(crossed && boardedAt > 0, "the rider crossed in front of the car and got on");
  assert.ok(Math.abs(closedAt - boardedAt - 4) < 2 / 60, "the doors stayed open four more seconds");
  assert.ok(departed, "the streetcar moved off with its doors shut");
  assert.ok(pastStop, "the car drove beyond the front of the original stop");
  assertFields(world.violations, { failed_to_yield: 0, collisions: 0 });
});

test("with the doors shut, Rules comes by at the limit and the rider who steps out is hit", () => {
  const { world, speedAtTrigger, hit } = drive({ shut: true });
  assert.ok(speedAtTrigger > 10, `at ${(speedAtTrigger * 3.6).toFixed(0)} km/h when they step out`);
  assert.equal(world.violations.collisions, 1);
  assert.equal(hit, "challenge_rider");
});

test("a collision with a streetcar's front section is found, 25 m from its reference point", () => {
  setWeather("dry");
  const world = new World(ANNEX, { seed: 1, parked: 0, pedestrians: 0 });
  const fleet = new NpcFleet(world, { count: 0, bikes: 0, seed: 1 });
  world.ego.x = 23;
  world.ego.y = 0;
  world.ego.psi = 0;
  const tram = Object.assign(tramAt(0, 0), { id: "streetcar_test" });
  fleet.vehicles.push(tram);
  assert.ok(obbOverlap(world.ego.obb(), tram.obb(), 0), "the car is in its front section");
  assert.ok(world.obstaclesNear(world.ego.x, world.ego.y, 12).includes(tram), "found near the car");
  world.audit(1 / 60, {});
  assert.equal(world.violations.collisions, 1);
});

test("a checkpoint and restore brings back the streetcar's riders", () => {
  const ctx = setupChallenge(challengeMap, challenge);
  const recorder = new DriveRecorder();
  recorder.record({ world: ctx.world, fleet: ctx.fleet, autopilot: ctx.autopilot, drive: {}, clock: {} }, true);
  const before = ctx.world.crowd.list.map((p) => p.id),
    tram = ctx.fleet.vehicles.find(isStreetcar).id;
  ctx.world.crowd.list.length = 0;
  ctx.fleet.vehicles.length = 0;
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
  assert.ok(doorsOpen(target.fleet.vehicles.find((v) => v.id === tram)), "the streetcar, doors open");
  assert.ok(target.fleet.streetcars.list.some((v) => v.id === tram));
});

test("a streetcar keeps to its track: no easing round what stands at the kerb, no pulling over", () => {
  const { tram } = doors();
  const descriptor = featureObstacle(tram);
  assert.equal(descriptor?.ownLane, true, "keeps its own lane past a bus standing at its stop");
  assert.equal(descriptor?.onTrack, true, "never pulls over for an emergency vehicle");
});

process.exit(0);
