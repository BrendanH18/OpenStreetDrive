// City s1-11: a collection truck's following policy held it behind a kerbside car
// just inside its normal clearance. It must ease left within its lane, or wait if
// the lane leaves insufficient room; never relax the clearance or cross a line.
import assert from "node:assert/strict";
import { clearanceStreet } from "./straight_roads.mjs";
import { offstageFleet } from "./drive_setup.mjs";
import { Vehicle } from "../static/js/sim/vehicle.js";
import { boxGap } from "../static/js/sim/collision.js";

const { map, edge } = clearanceStreet();

function drive(parkedLateral) {
  const { world, fleet } = offstageFleet(map, 3, { followingDistance: true });
  const truck = fleet.collection.add(map.lane(edge.id, 0), 70, 4);
  truck.collect.every = Infinity;
  const parked = Object.assign(new Vehicle(100, -parkedLateral, 0, 0), { id: "parked", edge: edge.id, curb: "right" });
  world.parked.add(parked);
  let maxLeft = 0,
    minClearance = Infinity;
  for (let k = 0; k < 30 * 60 && truck.x < 140; k++) {
    fleet.step(1 / 60);
    world.t += 1 / 60;
    maxLeft = Math.max(maxLeft, truck.y);
    minClearance = Math.min(minClearance, boxGap(truck.obb(), parked.obb()));
    assert.ok(
      truck.corners().every(([, y]) => Math.abs(y) <= edge.lane_width / 2),
      `in lane at x=${truck.x}`,
    );
  }
  assert.ok(Number.isFinite(minClearance) && minClearance >= 0.3, `kept the traffic clearance: ${minClearance}`);
  return { x: truck.x, v: truck.v, maxLeft };
}
const passed = drive(2.49);
assert.ok(passed.x > 135, `the truck carried on: x=${passed.x}`);
assert.ok(passed.maxLeft > 0.01 && passed.maxLeft < 0.25, `eased left inside its lane: ${passed.maxLeft}`);
const blocked = drive(1.8);
assert.ok(blocked.x < 95 && blocked.v < 0.1, `waited where there is no room: x=${blocked.x}, v=${blocked.v}`);
assert.equal(blocked.maxLeft, 0, "does not move into the opposing lane to squeeze past");
process.exit(0);
