// Victoria s1-2 clipped a pothole at 26 km/h. Forward simulations need the 10 cm SIM_PAD_M clearance.
import assert from "./safe_assert.mjs";
import { planningRoad } from "./straight_roads.mjs";
import { World } from "../static/js/sim/world.js";
import { Route } from "../static/js/map/route.js";
import * as PH from "../static/js/sim/potholes.js";
import { buildSnapshot } from "../static/js/brain/sensors.js";
import { sampleCandidates, simulateAll } from "../static/js/brain/candidates.js";

const { map, edge, points } = planningRoad(150, 300, 20);
const world = new World(map, { parked: 0, pedestrians: 0, potholes: true });
world.route = new Route({ id: "straight", polyline: points, edges: [edge.id], turns: [] }, map);

// Both paths clear the actual hole. Only the 5 cm miss is inside the prediction margin.
Object.assign(world.ego, { x: 105, y: 0, psi: 0, v: 10 });
const wheel = world.ego.spec.track / 2;
for (const [gap, rejection] of [
  [0.05, "hits_pothole_too_fast"],
  [0.11, null],
]) {
  const b = 0.35;
  const hole = PH.potholeOnLane(map, edge.id, 0, 120, { id: "near", b, offset: wheel - b - PH.TYRE_HALF_M - gap });
  assert.equal(PH.crossesPothole(hole, 117, -wheel, 123, -wheel), false);
  world.potholes.setList([hole]);
  const fast = { id: "straight", law: { kind: "lane", offset: 0, center: 0, vTarget: 10 } };
  simulateAll([fast], buildSnapshot(world), world);
  assert.equal(fast.reject, rejection, `${gap} m tyre clearance`);
}

// A hard brake while easing round one keeps the ease.
world.potholes.setList([
  PH.potholeOnLane(map, edge.id, 0, 120, { id: "p1", offset: -0.83, a: 0.43, b: 0.47, depth: 0.066 }),
]);
const brakeAt = (x, lateral) => {
  Object.assign(world.ego, { x, y: -lateral, psi: 0, v: 7 });
  world.route.hint = 0;
  const snap = buildSnapshot(world),
    list = sampleCandidates(snap, world);
  return {
    ease: list.find((c) => c.id === "ease_round_pothole")?.law.detour,
    brake: list.find((c) => c.id === "hard_brake").law.detour,
  };
};
const far = brakeAt(60, 0);
assert.equal(far.ease?.pothole, "p1");
assert.ok(far.ease.shift > 0, "the car eases right of the hole");
assert.equal(far.brake ?? null, null, "short of the ease, a hard brake keeps to the lane");
const close = brakeAt(far.ease.full - 2, 0.6);
assert.deepEqual(close.brake, far.ease, "easing round it, a hard brake carries on round it");
console.log("Pothole margin in the forward simulations; a hard brake keeps easing round");
process.exit(0);
