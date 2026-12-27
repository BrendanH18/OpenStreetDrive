// A driver waiting inside a left turn crept into the path of an oncoming emergency vehicle at 2 m/s.
import assert, { assertFields } from "./safe_assert.mjs";
import { resample, uncontrolledPack } from "./junction_fixtures.mjs";
import { emergencyLeft } from "./junction_drives.mjs";
const { MapData, joinLanes } = await import("../static/js/map/mapdata.js");
const { Vehicle, FIRE_TRUCK } = await import("../static/js/sim/vehicle.js");
const { stepWorld } = await import("../static/js/sim/step.js");
const { Autopilot } = await import("../static/js/brain/brain.js");
const { buildSnapshot } = await import("../static/js/brain/sensors.js");
const { sampleCandidates, simulateAll } = await import("../static/js/brain/candidates.js");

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

{
  // Halfway through the turn the rear corner projects farther west than the rear axle or bumper centre.
  const car = new Vehicle(0, 0, Math.PI / 4, 0);
  const west = -(car.spec.rearOverhang + car.spec.width / 2) * Math.SQRT1_2;
  for (const gap of [-1, 0.9, 1.1]) {
    const truck = new Vehicle(west - gap - FIRE_TRUCK.rearOverhang, HALF, Math.PI, 0, FIRE_TRUCK);
    assert.equal(westboundPass(car, truck).passed, gap > 1, `westbound rear clearance ${gap} m`);
  }
}

function decide(world) {
  const snap = buildSnapshot(world);
  const candidates = sampleCandidates(snap, world);
  simulateAll(candidates, snap, world);
  return { snap, candidates };
}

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
    passed ||= westboundPass(world.ego, truck).passed;
    if (!passed) moved = Math.max(moved, Math.hypot(world.ego.x - start[0], world.ego.y - start[1]));
  }
  assert.equal(passed, true, "the truck went by");
  assert.ok(moved < 1.5, `the car kept its place until then (moved ${round(moved)} m)`);
  assertFields(world.violations, { collisions: 0, failed_to_yield: 0 });
  assert.equal(
    world.ego.y >= 30,
    true,
    `it turned once the truck had gone (front ${round(world.ego.y + front)} m north)`,
  );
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
}

{
  // Moving through the junction too fast to stop where it is, the car still clears it, as before.
  const { world, fleet } = setup(LINE + 2, 7);
  fleet.emergency.dispatch({ relation: "ahead", kind: "fire_truck", distance: 70 });
  const e = buildSnapshot(world).emergency;
  assert.equal(e?.clearing, true, "committed, it clears the junction");
  assert.equal(e.waits, undefined);
}
process.exit(0);
