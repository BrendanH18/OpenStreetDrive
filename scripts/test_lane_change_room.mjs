// Winnipeg s1-1. Two changes before a turn must share the available distance before the first lane
// ends.
import assert from "node:assert/strict";
import { MapData } from "../static/js/map/mapdata.js";
import { World } from "../static/js/sim/world.js";
import { Route } from "../static/js/map/route.js";
import { routeFromLanes } from "../static/js/demo/routing.js";
import { laneChangeLength } from "../static/js/sim/controller.js";
import { buildSnapshot } from "../static/js/brain/sensors.js";
import { sampleCandidates } from "../static/js/brain/candidates.js";
import { driveStationaryTraffic } from "./drive_checks.mjs";

// A one-way street with three lanes, then a left turn onto a one-lane street.
const offsets = [-3.5, 0, 3.5];
const main = {
  id: "main",
  from: "a",
  to: "b",
  pts: [
    [0, 0],
    [300, 0],
  ],
  length: 300,
  cls: "secondary",
  lanes: 3,
  oneway: true,
  lane_offsets: offsets,
  lane_width: 3.5,
  asphalt: [-5.25, 5.25],
  parking: [0, 0],
  limit: 13.9,
};
const side = {
  id: "side",
  from: "b",
  to: "c",
  pts: [
    [300, 0],
    [300, 150],
  ],
  length: 150,
  cls: "residential",
  lanes: 1,
  oneway: true,
  lane_offsets: [0],
  lane_width: 3.5,
  asphalt: [-1.75, 1.75],
  parking: [0, 0],
  limit: 13.9,
};
const map = new MapData({
  extent: [-10, -20, 320, 160],
  nodes: [
    { id: "a", x: 0, y: 0 },
    { id: "b", x: 300, y: 0 },
    { id: "c", x: 300, y: 150 },
  ],
  edges: [main, side],
  lanes: [
    ...offsets.map((offset, idx) => ({ edge: main.id, idx, pts: main.pts.map(([x]) => [x, -offset]) })),
    { edge: side.id, idx: 0, pts: side.pts },
  ],
  intersections: [],
  stops: [],
  buildings: [],
});
assert.equal(map.classifyTurn(map.turnAngle("main", "side")), "left");

function checkReturns(lane, toEnd, squeezed = false) {
  const world = new World(map, { parked: 0, pedestrians: 0 });
  // (the router's lane before a left turn: the leftmost)
  world.route = new Route(routeFromLanes(map, [map.lane("main", 0), map.lane("side", 0)], 5, 100), map, world.ego.spec);
  world.destination = world.route.endPoint();
  world.placeOnLane(map.lane("main", lane), main.length - toEnd);
  world.ego.v = 14;
  const snap = buildSnapshot(world);
  assert.equal(snap.lane.delta, lane);
  const changes = sampleCandidates(snap, world).filter((c) => c.id.startsWith("change_left_"));
  assert.ok(new Set(changes.map((c) => c.law.vTarget)).size > 1, "returns at different speeds");
  const front = world.ego.spec.length - world.ego.spec.rearOverhang;
  const room = snap.lane.until_s - snap.routeProj.s - front;
  const usual = laneChangeLength(14);
  if (squeezed) assert.ok(room / 2 > 12 && room / 2 < usual, "half the room is between the minimum and usual lengths");
  const expected = squeezed ? room / 2 : usual;
  for (const c of changes)
    assert.ok(Math.abs(c.law.shift.len - expected) < 1e-6, `${c.id} should use ${expected} m at ${toEnd} m`);
  return world;
}

checkReturns(2, 200);
checkReturns(1, 75);
const world = checkReturns(2, 75, true);
const returns = new Set();
driveStationaryTraffic(world, 30, (_world, pilot) => {
  const c = pilot.executing?.candidate;
  if (c?.change?.offer === "return") returns.add(c.law.fromLane);
});
assert.deepEqual([...returns], [2, 1], "Rules takes both changes toward the turn lane");
assert.equal(world.route === null, true, "arrived after the turn");
assert.equal(world.violations.deadlock_overrides, 0);
console.log("A lane change that leaves the car a lane from its route leaves room for the next");
process.exit(0);
