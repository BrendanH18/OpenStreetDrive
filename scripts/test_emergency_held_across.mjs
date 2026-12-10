// Pulling over for an emergency vehicle from a lane further out while a pedestrian in the road holds the car short
// of its stop (ROADMAP 1.8). The call comes with room to change into the curb lane (`reach`, worked out once when the
// call comes, sim/emergency-yield.js); then a child steps into the road a few metres ahead. Held short, the stop moved
// back short of the child but the pull-over still aimed across into the curb lane, 4.7 m right, in a run too short
// for any lane change: the car steered for the kerb and stopped turned toward it, astride the lane line, 33 degrees
// with the child 5 m ahead and 59 degrees, across both lanes, with them 7 m ahead. Held short, the car now crosses
// only the lanes the run the pedestrian leaves has room for, and otherwise pulls over within its own lane, as the
// audit asks (0.2 m right of its lane's centre). Let go, it plans from its own stop again.
// node --experimental-default-type=module scripts/test_emergency_held_across.mjs
import assert from "./safe_assert.mjs";
globalThis.document = { querySelector: () => null };
const { MapData, cumulative } = await import("../static/js/map/mapdata.js");
const { World } = await import("../static/js/sim/world.js");
const { Route } = await import("../static/js/map/route.js");
const { Vehicle, AMBULANCE } = await import("../static/js/sim/vehicle.js");
const { PED } = await import("../static/js/sim/pedestrians.js");
const { auditEmergency } = await import("../static/js/sim/emergency-audit.js");
const { stepWorld } = await import("../static/js/sim/step.js");
const { buildSnapshot } = await import("../static/js/brain/sensors.js");
const { sampleCandidates, simulateAll } = await import("../static/js/brain/candidates.js");
const { Autopilot } = await import("../static/js/brain/brain.js");

// A two-way street, two 3.2 m lanes each way and a parking lane, nothing parked. The car drives east (+x) in the
// inner lane (centre y = -1.6); the curb lane's centre is at y = -4.8.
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
    lanes: 2,
    lane_width: 3.2,
    lane_offsets: [1.6, 4.8],
    asphalt: [-8.5, 8.5],
    parking: [2.1, 2.1],
    cls: "secondary",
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
  const lane = (edge, idx, y, west) => ({
    edge,
    idx,
    pts: west
      ? [
          [200, y],
          [-200, y],
        ]
      : [
          [-200, y],
          [200, y],
        ],
  });
  const map = new MapData({
    bbox: [0, 0, 1, 1],
    extent: [-220, -20, 220, 20],
    nodes: [
      { id: "w", x: -200, y: 0 },
      { id: "c", x: 200, y: 0 },
    ],
    edges: [e, back],
    lanes: [lane("in", 0, -1.6), lane("in", 1, -4.8), lane("out", 0, 1.6, true), lane("out", 1, 4.8, true)],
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
// The car stopped in the inner lane, its pull-over stop `room` m ahead of its front with room to change into the curb
// lane (reach 1), the ambulance 80 m ahead in the inner westbound lane coming toward it, and a child standing in the
// road `child` m ahead of the car's front (or none).
function setup({ room = 30, child = 5 } = {}) {
  const world = street();
  world.placeOnLane(world.map.lane("in", 0), 100);
  Object.assign(world.ego, { y: -1.6, v: 0 });
  const ex = world.ego.x;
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
    speed: 2.76,
    since: -3,
    tight: false,
    clearing: false,
    reach: 1,
  };
  let kid = null;
  if (child !== null) {
    kid = new Vehicle(ex + FRONT + child, -1.6, -Math.PI / 2, 0, PED);
    Object.assign(kid, { id: "kid_ball_1", kind: "pedestrian", crossing: { from: [kid.x, -9], to: [kid.x, 9] } });
    world.crowd.list = [kid];
  }
  return { world, ev, kid };
}

const lateralOf = (world) => -1.6 - world.ego.y;
function pullOver(world) {
  const snap = buildSnapshot(world, null);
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

{
  // With nothing in the road the pull-over goes across into the curb lane, as before.
  const { world } = setup({ child: null });
  const { snap, reject } = pullOver(world);
  assert.equal(
    snap.emergency.offset_m > 3,
    true,
    `across into the curb lane (${snap.emergency.offset_m.toFixed(2)} m)`,
  );
  assert.equal(reject, null, `pull_over is offered (${reject})`);
}
console.log("✓ with the road clear, the car pulls over across into the curb lane");

for (const child of [2, 3.5, 5, 7]) {
  // Held short by the child, too close to change lanes: it pulls over within its own lane, short of them.
  const { world, kid } = setup({ child });
  const { snap, c, reject } = pullOver(world);
  const what = `child ${child} m ahead (${snap.emergency.offset_m.toFixed(2)} m right)`;
  assert.equal(snap.emergency.held, true, `held short: ${what}`);
  assert.equal(reject, null, `pull_over is offered: ${what}, ${reject}`);
  assert.equal(snap.emergency.offset_m > 0.15 && snap.emergency.offset_m < 1.6, true, `within its lane: ${what}`);
  assert.equal(c.trace.at(-1)[0] + FRONT < kid.x - 1, true, `its forward simulation stays short of the child: ${what}`);
}
console.log("✓ held short by a child too close to change lanes, the car is offered a pull-over within its lane");

{
  // Held with just room enough to change lanes (a run of 20.5 m to the stop short of the child, 8 m to steer and
  // 12 m a lane), the car aims across into the curb lane and keeps to that as it moves up toward the child: the run
  // shrinking below the threshold must not take back a crossing already begun.
  const { world } = setup({ child: 22.5 });
  const first = pullOver(world).snap.emergency;
  assert.equal(first.held, true, "held short of the child");
  assert.equal(first.offset_m > 3, true, `across into the curb lane (${first.offset_m.toFixed(2)} m)`);
  world.ego.x += 1;
  const then = pullOver(world).snap.emergency;
  assert.equal(then.held, true);
  assert.equal(
    Math.abs(then.offset_m - first.offset_m) < 1e-9,
    true,
    `still across into the curb lane 1 m on (${then.offset_m.toFixed(2)} m)`,
  );
}
console.log("✓ held with room for one lane change, the car keeps to it as it moves up toward the child");

for (const child of [5, 7]) {
  // Closed loop: the car pulls right in its lane short of the child, square to it rather than across the lane line,
  // and yields as the ambulance draws level. (Before, it steered for the curb lane in a run too short for that and
  // stopped turned toward the kerb, astride the lane line: 33 degrees and 0.8 m over with the child 5 m ahead,
  // 59 degrees and 3.2 m over, across both lanes, with them 7 m ahead.)
  const { world, ev, kid } = setup({ child });
  const autopilot = new Autopilot(world);
  autopilot.setBrain("rules");
  autopilot.setEnabled(true);
  const fleet = { vehicles: world.npcs, step() {} };
  for (let k = 0; k < 6 * 60; k++) {
    stepWorld({ world, fleet, autopilot }, 1 / 60, world.t * 1000);
    if (autopilot.firing) await autopilot.firing;
  }
  const lateral = lateralOf(world),
    what = `child ${child} m ahead (${lateral.toFixed(2)} m right)`;
  assert.equal(world.violations.collisions, 0, `no collision: ${what}`);
  assert.equal(world.ego.x + FRONT < kid.x - 1, true, `the car stays short of the child: ${what}`);
  assert.equal(lateral >= 0.2, true, `pulled over: ${what}`);
  const half = world.ego.spec.width / 2;
  assert.equal(lateral + half < 1.6 + 0.1, true, `its body within its own lane: ${what}`);
  assert.equal(Math.abs(world.ego.psi) < 0.15, true, `square to its lane (${world.ego.psi.toFixed(2)} rad): ${what}`);
  assert.equal(drawLevel(world, ev), 0, `yields as the ambulance draws level: ${what}`);
}
console.log("✓ held short in the inner lane, the car pulls over within its lane and yields");

{
  // Let go by the child (they have crossed), the car plans from its own stop again: across into the curb lane.
  const { world } = setup({ child: 5 });
  assert.equal(pullOver(world).snap.emergency.held, true);
  world.crowd.list = [];
  const { snap, reject } = pullOver(world);
  assert.equal(snap.emergency.held === undefined, true, "let go");
  assert.equal(
    snap.emergency.offset_m > 3,
    true,
    `across into the curb lane (${snap.emergency.offset_m.toFixed(2)} m)`,
  );
  assert.equal(reject, null, `pull_over is offered (${reject})`);
}
console.log("✓ let go by the child with room to spare, the car pulls over across into the curb lane again");
process.exit(0);
