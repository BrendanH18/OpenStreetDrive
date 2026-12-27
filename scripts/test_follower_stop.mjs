// A constant-speed forecast can make stopping legally look like a rear-end collision. A lane change
// across the follower must still fail.
import assert from "node:assert/strict";
import { decide } from "./drive_checks.mjs";
import { throughStreet } from "./straight_roads.mjs";
import { World } from "../static/js/sim/world.js";
import { Route } from "../static/js/map/route.js";
import { Vehicle } from "../static/js/sim/vehicle.js";
import { sampleCandidates } from "../static/js/brain/candidates.js";
import { RulesBrain } from "../static/js/brain/rules.js";

const LINE = 130;
function rig({ sign, gap = 20, speed = 6.5 }) {
  // a two-way street, one lane each way, the car's lane centre 1.75 m right of the centreline; with
  // `sign`, a stop sign at LINE (no junction beyond it)
  const stop = { id: "stop_1", s_line: LINE, all_way: false };
  const map = throughStreet({
    both: { lane_offsets: [1.75], lane_width: 3.5, asphalt: [-5.6, 5.6], parking: [0, 0] },
    east: sign ? { control: { type: "stop", ...stop } } : {},
  });
  if (sign) map.stops.set(stop.id, { ...stop, edge: "in" });
  const lane = map.lane("in", 0);
  const world = new World(map, { parked: 0, pedestrians: 0 });
  // By default the car is at 6.5 m/s, its front bumper 20 m short of the line.
  const front = world.ego.spec.length - world.ego.spec.rearOverhang;
  world.placeOnLane(lane, LINE - gap - front);
  world.ego.v = speed;
  world.route = new Route({ id: "straight", polyline: lane.pts, edges: [lane.edge] }, map);
  // a car closing from behind in its lane, 5 m back at 8.5 m/s (tailgaters off: nothing leaves it out of
  // the forward sims as a tailgater)
  const f = new Vehicle(world.ego.x - world.ego.spec.length - 5, world.ego.y, 0, 8.5);
  f.id = "car_behind";
  f.kind = "car";
  world.npcs.push(f);
  const { snap, candidates, eligible } = decide(world);
  const by = (id) => candidates.find((c) => c.id === id);
  return { world, snap, by, eligible };
}

{
  const { snap, by } = rig({ sign: true });
  assert.equal(snap.tailgater ?? null, null, "no tailgater is sensed");
  assert.equal(snap.intersection?.control, "stop", "a stop sign ahead");
  const stop = by("stop_at_line");
  assert.ok(!!stop, "stopping at the line is on offer");
  assert.equal(stop.sim.collision, null, "the follower running into the stop is not the car's collision");
  assert.equal(stop.reject ?? null, null, "stopping at the line is eligible");
  // (the stop in the lane, short of the line, likewise)
  const inLane = by("keep_lane_stop");
  assert.ok(!!inLane, "stopping in the lane is on offer");
  assert.equal(inLane.sim.collision, null, "stopping in the lane short of the line: no collision either");
  assert.equal(inLane.sim.crosses_stop_line, false, "and it stops short of the line");
}
{
  const { world, snap, by } = rig({ sign: true, gap: 8 });
  const run = by("keep_lane_hold");
  assert.equal(snap.intersection?.control, "stop");
  assert.equal(run.law.stopAtRoute, undefined);
  assert.equal(run.sim.crosses_stop_line, true);
  const follower = world.npcs[0];
  const rear = run.sim.end[0] - world.ego.spec.rearOverhang;
  assert.ok(follower.front[0] + 3 * follower.v > rear, "the follower reaches the rear bumper within three seconds");
  assert.equal(run.sim.collision?.id, "car_behind", "running the sign loses the rear-hit exemption");
}
{
  // Already slowing to a stop, accelerating back to the usual approach speed would carry
  // the car over the line. The follower still has to leave room for this stop.
  const { world, snap, by, eligible } = rig({ sign: true, gap: 3.5, speed: 1 });
  const stop = by("stop_at_line");
  assert.equal(snap.target.v, 0);
  assert.equal(stop.sim.crosses_stop_line, false);
  assert.equal(stop.law.vTarget, snap.ego.v, "the stop never calls for more than the present speed");
  assert.ok(stop.sim.progress_m <= 3 * snap.ego.v, "the three-second approach stays at or below a crawl");
  assert.equal(stop.reject ?? null, null);
  assert.equal(new RulesBrain().decideSync(snap, eligible).candidateId, stop.id);
  // A completed sign and a green light at the same distance permit through traffic.
  for (const intersection of [
    { ...snap.intersection, stop_completed: true },
    { ...snap.intersection, control: "signal", signal: "green" },
  ]) {
    const through = { ...snap, intersection, target: { ...snap.target, v: 6 } };
    const line = sampleCandidates(through, world).find((c) => c.id === "stop_at_line");
    assert.equal(line.law.vTarget, 6, "the stop zone only limits a required stop at a sign");
  }
}
{
  // no sign: braking to a stop in front of the follower is still a rear-end collision
  const { by } = rig({ sign: false });
  const inLane = by("keep_lane_stop");
  assert.ok(!!inLane, "stopping in the lane is on offer");
  assert.equal(inLane.sim.collision?.id, "car_behind", "with nothing to stop for, the follower still counts");
  assert.equal(inLane.reject, "collision", "and the stop is rejected");
}
console.log("A follower never makes a stop the car must make unsafe; braking for nothing in front of it still is");
process.exit(0);
