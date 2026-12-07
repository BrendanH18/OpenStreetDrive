// A reserved bus lane whose way ends short of the junction where the car turns right (Mount Pleasant:
// East Broadway's westbound curb lane is reserved on weekday afternoons up to a node 33 m short of
// Scotia Street, where the street is only split in two). Cars may enter a bus lane in the last
// BUS_TURN_M (50 m) before a right turn (sim/bus-lanes.js). routeBusLane measured that to the end of the
// edge the car was on, and took the turn there (straight on, at the split), so the car was kept out of
// the curb lane until 33 m short of the turn: in city `s2-2`, pulling over for an ambulance on the way
// across, it stopped in the middle lane 3 m short of the signal's line, with no room left to change
// lanes, and stood there for 70 s until the deadlock override moved it. Checks: from 50 m short of the
// turn the car may enter the curb lane, and the route's lane is the curb lane; further back it may not.
// node --experimental-default-type=module scripts/test_bus_lane_split.mjs
import assert from "./safe_assert.mjs";
import fs from "node:fs";
globalThis.document = { querySelector: () => null };
const { MapData } = await import("../static/js/map/mapdata.js");
const { Route } = await import("../static/js/map/route.js");
const { routeFromLanes } = await import("../static/js/demo/routing.js");
const { routeBusLane, BUS_TURN_M } = await import("../static/js/sim/bus-lanes.js");

const key = "7165f1c807a8"; // Mount Pleasant
const pack = JSON.parse(fs.readFileSync(`data/maps/${key}.v6.pack.json`));
pack.buslanes = JSON.parse(fs.readFileSync(`data/maps/${key}.buslanes.v1.json`));
const map = new MapData(pack);
assert.equal(
  map.buslanes.some((l) => l.edge === "e347" && l.lane === 2),
  true,
  "East Broadway's curb lane is reserved on e347",
);
assert.equal(
  map.buslanes.some((l) => l.edge === "e349"),
  false,
  "and not on e349, the last 33 m",
);
// westbound on East Broadway in the curb lane, then right into Scotia Street
const chain = [map.lane("e322", 2), map.lane("e347", 2), map.lane("e349", 2), map.lane("e713", 0)];
const route = new Route(routeFromLanes(map, chain, 5, 20), map);
const clock = { hour: 15.5, weekday: 0 };
route.busLanePolicy = { clock, curb: false };
const turn = route.laneEdgeStarts()[route.edges.indexOf("e713")];
const split = route.laneEdgeStarts()[route.edges.indexOf("e349")];
assert.equal(turn - split < BUS_TURN_M, true, "the split is within 50 m of the turn");

let checks = 0;
for (const back of [48, 45, 40, 35]) {
  const s = turn - back;
  assert.equal(s < split, true);
  const b = routeBusLane(route, s, clock);
  assert.equal(b?.edge, "e347");
  assert.equal(b.active, true);
  assert.equal(b.entering_allowed, true, `the car may not enter the bus lane ${back} m short of the turn`);
  assert.equal(b.turn_ahead, "right");
  assert.equal(route.laneAt(s).idx, 2, `${back} m short of the turn the route's lane is not the curb lane`);
  checks++;
}
for (const back of [55, 70]) {
  const s = turn - back;
  const b = routeBusLane(route, s, clock);
  assert.equal(b?.entering_allowed, false, `the car may enter the bus lane ${back} m short of the turn`);
  assert.equal(route.laneAt(s).idx, 1, `${back} m short of the turn the route's lane is the curb lane`);
  checks++;
}

// The same, with the curb lane reserved past the split too (on e349): the route's lane still takes the
// curb lane from 50 m short of the turn, not kept out of it to prepare for e349's reserved lane until
// the car is on e349.
{
  const lanes = map.buslanes.filter((l) => l.edge === "e347" && l.lane === 2).map((l) => ({ ...l, edge: "e349" }));
  const split2 = new MapData({ ...pack, buslanes: { ...pack.buslanes, lanes: [...map.buslanes, ...lanes] } });
  const route2 = new Route(
    routeFromLanes(
      split2,
      [split2.lane("e322", 2), split2.lane("e347", 2), split2.lane("e349", 2), split2.lane("e713", 0)],
      5,
      20,
    ),
    split2,
  );
  route2.busLanePolicy = { clock, curb: false };
  const turn2 = route2.laneEdgeStarts()[route2.edges.indexOf("e713")];
  const split2s = route2.laneEdgeStarts()[route2.edges.indexOf("e349")];
  for (const back of [48, 45, 40, 35]) {
    const s = turn2 - back;
    assert.equal(s < split2s, true);
    assert.equal(routeBusLane(route2, s, clock)?.entering_allowed, true);
    assert.equal(route2.laneAt(s).idx, 2, `${back} m short of the turn, reserved past the split: not the curb lane`);
    checks++;
  }
}
console.log(`${checks} checks passed`);
