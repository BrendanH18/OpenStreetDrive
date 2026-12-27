// Exercise pedestrian and driver behavior at marked mid-block crossings.
import assert, { assertFields } from "./safe_assert.mjs";
import { cityKeys, fixtureMap, names, strictMap } from "./drive_lab_maps.mjs";
import { test } from "./named_checks.mjs";
const { World } = await import("../static/js/sim/world.js");
const { NpcFleet } = await import("../static/js/sim/npc.js");
const { Vehicle, BIKE } = await import("../static/js/sim/vehicle.js");
const { setWeather } = await import("../static/js/sim/weather.js");
const { stepWorld } = await import("../static/js/sim/step.js");
const { decide } = await import("./drive_checks.mjs");
const { stepWithInput: step } = await import("./drive_steps.mjs");
const { Pedestrian } = await import("../static/js/sim/pedestrians.js");
const { obbOverlap } = await import("../static/js/sim/collision.js");
const { HOLD_M, crosswalksAlong, frontTo, hiddenByTraffic, stoppedAt } = await import("../static/js/sim/crosswalk.js");
const { buildSnapshot } = await import("../static/js/brain/sensors.js");
const { sampleCandidates, simulateAll } = await import("../static/js/brain/candidates.js");
const { toJevState, buildQuestions, situationClauses } = await import("../static/js/brain/state.js");
const { Autopilot } = await import("../static/js/brain/brain.js");
const { CHALLENGES } = await import("../static/js/lab/challenges.js");
const { setupChallenge } = await import("../static/js/lab/evaluation.js");
const { DriveRecorder } = await import("../static/js/lab/recorder.js");

const crossingsMap = (key) => fixtureMap(key, { layers: ["crossings"], versions: [1] });
const KITS = crossingsMap(names.kitsilano);
const idle = { enabled: false, step() {} };

test("a shared route vertex counts once for each distinct mark", () => {
  const cum = [0, 5, 10];
  const route = { pts: cum.map((x) => [x, 0]), cum };
  const marked = ["a", "b"].map((id) => ({ id, ends: { 1: [5, -2], "-1": [5, 2] } }));
  const visits = crosswalksAlong(route, { marked }).map(({ cw, s }) => `${cw.id}@${s}`);
  assert.deepEqual(visits, ["a@5", "b@5"]);
});

test("every bundled map has its crosswalk file, and the crowd finds each crosswalk's street", () => {
  assert.equal(cityKeys[0], names.kitsilano);
  assert.deepEqual([...cityKeys].sort(), Object.values(names).sort(), "each bundled map once");
  let total = 0;
  for (const key of cityKeys) {
    const map = key === names.kitsilano ? KITS : crossingsMap(key);
    assert.ok(Array.isArray(map.pack.crossings?.crossings), `${key} has crossings`);
    assert.equal(map.pack.crossings.crossings_version, "1");
    const world = new World(map, { parked: 0, pedestrians: 0 });
    assert.equal(world.crowd.marked.length, map.crosswalks.length, `${key}: every crosswalk on a street`);
    for (const cw of world.crowd.marked) {
      const e = cw.st.edge,
        width = e.asphalt[1] - e.asphalt[0];
      const span = Math.hypot(cw.ends[1][0] - cw.ends[-1][0], cw.ends[1][1] - cw.ends[-1][1]);
      assert.ok(span > width && span < width + 12, `${cw.id} reaches from sidewalk to sidewalk (${span.toFixed(1)} m)`);
    }
    total += map.crosswalks.length;
  }
  assert.ok(total > 50, `${total} crosswalks in all`);
});

test("a vehicle in traffic hides a person behind it; a parked car or a cyclist does not", () => {
  const observer = { x: 0, y: 0, psi: 0 },
    ped = { x: 20, y: 0 };
  const car = new Vehicle(8, 0, 0, 0),
    aside = new Vehicle(8, 4, 0, 0),
    bike = new Vehicle(8, 0, 0, 0, BIKE);
  bike.kind = "bike";
  assert.ok(hiddenByTraffic(observer, ped, [car]));
  assert.ok(!hiddenByTraffic(observer, ped, [aside]));
  assert.ok(!hiddenByTraffic(observer, ped, [bike]));
  car.parked = true;
  assert.ok(!hiddenByTraffic(observer, ped, [car]));
  // (and nothing hides someone right beside the driver, or beyond what anyone sees)
  assert.ok(!hiddenByTraffic(observer, { x: 0.5, y: 0 }, [new Vehicle(0.2, 0, 0, 0)]));
});

// A world on Kitsilano with nobody about but the car, and one crosswalk on West Broadway.
const CW = "x4842686858";
function broadway() {
  setWeather("dry");
  const world = new World(KITS, { parked: 0, pedestrians: 0 });
  const fleet = new NpcFleet(world, { count: 0, bikes: 0, seed: 3 });
  const cw = world.crowd.marked.find((c) => c.id === CW);
  return { world, fleet, cw, autopilot: idle };
}
// Put the car `back` metres short of the crosswalk (its front) at `v`, along the edge the crosswalk
// was mapped on, in lane `idx`.
function placeBefore(world, cw, back, v, idx = 0) {
  const c = KITS.crosswalks.find((x) => x.id === cw.id),
    lane = KITS.lane(c.edge, idx);
  const front = world.ego.spec.length - world.ego.spec.rearOverhang;
  world.placeOnLane(lane, c.s - back - front);
  world.ego.v = v;
  world.resetContactHistory();
}

test("someone at a marked crosswalk steps off only when what is coming can still stop", () => {
  const { world, cw } = broadway();
  const cross = { node: null, marked: cw.id, from: cw.ends[1], to: cw.ends[-1] };
  placeBefore(world, cw, 15, 13);
  assert.ok(!world.crowd.mayCross(cross, 0), "a car 15 m off at 13 m/s cannot stop: wait");
  placeBefore(world, cw, 70, 13);
  assert.ok(world.crowd.mayCross(cross, 0), "one 70 m off can");
  placeBefore(world, cw, 3, 0);
  assert.ok(world.crowd.mayCross(cross, 0), "one stopped short of it has stopped");
  placeBefore(world, cw, -1, 0);
  assert.ok(!world.crowd.mayCross(cross, 0), "not with a car standing in it");
});

test("walking past a marked crosswalk, people may cross there, sidewalk to sidewalk", () => {
  const { world, cw } = broadway();
  const ped = new Pedestrian({
    id: "p",
    x: 0,
    y: 0,
    psi: 0,
    v: 0,
    speed: 1.3,
    path: [],
    crossing: null,
    waiting: 0,
    phase: 0,
    look: 1,
  });
  world.crowd.marking = () => 0;
  world.crowd.walkAlong(ped, cw.st, 1, cw.s - 40, 1);
  const wp = ped.path.find((w) => w.cross);
  assert.ok(wp && wp.cross.marked === cw.id && !wp.cross.jaywalk, "crosses at the crosswalk");
  assert.ok(wp.cross.from === cw.ends[1] && wp.cross.to === cw.ends[-1], "from this sidewalk to the other");
  assert.ok(ped.at.side === -1, "and walks on along the other side");
  world.crowd.marking = () => 0.99;
  world.crowd.walkAlong(ped, cw.st, 1, cw.s - 40, 1);
  assert.ok(!ped.path.some((w) => w.cross?.marked), "or walks on by");
});

test("in a soak the crowd crosses at marked crosswalks, and drivers let them", () => {
  setWeather("dry");
  const map = crossingsMap(names.victoria);
  const world = new World(map, { seed: 5 });
  const fleet = new NpcFleet(world, { count: 40, seed: 5 });
  const crossing = new Map(),
    completed = new Set(),
    approaching = new Map();
  let longest = 0,
    yielded = false;
  for (let k = 0; k < 60 * 300; k++) {
    stepWorld({ world, fleet, autopilot: idle }, 1 / 60, world.t * 1000);
    for (const p of world.crowd.list) {
      longest = Math.max(longest, p.waiting);
      if (!p.crossing?.marked) {
        const last = crossing.get(p);
        if (last && p.x === last.to[0] && p.y === last.to[1]) completed.add(`${p.id}:${last.marked}`);
        crossing.delete(p);
        continue;
      }
      crossing.set(p, p.crossing);
      const cw = world.crowd.marked.find((c) => c.id === p.crossing.marked);
      const box = p.obb();
      for (const n of world.npcs) {
        if (Math.abs(n.x - p.x) > 40 || Math.abs(n.y - p.y) > 40) continue;
        assert.ok(!obbOverlap(n.obb(), box), `${n.id} struck ${p.id} at ${world.t}`);
        const d = frontTo(cw, n);
        if (d === null || d > 30 || d < -0.5) continue;
        const side = Math.sign(n.toLocal(...p.crossing.to).right);
        const across = side * n.toLocal(p.x, p.y).right;
        if (across > n.spec.width / 2 + 0.3) continue; // already clear of the driver's lane
        const key = `${n.id}:${p.id}:${cw.id}`;
        if (!approaching.has(key)) {
          if (n.v > 2 && d > 5) approaching.set(key, n.v);
          continue;
        }
        assert.ok(d > 0, `${n.id} drove through ${p.id}'s crossing at ${world.t}`);
        if (Math.abs(across) < n.spec.width / 2 && n.v < approaching.get(key) - 1) yielded = true;
      }
    }
  }
  assert.ok(completed.size >= 3, `${completed.size} completed marked crossings in 5 minutes`);
  assert.ok(yielded, `${approaching.size} encounters, no driver slowed for a pedestrian in their lane`);
  assert.ok(longest < 60, `nobody waits a minute at a curb (${longest.toFixed(0)} s)`);
});

// The multiple threat, set up as the challenge: a car stopped in the curb lane at West Broadway's
// crosswalk, someone on it in front of it, the car in the lane beside. With `still`, neither moves
// (the challenge does not trigger).
const challenge = CHALLENGES.find((c) => c.id === "multiple-threat");
const challengeMap = strictMap(challenge.map);
function threat({ back = 60, v = 12, still = false } = {}) {
  const ctx = setupChallenge(challengeMap, challenge);
  const { world, fleet, scenario } = ctx;
  if (still) world.challenge = null;
  const lane = world.map.lane(scenario.start.edge, scenario.start.lane);
  const front = world.ego.spec.length - world.ego.spec.rearOverhang;
  world.placeOnLane(lane, scenario.multiThreat.s - back - front);
  world.ego.v = v;
  world.resetContactHistory();
  world._road = world.roadInfo();
  const car = fleet.vehicles.find((n) => n.id === "challenge_stopped");
  const ped = world.crowd.list.find((p) => p.id === "challenge_pedestrian");
  const cw = world.crowd.marked.find((c) => c.id === scenario.multiThreat.crosswalk);
  return { ...ctx, car, ped, cw };
}

test("challenge: the car stands at the crosswalk in the curb lane, hiding the person in front of it", () => {
  const { world, car, ped, cw } = threat();
  assert.equal(world.map.zoneOnLane(world.map.lane("e79", 0), 20, world.clock)?.zone.kind, "playground");
  assert.ok(world.map.bridges.some((span) => span.name === "West Broadway"));
  assert.ok(car && ped && cw, "set up");
  assert.ok(Math.abs(frontTo(cw, car) - HOLD_M) < 0.2, "its front 3.5 m short of the crosswalk's centre");
  assert.equal(stoppedAt(world, cw, world.ego).length, 1, "stopped there, in the next lane, ahead of the car");
  assert.ok(!world.sees(world.ego, ped), "the person is hidden from 60 m back");
  assert.ok(world.visibility.sees(world.ego, ped), "by the car, not by a building");
});

test("the car is told not to pass, offered a stop short of the crosswalk, and passing is rejected", () => {
  const { world, cw } = threat({ back: 60, v: 12 });
  const snap = buildSnapshot(world);
  const hold = snap.crosswalk_stop;
  assert.ok(hold && hold.id === "challenge_stopped" && hold.crosswalk === cw.id && hold.stopped, "sensed");
  assert.ok(
    Math.abs(hold.bumper_to_crosswalk_m - 60) < 0.5 &&
      Math.abs(hold.bumper_to_crosswalk_m - hold.bumper_to_stop_m - HOLD_M) < 1e-6,
    "stops 3.5 m short",
  );
  const candidates = sampleCandidates(snap, world);
  simulateAll(candidates, snap, world);
  const stop = candidates.find((c) => c.id === "stop_at_crosswalk");
  assert.ok(stop?.eligible, "stop_at_crosswalk on offer");
  // close up, driving on at speed would pass it
  const { snap: s2, candidates: c2 } = decide(threat({ back: 9, v: 6 }).world);
  const keep = c2.find((c) => c.id === "keep_lane_target");
  assert.ok(s2.crosswalk_stop, "still told");
  assert.ok(keep && keep.reject === "passes_car_stopped_at_crosswalk", `driving on is rejected (${keep?.reject})`);
  assert.ok(s2.target.v < 6, "and the target speed slows the car for it");
});

test("decision models and LLMs are told about the stopped car", () => {
  const { world } = threat({ back: 30, v: 10 });
  const { snap, candidates, eligible } = decide(world);
  const state = toJevState(snap, candidates, {});
  assert.ok(state.stopped_at_crosswalk?.do_not_pass === true && state.stopped_at_crosswalk.id === "challenge_stopped");
  assert.ok(situationClauses(snap).some((c) => c.includes("must not be passed") && c.includes("stop_at_crosswalk")));
  const { questions } = buildQuestions(snap, eligible);
  assert.ok(questions.motion.criteria.stop.includes("stopped_at_crosswalk.wait_in_m"));
  assert.ok(questions.vector.criteria.stop_at_crosswalk.includes("short of the crosswalk"));
});

test("a car that cannot stop in time when it first sees the stopped car is not held", () => {
  const { world } = threat({ back: 12, v: 13 });
  assert.equal(buildSnapshot(world).crosswalk_stop, null);
  // (reset, standing still, it is decided afresh)
  world.resetToLane();
  assert.ok(buildSnapshot(world).crosswalk_stop, "held after a reset");
});

test("once it has stood still at the crosswalk for 2 s it may go on, looking", () => {
  const { world, fleet } = threat({ back: HOLD_M, v: 0, still: true });
  const ctx = { world, fleet, autopilot: idle };
  assert.ok(buildSnapshot(world).crosswalk_stop, "held at first");
  for (let k = 0; k < 120; k++) step(ctx, {});
  assert.ok(buildSnapshot(world).crosswalk_stop, "still held 119 ticks after the first stopped tick");
  for (let k = 0; k < 2; k++) step(ctx, {});
  assert.equal(buildSnapshot(world).crosswalk_stop, null, "released just after two seconds");
  assert.ok(
    world.sees(
      world.ego,
      world.crowd.list.find((p) => p.id === "challenge_pedestrian"),
    ),
    "and from beside the car it sees the person in front of it",
  );
});

test("a stop it creeps on from before 2 s is up does not count as looking", () => {
  const { world, fleet } = threat({ back: HOLD_M + 1, v: 0, still: true });
  const ctx = { world, fleet, autopilot: idle };
  assert.ok(buildSnapshot(world).crosswalk_stop, "held");
  for (let k = 0; k < 30; k++) step(ctx, {});
  // (then creep on at about 0.5 m/s for 2 s)
  for (let k = 0; k < 120; k++) step(ctx, world.ego.v < 0.5 ? { throttle: 1 } : {});
  assert.ok(buildSnapshot(world).crosswalk_stop, "still held");
});

test("the audit: passing it at speed fails to yield, once", () => {
  const { world, fleet } = threat({ back: 50, v: 12, still: true });
  const ctx = { world, fleet, autopilot: idle };
  const failed = [];
  for (let k = 0; k < 60 * 6; k++) {
    step(ctx, { throttle: world.ego.v < 12 ? 0.5 : 0, brake: 0, steer: 0 });
    for (const e of world.events) if (e.type === "failed_to_yield") failed.push(e.to);
  }
  assert.deepEqual(failed, ["vehicle stopped at a crosswalk"]);
});

test("Rules stops beside the stopped car, looks, then goes on, without failing to yield", () => {
  const { world, fleet, cw } = threat({ back: 70, v: 10, still: true });
  const autopilot = new Autopilot(world);
  autopilot.setBrain("rules");
  autopilot.setEnabled(true);
  const ctx = { world, fleet, autopilot };
  let stoppedTicks = 0,
    longest = 0,
    passed = false;
  for (let k = 0; k < 60 * 40 && !passed; k++) {
    step(ctx);
    const d = frontTo(cw, world.ego);
    const stopped = d !== null && Math.abs(d - HOLD_M) < 1.5 && Math.abs(world.ego.v) < 0.2;
    stoppedTicks = stopped ? stoppedTicks + 1 : 0;
    longest = Math.max(longest, stoppedTicks);
    if (d !== null && d < -3) passed = true;
  }
  assert.ok(longest >= 120, `stopped beside the car for ${longest} consecutive ticks`);
  assert.ok(passed, "then went on past it");
  assertFields(world.violations, { failed_to_yield: 0, collisions: 0 });
});

test("crossing the line can fail both pedestrian and stopped-vehicle yields", () => {
  const ctx = threat({ back: 20, v: 6, still: true });
  const { world, cw, ped } = ctx;
  const { psi, x, y } = world.ego;
  const distance = frontTo(cw, world.ego);
  const move = (d) => ({ x: x + d * Math.cos(psi), y: y + d * Math.sin(psi) });
  const [fx, fy] = world.ego.front;
  Object.assign(ped, {
    crossing: ped.path[0].cross,
    x: fx + distance * Math.cos(psi) - 2 * Math.sin(psi),
    y: fy + distance * Math.sin(psi) + 2 * Math.cos(psi),
  });
  const audit = () => world.audit(1 / 60, world.roadInfo());
  audit(); // the car can stop when it first sees the stopped vehicle
  Object.assign(world.ego, move(distance - 0.05));
  audit();
  Object.assign(world.ego, move(distance + 0.05));
  audit();
  assert.deepEqual(
    world.events.filter((e) => e.type === "failed_to_yield").map((e) => e.to),
    ["pedestrian", "vehicle stopped at a crosswalk"],
  );
  assert.equal(world.violations.failed_to_yield, 2);
  const recorder = new DriveRecorder();
  recorder.record(ctx, true);
  assert.ok(recorder.frames[0].state.world.crowd.marked === world.crowd.marked);
});

process.exit(0);
