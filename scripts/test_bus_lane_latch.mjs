// After a right turn into a reserved curb lane, the car has one lane change to leave it.
// Use the fastest speed through the first half metre of lateral movement, then keep that
// allowance for this street and route, including across a checkpoint.
import assert from "node:assert/strict";
import { busLanePack, busLaneRoute, busLaneWorld } from "./drive_setup.mjs";
import { MapData } from "../static/js/map/mapdata.js";
import { auditBusLanes } from "../static/js/sim/bus-lanes.js";
import { cloneState } from "../static/js/lab/recorder.js";

const key = "7165f1c807a8"; // Mount Pleasant: Main Street (e452) bends right off e123 into a curb lane reserved all day
const map = new MapData(busLanePack(key));
// (on to e148, straight on: no right-turn approach on e452)
const chain = [
  ["e123", 2],
  ["e452", 2],
  ["e148", 2],
];

// One audited second `s` metres into the curb lane, `left` metres left of its centre, at `v`;
// returns the metres counted in that second.
function tick(w, s, left, v) {
  w.placeOnLane(map.lane("e452", 2), s);
  w.ego.x -= Math.sin(w.ego.psi) * left;
  w.ego.y += Math.cos(w.ego.psi) * left;
  w.ego.v = v;
  const before = w.violations.bus_lane_driving || 0;
  auditBusLanes(w, 1);
  return (w.violations.bus_lane_driving || 0) - before;
}

// Slowing before departure keeps the 35 m allowance earned at 10 m/s.
const slowing = busLaneWorld(map, chain);
assert.equal(tick(slowing, 8, 0, 10), 0);
assert.equal(tick(slowing, 14, 0.8, 6), 0, "moving out");
assert.equal(tick(slowing, 22, 1.2, 3), 0, "slowing on the way across does not shorten the allowance");
assert.equal(slowing.busTurnIn.allow_m, 35, "keeps the fastest approach speed");

// The allowance grows through the first sample beyond half a metre, then freezes.
const quick = busLaneWorld(map, chain);
for (const [s, left, speed, allowance, counted] of [
  [6, 0, 3, 18, 0],
  [12, 0.3, 7, 24.5, 0],
  [20, 0.8, 10, 35, 0],
  [40, 1.2, 14, 35, 14],
]) {
  assert.equal(tick(quick, s, left, speed), counted);
  assert.equal(quick.busTurnIn.allow_m, allowance, `allowance ${left} m left of centre`);
}

// A checkpoint keeps the latch: a restored world carries on with the allowance it had.
const saved = cloneState({ world: slowing }, new Set([map])).world;
assert.equal(tick(saved, 22, 1.2, 3), 0, "a restored checkpoint keeps the latched allowance");
assert.equal(tick(saved, 40, 1.2, 3), 3, "and beyond it still counts");

// Another route (a new drive) starts afresh.
slowing.route = busLaneRoute(slowing, chain);
assert.equal(tick(slowing, 22, 1.2, 3), 3, "a new route's turn-in latches afresh");
assert.equal(tick(slowing, 30, 1.2, 14), 14, "moving out at once latches the first speed");
console.log(
  "The allowance for leaving a reserved curb lane after a right turn is latched when the car starts out of it",
);
process.exit(0);
