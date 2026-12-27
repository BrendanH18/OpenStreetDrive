// Adding a detour offset twice sent a braking car two metres left of its intended line.
import assert from "node:assert/strict";
import { throughWorld } from "./drive_setup.mjs";
import { buildSnapshot } from "../static/js/brain/sensors.js";
import { sampleCandidates } from "../static/js/brain/candidates.js";
import { lateralAt } from "../static/js/sim/controller.js";

// `lateral`: the car's offset right of its lane's centre; `shift`: the detour's move (metres right),
// all of it in effect where the car is; `scenery`: whether something stands in the lane ahead.
function rig(lateral, shift, { scenery = true, line = false } = {}) {
  // a two-way street with two lanes each way: the car's lane centre 1.75 m right of the centreline
  const world = throughWorld({
    both: {
      cls: "secondary",
      lane_offsets: [1.75, 5.25],
      lane_width: 3.5,
      asphalt: [-7, 7],
      parking: [0, 0],
      limit: 13.9,
    },
  });
  world.placeOnLane(world.map.lane("in", 0), 100);
  world.ego.y -= lateral;
  world.ego.v = 7;
  // (a building's corner over the lane ahead, as far as the candidates can tell)
  if (scenery) world.staticObstacles.touching = () => ({ id: "corner" });
  const snap = buildSnapshot(world);
  if (shift) snap.work_zone = { detour: { id: "wz:test", from: 40, full: 70, back: 200, to: 230, shift } };
  // (and a stop line ahead, for the stops that keep to the line too)
  if (line) snap.intersection = { bumper_to_line_m: 30, s_line_route: snap.routeProj.s + 33 };
  const list = sampleCandidates(snap, world);
  // Where each law steers the car now, metres right of the route's lane centre.
  const aim = (id) => {
    const c = list.find((k) => k.id === id);
    return c
      ? Math.round(lateralAt({ ...c.law, s0: snap.routeProj.s }, snap.routeProj.s, world.route) * 100) / 100
      : null;
  };
  return {
    brake: aim("hard_brake"),
    stop: aim("stop_at_line"),
    laneLateral: Math.round(snap.lane.lateral * 100) / 100,
  };
}

// A metre left round a work zone, right on its detour line: brake and stop on that line, not a metre
// further left.
const round = rig(-1, -1, { line: true });
assert.equal(round.laneLateral, -1, "the car's offset from its lane centre includes the detour's move");
assert.equal(round.brake, -1, `the hard brake keeps to the detour's line (aims at ${round.brake})`);
assert.equal(round.stop, -1, `the stop at the line keeps to it too (aims at ${round.stop})`);
// Half a metre left of the detour line: to the nearest half metre of where it is, round the detour.
const beyond = rig(-1.5, -1);
assert.equal(beyond.brake, -1.5, `half a metre off the detour's line, it brakes there (aims at ${beyond.brake})`);
// Without a detour, as before: scenery in the lane keeps the line the car is on.
assert.equal(rig(-1).brake, -1, "no detour: the line it is on");
assert.equal(rig(0.4).brake, 0.5, "to the nearest half metre");
// Without scenery the hard brake during a detour follows the detour, as before.
assert.equal(rig(-1.5, -1, { scenery: false }).brake, -1, "no scenery: the detour's line");
console.log("With scenery in the lane during a detour, stops and the hard brake count the detour's move once");
process.exit(0);
