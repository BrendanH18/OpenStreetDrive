// Kitsilano s1-5. Steering back to centre under hard braking can hit the reversing fire truck.
import assert from "node:assert/strict";
import { throughWorld } from "./drive_setup.mjs";
import { Vehicle, FIRE_TRUCK } from "../static/js/sim/vehicle.js";
import { buildSnapshot } from "../static/js/brain/sensors.js";
import { sampleCandidates, simulateAll } from "../static/js/brain/candidates.js";

function rig(lateral, { truck = false } = {}) {
  // a two-way street, one lane each way: the car's lane centre 1.75 m right of the centreline
  const world = throughWorld({
    both: { lane_offsets: [1.75], lane_width: 3.5, asphalt: [-5.6, 5.6], parking: [0, 0], limit: 13.9 },
  });
  Object.assign(world.ego, { x: 100, y: -1.75 - lateral, psi: 0, v: 7 });
  if (truck) {
    // a fire truck backing slowly the car's way, its body across the centreline into the car's lane,
    // alongside the car's nose
    const t = new Vehicle(world.ego.x + 6 + FIRE_TRUCK.length / 2, 0.45, Math.PI, -1.2, FIRE_TRUCK);
    t.id = "fire_truck_1";
    t.kind = "fire_truck";
    world.npcs.push(t);
  }
  const snap = buildSnapshot(world);
  return { world, snap, brake: sampleCandidates(snap, world).find((c) => c.id === "hard_brake") };
}

assert.equal(rig(0).brake.law.offset, 0, "on the centre: brake on the centre");
assert.equal(rig(0.5).brake.law.offset, 0, "half a metre over: still the centre");
for (const sign of [-1, 1]) {
  assert.equal(rig(sign * 0.74).brake.law.offset, 0, "just inside the line-hold threshold");
  assert.equal(rig(sign * 0.76).brake.law.offset, sign, "just outside the line-hold threshold");
}
// At the threshold the half-metre tie rounds toward positive lateral on both sides.
assert.equal(rig(0.75).brake.law.offset, 1);
assert.equal(rig(-0.75).brake.law.offset, -0.5);
assert.equal(rig(1.1).brake.law.offset, 1, "a metre right of the centre: brake on that line");
assert.equal(rig(-0.9).brake.law.offset, -1, "and a metre left");
// Beside the truck: the hard brake on its line keeps clear; steering back to the centre would not.
const { world, snap, brake } = rig(1.1, { truck: true });
const back = { id: "back_to_centre", law: { ...brake.law, offset: 0 } };
simulateAll([brake, back], snap, world);
assert.equal(brake.sim.collision, null, "braking on its line misses the truck");
assert.equal(back.sim.collision?.id, "fire_truck_1", "steering back while braking hits the truck");
console.log("A hard brake well off the lane's centre keeps to its line");
process.exit(0);
