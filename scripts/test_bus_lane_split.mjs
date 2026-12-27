// East Broadway, Mount Pleasant. The reserved lane ends 33 m before Scotia Street at a split in the
// road. The split itself is not the turn.
import assert from "./safe_assert.mjs";
import { busLanePack } from "./drive_setup.mjs";
import { MapData } from "../static/js/map/mapdata.js";
import { Route } from "../static/js/map/route.js";
import { routeFromLanes } from "../static/js/demo/routing.js";
import { routeBusLane, BUS_TURN_M } from "../static/js/sim/bus-lanes.js";

const key = "7165f1c807a8"; // Mount Pleasant
const pack = busLanePack(key);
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
const clock = { hour: 15.5, weekday: 0 };
let checks = 0;
// Westbound on East Broadway in the curb lane, then right into Scotia Street.
function checkApproach(map, label) {
  const chain = [map.lane("e322", 2), map.lane("e347", 2), map.lane("e349", 2), map.lane("e713", 0)];
  const route = new Route(routeFromLanes(map, chain, 5, 20), map);
  route.busLanePolicy = { clock, curb: false };
  const turn = route.laneEdgeStarts()[route.edges.indexOf("e713")];
  const split = route.laneEdgeStarts()[route.edges.indexOf("e349")];
  assert.equal(turn - split < BUS_TURN_M, true, "the split is within 50 m of the turn");
  for (const back of [50, 48, 45, 40, 35]) {
    const s = turn - back;
    const where = `${label}, ${back} m short of the turn`;
    assert.equal(s < split, true, where);
    const b = routeBusLane(route, s, clock);
    assert.equal(b?.edge, "e347", where);
    assert.equal(b.active, true, where);
    assert.equal(b.entering_allowed, true, where);
    assert.equal(b.turn_ahead, "right", where);
    assert.equal(route.laneAt(s).idx, 2, where);
    checks++;
  }
  return { route, turn };
}
const { route, turn } = checkApproach(map, "reserved to the split");
for (const back of [50.01, 55, 70]) {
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
  checkApproach(split2, "reserved past the split");
}
console.log(`${checks} checks passed`);
