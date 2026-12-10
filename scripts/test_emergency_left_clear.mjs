// A car turning left that has decided to clear the junction ahead of an emergency vehicle coming the other way
// (sim/emergency-yield.js emergencyYield, `across`) used to keep that decision whatever happened on its way across.
// Held short by a pedestrian on the crosswalk of the street it turns into, it drove on and stopped 2 m short of them
// with its body across the vehicle's lane, and the vehicle stood behind it until it stood down. On its way across it
// now takes the decision back when it is held (by a pedestrian short of getting past the vehicle's path, or to a
// crawl without the time left to get across), stops where it is on its own side, and does not take it up again for
// that call. Nothing in its way, it keeps the decision (rechecking it as it moved made the car switch between
// clearing and waiting in Kitsilano city snow s1-7).
// node --experimental-default-type=module scripts/test_emergency_left_clear.mjs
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
const { PED } = await import("../static/js/sim/pedestrians.js");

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

// Where the car waits to turn: short of an oncoming car's path.
const waitS = (() => {
  const { world } = setup(LINE - 10, 5, [[40, HALF, Math.PI, 11]]);
  const o = buildSnapshot(world).intersection?.oncoming;
  assert.equal(o?.id, "oncoming_0", "it waits for an oncoming car");
  return o.yield_s_route;
})();
assert.ok(waitS > LINE && waitS < ARM, `the wait point (${round(waitS)} m) is past the line, in the junction`);

// Ahead of the car (its front at its wait point, at rest), a fire truck far enough out to let it get across first.
const FAR_M = 95;
// The car's body against the truck's lane (westbound, its middle at y = HALF): the furthest north any corner of it is.
const northmost = (ego) => Math.max(...ego.corners().map(([, y]) => y));

// A drive from the wait point, the truck 95 m out. With `walker` a pedestrian steps on to the crosswalk of the
// street the car turns into, 9 m north of the junction, as the car moves off: they hold it short of getting past
// the truck's lane. Until the truck has gone by: how far north the car's body got, whether the car was told to
// clear the junction and then to wait (and back), how long the truck stood still, and the World's tallies.
async function drive(walker) {
  const { world, fleet } = setup(waitS, 0);
  const truck = fleet.emergency.dispatch({ relation: "ahead", kind: "fire_truck", distance: FAR_M });
  assert.equal(truck?.kind, "fire_truck");
  const autopilot = new Autopilot(world);
  autopilot.setBrain("rules");
  autopilot.setEnabled(true);
  const kid = new Vehicle(HALF, 9, Math.PI, 0, PED);
  Object.assign(kid, { id: "walker", kind: "pedestrian", crossing: { from: [6, 9], to: [-6, 9] } });
  let reach = -Infinity,
    passed = false,
    stood = 0,
    cleared = false,
    waited = false,
    flips = 0,
    last = null;
  for (let k = 0; k < 30 * 60 && !passed; k++) {
    if (walker && !world.crowd.list.length && world.ego.v > 0.5) world.crowd.list = [kid];
    stepWorld({ world, fleet, autopilot }, 1 / 60, world.t * 1000);
    if (autopilot.firing) await autopilot.firing;
    const e = autopilot.snap?.emergency;
    if (e?.id === truck.id) {
      const now = e.clearing ? "clear" : e.waits ? "wait" : null;
      if (now && last && now !== last) flips++;
      last = now ?? last;
      cleared ||= e.clearing;
      waited ||= !!e.waits;
    }
    reach = Math.max(reach, northmost(world.ego));
    if (Math.abs(truck.v) < 0.1) stood += 1 / 60;
    // (gone by: its rear beyond the car's front, going west)
    passed = truck.x - truck.spec.rearOverhang < world.ego.x - world.ego.spec.rearOverhang - 1;
  }
  return { world, truck, passed, t: world.t, reach, stood, cleared, waited, flips };
}

{
  // Held short by a pedestrian on the far crosswalk once on its way: the car takes its decision back and waits on its
  // own side of the street. It used to drive on and stop 2 m short of them, its body across the truck's lane: the
  // truck stood behind it until it stood down 20 s later.
  const run = await drive(true);
  const lane = HALF - run.truck.spec.width / 2;
  assert.ok(
    run.reach < lane,
    `the car kept out of the truck's lane until it had gone by (${round(run.reach)} m north, the lane from ${round(lane)} m)`,
  );
  assert.ok(run.stood < 0.5, `the truck never stood still for it (${round(run.stood)} s)`);
  assert.equal(run.passed, true, "the truck went by");
  assert.ok(run.t < 15, `without waiting for the car (gone by after ${round(run.t)} s)`);
  assert.equal(run.cleared, true, "it set off to clear the junction ahead of the truck");
  assert.equal(run.waited, true, "held short, it waits for the truck instead");
  assert.equal(run.flips, 1, `it changed its mind once, not back and forth (${run.flips})`);
  assert.equal(run.world.violations.collisions, 0);
  assert.equal(run.world.violations.failed_to_yield, 0);
  console.log("✓ held short of getting across by a pedestrian, the car waits on its own side for the truck");
}

{
  // Nothing in its way, the car gets across ahead of the truck as it decided to, without ever switching to waiting
  // (Kitsilano city snow s1-7 switched between the two when the decision was checked again as the car moved).
  const run = await drive(false);
  assert.equal(run.cleared, true, "it clears the junction");
  assert.equal(run.waited, false, "and never switches to waiting");
  assert.equal(run.flips, 0);
  assert.equal(run.passed, true, "the truck went by");
  assert.equal(run.world.violations.collisions, 0);
  assert.equal(run.world.violations.failed_to_yield, 0);
  console.log("✓ with nothing in its way, the car keeps its decision to clear the junction");
}

// The car on its way across from its wait point, `ahead` m on at `v` m/s and `a` m/s^2, with the decision to clear
// the junction taken at rest at the wait point, the truck then FAR_M out: what it is told.
function onItsWay(ahead, v, a, { before = null } = {}) {
  const { world, fleet } = setup(waitS, 0);
  const truck = fleet.emergency.dispatch({ relation: "ahead", kind: "fire_truck", distance: FAR_M });
  const first = buildSnapshot(world).emergency;
  assert.equal(first?.clearing, true, "at rest at the wait point it decides to clear the junction");
  assert.equal(world.evYield.across, true);
  before?.(world);
  const front = world.ego.spec.length - world.ego.spec.rearOverhang,
    [x, y] = world.route.pointAt(waitS + ahead - front),
    psi = world.route.headingAt(waitS + ahead - front);
  Object.assign(world.ego, { x, y, psi, v, a });
  return { world, truck, e: buildSnapshot(world).emergency };
}
{
  // Speeding up from its wait point, below the crawl, it keeps its decision; so it does at the speed it turns at.
  for (const [v, a] of [
    [0.6, 1.4],
    [2, 0],
  ]) {
    const { e } = onItsWay(0.4, v, a);
    assert.equal(e?.clearing, true, `at ${v} m/s, speeding up at ${a} m/s^2, it still clears the junction`);
    assert.equal(e.waits, undefined);
  }
  // Held to a crawl, it no longer gets across in time: it takes the decision back, and stops where it is.
  const { world, e } = onItsWay(0.4, 0.6, -0.3);
  assert.equal(e?.clearing, false, "held to a crawl, it no longer clears the junction");
  assert.equal(e.waits, true);
  assert.ok(e.bumper_to_stop_m < 0.2, `it stops where it is (${round(e.bumper_to_stop_m)} m on)`);
  assert.equal(world.evYield.withdrawn, true);
  // Planned again (its route re-planned, say), standing at rest with time enough again, it keeps waiting.
  world.evYield.route = null;
  Object.assign(world.ego, { v: 0, a: 0 });
  const again = buildSnapshot(world).emergency;
  assert.equal(again?.clearing, false, "a new plan does not take back the decision to wait");
  assert.equal(again.waits, true);
  console.log("✓ held to a crawl, the car takes back its decision to clear the junction, for good");
}
process.exit(0);
