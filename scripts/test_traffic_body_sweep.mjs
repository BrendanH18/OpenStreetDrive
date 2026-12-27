// Long traffic vehicles must check their actual body's swept path far enough ahead to stop.
import assert from "node:assert/strict";
import { MapData } from "../static/js/map/mapdata.js";
import { World } from "../static/js/sim/world.js";
import { NpcFleet, NpcPath } from "../static/js/sim/npc.js";
import { Vehicle, FIRE_TRUCK } from "../static/js/sim/vehicle.js";
import { obbOverlap } from "../static/js/sim/collision.js";
import { singleLanePack } from "./junction_fixtures.mjs";

function mapFor(turn) {
  const links = { main: ["a", "b"] };
  if (turn) links.next = ["b", "c"];
  const pack = singleLanePack({
    bbox: [0, 0, 1, 1],
    extent: [-20, -120, 420, 60],
    nodes: { a: [0, 0], b: [turn ? 100 : 400, 0], c: [100, -100] },
    links,
    road: { lane_width: 3.5, asphalt: [-5, 5], limit: 14, oneway: true },
  });
  return new MapData(pack);
}
function context(weather, turn = false) {
  const map = mapFor(turn),
    world = new World(map, { parked: 0, pedestrians: 0, weather });
  const fleet = new NpcFleet(world, { count: 0, bikes: 0, seed: 4 });
  fleet.nextPull = fleet.nextPark = Infinity;
  return { map, world, fleet };
}
function checkApproach(world, fleet, vehicle, targetX, message) {
  const obstacle = world.ego.obb();
  let furthest = -Infinity;
  for (let k = 0; k < 12 * 60; k++) {
    fleet.step(1 / 60);
    world.t += 1 / 60;
    assert.ok(fleet.vehicles.includes(vehicle), `${vehicle.id} left the fleet at ${world.t} s`);
    assert.ok(!obbOverlap(vehicle.obb(), obstacle), message);
    furthest = Math.max(furthest, vehicle.front[0]);
  }
  assert.ok(furthest > targetX, `${vehicle.id} front reached x=${furthest} m, expected beyond ${targetX} m`);
}

function addFireTruck(world, fleet, { y = 2.5, psi = -0.05 } = {}) {
  const truck = new Vehicle(100, y, psi, 3, FIRE_TRUCK);
  Object.assign(truck, {
    id: "fire",
    kind: "fire_truck",
    side: -2.35,
    siren: true,
    age: 0,
    v0: 16.7,
    blockedFor: 0,
    driver: { aMax: 1.53, b: 3, s0: 3, T: 0.9, react: 0.3, lcRate: 0 },
  });
  truck.path = new NpcPath(world.map, () => 0.5);
  truck.path.start("main", 0, 100);
  fleet.vehicles.push(truck);
  return truck;
}

{
  // Fog s1-7: the car's axle is outside the leader band; its angled nose occupies the bus's lane.
  const { map, world, fleet } = context("fog");
  Object.assign(world.ego, { x: 139.4085, y: 3.3569, psi: (-152 * Math.PI) / 180, v: 0 });
  const bus = fleet.schoolBuses.add(map.lane("main", 0), 100, 8.2);
  bus.school.every = Infinity;
  checkApproach(world, fleet, bus, 130, "bus brakes for the angled car's body before six metres is too late");
}
{
  // Snow s1-7: the rear axle follows the corner while the long front swings outside the lane.
  const { map, world, fleet } = context("snow", true);
  Object.assign(world.ego, { x: 106, y: -8, psi: Math.PI / 2, v: 0 });
  const bus = fleet.schoolBuses.add(map.lane("main", 0), 70, 3.4);
  bus.school.every = Infinity;
  checkApproach(world, fleet, bus, 90, "turning bus keeps its real front clear of a car outside its lane");
}
{
  // Rain s1-7: the fire truck's desired offset clears the car, but its real nose still points into it.
  const { world, fleet } = context("rain");
  Object.assign(world.ego, { x: 110, y: 0, psi: 0, v: 0 });
  const truck = addFireTruck(world, fleet);
  checkApproach(world, fleet, truck, 108, "fire truck checks its actual motion while squeezing past");
}
{
  // No lateral gap: do not fall back to the preferred road position through the driven car.
  const { world, fleet } = context("rain");
  Object.assign(world.ego, { x: 110, y: 0, psi: 0, v: 0 });
  const truck = addFireTruck(world, fleet, { y: 2.35, psi: -0.01 });
  world.parked.add(new Vehicle(112, 4.5, 0, 0));
  fleet.step(1 / 60);
  assert.equal(truck.side, -2.35, "no safe gap: hold the current line instead of steering toward the ego");
  checkApproach(world, fleet, truck, 108, "wait safely where the fire truck cannot squeeze past");
  assert.equal(!!truck.blockedBy?.includes(world.ego), true, "the obstructing driver is still asked to drive on ahead");
}
console.log("Long traffic bodies keep clear while approaching, turning and squeezing past");
process.exit(0);
