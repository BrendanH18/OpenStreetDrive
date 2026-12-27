// Ordinary cars, like buses, must account for their real nose swinging through a turn.
import assert from "node:assert/strict";
import { MapData } from "../static/js/map/mapdata.js";
import { World } from "../static/js/sim/world.js";
import { NpcFleet, NpcPath } from "../static/js/sim/npc.js";
import { Vehicle } from "../static/js/sim/vehicle.js";
import { StopMemory } from "../static/js/sim/signals.js";
import { obbOverlap } from "../static/js/sim/collision.js";
import { singleLanePack } from "./junction_fixtures.mjs";

const pack = singleLanePack({
  bbox: [0, 0, 1, 1],
  extent: [-20, -30, 150, 150],
  nodes: { a: [0, 0], b: [100, 0], c: [100, 100] },
  links: { main: ["a", "b"], next: ["b", "c"] },
  road: { lane_width: 3.2, asphalt: [-5, 5], limit: 11, oneway: true },
});
const map = new MapData(pack);
for (const followingDistance of [true, false])
  for (const weather of ["dry", "rain", "snow"]) {
    const world = new World(map, { parked: 0, pedestrians: 0, weather, followingDistance });
    Object.assign(world.ego, { x: 104, y: 4, psi: Math.PI, v: 0 });
    const fleet = new NpcFleet(world, { count: 0, bikes: 0, seed: 1 });
    fleet.nextPull = fleet.nextPark = Infinity;
    const car = Object.assign(new Vehicle(70, 0, 0, 4), {
      id: "turner",
      v0: 8,
      frozen: 0,
      waiting: 0,
      stopMem: new StopMemory(),
      path: new NpcPath(map, () => 0.5),
    });
    car.path.start("main", 0, 70);
    fleet.vehicles.push(car);
    let touched = false;
    for (let k = 0; k < 15 * 60; k++) {
      fleet.step(1 / 60);
      world.t += 1 / 60;
      touched ||= obbOverlap(car.obb(), world.ego.obb());
    }
    assert.equal(touched, false, `${weather}: turning car leaves the stopped car's body clear`);
    assert.equal(car.v < 0.1, true, `${weather}: waits for the occupied turn`);
    Object.assign(world.ego, { x: -1000, y: -1000 });
    for (let k = 0; k < 30 * 60; k++) {
      fleet.step(1 / 60);
      world.t += 1 / 60;
    }
    assert.equal(car.y > 25, true, `${weather}: resumes once the obstruction clears`);
  }
console.log(
  "Ordinary cars stop for their swept bodies on turns in dry, rain and snow, with and without the following policy",
);
process.exit(0);
