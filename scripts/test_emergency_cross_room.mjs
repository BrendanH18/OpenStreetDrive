// When an obstacle shortens the approach, the driver can pull over only in a lane it can still reach.
import assert, { assertFields } from "./safe_assert.mjs";
import { parkingPack, westRoutes } from "./junction_fixtures.mjs";
import { MapData } from "../static/js/map/mapdata.js";
import { Route } from "../static/js/map/route.js";
import { World, wrap } from "../static/js/sim/world.js";
import { CAR } from "../static/js/sim/vehicle.js";
import { setWeather } from "../static/js/sim/weather.js";
import { buildSnapshot } from "../static/js/brain/sensors.js";
import { driveForYields } from "./drive_checks.mjs";
import { NpcFleet } from "../static/js/sim/npc.js";

// Two-way streets crossing at the origin, two lanes each way 3.2 m wide with a 2.1 m parking lane,
// arms 200 m long (as in test_emergency.mjs); the car in the inner lane of West Street, going east.
const ARM = 200;
const map = new MapData(parkingPack(ARM, { offsets: [1.6, 4.8] }));
const routeData = westRoutes(map, ARM)("e_out");
const FRONT = CAR.length - CAR.rearOverhang;

function setup(front, v, truckFromRest = false) {
  setWeather("dry");
  const world = new World(map, { parked: 0, pedestrians: 0 });
  Object.assign(world.ego, { x: front - FRONT, y: -1.6, psi: 0, v });
  world.resetContactHistory();
  world.route = new Route(routeData, map);
  world.destination = world.route.endPoint();
  const fleet = new NpcFleet(world, { count: 0, bikes: 0, seed: 3 });
  world._road = world.roadInfo();
  const truck = fleet.emergency.dispatch({ relation: "behind", kind: "fire_truck", distance: 60 });
  if (truckFromRest) truck.v = 0;
  return { world, fleet, truck, truckFromRest, emergency: buildSnapshot(world).emergency };
}
function checkPullOver({ world, fleet, truck, truckFromRest }, left, right) {
  const out = { failed: 0 },
    ego = world.ego,
    start = ego.x;
  let stopped = false,
    level = false;
  driveForYields(world, fleet, 30, out, () => {
    if (level) return;
    stopped ||= ego.x > start && ego.v === 0;
    level = truck.x >= ego.x;
    if (!stopped && !level) return;
    assert.ok(-ego.y > left + 1.6 + 0.2, `pulled right in the lane at y=${ego.y}`);
    assert.ok(Math.abs(wrap(ego.psi)) < 0.1, `aligned with the lane at ${ego.psi} rad`);
    assert.ok(
      ego.corners().every(([, y]) => -y >= left && -y <= right),
      `body within ${left}–${right} m of centreline`,
    );
  });
  if (truckFromRest) assert.ok(stopped, "car stopped after pulling over before the truck reached it");
  assert.ok(level, "the truck drew level");
  assertFields(out, { failed: 0, collisions: 0 });
}

{
  // moving at 10 m/s its stop is 33 m on: room to change into the curb lane and pull over there
  const { emergency: e } = setup(-110, 10);
  assert.ok(Math.abs(e.offset_m - (3.2 + 1.5)) < 1e-9, `across and over: ${e.offset_m}`);
}

// The usual dispatch can pass while the car is still braking. A truck starting from rest lets it stop first.
for (const fromRest of [false, true]) {
  const curb = setup(-110, 4, fromRest);
  assert.ok(curb.emergency.bumper_to_stop_m >= 8 + 12 - 1e-9, "room for one lane change");
  assert.ok(Math.abs(curb.emergency.offset_m - (3.2 + 1.5)) < 1e-9, "across and over");
  checkPullOver(curb, 3.2, 6.4 + 2.1); // curb lane and open parking

  const inner = setup(-25, 0, fromRest);
  assert.ok(inner.emergency.bumper_to_stop_m < 8 + 12, "no room to change lanes before the junction");
  assert.ok(Math.abs(inner.emergency.offset_m - 0.3) < 1e-9, "over in its own lane");
  checkPullOver(inner, 0, 3.2);
}
process.exit(0);
