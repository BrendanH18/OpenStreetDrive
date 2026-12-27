// Clearing a junction for a siren still requires a timely deceleration on rain grip.
import assert, { assertFields } from "./safe_assert.mjs";
const { fixtureWorld } = await import("../static/tests/jev-fixtures.js");
const { NpcFleet } = await import("../static/js/sim/npc.js");
const { Vehicle } = await import("../static/js/sim/vehicle.js");
const { buildSnapshot } = await import("../static/js/brain/sensors.js");
const { decide } = await import("./drive_checks.mjs");
const { ambulance, drivePullOver } = await import("./emergency_fixtures.mjs");
const world = fixtureWorld({ weather: "rain" });
Object.assign(world.ego, { x: 100, v: 3.6633 });
const fleet = new NpcFleet(world, { count: 0, bikes: 0 });
fleet.nextPull = fleet.nextPark = Infinity;
const ev = fleet.emergency.dispatch({ relation: "behind", kind: "ambulance", distance: 80 });
assert.equal(!!ev, true);
fleet.emergency.step = () => {};
// The approach is already latched to a stop beyond a junction, leaving room to steer over.
world.evYield = { id: ev.id, route: world.route, stop: 160, speed: world.ego.v, since: 0, clearing: true, lead: false };
// The full pull-over is unavailable beside this parked car; a lane manoeuvre wins.
const parked = new Vehicle(108, -2.3, 0, 0);
world.parked.add(parked);
await drivePullOver(world, 5, { fleet });
assert.equal(world.violations.collisions, 0);
assert.equal(world.violations.failed_to_yield, 0, "extra clearing room does not postpone slowing for a siren");
assert.equal(world.ego.v < 3, true, "actual vehicle response reaches yielding speed");
world.parked.remove(parked);
const { snap, candidates } = decide(world);
assertFields(snap.emergency, { clearing: true, lead: false });
assert.equal(snap.emergency.max_speed_mps, 10 / 3.6);
const lanes = candidates.filter((c) => c.law.kind === "lane");
assert.ok(lanes.some((c) => c.eligible && c.id !== "pull_over"));
for (const c of lanes) assert.ok(c.law.vTarget <= snap.emergency.max_speed_mps, c.id);
world.evCalls.get(ev.id).lead = true;
const released = decide(world);
assert.equal(released.snap.emergency.lead, true);
assert.ok(
  released.eligible.some((c) => c.law.kind === "lane" && c.law.vTarget > 3),
  "a drive-on instruction releases the response ceiling",
);
console.log("Emergency junction clearing slows promptly through real wet-road actuator response");

// Braking for a line has already slowed the car faster than the siren's original plan.
// When the line clears, keep slowing from that speed while steering to the same stop.
const approach = fixtureWorld();
Object.assign(approach.ego, { x: 100, v: 11 });
ambulance(approach);
const stop = buildSnapshot(approach).emergency.stop_s_route;
approach.t = 2;
Object.assign(approach.ego, { x: 115, v: 4 });
await drivePullOver(approach, 4);
assert.equal(approach.evYield.stop, stop, "early braking keeps the original pull-over point");
assert.equal(approach.violations.failed_to_yield, 0, "the car keeps slowing after the line clears");
assert.ok(approach.ego.v > 0 && approach.ego.v < 3, "the car crawls on to finish pulling over");
process.exit(0);
