// City dry s1-11: a bicycle stopped across a walk trapped a pedestrian at its rear.
// Clear an already-entered crossing only when the pedestrian is clear of the bicycle's body/path.
import assert from "node:assert/strict";
import { clearanceStreet } from "./straight_roads.mjs";
import { crossingWalker, offstageFleet } from "./drive_setup.mjs";
import { NpcPath } from "../static/js/sim/npc.js";
import { Vehicle, BIKE } from "../static/js/sim/vehicle.js";
import { StopMemory } from "../static/js/sim/signals.js";
import { obbOverlap } from "../static/js/sim/collision.js";

const { map, edge } = clearanceStreet({ parking: false });
for (const [x, started] of [
  [40.2, true],
  [47, true],
  [40.2, false],
]) {
  const { world, fleet } = offstageFleet(map, 1);
  const bike = Object.assign(new Vehicle(40, -0.85, 0, 0, BIKE), {
    id: "bike",
    kind: "bike",
    side: 0.85,
    v0: 4,
    frozen: 0,
    waiting: 0,
    stopMem: new StopMemory(),
    path: new NpcPath(map, () => 0.5),
  });
  bike.path.start(edge.id, 0, 40);
  fleet.vehicles.push(bike);
  const cross = { node: null, from: [x, 6], to: [x, -6], jaywalk: true };
  const entered = bike.front[0] > x;
  const ped = crossingWalker(cross, {
    y: 1,
    pause: entered ? 0 : 3, // Without yielding, the cyclist would reach the walk before the walker clears the lane.
    crossing: started ? cross : null,
  });
  world.crowd.list = [ped];
  for (let k = 1; k <= 12 * 60; k++) {
    fleet.step(1 / 60);
    if (!entered && ped.y >= -edge.lane_width / 2)
      assert.ok(bike.front[0] < x, `cyclist yields while walker is at y=${ped.y}`);
    if (entered && k === 2 * 60)
      assert.ok(bike.x - BIKE.rearOverhang > x, "the rear clears the occupied walk within two seconds");
    world.crowd.step(1 / 60);
    world.t += 1 / 60;
    assert.equal(obbOverlap(bike.obb(), ped.obb()), false, `${x}: bicycle and pedestrian remain apart at tick ${k}`);
  }
  assert.equal(!!ped.gone, true, `${x}: pedestrian completes the crossing`);
  assert.equal(bike.x > 55, true, `${x}: cyclist carries on after the crossing clears`);
}
console.log("Cyclists clear an occupied crossing safely and still yield before entering one");
process.exit(0);
