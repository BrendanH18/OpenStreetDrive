// Emergency stops are physical bumper positions, with enough room for the tail to clear a junction.
import assert from "node:assert/strict";
import { fixtureWorld } from "../static/tests/jev-fixtures.js";
import { NpcFleet, NpcPath } from "../static/js/sim/npc.js";
import { Vehicle, CAR, SCHOOL_BUS } from "../static/js/sim/vehicle.js";
import { StopMemory } from "../static/js/sim/signals.js";
import { MapData } from "../static/js/map/mapdata.js";
import { World } from "../static/js/sim/world.js";
import { singleLanePack } from "./junction_fixtures.mjs";

function junctionWorld(weather) {
  const pack = singleLanePack({
    extent: [0, -10, 201, 110],
    nodes: { a: [0, 0], b: [100, 0], c: [200, 0], d: [100, 100] },
    links: { before: ["a", "b"], after: ["b", "c"], side: ["b", "d"] },
    road: { lane_width: 3.5, asphalt: [-5, 5], limit: 13.9 },
  });
  const map = new MapData(pack);
  return new World(map, { parked: 0, pedestrians: 0, weather });
}

for (const followingDistance of [false, true])
  for (const clearing of [false, true])
    for (const weather of ["dry", "fog", "rain", "snow"]) {
      // City fog s1-9's school bus on Yew Street stopped short with its tail across West 5th Avenue.
      // Exercise that rear-clearance requirement as well as an ordinary mid-block pull-over.
      const w = clearing ? junctionWorld(weather) : fixtureWorld({ weather });
      w.followingDistance = followingDistance;
      Object.assign(w.ego, { x: 120, v: 0 });
      const f = new NpcFleet(w, { count: 0, bikes: 0 });
      f.nextPull = f.nextPark = Infinity;
      assert.equal(!!f.emergency.dispatch({ relation: "behind", kind: "ambulance", distance: 70 }), true);
      f.emergency.step = () => {};
      Object.assign(w.ego, { x: -1000, y: -1000 });
      const n = Object.assign(new Vehicle(100, 0, 0, 2, clearing ? SCHOOL_BUS : CAR), {
        id: "yielding",
        v0: 8,
        frozen: 0,
        waiting: 0,
        stopMem: new StopMemory(),
        path: new NpcPath(w.map, () => 0.5),
        driver: { s0: 2.4, aMax: 1.5, b: 2, T: 1.5, react: 0.5, lcRate: 0 },
      });
      if (clearing) n.path.start("before", 0, 100, [["after", 0]]);
      else n.path.start("street", 0, 100);
      f.vehicles.push(n);
      let goal = null;
      for (let k = 0; k < 16 * 60; k++) {
        f.step(1 / 60);
        w.t += 1 / 60;
        if (n.yieldEv?.stop) goal ??= n.yieldEv.stop[0];
      }
      assert.equal(typeof goal, "number");
      assert.equal(n.v < 0.1, true);
      assert.equal(n.yieldEv?.stop[0], goal, "keeps the original physical stop while braking");
      const label = `${weather}, followingDistance=${followingDistance}, clearing=${clearing}`;
      if (clearing) {
        const box = n.obb(),
          rear =
            box.center[0] -
            Math.abs(Math.cos(box.heading)) * box.halfLength -
            Math.abs(Math.sin(box.heading)) * box.halfWidth;
        assert.equal(
          rear > 100 + w.map.crossingHalfWidth("before"),
          true,
          `${label}: the whole bus clears the crossing street, rear=${rear}`,
        );
      }
      const bumper = n.front[0];
      assert.equal(
        Math.abs(bumper - goal) < 0.6,
        true,
        `${label}: reached the chosen stop: bumper=${bumper}, goal=${goal}`,
      );
    }
console.log(
  "Traffic reaches its physical emergency stop and clears the junction with either following policy in every grip condition",
);
process.exit(0);
