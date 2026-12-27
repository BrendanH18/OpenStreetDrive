// Toronto s2-2 on Sussex Avenue. A car waiting to pull out occupies the same kerb space as a parked
// car.
import assert from "node:assert/strict";
import { throughWorld } from "./drive_setup.mjs";
import { ambulance } from "./emergency_fixtures.mjs";
import { NpcFleet } from "../static/js/sim/npc.js";
import { Vehicle } from "../static/js/sim/vehicle.js";
import { parkedRoom, kerbCars, PULL_INTO_PARKING_M } from "../static/js/sim/emergency.js";
import { buildSnapshot } from "../static/js/brain/sensors.js";

// A two-way street, one 3.2 m lane each way and parking lanes, the car's lane centre at y = -1.6 and
// the right parking lane's centre at y = -4.25.
function street() {
  const world = throughWorld();
  world.placeOnLane(world.map.lane("in", 0), 100);
  world.ego.v = 6;
  // an ambulance coming up behind in the other lane
  ambulance(world);
  return world;
}
// A car in the right parking lane just ahead of where the car stops for the ambulance.
function kerbCar(_world, stopX) {
  const c = new Vehicle(stopX + 1, -4.25, 0, 0);
  c.id = "car_p1";
  c.edge = "in";
  c.curb = "right";
  return c;
}

const clear = buildSnapshot(street()).emergency;
assert.ok(clear && clear.stop_s_route !== null, "the car stops for the ambulance");
assert.equal(clear.offset_m, PULL_INTO_PARKING_M, "with the kerb free, it pulls over into the parking lane");
const stopX = clear.stop_s_route - 200;

// The same car parked there, and waiting there to pull out: the same pull-over, beside it.
const parkedWorld = street();
parkedWorld.parked.add(kerbCar(parkedWorld, stopX));
const parked = buildSnapshot(parkedWorld).emergency;
assert.ok(parked.offset_m < 0.5, `beside a parked car it keeps to its lane (${parked.offset_m.toFixed(2)} m over)`);

const world = street();
const waiting = Object.assign(kerbCar(world, stopX), { pull: { lat: 2.65, t: 0, T: 3.5, wait: 1 } });
world.npcs.push(waiting);
assert.equal(
  kerbCars(world, waiting.x, waiting.y, 5).filter((c) => c.id === "car_p1").length,
  1,
  "a car waiting to pull out stands at the kerb",
);
const beside = buildSnapshot(world).emergency;
assert.ok(
  Math.abs(beside.offset_m - parked.offset_m) < 1e-9,
  `beside one waiting to pull out, the same (${beside.offset_m.toFixed(2)} m over)`,
);
const room = (w) => parkedRoom(w, stopX + 1, -1.6, 0, w.ego.spec);
assert.ok(
  Math.abs(room(world) - room(parkedWorld)) < 1e-9 && Number.isFinite(room(world)),
  "the audit's room beside it is the parked car's",
);

// Once it is moving off, it is traffic, no longer at the kerb.
waiting.pull.moving = true;
waiting.v = 1;
assert.equal(kerbCars(world, waiting.x, waiting.y, 5).length, 0, "a car moving off is not at the kerb");
assert.equal(room(world), Infinity, "nor in the audit's room");

// Traffic clearing a junction must not change its pull-over target when a parked
// car starts signalling. Doing so left its tail in the path of the ambulance.
{
  const traffic = throughWorld();
  const fleet = new NpcFleet(traffic, { count: 0, bikes: 0 });
  const target = (front, id = "in") =>
    fleet.emergency.pullOverTo(traffic.ego, { id, lane: 0, sStart: 0, sEnd: 400 }, front);
  const car = kerbCar(traffic, -95);
  traffic.parked.add(car);
  const inLane = target(100);
  assert.ok(inLane < 0.5, "traffic keeps to its lane beside a parked car");
  const leaving = fleet.startPullOut(car);
  assert.ok(leaving?.pull.wait > 0, "the driver is waiting for a gap");
  assert.equal(target(100), inLane, "transferring to traffic does not empty the space");
  assert.equal(target(70), PULL_INTO_PARKING_M, "a distant pull-out leaves the kerb free");
  assert.equal(target(300, "out"), PULL_INTO_PARKING_M, "the opposite kerb is still free");
  leaving.pull.wait = 0;
  assert.equal(target(100), inLane, "the countdown can end before the car moves");
  leaving.pull.moving = true;
  assert.equal(target(100), PULL_INTO_PARKING_M, "the space opens once the car moves off");
}
console.log(
  `A car waiting to pull out is pulled over beside as a parked car (${beside.offset_m.toFixed(2)} m over, not ${PULL_INTO_PARKING_M} m)`,
);
process.exit(0);
