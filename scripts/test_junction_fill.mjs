// The paved fill at a junction counts as road for driving. Scenery still uses roadDistance.
import assert from "node:assert/strict";
import { strictMap } from "./drive_lab_maps.mjs";
import { junctionPack } from "./junction_fixtures.mjs";
import { MapData } from "../static/js/map/mapdata.js";
import { junctionFills, onJunctionFill, surfaceDistance } from "../static/js/map/junctions.js";

const toronto = strictMap("toronto");
assert.ok(junctionFills(toronto).length > 100, "Toronto's junctions have fills");
const corner = [-31.9, 79.9]; // on the route from the crescent into the avenue's curb lane
assert.ok(toronto.roadDistance(...corner).distance > 0.7, "outside both streets' strips");
assert.equal(onJunctionFill(toronto, ...corner), true, "inside the junction's fill");
assert.equal(surfaceDistance(toronto, ...corner).distance, 0, "so on the road for driving");

// An L-shaped corner: the fill covers the inside of the bend, not the outside corner.
function cornerMap(angle) {
  // Unlit service roads keep trees and lamp posts out of the surface check.
  const profile = { cls: "service", name: "", lane_offsets: [1.75], lane_width: 3.5, asphalt: [-3.5, 3.5] };
  return new MapData(junctionPack(60, () => profile, { e: 0, n: angle }));
}
const bend = cornerMap(90);
assert.equal(junctionFills(bend).length, 1);
assert.equal(onJunctionFill(bend, 2, 2), true, "the inside of the bend is paved");
assert.equal(onJunctionFill(bend, -3, -3), false, "the outside corner is not");
assert.ok(surfaceDistance(bend, -3, -3).distance > 0, "and is off the road");
assert.ok(surfaceDistance(bend, 30, 8).distance > 0, "away from the junction nothing changes");

process.exit(0);
