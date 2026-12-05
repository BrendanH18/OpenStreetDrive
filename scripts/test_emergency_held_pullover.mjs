// Pulling over for an emergency vehicle beside cars parked close to a narrow lane's line, and while held short
// of the stop by a pedestrian in the road (Kitsilano city, seed 1, s1-3, West 8th Avenue, Claude Haiku 5.5 on
// 3 December). An ambulance came down the street toward the car as it slowed for a child who had run into the
// road after a ball. Cars were parked 0.73 m from the car's right side, leaving 0.38 m of room, and the
// pull-over aimed at 0.3 m right. Turning that far right swung the car's body into a parked car's 0.3 m margin
// in every forward simulation, from 7.9 m out at the call and from 3.8 m out once the car had stopped short of
// its stop, so `pull_over` was never offered. The car stood unmoved as the ambulance passed: a failure to yield.
// The pull-over now aims only as far as the controller can steer the car in the run it has without its body
// coming within that margin (`parkedReach`, sim/emergency-yield.js): worked out when the call comes, and again
// where the car stands still short of its stop. Held short of its stop by a pedestrian in its path, it pulls over
// within the room it has, short of them. The audit takes the car as pulled over beside cars at the kerb as far as
// it could have got clear of them in the run it had when the call came, and a pedestrian standing close in front
// at the call holds the car as a queue does. Let go by the pedestrian, the audit asks for the reach in the rest of
// that run from where the car then is, and the car, with less than half its steering room left, finishes its move
// as it stops, to that reach.
// node --experimental-default-type=module scripts/test_emergency_held_pullover.mjs
import assert from "./safe_assert.mjs";
globalThis.document = { querySelector: () => null };
const { MapData, cumulative } = await import("../static/js/map/mapdata.js");
const { World } = await import("../static/js/sim/world.js");
const { Route } = await import("../static/js/map/route.js");
const { Vehicle, AMBULANCE } = await import("../static/js/sim/vehicle.js");
const { PED } = await import("../static/js/sim/pedestrians.js");
const { parkedRoom, PULL_INTO_PARKING_M } = await import("../static/js/sim/emergency.js");
const { auditEmergency } = await import("../static/js/sim/emergency-audit.js");
const { obbOverlap } = await import("../static/js/sim/collision.js");
const { stepWorld } = await import("../static/js/sim/step.js");
const { buildSnapshot } = await import("../static/js/brain/sensors.js");
const { sampleCandidates, simulateAll } = await import("../static/js/brain/candidates.js");
const { Autopilot } = await import("../static/js/brain/brain.js");

// West 8th Avenue: a two-way street, one 3.2 m lane each way and parking lanes. The car's lane centre is at
// y = -1.6; it drives east (+x).
function street() {
  const e = {
    id: "in",
    from: "w",
    to: "c",
    pts: [
      [-200, 0],
      [200, 0],
    ],
    length: 400,
    lanes: 1,
    lane_width: 3.2,
    lane_offsets: [1.6],
    asphalt: [-5.3, 5.3],
    parking: [2.1, 2.1],
    cls: "residential",
    limit: 11.1,
    oneway: false,
  };
  const back = {
    ...e,
    id: "out",
    from: "c",
    to: "w",
    pts: [
      [200, 0],
      [-200, 0],
    ],
  };
  const map = new MapData({
    bbox: [0, 0, 1, 1],
    extent: [-220, -20, 220, 20],
    nodes: [
      { id: "w", x: -200, y: 0 },
      { id: "c", x: 200, y: 0 },
    ],
    edges: [e, back],
    lanes: [
      {
        edge: "in",
        idx: 0,
        pts: [
          [-200, -1.6],
          [200, -1.6],
        ],
      },
      {
        edge: "out",
        idx: 0,
        pts: [
          [200, 1.6],
          [-200, 1.6],
        ],
      },
    ],
    intersections: [],
    stops: [],
    buildings: [],
  });
  const world = new World(map, { parked: 0, pedestrians: 0 });
  world.route = new Route(
    {
      id: "r",
      polyline: [
        [-200, -1.6],
        [200, -1.6],
      ],
      edges: ["in"],
      turns: [],
    },
    map,
  );
  return world;
}

const FRONT = 3.6;
// The car `lateral` m right of its lane's centre at `v` m/s, its pull-over stop `room` m ahead of its front
// (planned at the call, `tight` when short), the ambulance 80 m ahead in the other lane coming toward it, and
// cars parked at the kerb `gap` m from the car's right side (centre to centre 1.9 m more) beside it and ahead,
// as on West 8th Avenue (gap 0.73 m), or none.
function setup({ room = 3.76, v = 0, lateral = -0.05, gap = 0.73, tight = room < 8, since = -3 } = {}) {
  const world = street();
  world.placeOnLane(world.map.lane("in", 0), 100);
  Object.assign(world.ego, { y: -1.6 - lateral, v });
  const ex = world.ego.x,
    parked = [];
  if (gap !== null)
    for (const [id, dx] of [
      ["kerb_1306", -6],
      ["kerb_1307", 0.88],
      ["kerb_1308", 7.78],
      ["kerb_1309", 20.5],
    ]) {
      const car = new Vehicle(ex + dx, -1.6 - lateral - 1.9 - gap, 0, 0);
      Object.assign(car, { id, edge: "in", curb: "right" });
      world.parked.add(car);
      parked.push(car);
    }
  const pts = [
    [200, 1.6],
    [-200, 1.6],
  ];
  const ev = Object.assign(new Vehicle(ex + 80, 1.6, Math.PI, 8, AMBULANCE), {
    id: "ambulance_1",
    kind: "ambulance",
    siren: true,
    path: { pts, cum: cumulative(pts), length: 400, s: 200 - (ex + 80) },
  });
  world.npcs.push(ev);
  world.evYield = {
    id: ev.id,
    route: world.route,
    stop: world.route.project(world.ego.x, world.ego.y, 0).s + FRONT + room,
    speed: Math.max(v, 2.76),
    since,
    tight,
    clearing: false,
    reach: 0,
  };
  return { world, ev, parked };
}

const lateralOf = (world) => -1.6 - world.ego.y;
function pullOver(world, executing = null) {
  const snap = buildSnapshot(world, executing);
  const candidates = sampleCandidates(snap, world);
  simulateAll(candidates, snap, world);
  const c = candidates.find((x) => x.id === "pull_over");
  return { snap, c, reject: c ? (c.reject ?? null) : "missing" };
}

// The ambulance draws level with the car's middle, in the other half of the street, and the audit looks.
function drawLevel(world, ev) {
  const middle = world.ego.spec.length / 2 - world.ego.spec.rearOverhang;
  for (const [dt, ahead] of [
    [0.1, 0.1],
    [0.1, -0.1],
  ]) {
    ev.x = world.ego.x + middle + ahead + (ev.spec.length / 2 - ev.spec.rearOverhang);
    ev.y = 1.6;
    ev.path.s = 200 - ev.x;
    world.t += dt;
    auditEmergency(world, world.roadInfo());
  }
  return world.violations.failed_to_yield;
}

// Drive with Rules for `seconds`, the ambulance held where it is; whether the car touched a parked car.
async function drive(world, parked, seconds) {
  const autopilot = new Autopilot(world);
  autopilot.setBrain("rules");
  autopilot.setEnabled(true);
  const fleet = { vehicles: world.npcs, step() {} };
  let touched = false;
  for (let k = 0; k < seconds * 60; k++) {
    stepWorld({ world, fleet, autopilot }, 1 / 60, world.t * 1000);
    if (autopilot.firing) await autopilot.firing;
    touched ||= parked.some((car) => obbOverlap(world.ego.obb(), car.obb(), 0));
  }
  return { touched, autopilot };
}

{
  // The car stopped 3.76 m short of its stop beside the parked cars, as on West 8th Avenue: the pull-over is
  // offered, aimed short of the parked cars' margin, and still to the right.
  const { world } = setup();
  const room = parkedRoom(world, world.ego.x + 1.35, -1.6, 0, world.ego.spec, 3.76);
  assert.equal(room > 0.3 && room < 0.38, true, `the parked cars leave about 0.3 m (${room.toFixed(2)})`);
  const { snap, c, reject } = pullOver(world);
  assert.equal(snap.emergency.offset_m < 0.15, true, `aimed within reach (${snap.emergency.offset_m.toFixed(2)} m)`);
  assert.equal(snap.emergency.offset_m > lateralOf(world), true, "and to the right of where the car is");
  assert.equal(snap.emergency.steer_at_stop, true, "finishing its move as it stops");
  assert.equal(reject, null, `pull_over is offered (${reject})`);
  assert.equal(c.sim.collision === null, true);
}
console.log("✓ stopped short of its stop beside parked cars, the car is offered a pull-over within reach");

// From the call on West 8th Avenue (7.9 m out at 2.78 m/s), from where the car stopped short (3.76 m), and from
// rest or moving with shorter and longer runs, beside cars leaving it 0.3 m to 0.6 m, the pull-over is offered.
for (const gap of [0.73, 0.83, 0.93, 1.03])
  for (const [room, v] of [
    [7.9, 2.78],
    [7.9, 0],
    [10, 0],
    [12, 6],
    [6, 4],
    [5, 0],
    [3.76, 0],
    [2.5, 0],
    [1.2, 0],
  ]) {
    const { world } = setup({ room, v, gap });
    const { snap, reject } = pullOver(world);
    const what = `gap ${gap} m, ${room} m to go at ${v} m/s (${snap.emergency.offset_m.toFixed(2)} m right)`;
    assert.equal(reject, null, `pull_over is offered: ${what}`);
  }
console.log("✓ beside parked cars, a pull-over within reach is offered from 1.2 m to 12 m short of its stop");

{
  // Where nothing is parked the pull-over is as before: into the empty parking lane.
  const { world } = setup({ gap: null, room: 10, tight: false });
  const { snap, reject } = pullOver(world);
  assert.equal(Math.abs(snap.emergency.offset_m - PULL_INTO_PARKING_M) < 1e-9, true, "into the parking lane");
  assert.equal(reject, null);
}

for (const [room, v, why] of [
  [3.76, 0, "stopped short of its stop, as on West 8th Avenue"],
  [7.9, 2.78, "from the call on West 8th Avenue"],
]) {
  // closed loop: the car pulls over clear of the parked cars, stops, and the ambulance goes by
  const { world, ev, parked } = setup({ room, v });
  const before = lateralOf(world);
  const { touched } = await drive(world, parked, 8);
  assert.equal(touched, false, `${why}: clear of the parked cars`);
  assert.equal(Math.abs(world.ego.v) < 0.05, true, `${why}: stopped`);
  assert.equal(world.violations.collisions, 0, `${why}: no collision`);
  const after = lateralOf(world);
  assert.equal(after > before + 0.08, true, `${why}: pulled right (${before.toFixed(2)} -> ${after.toFixed(2)} m)`);
  // (from the call, the audit took the call where the car started, as it stepped: stopped short later, the car
  // is judged by the room it had when the call came)
  if (v > 0)
    assert.equal(drawLevel(world, ev), 0, `${why}: yields as the ambulance draws level (${after.toFixed(2)} m right)`);
}
console.log("✓ beside parked cars the car pulls over as far as it can get clear of them, and yields");

{
  // The audit asks no more than the car could get clear of the parked cars from where the call found it: here
  // held short by a child standing in the road 7.5 m ahead, a run of about 5 m, in which it can get less than the
  // lane's edge, 0.3 m, which less the usual 0.1 m settling it asked for before.
  const { world, ev } = setup({ room: 9, v: 0, tight: false });
  const child = new Vehicle(world.ego.x + FRONT + 7.5, -1.6, -Math.PI / 2, 0, PED);
  Object.assign(child, { id: "kid_ball_3", kind: "pedestrian", crossing: { from: [child.x, -6], to: [child.x, 6] } });
  world.crowd.list = [child];
  world.t = 10;
  auditEmergency(world, world.roadInfo());
  const reach = world.evCalls.get(ev.id).reach;
  assert.equal(reach < 0.3 - 1e-9 && reach > 0.1, true, `the audit's reach beside the parked cars (${reach})`);
  world.ego.y = -1.6 - (reach - 0.08);
  world.t = 15;
  assert.equal(drawLevel(world, ev), 0, `${(reach - 0.08).toFixed(2)} m over beside the parked cars is pulled over`);
}
{
  // Not moving over at all still fails to yield, beside the same parked cars.
  const { world, ev } = setup({ room: 7.9, v: 0 });
  world.t = 10;
  auditEmergency(world, world.roadInfo());
  world.t = 15;
  assert.equal(drawLevel(world, ev), 1, "standing in the lane, unmoved, is a failure to yield");
}
console.log("✓ a car that does not pull over at all still fails to yield");

{
  // The call comes with nothing in the road, then a child steps in 5.5 m ahead and the ambulance draws level while
  // they still hold the car: the audit asks no more than the car can get clear of the parked cars in the run the
  // child leaves it, as the pull-over is then planned to.
  const { world, ev } = setup({ room: 9, v: 0, tight: false });
  world.t = 10;
  auditEmergency(world, world.roadInfo());
  const called = world.evCalls.get(ev.id).reach;
  const child = new Vehicle(world.ego.x + FRONT + 5.5, -1.6, -Math.PI / 2, 0, PED);
  Object.assign(child, { id: "kid_ball_6", kind: "pedestrian", crossing: { from: [child.x, -6], to: [child.x, 6] } });
  world.crowd.list = [child];
  world.t = 11;
  auditEmergency(world, world.roadInfo());
  const reach = world.evCalls.get(ev.id).reach;
  assert.equal(reach < called - 0.05, true, `the reach drops for the shorter run (${called} -> ${reach})`);
  world.ego.y = -1.6 - (reach - 0.08);
  world.t = 15;
  assert.equal(drawLevel(world, ev), 0, `${(reach - 0.08).toFixed(2)} m over, held by the child, is pulled over`);
}
console.log("✓ held by a child who steps in after the call, the audit asks only for the reach in the run left");

{
  // Held short of its stop by a child standing in the road 6 m ahead (no cars parked): the pull-over stops short
  // of them, finishing its move as it stops, and moves the car right, not on toward the child.
  const { world, ev } = setup({ gap: null, room: 9, tight: false });
  const child = new Vehicle(world.ego.x + FRONT + 6, -1.6, -Math.PI / 2, 0, PED);
  Object.assign(child, { id: "kid_ball_1", kind: "pedestrian", crossing: { from: [child.x, -6], to: [child.x, 6] } });
  world.crowd.list = [child];
  const { snap, c, reject } = pullOver(world);
  assert.equal(snap.emergency.held, true, "held short of its stop");
  assert.equal(snap.emergency.steer_at_stop, true, "finishing its move within the room it has");
  assert.equal(
    snap.emergency.bumper_to_stop_m < 4.5,
    true,
    `stops short of the child (${snap.emergency.bumper_to_stop_m.toFixed(1)} m)`,
  );
  assert.equal(reject, null, `pull_over is offered (${reject})`);
  assert.equal(c.law.steerAtStop, true);
  const frontEnd = c.trace.at(-1)[0] + FRONT;
  assert.equal(frontEnd < child.x - 1, true, "its forward simulation stays short of the child");
  // closed loop: stays short of the child, pulls right
  const { touched } = await drive(world, [], 6);
  assert.equal(touched, false);
  assert.equal(world.ego.x + FRONT < child.x - 1, true, "the car stays short of the child");
  assert.equal(lateralOf(world) >= 0.2, true, `pulled over (${lateralOf(world).toFixed(2)} m right)`);
  assert.equal(drawLevel(world, ev), 0, "yields as the ambulance draws level");
}
console.log("✓ held short of its stop by a child in the road, the car pulls over short of them");

{
  // Let go by the child while still rolling (Kitsilano city s1-3, Rules), the car aims as far over as a plan
  // for its own stop gives, not as little as the short run to the child allowed.
  const moved = (child) => {
    const { world } = setup({ room: 9, v: 1.5, tight: false });
    const kid = new Vehicle(world.ego.x + FRONT + 5.5, -1.6, -Math.PI / 2, 0, PED);
    Object.assign(kid, { id: "kid_ball_4", kind: "pedestrian", crossing: { from: [kid.x, -6], to: [kid.x, 6] } });
    world.crowd.list = child ? [kid] : [];
    const first = pullOver(world).snap.emergency;
    world.crowd.list = [];
    world.ego.x += 0.3;
    return { first, then: pullOver(world).snap.emergency };
  };
  const held = moved(true),
    free = moved(false);
  assert.equal(held.first.held, true, "held short of the child at first");
  assert.equal(held.first.offset_m < free.then.offset_m - 0.05, true, "aimed less far over while held");
  assert.equal(held.then.held === undefined, true, "then let go");
  assert.equal(
    Math.abs(held.then.offset_m - free.then.offset_m) < 1e-9,
    true,
    `as far over as with no child (${held.then.offset_m.toFixed(2)} m, ${free.then.offset_m.toFixed(2)} m)`,
  );
}
console.log("✓ let go by the child while rolling, the car pulls over as far as its own stop allows");

// Held short by a child standing in the road beside the parked cars, then let go by them (they have crossed) with
// 3.5 m left to the stop the call gave (Kitsilano city s1-3, Rules: let go with 4.5 m left, the car stopped
// 0.197 m over and the audit, which had taken the 8 m run the car had when the call came, asked 0.2 m). The car
// pulls over clear of the parked cars in the run it has left, and the audit asks no more than the reach the
// pull-over is planned to for that run. Standing unmoved once let go still fails to yield.
async function letGo(move) {
  const { world, ev, parked } = setup({ room: 8, v: 1.5, tight: false });
  const stop = world.evYield.stop;
  const child = new Vehicle(world.ego.x + FRONT + 7, -1.6, -Math.PI / 2, 0, PED);
  Object.assign(child, { id: "kid_ball_5", kind: "pedestrian", crossing: { from: [child.x, -6], to: [child.x, 6] } });
  const autopilot = new Autopilot(world);
  autopilot.setBrain("rules");
  autopilot.setEnabled(move);
  const fleet = { vehicles: world.npcs, step() {} };
  let touched = false,
    held = false,
    left = null,
    planned = null,
    tight = null,
    called = null;
  for (let k = 0; k < 14 * 60; k++) {
    if (!move && world.ego.v > 0) world.ego.v = Math.max(0, world.ego.v - 3 / 60);
    // (the child runs into the road just after the call)
    if (k === 1) world.crowd.list = [child];
    stepWorld({ world, fleet, autopilot }, 1 / 60, world.t * 1000);
    if (autopilot.firing) await autopilot.firing;
    called ??= world.evCalls.get(ev.id)?.reach ?? null;
    held ||= autopilot.snap?.emergency?.held === true;
    touched ||= parked.some((car) => obbOverlap(world.ego.obb(), car.obb(), 0));
    // stopped short of the child: they cross out of the road
    if (left === null && world.t > 1 && Math.abs(world.ego.v) < 0.05) {
      left = stop - (world.route.project(world.ego.x, world.ego.y, world.route.hint).s + FRONT);
      world.crowd.list = [];
    }
    if (left !== null && planned === null && autopilot.snap?.emergency && !autopilot.snap.emergency.held) {
      planned = autopilot.snap.emergency.offset_m;
      tight = autopilot.snap.emergency.steer_at_stop;
    }
  }
  const reach = world.evCalls.get(ev.id)?.reach ?? null;
  return { world, ev, touched, held, left, planned, tight, called, reach };
}
{
  const run = await letGo(true);
  assert.equal(run.held, true, "held short of the child first");
  assert.equal(run.left > 2.5 && run.left < 4.5, true, `let go with a short run left (${run.left?.toFixed(2)} m)`);
  assert.equal(
    run.reach < run.called - 1e-9,
    true,
    `the audit asks for less than the call's reach (${run.called.toFixed(2)} -> ${run.reach.toFixed(2)} m)`,
  );
  assert.equal(run.tight, true, "finishing its move as it stops");
  assert.equal(
    Math.abs(run.planned - run.reach) < 0.03,
    true,
    `the reach the pull-over is planned to, for the run left (${run.planned.toFixed(2)}, ${run.reach.toFixed(2)} m)`,
  );
  assert.equal(run.touched, false, "clear of the parked cars");
  assert.equal(Math.abs(run.world.ego.v) < 0.05, true, "stopped");
  const lateral = lateralOf(run.world);
  assert.equal(lateral >= run.reach - 0.1, true, `pulled over as far as it can (${lateral.toFixed(2)} m)`);
  assert.equal(drawLevel(run.world, run.ev), 0, `yields as the ambulance draws level (${lateral.toFixed(2)} m)`);
  const still = await letGo(false);
  assert.equal(still.left !== null, true);
  assert.equal(drawLevel(still.world, still.ev), 1, "standing unmoved in its lane once let go is a failure to yield");
}
console.log("✓ let go by the child with a short run left, the car pulls over as far as that run allows, and yields");

{
  // Stopped with a child standing just in front of it when the call comes, beside cars that leave it no room:
  // it can neither pull over nor drive on, and holding still there is yielding.
  const { world, ev } = setup({ gap: 0.45, room: 9, tight: false });
  const child = new Vehicle(world.ego.x + FRONT + 1.5 + 0.3, -1.6, -Math.PI / 2, 0, PED);
  Object.assign(child, { id: "kid_ball_2", kind: "pedestrian", crossing: { from: [child.x, -6], to: [child.x, 6] } });
  world.crowd.list = [child];
  const { snap, reject } = pullOver(world);
  assert.equal(snap.emergency.held, true);
  assert.equal(reject, null, `holding still is offered (${reject})`);
  world.t = 10;
  auditEmergency(world, world.roadInfo());
  world.t = 15;
  assert.equal(drawLevel(world, ev), 0, "holding still with the child in front is yielding");
  // and once the child has gone, a car that still does not move over fails
  const later = setup({ gap: 0.73, room: 9, tight: false });
  later.world.t = 10;
  auditEmergency(later.world, later.world.roadInfo());
  later.world.t = 15;
  assert.equal(drawLevel(later.world, later.ev), 1, "with no child in front, standing unmoved is not");
}
console.log("✓ boxed in by a child in front and parked cars beside it, holding still is yielding");
process.exit(0);
