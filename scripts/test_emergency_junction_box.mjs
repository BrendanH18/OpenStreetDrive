// Québec City s1-1. The front bumper must stay outside EV_BOX_M while stopped for an emergency vehicle.
import assert from "node:assert/strict";
import { MapData } from "../static/js/map/mapdata.js";
import { World } from "../static/js/sim/world.js";
import { Route } from "../static/js/map/route.js";
import { NpcFleet } from "../static/js/sim/npc.js";
import { EV_BOX_M } from "../static/js/sim/emergency.js";
import { buildSnapshot } from "../static/js/brain/sensors.js";
import { emergencyJunction } from "./junction_fixtures.mjs";

const startFront = 98.7;
const speed = 8;
function plan(relation) {
  const { pack, route } = emergencyJunction({ wideCrossing: true });
  const map = new MapData(pack);
  const world = new World(map, { parked: 0, pedestrians: 0 });
  const x = startFront - (world.ego.spec.length - world.ego.spec.rearOverhang);
  // Dispatch a crossing call while the junction is still at least 25 m ahead of the axle.
  Object.assign(world.ego, { x: relation === "crossing" ? 90 : x, y: 0, psi: 0, v: speed });
  world.route = new Route(route, world.map);
  const fleet = new NpcFleet(world, { count: 0, bikes: 0 });
  const ev = fleet.emergency.dispatch({ relation, kind: "ambulance", distance: 60 });
  assert.equal(ev?.kind, "ambulance");
  world.ego.x = x;
  return buildSnapshot(world).emergency;
}

const earliest = startFront + speed ** 2 / (2 * 3.5);
const latest = 120 - EV_BOX_M - 0.5;
for (const relation of ["behind", "crossing"]) {
  const call = plan(relation);
  assert.equal(call?.from, relation === "crossing" ? "left" : "behind");
  assert.equal(call.clearing, false, "short of the junction, not through it");
  const stop = call.stop_s_route;
  assert.ok(
    stop >= earliest && stop <= latest + 1e-6,
    `${relation}: stop at ${stop} m, expected ${earliest}–${latest} m`,
  );
}
console.log("Stopping for an emergency vehicle, the car keeps out of the junction's box");
process.exit(0);
