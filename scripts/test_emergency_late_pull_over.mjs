// Kitsilano s1-4 at 06:30 on Vine Street. A delayed response can leave under 8 m to steer around parked
// cars, even when the original plan had room.
import assert from "node:assert/strict";
const { fixtureWorld } = await import("../static/tests/jev-fixtures.js");
const { NpcFleet } = await import("../static/js/sim/npc.js");
const { auditEmergency } = await import("../static/js/sim/emergency-audit.js");
const { Vehicle } = await import("../static/js/sim/vehicle.js");
const { drivePullOver } = await import("./emergency_fixtures.mjs");
const { buildSnapshot } = await import("../static/js/brain/sensors.js");
const { sampleCandidates, simulateAll } = await import("../static/js/brain/candidates.js");

// As in Kitsilano s1-4 when the pull-over began: the car 0.05 m left of its lane's centre at `v` m/s,
// 3.4 m short of its stop, an ambulance 80 m behind, cars parked close at the kerb behind it, and a
// pull-over planned at the call with ordinary steering room. Pursuing the ordinary lookahead from here
// the car stops 0.18 m right of its lane's centre, as on Vine Street.
function setup({ weather = "dry", room = 3.4, v = 1.33, age = 2.3 } = {}) {
  const world = fixtureWorld({ weather }),
    front = world.ego.spec.length - world.ego.spec.rearOverhang;
  Object.assign(world.ego, { x: 100, y: 0.05, v });
  const parked = [];
  for (const x of [88, 94.5]) {
    const car = new Vehicle(x, -2.54, 0, 0);
    car.id = `parked_${x}`;
    parked.push(car);
    world.parked.add(car);
  }
  const fleet = new NpcFleet(world, { count: 0, bikes: 0 });
  fleet.nextPull = fleet.nextPark = Infinity;
  const ev = fleet.emergency.dispatch({ relation: "behind", kind: "ambulance", distance: 80 });
  assert.equal(!!ev, true);
  fleet.emergency.step = () => {};
  world.evYield = {
    id: ev.id,
    route: world.route,
    stop: 100 + front + room,
    speed: v,
    since: -age,
    tight: false,
    clearing: false,
    reach: 0,
  };
  return { world, fleet, ev, parked };
}

{
  // a pull-over under way keeps the ordinary pursuit as it nears its stop, and so does one begun earlier
  // and dropped for a moment
  const { world } = setup();
  let snap = buildSnapshot(world, { candidate: { id: "pull_over" } });
  assert.equal(snap.emergency.steer_at_stop, false, "a pull-over under way keeps its pursuit");
  assert.equal(sampleCandidates(snap, world).find((c) => c.id === "pull_over").law.steerAtStop, undefined);
  snap = buildSnapshot(world, { candidate: { id: "keep_lane_stop" } });
  assert.equal(snap.emergency.steer_at_stop, false, "one begun and dropped keeps it");
}
for (const [room, age, why] of [
  [6.2, 2.3, "begun late with more than half the steering distance left (rain s1-9)"],
  [3.4, 0.5, "planned only half a second ago"],
]) {
  const { world } = setup({ room, age });
  const snap = buildSnapshot(world, { candidate: { id: "keep_lane_stop" } });
  assert.equal(snap.emergency.steer_at_stop, false, `ordinary pursuit: ${why}`);
}
{
  // one still not begun 2.3 s after it was planned, 3.4 m short of its stop, finishes within it
  const { world } = setup();
  const snap = buildSnapshot(world, { candidate: { id: "keep_lane_stop" } });
  assert.equal(snap.emergency.steer_at_stop, true, "a late pull-over finishes within its stop");
  assert.equal(sampleCandidates(snap, world).find((c) => c.id === "pull_over").law.steerAtStop, true);
  // (and stays so once it is under way)
  assert.equal(buildSnapshot(world, { candidate: { id: "pull_over" } }).emergency.steer_at_stop, true);
}

// After an interruption, the parked car leaves 0.27 m beside it. A car pointing slightly towards
// the kerb would swing too close at that target, but can reach 0.25 m of the lane's 0.30 m target.
for (const [psi, expected] of [
  [0, 0.27],
  [-0.03, 0.25],
]) {
  const { world } = setup({ room: 4.1, v: 0 });
  world.map.edges.get("street").lane_width = 3.2;
  Object.assign(world.ego, { y: 0, psi });
  world.evYield.speed = 2.91;
  const car = new Vehicle(104.2, -2.52, 0, 0);
  car.id = "parked_ahead";
  world.parked.add(car);
  const snap = buildSnapshot(world);
  assert.ok(Math.abs(snap.emergency.offset_m - expected) < 1e-9, `reachable pull-over at ${psi} rad`);
  const candidates = sampleCandidates(snap, world);
  simulateAll(candidates, snap, world);
  assert.equal(candidates.find((c) => c.id === "pull_over")?.reject, null, "the pull-over clears the parked car");
}

for (const weather of ["dry", "rain"]) {
  // closed loop, the late start in Kitsilano s1-4
  const { world, fleet, ev, parked } = setup({ weather });
  const { touched } = await drivePullOver(world, 8, { fleet, obstacles: parked });
  assert.equal(touched, false, `${weather}: clear of the parked cars`);
  assert.equal(Math.abs(world.ego.v) < 0.05, true, `${weather}: stopped`);
  const road = world.roadInfo();
  assert.equal(road.lateral >= 0.2, true, `${weather}: pulled over (${road.lateral.toFixed(2)} m right)`);
  assert.equal(Math.abs(road.heading_error) < 0.1, true, `${weather}: nearly square to the lane`);
  // the ambulance draws level, in the other half of the street
  const middle = world.ego.spec.length / 2 - world.ego.spec.rearOverhang;
  for (const [t, ahead] of [
    [world.t + 0.1, -0.1],
    [world.t + 0.2, 0.1],
  ]) {
    ev.x = world.ego.x + middle + ahead - (ev.spec.length / 2 - ev.spec.rearOverhang);
    ev.y = world.ego.y + 3.4;
    ev.psi = 0;
    ev.path.s = ev.x;
    world.t = t;
    auditEmergency(world, world.roadInfo());
  }
  assert.equal(world.violations.failed_to_yield, 0, `${weather}: yields as the ambulance draws level`);
}
process.exit(0);
