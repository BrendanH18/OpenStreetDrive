// Waiting at a left turn's wait point, inside the junction, when an emergency vehicle comes the other way: the
// car holds where it is, on its own side of the street, and turns once the vehicle has gone by. It used to class
// itself as clearing the junction (in its box, short of the far side) and pull over by turning left across the
// vehicle's path: on Kitsilano city snow, seed 1, s1-12 (West 4th Avenue), it had crept up to its wait point in
// the snow, a fire truck came from ahead, the oncoming check let the braking truck go, and the car turned in front
// of it at 2 m/s and they collided (sim/emergency-yield.js emergencyYield, `waits`).
// node --experimental-default-type=module scripts/test_emergency_left_wait.mjs
import assert from "./safe_assert.mjs";
globalThis.document = { querySelector: () => null };
const { MapData, joinLanes, cumulative, pointAt } = await import("../static/js/map/mapdata.js");
const { Route } = await import("../static/js/map/route.js");
const { World } = await import("../static/js/sim/world.js");
const { Vehicle } = await import("../static/js/sim/vehicle.js");
const { setWeather } = await import("../static/js/sim/weather.js");
const { stepWorld } = await import("../static/js/sim/step.js");
const { NpcFleet } = await import("../static/js/sim/npc.js");
const { Autopilot } = await import("../static/js/brain/brain.js");
const { buildSnapshot } = await import("../static/js/brain/sensors.js");
const { sampleCandidates, simulateAll } = await import("../static/js/brain/candidates.js");

// A four-way junction without a sign or signal at (0, 0), one lane each way, 50 km/h; the car comes from the west
// on the major road and turns left to the north (as in scripts/test_fog_unprotected_left.mjs).
const ARM = 150,
  LINE = ARM - 8,
  HALF = 1.6;
const right = (a, b) => {
  const dx = b[0] - a[0],
    dy = b[1] - a[1],
    d = Math.hypot(dx, dy);
  return [dy / d, -dx / d];
};
const arms = { w: 180, e: 0, n: 90, s: -90 },
  ends = { c: [0, 0] },
  edges = [],
  lanes = [];
for (const [arm, deg] of Object.entries(arms))
  ends[arm] = [ARM * Math.cos((deg * Math.PI) / 180), ARM * Math.sin((deg * Math.PI) / 180)].map(
    (v) => Math.round(v * 1e6) / 1e6,
  );
for (const arm of Object.keys(arms))
  for (const [id, from, to, incoming] of [
    [`${arm}_in`, arm, "c", true],
    [`${arm}_out`, "c", arm, false],
  ]) {
    const pts = [ends[from], ends[to]],
      [rx, ry] = right(...pts);
    const major = arm === "w" || arm === "e";
    edges.push({
      id,
      from,
      to,
      pts,
      length: ARM,
      lanes: 1,
      lane_width: 3.2,
      lane_offsets: [HALF],
      asphalt: [-3.2, 3.2],
      parking: [0, 0],
      cls: major ? "secondary" : "residential",
      limit: 13.9,
      oneway: false,
      name: major ? "West Street" : "North Street",
      ...(incoming
        ? { control: { type: "uncontrolled", id: "j", s_line: LINE, rule: major ? "major" : "minor" } }
        : {}),
    });
    lanes.push({ edge: id, idx: 0, pts: pts.map(([x, y]) => [x + rx * HALF, y + ry * HALF]) });
  }
const map = new MapData({
  bbox: [0, 0, 1, 1],
  extent: [-ARM - 20, -ARM - 20, ARM + 20, ARM + 20],
  edges,
  lanes,
  nodes: Object.entries(ends).map(([id, [x, y]]) => ({ id, x, y })),
  intersections: [],
  stops: [],
  buildings: [],
});
const joined = joinLanes(map.lane("w_in", 0).pts, map.lane("n_out", 0).pts),
  cum = cumulative(joined),
  polyline = [];
for (let s = 0; s < cum.at(-1); s += 1) polyline.push(pointAt(joined, cum, s));
polyline.push(joined.at(-1));
const routeData = { id: "left", polyline, edges: ["w_in", "n_out"], turns: [], start_s: 0, goal_s: 160 };
const round = (x) => Math.round(x * 100) / 100;

// The car with its front bumper at `frontS` along the route, at `v` m/s; `others` as [x, y, heading, speed].
function setup(frontS, v, others = []) {
  setWeather("dry");
  const world = new World(map, { parked: 0, pedestrians: 0 });
  world.route = new Route(routeData, map, world.ego.spec);
  const front = world.ego.spec.length - world.ego.spec.rearOverhang,
    [x, y] = world.route.pointAt(frontS - front),
    psi = world.route.headingAt(frontS - front);
  Object.assign(world.ego, { x, y, psi, v });
  world.destination = world.route.endPoint();
  const fleet = new NpcFleet(world, { count: 0, bikes: 0, seed: 3 });
  fleet.nextPull = fleet.nextPark = Infinity;
  others.forEach(([ox, oy, h, speed], k) =>
    fleet.vehicles.push(Object.assign(new Vehicle(ox, oy, h, speed), { id: `oncoming_${k}` })),
  );
  world._road = world.roadInfo();
  world.resetContactHistory();
  return { world, fleet, front };
}
function decide(world) {
  const snap = buildSnapshot(world);
  const candidates = sampleCandidates(snap, world);
  simulateAll(candidates, snap, world);
  return { snap, candidates };
}

// Where the car waits to turn: short of an oncoming car's path.
const waitS = (() => {
  const { world } = setup(LINE - 10, 5, [[40, HALF, Math.PI, 11]]);
  const o = buildSnapshot(world).intersection?.oncoming;
  assert.equal(o?.id, "oncoming_0", "it waits for an oncoming car");
  return o.yield_s_route;
})();
assert.ok(waitS > LINE && waitS < ARM, `the wait point (${round(waitS)} m) is past the line, in the junction`);

{
  // Stopped at its wait point, a fire truck coming the other way 60 m out: the car holds where it is.
  const { world, fleet } = setup(waitS, 0);
  const truck = fleet.emergency.dispatch({ relation: "ahead", kind: "fire_truck", distance: 60 });
  assert.equal(truck?.kind, "fire_truck");
  const { snap, candidates } = decide(world);
  const e = snap.emergency;
  assert.equal(e?.id, truck.id, "the fire truck calls on the car");
  assert.equal(e.from, "ahead");
  assert.equal(e.clearing, false, "waiting to turn across its path is not clearing the junction");
  assert.equal(e.waits, true);
  assert.equal(e.offset_m, 0, "no pull to the right inside the junction");
  assert.ok(e.bumper_to_stop_m < 0.5, `it stops where it is (${round(e.bumper_to_stop_m)} m on)`);
  const eligible = candidates.filter((c) => !c.reject);
  assert.equal(
    eligible.some((c) => c.id === "pull_over"),
    true,
    "holding still is offered",
  );
  assert.equal(
    eligible.every((c) => c.sim.progress_m < 2),
    true,
    `nothing eligible turns across: ${eligible.map((c) => `${c.id} ${round(c.sim.progress_m)}`).join(", ")}`,
  );
  console.log("✓ at its wait point, an emergency vehicle from ahead holds the car where it is");
}

{
  // Closed loop with Rules: the car keeps its place until the truck has gone by, then turns.
  const { world, fleet, front } = setup(waitS, 0);
  const truck = fleet.emergency.dispatch({ relation: "ahead", kind: "fire_truck", distance: 60 });
  const autopilot = new Autopilot(world);
  autopilot.setBrain("rules");
  autopilot.setEnabled(true);
  const start = [world.ego.x, world.ego.y];
  let moved = 0,
    passed = false;
  for (let k = 0; k < 60 * 60 && world.ego.y < 30; k++) {
    stepWorld({ world, fleet, autopilot }, 1 / 60, world.t * 1000);
    if (autopilot.firing) await autopilot.firing;
    // (gone by: its front beyond the car's rear, going west)
    passed ||= truck.x + truck.spec.length - truck.spec.rearOverhang < world.ego.x - world.ego.spec.rearOverhang - 1;
    if (!passed) moved = Math.max(moved, Math.hypot(world.ego.x - start[0], world.ego.y - start[1]));
  }
  assert.equal(passed, true, "the truck went by");
  assert.ok(moved < 1.5, `the car kept its place until then (moved ${round(moved)} m)`);
  assert.equal(world.violations.collisions, 0);
  assert.equal(world.violations.failed_to_yield, 0);
  assert.equal(
    world.ego.y >= 30,
    true,
    `it turned once the truck had gone (front ${round(world.ego.y + front)} m north)`,
  );
  console.log("✓ the car waits for the truck to go by, then turns");
}

{
  // With time to get across before it comes (a fire truck 95 m out, 9 s away), the car clears the junction, as
  // before: holding for one that far off cost Kitsilano city snow s1-7 its drive.
  const { world, fleet } = setup(waitS, 0);
  const truck = fleet.emergency.dispatch({ relation: "ahead", kind: "fire_truck", distance: 95 });
  const e = buildSnapshot(world).emergency;
  assert.equal(e?.id, truck.id, "the fire truck calls on the car");
  assert.ok(e.eta_s > 8, `it is ${round(e.eta_s)} s away`);
  assert.equal(e.clearing, true, "with time to spare it clears the junction");
  assert.equal(e.waits, undefined);
  console.log("✓ with time to get across first, the car clears the junction");
}

{
  // Moving through the junction too fast to stop where it is, the car still clears it, as before.
  const { world, fleet } = setup(LINE + 2, 7);
  fleet.emergency.dispatch({ relation: "ahead", kind: "fire_truck", distance: 70 });
  const e = buildSnapshot(world).emergency;
  assert.equal(e?.clearing, true, "committed, it clears the junction");
  assert.equal(e.waits, undefined);
  console.log("✓ a car moving through too fast to stop still clears the junction");
}
process.exit(0);
