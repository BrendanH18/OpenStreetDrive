// A car stopped just short of a crosswalk once kept the person it stopped for waiting at the curb.
import assert from "./safe_assert.mjs";
import { crossingWalker } from "./drive_setup.mjs";
import { Vehicle } from "../static/js/sim/vehicle.js";
import { Crowd } from "../static/js/sim/pedestrians.js";
import { obbOverlap } from "../static/js/sim/collision.js";

const WALK_AT = 5; // when their walk signal comes on
const LIMIT_S = 30;

// The recorded positions: the driven car heading west, rear axle at (-344.9, 8.3), and the crosswalk
// from where they stand, just off its front left corner, to the far curb.
function curb({ across = false, v = 0, mayCross = (t) => t >= WALK_AT } = {}) {
  const car = Object.assign(new Vehicle(across ? -343.6 : -344.9, across ? 4.6 : 8.3, -3.0, v), { id: "stopped" });
  const cross = { node: null, from: [-348.79, 6.69], to: [-341.41, 1.82] };
  const ped = crossingWalker(cross, { speed: 1.3, crossing: null });
  const crowd = Object.create(Crowd.prototype);
  Object.assign(crowd, { list: [ped], world: { t: 0, ego: car, npcs: [] } });
  crowd.mayCross = () => mayCross(crowd.world.t);
  const occupied = crowd.occupiedCrossing(ped, cross);
  let touched = false,
    steppedAt = null,
    acrossAt = null;
  for (let k = 0; k < LIMIT_S * 60 && acrossAt === null; k++) {
    crowd.step(1 / 60);
    crowd.world.t += 1 / 60;
    touched ||= obbOverlap(ped.obb(), car.obb());
    if (across || v > 0)
      assert.equal(ped.crossing === null, true, "a blocking or creeping car keeps them off the walk");
    if (steppedAt === null && (ped.x !== cross.from[0] || ped.y !== cross.from[1])) {
      steppedAt = crowd.world.t;
      assert.equal(obbOverlap(ped.obb(), car.obb(), 0.1), false, "the first step clears the stopped bumper's margin");
    }
    if (ped.x === cross.to[0] && ped.y === cross.to[1]) acrossAt = crowd.world.t;
    if (ped.gone || !ped.path.length) assert.ok(acrossAt !== null, "the crossing waypoint lasts to the far curb");
  }
  return { occupied, touched, steppedAt, acrossAt };
}

const beside = curb();
assert.equal(beside.occupied, true, "the car beside them counts as occupying the crosswalk at first");
assert.ok(beside.steppedAt !== null, `they step off within ${LIMIT_S} s`);
assert.ok(
  beside.steppedAt > WALK_AT + 2.9,
  `they wait about ROUND_S once they may go (${beside.steppedAt?.toFixed(1)} s)`,
);
assert.ok(beside.steppedAt < WALK_AT + 4, `they step off soon after (${beside.steppedAt?.toFixed(1)} s)`);
assert.ok(beside.acrossAt !== null, "they get across");
assert.equal(beside.touched, false, "they never touch the car");

const blocked = curb({ across: true });
assert.equal(blocked.occupied, true, "a car standing across the crosswalk occupies it");
assert.equal(blocked.steppedAt, null, "they wait at the curb for a car standing across their way");
assert.equal(blocked.touched, false, "and never touch it");
// A car still creeping up (1 m/s, which threat() does not react to) keeps its margin: they wait.
const creeping = curb({ v: 1 });
assert.equal(creeping.steppedAt, null, "they stay at the curb beside a car still creeping up");
assert.equal(creeping.touched, false, "they never touch the creeping car");
// The wait counts afresh each walk phase: held 2 s in one that ends, they wait ROUND_S into the next.
const phases = curb({ mayCross: (t) => (t >= WALK_AT && t < WALK_AT + 2) || t >= WALK_AT + 10 });
assert.ok(
  phases.steppedAt > WALK_AT + 10 + 2.9,
  `they wait ROUND_S into the next walk phase (${phases.steppedAt?.toFixed(1)} s)`,
);
assert.ok(phases.steppedAt < WALK_AT + 10 + 4, "they step off soon after the fresh wait");
assert.ok(phases.acrossAt !== null, "they reach the far curb on the next walk phase");
assert.equal(phases.touched, false, "they never touch the car on either walk phase");
console.log("Someone at the curb beside a car that stopped for them steps off once they may cross");
process.exit(0);
