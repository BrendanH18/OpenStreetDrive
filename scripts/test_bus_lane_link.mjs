// Winnipeg e354 to e56. The nearest lane during the turn is briefly the reserved e367/2.
import assert from "node:assert/strict";
import { busLanePack, busLaneWorld } from "./drive_setup.mjs";
import { MapData } from "../static/js/map/mapdata.js";
import { auditBusLanes, reservedLane } from "../static/js/sim/bus-lanes.js";

const key = "19bb885c9cae"; // Winnipeg
const map = new MapData(busLanePack(key));
const bus = map.lane("e367", 2);

// The car `s` metres along the link, 0.9 m right of its centre (as it was drifting towards the bus lane).
function place(w, s) {
  w.placeOnLane(map.lane("e56", 0), s);
  w.ego.x += Math.sin(w.ego.psi) * 0.9;
  w.ego.y -= Math.cos(w.ego.psi) * 0.9;
  w.ego.v = 8;
  w.route.project(w.ego.x, w.ego.y);
}

const chain = [
  ["e354", 1],
  ["e56", 0],
  ["e366", 0],
];
const link = busLaneWorld(map, chain);
let near = 0;
for (let s = 0; s < map.lane("e56", 0).cum.at(-1); s += 0.25) {
  place(link, s);
  const lane = map.nearestLane(link.ego.x, link.ego.y, link.ego.psi, 5)?.lane;
  if (lane?.edge === bus.edge && lane.idx === bus.idx && reservedLane(map, lane.edge, lane.idx, link.clock)) near++;
  auditBusLanes(link, 0.1);
}
console.log("ticks nearer the bus lane:", near, "metres counted:", link.violations.bus_lane_driving);
assert.ok(near > 0, "the active reserved lane e367/2 is nearest for part of the link");
assert.equal(link.violations.bus_lane_driving, undefined, "on the link the car is not in the bus lane");

// The audit still counts a car that is in the bus lane, with that lane's street not on its route.
const through = busLaneWorld(map, chain);
through.placeOnLane(bus, 10);
through.ego.v = 8;
auditBusLanes(through, 1);
assert.equal(through.violations.bus_lane_driving, 8, "driving in the bus lane itself still counts");

console.log("A link road beside a reserved bus lane is not the bus lane");
process.exit(0);
