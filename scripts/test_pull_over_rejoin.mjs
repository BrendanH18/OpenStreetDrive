// City dry s1-11: the half-metre offset grid could not leave a 0.3 m pull-over beside parked cars.
// Continuing at the actual offset must keep the original 0.3 m prediction clearance throughout.
import assert from "node:assert/strict";
import { fixtureMap, names } from "./drive_lab_maps.mjs";
import { World } from "../static/js/sim/world.js";
import { Vehicle } from "../static/js/sim/vehicle.js";
import { Route } from "../static/js/map/route.js";
import { routeFromLanes } from "../static/js/demo/routing.js";
import { buildSnapshot } from "../static/js/brain/sensors.js";
import { sampleCandidates, simulateAll } from "../static/js/brain/candidates.js";
import { applyLaw } from "../static/js/sim/controller.js";
import { obbOverlap } from "../static/js/sim/collision.js";

const map = fixtureMap(names.kitsilano);
for (const followingDistance of [true, false])
  for (const weather of ["dry", "rain", "snow"]) {
    const w = new World(map, { parked: 0, pedestrians: 0, followingDistance, weather });
    const lane = map.lane("e574", 0);
    w.route = new Route(routeFromLanes(map, [lane], 0, lane.length - 2), map);
    Object.assign(w.ego, {
      x: -186.1638544315576,
      y: -460.52440543307387,
      psi: -1.6006758267802192,
      delta: 0.09960438193636989,
      v: 0,
    });
    const parked = Object.assign(new Vehicle(-188.41853389384687, -461.62827717158154, -1.6118606847374282, 0), {
      id: "kerb",
    });
    w.parked.add(parked);
    const snap = buildSnapshot(w),
      cs = sampleCandidates(snap, w);
    simulateAll(cs, snap, w);
    const hold = cs.find((c) => c.id === "keep_present_line");
    assert.equal(!!hold, true, `${weather}: offers the actual lateral position`);
    assert.equal(hold.eligible, true, `${weather}: the existing safety filter accepts it: ${hold.reject}`);
    assert.equal(hold.sim.progress_m > 3, true);
    const s0 = snap.routeProj.s,
      law = { ...hold.law, s0 };
    let touched = false;
    for (let k = 0; k < 6 * 60; k++) {
      const p = w.route.project(w.ego.x, w.ego.y);
      applyLaw(w.ego, law, w.route, p.s, 1 / 60, w);
      touched ||= obbOverlap(w.ego.obb(), parked.obb(), 0.3);
    }
    assert.equal(touched, false, `${weather}: keeps the full prediction margin in actual execution`);
    assert.equal(w.route.project(w.ego.x, w.ego.y).s - s0 > 8, true);
  }
console.log("A car can leave its pull-over along the present line without reducing parked-car clearance");
process.exit(0);
