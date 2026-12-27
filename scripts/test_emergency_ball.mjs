// Kitsilano s1-5 on West 8th. A fire truck with its siren on must still slow for a rolling ball.
import assert from "node:assert/strict";
import { ballStreet } from "./drive_setup.mjs";
import { pointAt, headingAt, projectPoint } from "../static/js/map/mapdata.js";
import { NpcPath } from "../static/js/sim/npc.js";
import { Vehicle, FIRE_TRUCK, comfort } from "../static/js/sim/vehicle.js";
import { boxGap } from "../static/js/sim/collision.js";
import { StopMemory } from "../static/js/sim/signals.js";
import { stepWorld } from "../static/js/sim/step.js";
import * as B from "../static/js/sim/ball-chase.js";

const { setup, E, AT, lane, k } = await ballStreet("623b012bc8b5.v7.pack.json");
const { ctx, gap } = setup({ waitForTruck: true });
const { world, fleet } = ctx;
// A fire truck answering a call along the street at 10 m/s, siren on.
const s0 = (AT - 75) * k,
  p = pointAt(lane.pts, lane.cum, s0);
const truck = new Vehicle(p[0], p[1], headingAt(lane.pts, lane.cum, s0), 10, FIRE_TRUCK);
Object.assign(truck, {
  id: "fire_truck_t",
  kind: "fire_truck",
  siren: true,
  side: 0,
  age: 0,
  v0: 15,
  driver: { aMax: 2.2, b: 3, s0: 3, T: 0.9, react: 0.3, lcRate: 0 },
  stopMem: new StopMemory(),
  frozen: 0,
  waiting: 0,
  blockedBy: null,
  blockedFor: 0,
});
truck.path = new NpcPath(world.map, fleet.random);
truck.path.start(E.id, lane.idx, s0);
fleet.vehicles.push(truck);

let b = null,
  over = 0,
  v0 = null,
  slowingSamples = 0,
  childGap = Infinity,
  stoppedFor = false;
for (let i = 0; i < 60 * 60; i++) {
  stepWorld(ctx, 1 / 60, world.t * 1000);
  if (!b) {
    // (the ball rolls out once the truck's front is 40 m short of the gap; the child after it 1.3 s later)
    if (AT - (projectPoint(E.pts, E.cum, [truck.x, truck.y]).s + truck.spec.length - truck.spec.rearOverhang) <= 40)
      b = world.balls.place(gap, { speed: 3.6, drift: 0, delay: 1.3, childSpeed: 2.5 });
    continue;
  }
  // (from a moment after it saw the ball, no faster than the cover speed, or the speed it would be down
  // to braking comfortably from then: the audit's allowance for the driven car)
  const dg = B.frontToGap(b, truck),
    seen = b.seenBy.get(truck.id);
  if (seen !== undefined && world.t >= seen + B.AUDIT_REACT_S && B.warningStands(world, b, truck.id) && dg > 0) {
    v0 ??= { v: truck.v, t: world.t };
    const limit = Math.max(B.coverSpeed(dg), v0.v - comfort().decel * (world.t - v0.t));
    if (truck.v > 0.1 && limit < v0.v - B.AUDIT_SLACK_MPS) slowingSamples++;
    over = Math.max(over, truck.v - limit);
  }
  if (b.child) childGap = Math.min(childGap, boxGap(truck.obb(), b.child.obb()));
  if (b.childState === "out") {
    assert.ok(Number.isFinite(dg) && dg >= 0, "the truck's front stayed short of the gap while the child was out");
    stoppedFor ||= truck.v < 0.1;
  }
  if (b.childState === "gone") break;
}
assert.ok(slowingSamples > 1, "the moving truck saw the ball long enough to have to slow down");
assert.ok(over < B.AUDIT_SLACK_MPS, `kept to the cover speed (over by ${over.toFixed(2)} m/s)`);
assert.ok(Number.isFinite(childGap) && childGap > 0, `truck stayed clear of the child (${childGap} m)`);
assert.equal(stoppedFor, true, "stopped for the child");
assert.equal(b.childState, "gone", "the child got home with the ball");
assert.equal(truck.siren, true, "still answering its call");
assert.equal(world.violations.collisions, 0);
console.log(
  `An emergency vehicle keeps to the cover speed for a ball and leaves the child their way home (over by ${over.toFixed(2)} m/s)`,
);
process.exit(0);
