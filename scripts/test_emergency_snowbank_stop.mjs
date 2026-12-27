// A pull-over ending before a snowbank narrowing must not steer left into its approach detour.
import assert from "node:assert/strict";
import { parkingPack } from "./junction_fixtures.mjs";
import { fixtureWorld } from "../static/tests/jev-fixtures.js";
import { MapData } from "../static/js/map/mapdata.js";
import { Route } from "../static/js/map/route.js";
import { routeFromLanes } from "../static/js/demo/routing.js";
import { World } from "../static/js/sim/world.js";
import { NpcFleet } from "../static/js/sim/npc.js";
import { Vehicle } from "../static/js/sim/vehicle.js";
import { buildSnapshot } from "../static/js/brain/sensors.js";
import { sampleCandidates } from "../static/js/brain/candidates.js";
import { applyLaw } from "../static/js/sim/controller.js";

function dispatch(world) {
  const fleet = new NpcFleet(world, { count: 0, bikes: 0 });
  const ev = fleet.emergency.dispatch({ relation: "behind", kind: "ambulance", distance: 60 });
  assert.equal(ev?.kind, "ambulance");
}

const w = fixtureWorld({ weather: "snow" });
w.map.edges.get("street").lane_width = 3.2;
Object.assign(w.ego, { x: 100, v: 2 });
for (let x = 90; x < 140; x += 7) w.parked.add(Object.assign(new Vehicle(x, -2.65, 0, 0), { id: `kerb_${x}` }));
dispatch(w);
const snap = buildSnapshot(w);
const detour = { id: "sb:narrow", from: 90, full: 115, back: 150, to: 158, shift: -0.4 };
snap.snowbank = { narrowing: { entry_s_route: 116, detour, wait: false } };
const pullOver = () => sampleCandidates(snap, w).find((c) => c.id === "pull_over");
const stop = pullOver();
assert.equal(!!stop, true);
assert.equal(stop.law.detour === null, true, "a stop before the corridor keeps the pull-over's rightward line");
const front = w.ego.spec.length - w.ego.spec.rearOverhang;
const law = { ...stop.law, s0: snap.routeProj.s, stopAt: stop.law.stopAtRoute - snap.routeProj.s };
for (let k = 0; k < 12 * 60; k++) {
  const p = w.route.project(w.ego.x, w.ego.y);
  applyLaw(w.ego, law, w.route, p.s, 1 / 60, w);
}
assert.equal(w.ego.v < 0.1, true);
assert.equal(w.roadInfo().lateral >= 0.25, true, `pulled right before stopping: ${w.roadInfo().lateral}`);
assert.equal(w.ego.x + front < 116, true, "stopped outside the narrowing");
snap.emergency.stop_s_route = 140;
assert.equal(
  pullOver().law.detour?.id,
  detour.id,
  "a stop inside the narrowing still keeps clear of its pushed-out parked cars",
);
{
  // After a turnaround on the west arm, turn right back onto the same narrowed street.
  const map = new MapData(parkingPack(100));
  const w = new World(map, { parked: 0, pedestrians: 0, weather: "snow", snowbanks: true });
  const lanes = ["s_in", "w_out", "w_in", "s_out"].map((id) => map.lane(id, 0));
  w.route = new Route(routeFromLanes(map, lanes), map);
  const corner = w.route.laneEdgeStarts()[3];
  w.route.hint = w.route.cum.findIndex((s) => s >= corner - 10);
  w.snowbanks.build({ narrowings: [] });
  w.placeOnLane(lanes[2], 96);
  w.ego.v = 2;
  dispatch(w);
  const needed = corner + map.crossingHalfWidth("w_in") + w.ego.spec.length + 1 + 8;
  assert.equal(
    buildSnapshot(w).emergency.stop_s_route >= needed - 0.01,
    true,
    "steering room after clearing the corner",
  );
  // The return entry is 85 m from the destination, measured along the straight final arm.
  w.snowbanks.build({ narrowings: [{ edge: "s_in", a: 35, b: 85 }] });
  const en = w.route.length - 85;
  w.evYield = null;
  assert.equal(
    Math.abs(buildSnapshot(w).emergency.stop_s_route - (en - 2)) < 0.01,
    true,
    "the return stop leaves two metres before the narrowing",
  );
  w.ego.v = 12;
  w.evYield = null;
  const fast = buildSnapshot(w).emergency;
  assert.equal(
    fast.stop_s_route >= needed - 0.01,
    true,
    "does not invent an impossible short stop before the corridor",
  );
  w.t += 8;
  assert.equal(
    buildSnapshot(w).emergency.max_speed_mps < 3,
    true,
    "extra clearing distance does not hold driving speed after a siren call",
  );
}
console.log("An emergency stop before a snowbank narrowing pulls right and stays outside it");
process.exit(0);
