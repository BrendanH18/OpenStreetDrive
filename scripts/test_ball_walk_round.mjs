// Ottawa s1-1, McLeod Street. An ambulance travelling at 11 m/s saw the ball 21 m ahead and stopped
// across the child's return path.
import assert from "node:assert/strict";
import { ballStreet } from "./drive_setup.mjs";
import { CAR } from "../static/js/sim/vehicle.js";
import { stepWorld } from "../static/js/sim/step.js";
import { obbOverlap } from "../static/js/sim/collision.js";

const { setup, AT, lane, k } = await ballStreet("623b012bc8b5.v7.pack.json");

// `across`: where the driven car's body centre stands, along the street from the gap (metres), once the
// child has the ball; null leaves it well back.
function run(across) {
  const { ctx, b } = setup();
  const { world } = ctx;
  let placed = null,
    home = null,
    touched = false,
    blocked = false;
  for (let i = 0; i < 60 * 60 && home === null; i++) {
    stepWorld(ctx, 1 / 60, world.t * 1000);
    if (b.phase === "carried" && placed === null && b.child?.pause > 0) {
      placed = world.t;
      if (across !== null) world.placeOnLane(lane, (AT + across) * k - (CAR.length / 2 - CAR.rearOverhang));
    }
    const ped = b.child;
    if (ped && placed !== null) {
      touched ||= obbOverlap(ped.obb(), world.ego.obb());
      // (whether the straight way from where they picked it up to the gap ran through the car)
      if (world.t - placed < 0.1) blocked = ped.path.length > 0 && segmentThrough(ped, ped.path[0].p, world.ego.obb());
    }
    if (b.childState === "gone" || b.childState === "clear") home = world.t;
  }
  return { placed, home, touched, blocked, rounds: b.child?.rounds || 0, collisions: world.violations.collisions };
}
function segmentThrough(ped, to, box) {
  for (let f = 0; f <= 1; f += 0.02) {
    const p = [ped.x + (to[0] - ped.x) * f, ped.y + (to[1] - ped.y) * f];
    if (obbOverlap({ center: p, heading: 0, halfLength: 0.3, halfWidth: 0.3 }, box)) return true;
  }
  return false;
}

const free = run(null);
assert.ok(free.placed !== null && free.home !== null, "the child picks the ball up and gets home");
assert.equal(free.rounds, 0, "with nothing in the way, straight back");
const stood = run(0);
assert.equal(stood.blocked, true, "the car stands across the child's way back");
assert.ok(stood.home !== null, "the child still gets home");
assert.ok(stood.rounds >= 1, "round the car");
assert.equal(stood.touched, false, "never walking into it");
assert.equal(stood.collisions, 0);
console.log(
  `A child walks round a car standing across their way back (home ${(stood.home - stood.placed).toFixed(1)} s after picking the ball up, ${(free.home - free.placed).toFixed(1)} s with the way clear)`,
);
process.exit(0);
