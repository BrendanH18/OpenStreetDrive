// Kitsilano snow s1-12. Prefer main streets where possible while keeping one random draw per turn.
import assert from "node:assert/strict";
import { bareMap } from "./drive_lab_maps.mjs";
import { junctionPack } from "./junction_fixtures.mjs";
import { MapData } from "../static/js/map/mapdata.js";
import { World } from "../static/js/sim/world.js";
import { NpcFleet, NpcPath } from "../static/js/sim/npc.js";
import { SNOW_PLOW, CAR } from "../static/js/sim/vehicle.js";
import { PLOW_CLASSES, plowLanes } from "../static/js/sim/snow-plow.js";
import { curbOffset } from "../static/js/sim/roadside.js";

const KITS = bareMap("623b012bc8b5.v7.pack.json");
const SHARP = (130 * Math.PI) / 180;
const mainStreets = ["primary", "secondary", "tertiary"];
assert.equal([...PLOW_CLASSES].sort().join(), mainStreets.join());
const main = (id) => mainStreets.includes(KITS.edges.get(id).cls);

// Why: on a Kitsilano residential street a car parked at the kerb stands 2.6 m from the lane's middle
// (less where its parking jitter puts it in: `parked_1263` stood at 2.52 m), within 5 cm of what a plow
// counts as in its way, and far outside what a car does.
const fifth = KITS.edges.get("e217");
assert.equal(fifth.cls, "residential");
const parkedLat = curbOffset(fifth, CAR) - fifth.lane_offsets[0],
  plowReach = (SNOW_PLOW.width + CAR.width) / 2 + 0.3;
assert.ok(
  parkedLat - plowReach < 0.06 && 2.52 < plowReach,
  `a parked car is at the edge of a plow's way there (${parkedLat.toFixed(2)} m, reach ${plowReach.toFixed(2)} m)`,
);
assert.ok(parkedLat > CAR.width + 0.3 + 0.2, "and well clear of a car's");

// With 25 m left, only the curb lane can take the preferred right turn.
function plowExit(lane, arms) {
  const pack = junctionPack(
    200,
    (arm, id) => ({
      cls: arm === "e" ? "residential" : "secondary",
      lane_offsets: id === "w_in" ? [-1.6, 1.6] : [1.6],
    }),
    arms,
  );
  const map = new MapData(pack);
  const fleet = new NpcFleet(new World(map, { parked: 0, pedestrians: 0 }), { count: 0, bikes: 0 });
  return fleet.plows.addPlow(map.lane("w_in", lane), 175).path.edges[1]?.id;
}
const fork = { w: 180, e: 0, s: -90 };
assert.equal(plowExit(0, { w: 180, e: 0 }), "e_out", "take the only residential exit");
assert.equal(plowExit(0, fork), "e_out", "do not cut across the curb lane for a main street");
assert.equal(plowExit(1, fork), "s_out", "take the main street when reachable");

const world = new World(KITS, { seed: 4, parked: 0, pedestrians: 0 });
const fleet = new NpcFleet(world, { count: 0, bikes: 0, seed: 9 });
const lanes = plowLanes(KITS);
assert.ok(lanes.every((lane) => main(lane.edge)));
let turns = 0,
  offered = 0;
for (const lane of lanes.slice(0, 62)) {
  const { path } = fleet.plows.addPlow(lane, 5);
  const approach = new NpcPath(KITS);
  let first = 1;
  for (let hop = 0; hop <= 4; hop++) {
    if (hop) {
      path.s = path.length - 1;
      path.trim();
      first = path.edges.length;
      path.extend();
    }
    // Reachability depends on the approach as it stood when the turn was planned.
    approach.s = path.s;
    for (let k = first; k < path.edges.length; k++) {
      approach.edges = path.edges.slice(0, k);
      const from = path.edges[k - 1];
      const to = path.edges[k].id;
      const exits = KITS.successors(from.id);
      const options = exits.filter((id) => Math.abs(KITS.turnAngle(from.id, id)) <= SHARP);
      turns++;
      if ((options.length ? options : exits).some((id) => main(id) && approach.reachesTurnLane(from, id))) {
        offered++;
        assert.ok(main(to), `${from.id} lane ${from.lane} left the main streets for ${to}`);
      }
    }
  }
  fleet.vehicles.pop();
}
assert.ok(offered > 100, `checked ${offered} turns with a main street on`);
console.log(`Plows keep to the main streets: ${offered} of ${turns} turns had one to take, all taken`);
process.exit(0);
