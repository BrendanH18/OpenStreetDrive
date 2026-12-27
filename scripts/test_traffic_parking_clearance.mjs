// The older parking-in controller still needs stopping room behind a stopped driven car.
import assert from "./safe_assert.mjs";
import { clearanceStreet } from "./straight_roads.mjs";
import { offstageFleet } from "./drive_setup.mjs";
import { Vehicle } from "../static/js/sim/vehicle.js";
import { NpcPath } from "../static/js/sim/npc.js";
import { reserveSlot } from "../static/js/sim/parking.js";
import { obbOverlap } from "../static/js/sim/collision.js";

const { map, edge } = clearanceStreet();
const span = { sFrom: 88.6, sTo: 94.1 };
function parkingPlan(weather) {
  const { world, fleet } = offstageFleet(map, 1, { weather, followingDistance: true });
  Object.assign(world.ego, { x: 47.63, y: 0, psi: 0, v: 0 });
  const n = new Vehicle(40, 0);
  n.path = new NpcPath(map, fleet.random);
  n.path.start(edge.id, 0, 40);
  fleet.vehicles.push(n);
  const slot = { edge: edge.id, curb: "right", x: 90, y: -2 };
  reserveSlot(null, slot, n, span);
  n.parking = { start: 40, end: 90, lat: 2, t: 0, slot };
  n.signal = slot.curb;
  return { n, ego: world.ego, fleet, slot };
}

for (const weather of ["dry", "rain", "snow"]) {
  const { n, ego, fleet, slot } = parkingPlan(weather);
  for (let k = 0; k < 10 * 60; k++) {
    fleet.parkStep(n, 1 / 60);
    assert.equal(obbOverlap(n.obb(), ego.obb()), false, `${weather}: parking car stops before the ego`);
  }
  assert.ok(n.v < 0.1, `${weather}: parking waits behind the stopped car`);
  assert.ok(n.x > 40.1, `${weather}: still approaches the bay when there is room`);
  assert.ok(slot.reserved?.owner === n);
  n.parking.t = 35;
  fleet.parkStep(n, 1 / 60);
  assert.equal(slot.reserved === null, true, "timeout releases the driver's own bay");
  assert.equal(n.parking === null, true);
  assert.equal(n.signal, null);
}

console.log("Parking-in keeps stopping room in dry, rain and snow");
process.exit(0);
