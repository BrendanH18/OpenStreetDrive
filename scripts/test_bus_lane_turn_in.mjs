// Mount Pleasant s1-2 on Main Street. The car must exit the reserved curb lane between two right turns
// 75 m apart (BC MVA s. 165).
import assert from "node:assert/strict";
import { busLanePack, busLaneWorld } from "./drive_setup.mjs";
import { MapData } from "../static/js/map/mapdata.js";
import { auditBusLanes, routeBusLane } from "../static/js/sim/bus-lanes.js";
import { laneChangeLength } from "../static/js/sim/controller.js";

const key = "7165f1c807a8"; // Mount Pleasant
const map = new MapData(busLanePack(key));
assert.equal(map.classifyTurn(map.turnAngle("e123", "e452")), "right", "Main Street bends right into e452");
assert.equal(
  map.buslanes.some((l) => l.edge === "e452" && l.lane === 2 && !l.hours),
  true,
  "whose curb lane is reserved all day",
);

// Metres of bus-lane driving the audit counts for one second at `v`, `s` metres into Main Street (e452).
function audit(chain, s, v) {
  const world = busLaneWorld(map, chain);
  world.placeOnLane(map.lane("e452", 2), s);
  world.ego.v = v;
  auditBusLanes(world, 1);
  return {
    metres: world.violations.bus_lane_driving || 0,
    turned:
      routeBusLane(world.route, world.route.project(world.ego.x, world.ego.y, 0).s, world.clock)?.turned_in_m ?? null,
  };
}
const turned = [
  ["e123", 2],
  ["e452", 2],
  ["e704", 0],
];
const near = audit(turned, 10, 10);
assert.ok(
  near.turned !== null && Math.abs(near.turned - 10) < 2,
  `10 m into the street it turned into (${near.turned})`,
);
assert.equal(near.metres, 0, "moving out of the curb lane it turned into is not bus-lane driving");
assert.ok(laneChangeLength(5) < 20);
assert.equal(audit(turned, 20, 5).metres, 5, "still in it beyond a lane change's length, it is");
// (the last 50 m before the next right turn is the turn's approach, as before)
assert.equal(audit(turned, 30, 5).metres, 0);
// Starting on Main Street, with no turn into it, the curb lane is out of bounds from the start.
assert.equal(
  audit(
    [
      ["e452", 2],
      ["e704", 0],
    ],
    10,
    10,
  ).metres,
  10,
  "a block not turned into gets no allowance",
);
console.log("Turning right into a reserved curb lane: moving straight out of it is not bus-lane driving");
process.exit(0);
