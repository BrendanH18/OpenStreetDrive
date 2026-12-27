// Check yielding to buses leaving a stop under BC MVA s. 169.1.
import fs from "node:fs";
import { test } from "./named_checks.mjs";
import { parkingPack, resample } from "./junction_fixtures.mjs";
import assert, { assertFields } from "./safe_assert.mjs";
const { MapData, joinLanes } = await import("../static/js/map/mapdata.js");
const { Route } = await import("../static/js/map/route.js");
const { World } = await import("../static/js/sim/world.js");
const { Vehicle, CAR } = await import("../static/js/sim/vehicle.js");
const { setWeather } = await import("../static/js/sim/weather.js");
const { stepWorld } = await import("../static/js/sim/step.js");
const { buildSnapshot } = await import("../static/js/brain/sensors.js");
const { sampleCandidates, simulateAll } = await import("../static/js/brain/candidates.js");
const { toJevState, buildQuestions, situationClauses } = await import("../static/js/brain/state.js");
const { driveForYields } = await import("./drive_checks.mjs");
const { NpcFleet, NpcPath } = await import("../static/js/sim/npc.js");
const { StopMemory } = await import("../static/js/sim/signals.js");
const { obbOverlap } = await import("../static/js/sim/collision.js");
const { busHasRightOfWay, busStopFront, busYield, busZones, curbShift, isBus } = await import(
  "../static/js/sim/bus.js"
);
// One street, West Street, crossing North Street at the origin: one lane each way 3.2 m wide with a
// 2.1 m parking lane, arms 200 m long. A bus route runs east along it with a stop 120 m along the
// western arm (80 m short of the junction).
const ARM = 200,
  HALF = 1.6;
function junction({ limit = 11.1, stopAt = 120 } = {}) {
  const transit = {
    routes: [
      {
        id: "r1",
        ref: "9",
        name: "Boundary",
        runs: [{ edges: ["w_in", "e_out"], length: 400, stops: [{ id: "s1", edge: "w_in", s: stopAt }] }],
      },
    ],
    stops: [{ id: "s1", name: "West St at Test", x: -ARM + stopAt, y: -6.4 }],
  };
  const map = new MapData({ ...parkingPack(ARM, { limit }), transit });
  const routeData = {
    id: "east",
    polyline: resample(joinLanes(map.lane("w_in", 0).pts, map.lane("e_out", 0).pts)),
    edges: ["w_in", "e_out"],
    turns: [],
    start_s: 0,
    goal_s: 380,
  };
  return { map, routeData };
}
const FRONT = CAR.length - CAR.rearOverhang;
const J = junction();

// The car with its front at x = `front` going east at `v` along West Street, and a bus `busAt`
// metres along the western arm (its rear axle), on its route.
function setup({ front = -190, v = 0, busAt = 60, j = J, buses = true } = {}) {
  setWeather("dry");
  const world = new World(j.map, { parked: 0, pedestrians: 0, buses });
  Object.assign(world.ego, { x: front - FRONT, y: -HALF, psi: 0, v });
  world.resetContactHistory();
  world.route = new Route(j.routeData, j.map);
  world.destination = world.route.endPoint();
  const fleet = new NpcFleet(world, { count: 0, bikes: 0, seed: 3 });
  const bus = busAt === null ? null : fleet.buses.spawn(0, fleet.buses.runs()[0], busAt);
  world._road = world.roadInfo();
  return { world, fleet, bus };
}
const idle = { enabled: false, step() {} };
const step = (world, fleet) => stepWorld({ world, fleet, autopilot: idle, input: {} }, 1 / 60, world.t * 1000);
// Run until the bus reaches `phase` (or `seconds` pass); returns whether it did.
function until(world, fleet, bus, phase, seconds = 60, each = () => {}) {
  for (let k = 0; k < seconds * 60; k++) {
    step(world, fleet);
    each(world);
    if (bus.transit.phase === phase) return true;
  }
  return false;
}
function atDeparture(j = J) {
  const { world, fleet, bus } = setup({ j });
  assert.ok(until(world, fleet, bus, "leaving", 80), "at its stop, done");
  return { world, fleet, bus };
}

test("a stop's bus stands 1 m past its sign, clear of the junction behind it and short of the one ahead", () => {
  const m = J.map;
  assert.ok(Math.abs(busStopFront(m, "w_in", 120) - 121) < 1e-9, "1 m past the sign");
  // (the far side of a junction: its rear clear of the crossing street, 5.3 m, plus a metre)
  assert.ok(Math.abs(busStopFront(m, "e_out", 2) - (5.3 + 12.2 + 1)) < 1e-9, "far side, rear clear of the junction");
  assert.ok(busStopFront(m, "w_in", 196) === null, "no room before the junction ahead");
  assert.ok(
    Math.abs(curbShift(m.edges.get("w_in"), 0) - (5.3 - 1.6 - 1.275 - 0.3)) < 1e-9,
    "into the parking lane, 0.3 m off the curb",
  );
  const zones = busZones(m).get("w_in");
  assert.ok(
    zones.length === 1 && Math.abs(zones[0][0] - (121 - 12.2 - 10)) < 1e-9 && Math.abs(zones[0][1] - 124) < 1e-9,
    "a bus zone around it",
  );
});

test("nobody parks in a bus zone when buses run, and parking is as before when they don't", () => {
  const before = new World(J.map, { pedestrians: 0 }),
    off = new World(J.map, { pedestrians: 0, buses: false }),
    on = new World(J.map, { pedestrians: 0, buses: true });
  const key = (w) => w.parked.list.map((c) => `${c.x.toFixed(3)},${c.y.toFixed(3)}`).join(";");
  assert.ok(key(before) === key(off) && before.parked.slots.length === off.parked.slots.length);
  const inZone = (w) =>
    w.parked.slots.filter((s) => s.edge === "w_in" && s.curb === "right" && s.x > -ARM + 98 && s.x < -ARM + 124).length;
  assert.ok(inZone(off) > 0, "bays there without buses");
  assert.ok(inZone(on) === 0, "none in the bus zone with buses");
});

test("a bus signals, pulls in to the curb, waits with its doors open, signals left and pulls out", () => {
  const { world, fleet, bus } = setup();
  assert.ok(bus && isBus(bus) && bus.transit.stops.length === 1, "placed on its run with its stop ahead");
  let signalledRight = false;
  assert.ok(until(world, fleet, bus, "in", 40), "approaches its stop");
  assert.ok(
    until(world, fleet, bus, "dwell", 40, () => {
      signalledRight ||= bus.signal === "right";
    }),
    "stops",
  );
  assert.ok(signalledRight, "signalling right as it pulls in");
  const sFront = bus.x + bus.spec.length - bus.spec.rearOverhang + ARM;
  assert.ok(Math.abs(sFront - 121) < 2.5, `front at the stop (${sFront.toFixed(1)} m along)`);
  const shift = -bus.y - HALF;
  assert.ok(shift > 1.8 && shift < 2.2, `pulled in to the curb (${shift.toFixed(2)} m)`);
  assert.ok(bus.doors === true, "doors open");
  const dwellStart = world.t;
  assert.ok(until(world, fleet, bus, "leaving", 30), "done at the stop");
  const dwell = world.t - dwellStart;
  assert.ok(dwell >= 10 - 0.05 && dwell <= 25 + 0.05, `waits 10 to 25 s (${dwell.toFixed(1)})`);
  assert.ok(bus.doors === false && bus.signal === "left", "doors shut, signalling left");
  const leaveStart = world.t;
  assert.ok(until(world, fleet, bus, "out", 10), "pulls out");
  assert.ok(
    world.t - leaveStart >= 2 - 1e-6 && world.t - leaveStart < 2.2,
    "after signalling for 2 s, with nothing coming",
  );
  assert.ok(until(world, fleet, bus, "drive", 15), "back in its lane");
  // carried past a stop without stopping (held up, say): back into its lane, with no right of way
  const past = setup();
  assert.ok(until(past.world, past.fleet, past.bus, "in", 40), "approaches its stop");
  for (let k = 0; k < 60 * 20 && past.bus.transit.shift < 0.5; k++) step(past.world, past.fleet); // (moving over to the curb)
  past.bus.transit.stop = { ...past.bus.transit.stop, front: 5 };
  step(past.world, past.fleet);
  assert.ok(
    past.bus.transit.phase === "drive" && !busHasRightOfWay(past.bus) && past.bus.transit.departures === 0,
    `no pull-out without a stop (${past.bus.transit.phase}, ${busHasRightOfWay(past.bus)}, ${past.bus.transit.departures})`,
  );
  assert.ok(
    Math.abs(-bus.y - HALF) < 0.3 && bus.v > 2,
    `driving on along its lane (${(-bus.y - HALF).toFixed(2)} m, ${bus.v.toFixed(1)} m/s)`,
  );
});

test("traffic coming up behind lets a bus pulling out go first, and the bus waits for one that can't stop", () => {
  const add = (fleet, x, v) => {
    const car = new Vehicle(x, -HALF, 0, v);
    Object.assign(car, {
      id: `car_${x.toFixed(0)}`,
      v0: 11,
      driver: { aMax: 1.5, b: 2, T: 1.2, s0: 2, react: 0.5, lcRate: 0 },
      stopMem: new StopMemory(),
      frozen: 0,
      waiting: 0,
    });
    car.path = new NpcPath(fleet.map, () => 0.5);
    car.path.start("w_in", 0, x + ARM);
    fleet.vehicles.push(car);
    return car;
  };
  // A distant follower sees the signal start. The other two appear just before the bus can leave.
  for (const [back, v, delay] of [
    [50, 10, 0],
    [20, 11, 1.9],
    [-6, 3, 1.9],
  ]) {
    const { world, fleet, bus } = atDeparture();
    for (let k = 0; k < 60 * delay; k++) step(world, fleet);
    const car = add(fleet, bus.x - bus.spec.rearOverhang - back - FRONT, v);
    // (beside it, it has eased over to pass it)
    if (back < 0) {
      car.nudge = -0.45;
      car.y = -HALF + 0.45;
    }
    const gap = () => bus.x - bus.spec.rearOverhang - (car.x + FRONT);
    let minGap = Infinity;
    const check = () => {
      assert.ok(!obbOverlap(bus.obb(), car.obb()), `${back} m: bus and car touch during ${bus.transit.phase}`);
      minGap = Math.min(minGap, gap());
    };
    check();
    assert.ok(until(world, fleet, bus, "out", 12, check), `${back} m: it pulls out in the end`);
    const cleared = car.x - car.spec.rearOverhang >= bus.x + bus.spec.length - bus.spec.rearOverhang;
    assert.ok(
      cleared || (gap() >= 0 && (car.v < 0.3 || gap() - 2 >= car.v ** 2 / 6 - 1e-6)),
      `${back} m: the car must be clear or able to stop behind (${gap().toFixed(1)} m at ${car.v.toFixed(1)} m/s)`,
    );
    assert.ok(until(world, fleet, bus, "drive", 18, check), `${back} m: it completes the merge`);
    if (back === 50) assert.ok(minGap > 1, `the car stays behind it (${minGap.toFixed(1)} m)`);
  }
  {
    // on a road over 60 km/h, traffic need not yield: the bus waits for a gap
    const fast = junction({ limit: 19.5 });
    const { world, fleet, bus } = atDeparture(fast);
    const rear = bus.x - bus.spec.rearOverhang,
      car = add(fleet, rear - 60 - FRONT, 16);
    assert.ok(busYield(car, bus) === null, "no duty to yield over 60 km/h");
    let outBefore = false;
    for (let k = 0; k < 60 * 3; k++) {
      step(world, fleet);
      outBefore ||= bus.transit.phase === "out";
    }
    assert.ok(!outBefore, "the bus waits for the car");
  }
});

test("a bus never takes a parking bay, and gives way to oncoming traffic turning left before a stop just past the junction", () => {
  {
    // free bays all along its street
    setWeather("dry");
    const world = new World(J.map, { pedestrians: 0, buses: true });
    world.parked.list.slice().forEach((c) => world.parked.remove(c));
    const fleet = new NpcFleet(world, { count: 0, bikes: 0, seed: 3 });
    const bus = fleet.buses.spawn(0, fleet.buses.runs()[0], 20);
    let parks = 0;
    for (let k = 0; k < 60 * 8; k++) {
      if (k % 30 === 0 && fleet.maybePark()) parks++;
      step(world, fleet);
    }
    assert.ok(parks === 0 && !bus.parking && fleet.vehicles.includes(bus), "stays on its route");
  }
  {
    // a run that turns left from West Street onto North Street, with a stop 20 m along it, and a car
    // coming the other way along West Street, due at the junction as the bus gets there
    const j = junction();
    j.map.transit.routes[0].runs = [
      { edges: ["w_in", "n_out"], length: 400, stops: [{ id: "s1", edge: "n_out", s: 20 }] },
    ];
    const { world, fleet, bus } = setup({ j, front: -190, busAt: 150 });
    bus.v = 6;
    const car = new Vehicle(62, HALF, Math.PI, 10);
    Object.assign(car, {
      id: "car_on",
      v0: 10,
      driver: { aMax: 1.5, b: 2, T: 1.2, s0: 2, react: 0.5, lcRate: 0 },
      stopMem: new StopMemory(),
      frozen: 0,
      waiting: 0,
    });
    car.path = new NpcPath(j.map, () => 0.5);
    car.path.start("e_in", 0, ARM - 62, [["w_out", 0]]);
    fleet.vehicles.push(car);
    let entered = false,
      touched = false;
    for (let k = 0; k < 60 * 20; k++) {
      step(world, fleet);
      const bf = bus.x + Math.cos(bus.psi) * (bus.spec.length - bus.spec.rearOverhang);
      // (into the oncoming lane before the car is through)
      if (car.x > -6 && bf > -1 && bus.y > -HALF - 1) entered = true;
      if (obbOverlap(bus.obb(), car.obb())) touched = true;
    }
    assert.ok(
      !entered && !touched,
      `waits for the oncoming car before turning (entered ${entered}, touched ${touched})`,
    );
    assert.ok(
      bus.y > 5 && Math.abs(bus.x - HALF) < 3,
      `then turns onto North Street (${bus.x.toFixed(1)}, ${bus.y.toFixed(1)}, ${bus.transit.phase}, v ${bus.v.toFixed(1)}, psi ${bus.psi.toFixed(2)}, car ${car.x.toFixed(0)},${car.v.toFixed(1)}, t ${world.t.toFixed(1)})`,
    );
  }
});

// The car on its route, `front` along West Street (x), behind a bus at its stop that is about to
// signal; runs Rules closed loop.
function drive(world, fleet, seconds, each) {
  const out = { failed: 0 };
  out.arrived = driveForYields(world, fleet, seconds, out, each, {});
  return out;
}

test("the car sees a bus signalling ahead, is told to let it out, and models get it", () => {
  const { world, bus } = atDeparture();
  // (the car 20 m behind it at 7 m/s)
  const rear = bus.x - bus.spec.rearOverhang;
  Object.assign(world.ego, { x: rear - 20 - FRONT, y: -HALF, psi: 0, v: 7 });
  world.resetContactHistory();
  const snap = buildSnapshot(world);
  assert.ok(snap.bus && snap.bus.id === bus.id && snap.bus.ref === "9", "sensed");
  assert.ok(
    Math.abs(snap.bus.bumper_to_stop_m - 18) < 0.5,
    `stops 2 m behind it (${snap.bus.bumper_to_stop_m.toFixed(1)} m)`,
  );
  const candidates = sampleCandidates(snap, world);
  simulateAll(candidates, snap, world);
  const yieldTo = candidates.find((c) => c.id === "yield_to_bus");
  assert.ok(yieldTo?.eligible, "a candidate that stops behind it");
  assert.ok(
    candidates.filter((c) => c.eligible && c.law.kind === "lane").every((c) => c.sim.progress_m < 18 + 1.5),
    "nothing eligible carries on past it",
  );
  assert.ok(
    candidates.some((c) => c.reject === "fails_to_yield_to_bus"),
    `carrying on is rejected (${candidates.map((c) => `${c.id}:${c.reject}:${c.sim.progress_m.toFixed(1)}`).join(" ")})`,
  );
  const state = toJevState(snap, candidates);
  assert.ok(state.bus_pulling_out?.route === "9" && state.bus_pulling_out.yield === true, "the state says so");
  assertFields(state.bus_pulling_out, { gap_m: 20, wait_in_m: 18 });
  const rollout = { ...yieldTo, sim: { ...yieldTo.sim, progress_m: 17 } };
  assert.match(toJevState(snap, [rollout]).candidates[0].outcome, /ends 3 m short of the bus's current position/);
  assert.ok(situationClauses(snap).some((l) => l.includes("yield_to_bus") && l.includes("must let it out")));
  assert.ok(
    buildQuestions(
      snap,
      candidates.filter((c) => c.eligible),
    ).questions.motion.criteria.stop.includes("bus_pulling_out"),
    "the stop criterion covers waiting for it",
  );
});

test("closed loop: Rules slows or stops behind a bus pulling out, lets it out, follows it and arrives", () => {
  for (const [behind, v] of [
    [45, 9],
    [16, 5],
  ]) {
    const { world, fleet, bus } = setup({ front: -190, busAt: 70 });
    assert.ok(until(world, fleet, bus, "dwell", 40), "at its stop");
    // (the car `behind` metres back at `v` as the bus finishes, with half a second to go)
    bus.transit.dwell = bus.transit.t + 0.5;
    Object.assign(world.ego, { x: bus.x - bus.spec.rearOverhang - behind - FRONT, y: -HALF, psi: 0, v });
    world.resetContactHistory();
    let vAtSignal = null,
      minV = Infinity,
      outGap = null,
      levelWhileSignalling = false;
    const out = drive(world, fleet, 70, (w) => {
      const g = bus.x - bus.spec.rearOverhang - (w.ego.x + FRONT),
        ph = bus.transit.phase;
      if (ph === "leaving") {
        vAtSignal ??= w.ego.v;
        minV = Math.min(minV, w.ego.v);
        if (g < 0) levelWhileSignalling = true;
      }
      if (ph === "out" && outGap === null) outGap = g;
    });
    assert.ok(
      vAtSignal !== null && minV < vAtSignal - 1,
      `${behind} m: slows for it as it signals (${vAtSignal?.toFixed(1)} to ${minV.toFixed(1)} m/s)`,
    );
    assert.ok(
      !levelWhileSignalling && outGap > 0,
      `${behind} m: the bus pulls out ahead of it (${outGap?.toFixed(1)} m)`,
    );
    assert.ok(
      out.failed === 0 && out.collisions === 0,
      `${behind} m: no failure to yield, no collision (${out.failed}, ${out.collisions})`,
    );
    assert.ok(out.arrived, `${behind} m: arrives`);
  }
});

test("the audit: driving past a bus pulling out that it could have stopped for fails to yield, once", () => {
  for (const [gap, v, hiddenFrames, expected] of [
    [45, 9, 0, 1],
    [10, 10, 0, 0],
    [15, 9, 0, 1], // enough room at the audit's 3.5 m/s², short at the driver's 3 m/s²
    [60, 9, 60, 1],
    [20, 9, 60, 0], // 11 m left when revealed, too late to stop
  ]) {
    const { world, fleet, bus } = atDeparture();
    bus.transit.t = -100; // held at the curb, still signalling
    const key = `${bus.id}:${bus.transit.departures}`;
    Object.assign(world.ego, { x: bus.x - bus.spec.rearOverhang - gap - FRONT, v });
    world.resetContactHistory();
    const sees = world.visibility.sees.bind(world.visibility);
    if (hiddenFrames) world.visibility.sees = (a, b) => b !== bus && sees(a, b);
    let failures = 0;
    for (let k = 0; k < 60 * 10; k++) {
      if (k === hiddenFrames) {
        assert.equal(world.busCalls.size, 0, "no obligation recorded before first sight");
        world.visibility.sees = sees;
      }
      Object.assign(world.ego, {
        y: -HALF + Math.min(1.2, Math.max(0, (world.ego.x - (bus.x - 25)) / 10)),
        psi: 0,
        v,
      });
      step(world, fleet);
      if (k === hiddenFrames) {
        assert.equal(world.busCalls.get(key)?.owed, expected === 1, `first sight from ${gap} m after ${k} frames`);
        if (gap === 15) assert.equal(world.busYields.get(key), false, "the driver's threshold stays at 3 m/s²");
      }
      failures += world.events.filter((e) => e.type === "failed_to_yield" && e.to === "bus").length;
    }
    assert.ok(world.ego.x > bus.x, "the car drove past the signalling bus");
    assert.equal(failures, expected, `started ${gap} m behind, hidden for ${hiddenFrames} frames`);
  }
});

test("bundled maps: every bus run is on the map's streets, every stop on a run edge, and traffic without buses is unchanged", () => {
  const root = new URL("../data/maps/", import.meta.url);
  const files = fs.readdirSync(root).filter((f) => f.endsWith(".transit.v1.json"));
  assert.ok(files.length === 12, `a transit file per bundled map (${files.length})`);
  let runs = 0,
    stops = 0;
  for (const f of files) {
    const transit = JSON.parse(fs.readFileSync(new URL(f, root))),
      pack = JSON.parse(fs.readFileSync(new URL(f.replace(".transit.v1.json", ".v7.pack.json"), root)));
    const edges = new Map(pack.edges.map((e) => [e.id, e]));
    for (const route of transit.routes)
      for (const run of route.runs) {
        runs++;
        assert.ok(
          run.edges.every((id) => edges.has(id)),
          `${f}: run edges exist`,
        );
        assert.ok(
          run.edges.every((id, i) => i === 0 || edges.get(run.edges[i - 1]).to === edges.get(id).from),
          `${f}: run edges join up`,
        );
        for (const st of run.stops) {
          stops++;
          assert.ok(
            run.edges.includes(st.edge) && st.s >= 0 && st.s <= edges.get(st.edge).length + 0.1,
            `${f}: stop on its run`,
          );
        }
      }
  }
  assert.ok(runs > 100 && stops > 300, `routes and stops (${runs} runs, ${stops} stops)`);
  // Kitsilano, the benchmark's own traffic, with and without its transit: the same
  const kits = (withTransit) => {
    const pack = JSON.parse(fs.readFileSync(new URL("623b012bc8b5.v7.pack.json", root)));
    if (withTransit) pack.transit = JSON.parse(fs.readFileSync(new URL("623b012bc8b5.transit.v1.json", root)));
    setWeather("dry");
    const world = new World(new MapData(pack), { seed: 5 });
    const fleet = new NpcFleet(world, { count: 30, seed: 5 });
    for (let k = 0; k < 60 * 20; k++) step(world, fleet);
    return {
      buses: fleet.vehicles.filter(isBus).length,
      key: fleet.vehicles.map((v) => `${v.id}:${v.x.toFixed(4)},${v.y.toFixed(4)}`).join(";"),
      parked: world.parked.list.length,
    };
  };
  const a = kits(false),
    b = kits(true);
  assert.ok(a.buses === 0 && b.buses === 0, "no buses unless asked for");
  assert.ok(a.key === b.key && a.parked === b.parked, "the same traffic and parking with the transit file loaded");
  // and with buses asked for, they run
  const pack = JSON.parse(fs.readFileSync(new URL("623b012bc8b5.v7.pack.json", root)));
  pack.transit = JSON.parse(fs.readFileSync(new URL("623b012bc8b5.transit.v1.json", root)));
  const world = new World(new MapData(pack), { seed: 5, buses: true });
  const fleet = new NpcFleet(world, { count: 30, seed: 5, buses: true });
  assert.ok(fleet.vehicles.filter(isBus).length === 4, "four buses on Kitsilano's routes");
});

// The Autopilot is done with: end here, as every check that builds one does (AGENTS.md).
process.exit(0);
