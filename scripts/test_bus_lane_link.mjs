// A link road that leaves a street at the node where a reserved bus lane begins (Winnipeg: Logan Avenue
// e354 turns onto the unnamed link e56 beside Disraeli Freeway's reserved right lane e367/2) is not the
// bus lane. The audit used to take the nearest lane for the one the car was in, and for a few ticks
// that was e367/2, so a route that never entered it failed with `drove in a reserved bus lane`.
// node --experimental-default-type=module scripts/test_bus_lane_link.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
globalThis.document = { querySelector: () => null };
const { MapData } = await import("../static/js/map/mapdata.js");
const { Route } = await import("../static/js/map/route.js");
const { World } = await import("../static/js/sim/world.js");
const { routeFromLanes } = await import("../static/js/demo/routing.js");
const { auditBusLanes } = await import("../static/js/sim/bus-lanes.js");

const key = "19bb885c9cae"; // Winnipeg
const pack = JSON.parse(fs.readFileSync(`data/maps/${key}.v6.pack.json`));
pack.buslanes = JSON.parse(fs.readFileSync(`data/maps/${key}.buslanes.v1.json`));
const map = new MapData(pack);
const reserved = map.buslanes.find((l) => l.edge === "e367" && l.lane === 2);
assert.ok(reserved, "e367 lane 2 is a reserved bus lane");

function world(chain) {
  const w = new World(map, { seed: 1, parked: 0, pedestrians: 0, busLanes: true });
  w.setClock({ hour: 15.5, weekday: 0 });
  w.route = new Route(
    routeFromLanes(
      map,
      chain.map(([id, k]) => map.lane(id, k)),
      2,
      30,
    ),
    map,
    w.ego.spec,
  );
  return w;
}
// The car `s` metres along the link, 0.9 m right of its centre (as it was drifting towards the bus lane).
function place(w, s) {
  w.placeOnLane(map.lane("e56", 0), s);
  w.ego.x += Math.sin(w.ego.psi) * 0.9;
  w.ego.y -= Math.cos(w.ego.psi) * 0.9;
  w.ego.v = 8;
  w.route.project(w.ego.x, w.ego.y);
}

const link = world([
  ["e354", 1],
  ["e56", 0],
  ["e366", 0],
]);
let near = 0;
for (let s = 0; s < map.lane("e56", 0).cum.at(-1); s += 0.25) {
  place(link, s);
  if (map.nearestLane(link.ego.x, link.ego.y, link.ego.psi, 5)?.lane.edge === "e367") near++;
  auditBusLanes(link, 0.1);
}
console.log("ticks nearer the bus lane:", near, "metres counted:", link.violations.bus_lane_driving);
assert.ok(near > 0, "the nearest lane is the bus lane for part of the link: the case this check covers");
assert.equal(link.violations.bus_lane_driving, undefined, "on the link the car is not in the bus lane");

// The audit still counts a car that is in the bus lane, with that lane's street not on its route.
const through = world([
  ["e354", 1],
  ["e56", 0],
  ["e366", 0],
]);
through.placeOnLane(map.lane("e367", 2), 10);
through.ego.v = 8;
auditBusLanes(through, 1);
assert.equal(through.violations.bus_lane_driving, 8, "driving in the bus lane itself still counts");

console.log("A link road beside a reserved bus lane is not the bus lane");
process.exit(0);
