// Kitsilano s1-12 on Vine Street. A short straight shuffle makes room for the next parking swing.
import assert from "node:assert/strict";
import { parkingStreet } from "../static/tests/straight-roads.js";
import { Route } from "../static/js/map/route.js";
import { World } from "../static/js/sim/world.js";
import { Vehicle, CAR } from "../static/js/sim/vehicle.js";
import { speedControl } from "../static/js/sim/controller.js";
import { obbOverlap } from "../static/js/sim/collision.js";
import * as P from "../static/js/sim/parallel-park.js";

const DT = 1 / 60;
const { MAP, LANE, KERB, PARKED_Y } = parkingStreet();

// The space as on Vine Street: 7.32 m between the car behind and the car in front.
const A = 120,
  GAP = 7.32;
const world = new World(MAP, { parked: 1e-9, pedestrians: 0, park: true });
let n = 0;
for (const rear of [A - CAR.length, A + GAP]) {
  const c = new Vehicle(rear + CAR.rearOverhang, PARKED_Y, 0, 0);
  Object.assign(c, { id: `parked_${++n}`, edge: "in", curb: "right", stay: true });
  world.parked.add(c);
}
world.placeOnLane(MAP.lane("in", 0), 100);
const goal = A + GAP + 25,
  pts = [];
for (let k = 0; k <= goal; k++) pts.push([k, -LANE]);
world.route = new Route(
  { id: "r", polyline: pts, edges: ["in"], turns: [], start_s: 0, goal_s: goal },
  MAP,
  world.ego.spec,
);
const plan = P.spacesAlong(world, world.route, CAR).find((p) => Math.abs(p.sFrom - A) < 0.2);
assert.ok(plan, "the space is found");
assert.ok(Math.abs(plan.sTo - (A + GAP)) < 0.2);

// Where the Vine Street car started its second arc: its rear axle 3.19 m behind the front of the space,
// 0.68 m short of its goal line out from the kerb, nose out at 35.7 degrees.
const law = P.planParking(plan);
const ego = world.ego;
Object.assign(ego, {
  x: plan.sTo - 3.19,
  y: -(plan.goalW - 0.68),
  psi: (35.7 * Math.PI) / 180,
  v: 0,
  delta: ego.spec.maxSteer,
});
Object.assign(law, { phase: "in2", dir: -1, steer: 1, legs: 0, travelled: 0, sign: 1 });
world.parking = law;

// The front corner can swing another 20 cm along this arc, but 30 cm would leave under 40 cm clearance.
assert.equal(P.parkRoom(ego, world, ego.spec.maxSteer, -0.2), true);
assert.equal(P.parkRoom(ego, world, ego.spec.maxSteer, -0.3), false);
const phases = new Set();
let touched = false;
for (let k = 0; k < 120 / DT && law.phase !== "parked" && law.phase !== "stuck"; k++) {
  P.stepParking(ego, law, world, DT, speedControl);
  phases.add(law.phase);
  if (law.phase === "shuffle") assert.ok(ego.v <= 0, "no forward creep while straightening the wheels to back up");
  touched ||= world.parked.list.some((c) => obbOverlap(ego.obb(), c.obb()));
}
assert.ok(phases.has("shuffle"), `a straight leg to make room (${[...phases].join(", ")})`);
assert.equal(law.phase, "parked", `parks (${law.phase} after ${law.legs} legs)`);
assert.equal(touched, false, "never touches the parked cars");
const pose = P.parkedPose(ego, plan);
assert.ok(pose.within_kerb, "both right tyres within the kerb limit");
assert.ok(pose.kerb_m >= 0 && pose.kerb_m <= P.KERB_MAX_M, `within the kerb (${pose.kerb_m} m)`);
assert.ok(pose.angle_deg < 3, `parallel (${pose.angle_deg} degrees)`);
for (const c of world.obstaclesNear(ego.x, ego.y, 10))
  assert.equal(obbOverlap(ego.obb(), c.obb(), 0.3), false, `clear of ${c.id}`);
console.log(`Parks after ${law.legs} legs: ${pose.kerb_m} m off the kerb, ${pose.angle_deg} degrees`);

// On Stephens Street the first straight move left both swings blocked by the car in front.
// There was another half-metre of clear space behind. Start as the first shuffle ends.
{
  const world = new World(MAP, { parked: 1e-9, pedestrians: 0, park: true });
  const frontU = 120;
  const car = new Vehicle(frontU + CAR.rearOverhang, -(KERB - 1), 0, 0);
  car.id = "front";
  world.parked.add(car);
  const ego = world.ego;
  Object.assign(ego, { x: frontU - 3.31, y: -(KERB - 2.29), psi: (21.3 * Math.PI) / 180 });
  const space = P.planSpaceOn(world, MAP.lane("in", 0), MAP.edges.get("in"), frontU - 8.73, frontU, CAR, [
    [frontU, frontU + CAR.length, KERB - 1 - CAR.width / 2],
  ]);
  assert.ok(!!space, "the 8.73 m space allows a parking manoeuvre");
  const law = P.planParking(space);
  Object.assign(law, { phase: "shuffle", dir: -1, travelled: 0.6, legs: 2 });
  for (let k = 0; k < 120 / DT && law.phase !== "parked" && law.phase !== "stuck"; k++) {
    P.stepParking(ego, law, world, DT, speedControl);
    assert.equal(obbOverlap(ego.obb(), car.obb()), false, "clear of the car in front");
  }
  assert.equal(law.phase, "parked", "continues straight until the swing is clear");
  assert.ok(P.parkedPose(ego, law).within_kerb, "finishes parallel within the kerb limit");
}
process.exit(0);
