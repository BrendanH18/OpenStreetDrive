// Someone at the curb, beside a car that stopped for them with its nose at their feet, steps off once
// they may cross. Saskatoon city dry seed 2 (s2-1) got stuck: at a tight corner of 19th Street East
// and 2nd Avenue South a pedestrian waited for the walk signal on a crosswalk end inside the lane the
// car was turning into. The car stopped short of them, its body within half a body width of the
// crosswalk but not across it. They would not step off beside a stopped body and the car would not
// drive through them, for the rest of the drive. Now, held back by that alone for longer than ROUND_S
// while they may cross, only a body actually across the crosswalk keeps them at the curb.
// node --experimental-default-type=module scripts/test_pedestrian_curb_standoff.mjs
import assert from "./safe_assert.mjs";
globalThis.document = { querySelector: () => null };
const { Vehicle } = await import("../static/js/sim/vehicle.js");
const { Crowd, Pedestrian } = await import("../static/js/sim/pedestrians.js");
const { obbOverlap } = await import("../static/js/sim/collision.js");

const WALK_AT = 5; // when their walk signal comes on
const LIMIT_S = 30;

// The recorded positions: the driven car heading west, rear axle at (-344.9, 8.3), and the crosswalk
// from where they stand, just off its front left corner, to the far curb.
function curb({ across = false, v = 0, mayCross = (t) => t >= WALK_AT } = {}) {
  const car = Object.assign(new Vehicle(across ? -343.6 : -344.9, across ? 4.6 : 8.3, -3.0, v), { id: "stopped" });
  const cross = { node: null, from: [-348.79, 6.69], to: [-341.41, 1.82] };
  const ped = new Pedestrian({
    id: "walker",
    x: cross.from[0],
    y: cross.from[1],
    psi: Math.atan2(cross.to[1] - cross.from[1], cross.to[0] - cross.from[0]),
    speed: 1.3,
    v: 0,
    phase: 0,
    waiting: 0,
    path: [{ p: cross.to, cross }],
    crossing: null,
    home: true,
  });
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
    if (steppedAt === null && ped.v > 0) steppedAt = crowd.world.t;
    if (ped.gone || !ped.path.length) acrossAt = crowd.world.t;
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
assert.equal(creeping.steppedAt, null, "they stepped off beside a car still creeping up");
// The wait counts afresh each walk phase: held 2 s in one that ends, they wait ROUND_S into the next.
const phases = curb({ mayCross: (t) => (t >= WALK_AT && t < WALK_AT + 2) || t >= WALK_AT + 10 });
assert.ok(
  phases.steppedAt > WALK_AT + 10 + 2.9,
  `they wait ROUND_S into the next walk phase (${phases.steppedAt?.toFixed(1)} s)`,
);
console.log("Someone at the curb beside a car that stopped for them steps off once they may cross");
process.exit(0);
