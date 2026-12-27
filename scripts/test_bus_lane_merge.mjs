// Winnipeg's Disraeli Freeway narrows from three lanes, one reserved, to a one-lane ramp.
import assert from "node:assert/strict";
import { busLanePack } from "./drive_setup.mjs";
import { MapData, projectPoint } from "../static/js/map/mapdata.js";
import { Route } from "../static/js/map/route.js";
import { routeFromLanes } from "../static/js/demo/routing.js";
import { lateralAt } from "../static/js/sim/controller.js";

const key = "19bb885c9cae"; // Winnipeg
const map = new MapData(busLanePack(key));
assert.equal(
  map.buslanes.some((l) => l.edge === "e241" && l.lane === 2),
  true,
  "Disraeli Freeway's curb lane is reserved",
);
const chain = [map.lane("e363", 2), map.lane("e241", 2), map.lane("e323", 0), map.lane("e352", 0)];
const data = routeFromLanes(map, chain, 5, 20);
const route = new Route(data, map);
const join = route.laneEdgeStarts()[route.edges.indexOf("e323")];
const before = join - 20,
  after = join + 15;
const middle = map.lane("e241", 1),
  ramp = map.lane("e323", 0);
const distance = (lane, point) => projectPoint(lane.pts, lane.cum, point).distance;

// Without a bus-lane policy: the route's own lane, no merge, laws hold their offset as before.
assert.equal(route.busMerges().length, 0);
assert.equal(route.laneAt(before).idx, 2);
assert.equal(route.frameMove(before, after), 0);

// At 15:30 on a Monday the curb lane is reserved: the car keeps to the middle lane, and that lane runs
// straight on into the ramp.
route.busLanePolicy = { clock: { hour: 15.5, weekday: 0 }, curb: false };
const here = route.laneAt(before);
assert.equal(here.idx, 1, "kept out of the reserved curb lane");
assert.ok(Math.abs(here.center + 3.5) < 0.05, `the middle lane is 3.5 m left of the route (${here.center})`);
const merges = route.busMerges();
assert.equal(merges.length, 1, "one merge, at the end of the freeway");
assert.ok(Math.abs(merges[0].by + 3.5) < 0.05);
assert.ok(Math.abs(route.laneAt(after).center) < 0.05, "on the ramp, the car's lane is the route's");
// A law chosen in the middle lane before the join follows the ramp after it.
const law = {
  kind: "lane",
  offset: here.center,
  center: here.center,
  laneIdx: 1,
  chain: here.chain,
  vTarget: 10,
  s0: before,
};
// The law and sensing share a frame shift. Check their agreement and the physical lanes independently.
let worst = 0;
for (let s = before; s <= after; s += 0.5) {
  const d = lateralAt(law, s, route);
  assert.ok(Math.abs(d - route.laneAt(s).center) < 0.05, `law and sensing agree at ${s} m`);
  const point = route.offsetPointAt(s, d);
  worst = Math.max(worst, Math.min(distance(middle, point), distance(ramp, point)));
}
assert.ok(worst < 0.5, `target stays on the middle lane into the ramp (off by ${worst.toFixed(3)} m)`);
// (without the merge the same law would end 3.5 m off the ramp's centre, off its 3.5 m of asphalt)
route.busLanePolicy = null;
const unshifted = route.offsetPointAt(after, lateralAt(law, after, route));
assert.ok(distance(ramp, unshifted) > 3, "off the ramp without the policy");
// (the merge is remembered per policy: with the curb granted, parking, the curb lane is the car's)
route.busLanePolicy = { clock: { hour: 15.5, weekday: 0 }, curb: true };
assert.equal(route.busMerges().length, 0, "parking at the curb: the curb lane is the car's");
console.log("Bus-lane merge: lane laws follow the middle lane onto the ramp; nothing changes without a policy");
process.exit(0);
