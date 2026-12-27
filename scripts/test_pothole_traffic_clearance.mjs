// A pothole shift must leave room beside parked cars. City s1-4 queued behind a car
// that shifted toward the kerb, then treated a parked car as an immovable leader.
import assert from "node:assert/strict";
import { clearanceStreet } from "./straight_roads.mjs";
import { offstageFleet } from "./drive_setup.mjs";
import { NpcPath } from "../static/js/sim/npc.js";
import { Vehicle } from "../static/js/sim/vehicle.js";
import { StopMemory } from "../static/js/sim/signals.js";
import { npcPothole, potholeOnLane, safeSpeed, wheelPoints, inPothole } from "../static/js/sim/potholes.js";
import { obbOverlap } from "../static/js/sim/collision.js";

const { map, edge } = clearanceStreet();
const { world, fleet } = offstageFleet(map, 3, { potholes: true, followingDistance: true });
const car = Object.assign(new Vehicle(80, 0, 0, 4), {
  id: "traffic",
  v0: 10,
  driver: { aMax: 1.5, b: 2, s0: 2, T: 1.2, react: 0.5, lcRate: 0 },
  stopMem: new StopMemory(),
  frozen: 0,
  waiting: 0,
});
car.path = new NpcPath(map, fleet.random);
car.path.start(edge.id, 0, 80);
fleet.vehicles.push(car);
const hole = potholeOnLane(map, edge.id, 0, 110, { id: "hole", offset: -0.95, b: 0.3, depth: 0.07 });
world.potholes.setList([hole]);
assert.ok(npcPothole(world, car, 83.6).shift > 0.3, "with room, ease right round the hole");
const parked = Object.assign(new Vehicle(100, -2.55, 0, 0), { id: "parked", edge: edge.id, curb: "right" });
world.parked.add(parked);
const plan = npcPothole(world, car, 83.6);
assert.equal(plan.shift, 0, "with that way occupied, stay in the lane centre");
assert.ok(Number.isFinite(plan.limit), "plan to slow over the hole");
let touched = false,
  crossed = false,
  crossingSpeed = 0;
for (let k = 0; k < 30 * 60 && car.x < 145; k++) {
  fleet.step(1 / 60);
  world.t += 1 / 60;
  touched ||= obbOverlap(car.obb(), parked.obb(), 0);
  if (wheelPoints(car).some(([x, y]) => inPothole(hole, x, y))) {
    crossed = true;
    crossingSpeed = Math.max(crossingSpeed, car.v);
  }
}
assert.ok(car.x > 140, `traffic carried on past the parked car and hole: x=${car.x}`);
assert.equal(touched, false);
assert.equal(crossed, true, "took the hole slowly instead of squeezing toward the parked car");
assert.ok(crossingSpeed <= safeSpeed(hole) + 0.5, `crossed at ${crossingSpeed} m/s`);
process.exit(0);
