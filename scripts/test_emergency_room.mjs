// Kitsilano city. A parked car can limit lateral room and a passing emergency vehicle can cut back
// across the nose (snow s1-11).
import assert from "node:assert/strict";
import { throughWorld } from "./drive_setup.mjs";
import { ambulance } from "./emergency_fixtures.mjs";
import { auditEmergency } from "../static/js/sim/emergency-audit.js";
import { Vehicle, BUS } from "../static/js/sim/vehicle.js";
import { parkedRoom, PARKED_CLEAR_M } from "../static/js/sim/emergency.js";
import { buildSnapshot } from "../static/js/brain/sensors.js";

// A two-way street, one 3.2 m lane each way and parking lanes, the car's lane centre at y = -1.6.
function street(lanes = 1) {
  const east = lanes === 2 ? { lane_offsets: [1.6, 4.8], asphalt: [-5.3, 8.5] } : {};
  const world = throughWorld({ east });
  world.placeOnLane(world.map.lane("in", 0), 0);
  return world;
}
// The ambulance passes the car's centre between the 9.5 s and 10 s samples.
function passBy(world, ev) {
  const level = world.ego.center[0] - (ev.spec.length / 2 - ev.spec.rearOverhang);
  for (let k = 0; k <= 20; k++) {
    world.t = k * 0.5;
    ev.x = level + (k - 19.5) * 3;
    ev.path.s = ev.x + 200;
    auditEmergency(world, world.roadInfo());
    if (k >= 19) assert.equal(Math.sign(world.evCalls.get(ev.id).ahead), k === 19 ? -1 : 1, `at ${world.t} s`);
  }
  return world.violations.failed_to_yield;
}
function parkBeside(world, right) {
  // a car at the kerb from 6 m behind to 6 m ahead of the car, its body reaching to `right` m right of the lane's centre
  for (const dx of [-6, 0, 6]) {
    const c = new Vehicle(world.ego.x + dx, 0, 0, 0);
    c.id = `parked_${dx}`;
    c.edge = "in";
    c.curb = "right";
    c.y = -1.6 - right - c.obb().halfWidth;
    world.parked.add(c);
  }
}

{
  // Cars parked close to the line: their bodies 1.55 m right of the lane's centre.
  const world = street();
  parkBeside(world, 1.55);
  const room = parkedRoom(world, world.ego.x + 1.4, -1.6, 0, world.ego.spec);
  assert.ok(
    Math.abs(room - (1.55 - world.ego.spec.width / 2 - PARKED_CLEAR_M - 0.05)) < 0.02,
    `room beside them ${room.toFixed(2)} m`,
  );
  assert.ok(room < 0.3, "less than the usual pull-over");
  // (a car parked only further ahead counts when the stretch ahead it pulls over into is asked for)
  assert.equal(parkedRoom(world, world.ego.x - 20, -1.6, 0, world.ego.spec), Infinity, "20 m back, none beside it");
  assert.ok(
    parkedRoom(world, world.ego.x - 20, -1.6, 0, world.ego.spec, 8) < 0.3,
    "with 8 m more ahead, the first of them",
  );
  // (the plan aims no further)
  world.ego.v = 6;
  const ev = ambulance(world);
  const snap = buildSnapshot(world);
  assert.ok(snap.emergency.offset_m <= room + 1e-6, `aims ${snap.emergency.offset_m.toFixed(2)} m over`);
  // (the audit: that far over, less the usual settling allowance, is pulled over; in the lane's centre is not)
  world.ego.v = 0;
  world.ego.y = -1.6 - (room - 0.08);
  assert.equal(passBy(world, ev), 0, "pulled over as far as the parked cars allow");
}
{
  const world = street();
  parkBeside(world, 1.55);
  const ev = ambulance(world);
  assert.equal(passBy(world, ev), 1, "staying in the lane's centre beside them is not");
}
{
  // Two lanes the car's way, the car stopped in the left one, a bus alongside in the right lane.
  const world = street(2);
  const bus = Object.assign(new Vehicle(world.ego.x - 3, -4.8 - 0.3, 0, 0, BUS), { id: "bus_1" });
  world.npcs.push(bus);
  const ev = ambulance(world);
  assert.equal(passBy(world, ev), 0, "the lane it would pull into is taken: stopping is yielding");
}
{
  const world = street(2);
  const ev = ambulance(world);
  assert.equal(passBy(world, ev), 1, "with the right lane free, staying in the left lane is not");
}
{
  // Told to drive on (pulled over, the vehicle stuck behind), then the vehicle draws alongside.
  const world = street();
  world.ego.y = -1.6 - 0.3;
  const ev = ambulance(world);
  ev.x = world.ego.x - 12;
  ev.path.s = ev.x + 200;
  auditEmergency(world, world.roadInfo());
  // (the audit's drive-on latch, as auditEmergency (sim/emergency-audit.js) sets it for a car pulled over that holds it up)
  world.evCalls.get(ev.id).lead = true;
  assert.equal(buildSnapshot(world).emergency?.lead, true, "told to drive on");
  ev.x = world.ego.x - 2;
  ev.path.s = ev.x + 200;
  const snap = buildSnapshot(world);
  assert.equal(snap.emergency?.alongside, true, "the vehicle alongside, going round");
  assert.equal(snap.emergency.lead, false, "the car does not lead off beside it");
  assert.equal(snap.emergency.bumper_to_stop_m, 0, "it keeps still where it is");
}
console.log("Emergency yields beside parked cars, boxed in on the right, and with the vehicle alongside");
process.exit(0);
