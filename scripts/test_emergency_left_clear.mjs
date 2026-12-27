// Kitsilano snow s1-7. Recalculating the decision to clear a left turn each tick made the car alternate
// between going and waiting.
import assert, { assertFields } from "./safe_assert.mjs";
import { resample, uncontrolledPack } from "./junction_fixtures.mjs";
import { emergencyLeft } from "./junction_drives.mjs";
const { MapData, joinLanes } = await import("../static/js/map/mapdata.js");
const { Vehicle } = await import("../static/js/sim/vehicle.js");
const { stepWorld } = await import("../static/js/sim/step.js");
const { Autopilot } = await import("../static/js/brain/brain.js");
const { buildSnapshot } = await import("../static/js/brain/sensors.js");
const { PED } = await import("../static/js/sim/pedestrians.js");

// A four-way junction without a sign or signal at (0, 0), one lane each way, 50 km/h; the car comes from the west
// on the major road and turns left to the north (as in scripts/test_fog_unprotected_left.mjs).
const ARM = 150,
  LINE = ARM - 8,
  HALF = 1.6;
const map = new MapData(uncontrolledPack(ARM, LINE));
const polyline = resample(joinLanes(map.lane("w_in", 0).pts, map.lane("n_out", 0).pts));
const routeData = { id: "left", polyline, edges: ["w_in", "n_out"], turns: [], start_s: 0, goal_s: 160 };
const round = (x) => Math.round(x * 100) / 100;

const { setup, waitS, westboundPass } = emergencyLeft(map, routeData, ARM, HALF, LINE, round);

// Ahead of the car (its front at its wait point, at rest), a fire truck far enough out to let it get across first.
const FAR_M = 95;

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
  const decisions = [];
  let reach = -Infinity,
    passed = false,
    stood = 0,
    clearedAt = Infinity,
    arrivedAt = Infinity,
    last = null;
  for (let k = 0; k < 30 * 60 && !passed; k++) {
    if (walker && !world.crowd.list.length && world.ego.v > 0.5) {
      world.crowd.list = [kid];
      decisions.push("walker");
    }
    stepWorld({ world, fleet, autopilot }, 1 / 60, world.t * 1000);
    if (autopilot.firing) await autopilot.firing;
    const e = autopilot.snap?.emergency;
    if (e?.id === truck.id) {
      const now = e.clearing ? "clear" : e.waits ? "wait" : null;
      if (now && now !== last) decisions.push(now);
      last = now ?? last;
    }
    const pass = westboundPass(world.ego, truck);
    reach = Math.max(reach, pass.north);
    if (pass.south > HALF + truck.spec.width / 2) clearedAt = Math.min(clearedAt, world.t);
    if (pass.arrived) arrivedAt = Math.min(arrivedAt, world.t);
    passed = pass.passed;
    if (Math.abs(truck.v) < 0.1) stood += 1 / 60;
  }
  return { world, truck, passed, t: world.t, reach, stood, decisions, clearedAt, arrivedAt };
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
  assert.deepEqual(run.decisions, ["clear", "walker", "wait"], "the walker makes it withdraw exactly once");
  assertFields(run.world.violations, { collisions: 0, failed_to_yield: 0 });
}

{
  // Nothing in its way, the car gets across ahead of the truck as it decided to, without ever switching to waiting
  // (Kitsilano city snow s1-7 switched between the two when the decision was checked again as the car moved).
  const run = await drive(false);
  assert.deepEqual(run.decisions, ["clear"]);
  assert.ok(
    run.clearedAt < run.arrivedAt && Number.isFinite(run.arrivedAt),
    `whole car clear at ${round(run.clearedAt)} s, truck arrived at ${round(run.arrivedAt)} s`,
  );
  assert.equal(run.passed, true, "the truck went by");
  assertFields(run.world.violations, { collisions: 0, failed_to_yield: 0 });
}

// The car on its way across from its wait point, `ahead` m on at `v` m/s and `a` m/s^2, with the decision to clear
// the junction taken at rest at the wait point, the truck then FAR_M out: what it is told.
function onItsWay(ahead, v, a) {
  const { world, fleet, front } = setup(waitS, 0);
  fleet.emergency.dispatch({ relation: "ahead", kind: "fire_truck", distance: FAR_M });
  const first = buildSnapshot(world).emergency;
  assert.equal(first?.clearing, true, "at rest at the wait point it decides to clear the junction");
  assert.equal(world.evYield.across, true);
  const s = waitS + ahead - front,
    [x, y] = world.route.pointAt(s),
    psi = world.route.headingAt(s);
  Object.assign(world.ego, { x, y, psi, v, a });
  return { world, e: buildSnapshot(world).emergency };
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
}
process.exit(0);
