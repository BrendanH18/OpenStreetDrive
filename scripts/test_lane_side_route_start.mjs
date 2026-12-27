// Projecting onto a route clamps everything behind its start to the same point, making followers look
// abreast of the car.
import assert, { near } from "./safe_assert.mjs";
import { junctionPack } from "./junction_fixtures.mjs";
import { MapData, pointAt } from "../static/js/map/mapdata.js";
import { World } from "../static/js/sim/world.js";
import { Route } from "../static/js/map/route.js";
import { CAR, DELIVERY_VAN, Vehicle } from "../static/js/sim/vehicle.js";
import { routeFromLanes } from "../static/js/demo/routing.js";
import { buildSnapshot } from "../static/js/brain/sensors.js";
import { sampleCandidates, simulateAll } from "../static/js/brain/candidates.js";

// Two identical one-way streets, one heading east and one north.
const pack = junctionPack(
  300,
  () => ({
    cls: "secondary",
    oneway: true,
    lane_offsets: [-1.75, 1.75],
    lane_width: 3.5,
    asphalt: [-3.5, 3.5],
    limit: 13.9,
  }),
  { e: 0, n: 90 },
);
const map = new MapData({
  ...pack,
  edges: pack.edges.filter((e) => e.from === "c"),
  lanes: pack.lanes.filter((l) => l.edge.endsWith("_out")),
});

// The car starts in the left lane, with a follower `back` metres behind it (rear axle to rear axle)
// in the right lane, the lane its route takes.
function start(back, edge = "e_out", speed = 0, spec = CAR) {
  const world = new World(map, { parked: 0, pedestrians: 0 });
  const lane = map.lane(edge, 1);
  world.placeOnLane(map.lane(edge, 0), 100);
  world.route = new Route(routeFromLanes(map, [lane], 100, 290), map, world.ego.spec);
  world.destination = world.route.endPoint();
  const other = new Vehicle(...pointAt(lane.pts, lane.cum, 100 - back), world.ego.psi, speed, spec);
  other.id = "car_behind";
  world.npcs = [other];
  world._road = world.roadInfo();
  const snap = buildSnapshot(world);
  return { world, snap, right: snap.lane.sides.right };
}

{
  const { world, snap, right } = start(51);
  assert.equal(snap.lane.delta, -1, "a lane left of the route's lane");
  assert.equal(right.alongside, false, "51 m behind is not alongside");
  assert.equal(right.rear?.id, "car_behind", "it is the car behind in that lane");
  near(right.rear.gap_m, 51 - CAR.length);
  assert.equal(right.gap_ok, true, "the change into the route's lane is clear");
  const ids = simulateAll(sampleCandidates(snap, world), snap, world).eligible.map((c) => c.id);
  assert.ok(
    ids.some((id) => id.startsWith("change_right")),
    `the change right is eligible (${ids.join(", ")})`,
  );
}
{
  const { right } = start(1);
  assert.equal(right.alongside, true, "a car beside it is alongside");
  assert.equal(right.gap_ok, false);
}
{
  const { right } = start(6);
  assert.equal(right.alongside, false);
  assert.equal(right.rear?.id, "car_behind", "just behind, still the car behind");
  assert.equal(right.gap_ok, false, "too close behind to change in front of it");
}
for (const speed of [0, 5]) {
  const { world, right } = start(15, "n_out", speed, DELIVERY_VAN);
  assert.equal(right.rear?.id, "car_behind", "the van is behind the northbound route start");
  near(right.rear.gap_m, 15 - world.ego.spec.rearOverhang - (DELIVERY_VAN.length - DELIVERY_VAN.rearOverhang));
  assert.equal(right.gap_ok, speed === 0, "the same gap is unsafe when the van is closing");
}
console.log("A vehicle behind the start of the route is behind the car, not alongside it");
process.exit(0);
