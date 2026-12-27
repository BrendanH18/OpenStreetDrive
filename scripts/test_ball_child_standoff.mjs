// Kitsilano dry s1-9, West 5th Avenue. A child collected the ball beside a stopped car, then waited for
// the very car that had stopped for them.
import assert from "./safe_assert.mjs";
import { ballStreet } from "./drive_setup.mjs";
import { headingAt } from "../static/js/map/mapdata.js";
import { CAR } from "../static/js/sim/vehicle.js";
import { stepWorld } from "../static/js/sim/step.js";
import { obbOverlap } from "../static/js/sim/collision.js";

const { setup, E, AT, lane, k } = await ballStreet("623b012bc8b5.v7.pack.json");

// `side`: how far the child's centre is from the side of the car stood beside them once they have the
// ball (metres), or null for no car. The car faces the other way along the street, as oncoming traffic
// stopped for them would. With `side` > 0 it is on the far side of them from the gap, so their way back
// leads away from it; with `side` < 0 it stands between them and the gap, across their way back.
function run(side) {
  const { ctx, b } = setup();
  const { world } = ctx;
  let placed = null,
    home = null,
    touched = false,
    stoodBeside = false;
  for (let i = 0; i < 60 * 60 && home === null; i++) {
    stepWorld(ctx, 1 / 60, world.t * 1000);
    const ped = b.child;
    if (b.phase === "carried" && placed === null && ped?.pause > 0) {
      placed = world.t;
      if (side !== null) {
        // (the car beside them, its middle level with them, its side `side` metres from their centre)
        const h = headingAt(E.pts, E.cum, AT),
          n = b.gap.n,
          off = Math.sign(side) * (CAR.width / 2 + Math.abs(side)),
          mid = CAR.length / 2 - CAR.rearOverhang,
          psi = h + Math.PI;
        world.placeOnLane(lane, AT * k);
        world.ego.x = ped.x + n[0] * off - Math.cos(psi) * mid;
        world.ego.y = ped.y + n[1] * off - Math.sin(psi) * mid;
        world.ego.psi = psi;
        // (beside it, not in it)
        stoodBeside = !obbOverlap(ped.obb(), world.ego.obb()) && obbOverlap(ped.obb(), world.ego.obb(), 0.2);
      }
    }
    if (ped && placed !== null) touched ||= obbOverlap(ped.obb(), world.ego.obb());
    if (b.childState === "gone" || b.childState === "clear") home = world.t;
  }
  return {
    placed,
    home,
    touched,
    stoodBeside,
    rounds: b.child?.rounds || 0,
    collisions: world.violations.collisions,
  };
}

const free = run(null);
assert.ok(free.placed !== null && free.home !== null, "the child picks the ball up and gets home");
assert.equal(free.rounds, 0, "with nothing in the way, straight back");
const beside = run(0.34);
assert.equal(beside.stoodBeside, true, "the child stands just beside the car's side");
assert.ok(beside.home !== null, "the child gets home instead of standing beside the car for good");
assert.equal(beside.rounds, 0, "their way back leads away from the car: no walking round it");
assert.ok(beside.home - beside.placed < free.home - free.placed + 1, "as soon as with the way clear");
assert.equal(beside.touched, false, "never walking into it");
assert.equal(beside.collisions, 0);
// Stood just beside its side with the car across their way back, they wait BACK_HELD_S, then step out from
// its side and walk round its nearer end, never brushing along it.
const across = run(-0.34);
assert.equal(across.stoodBeside, true, "the child stands just beside the car's side");
assert.ok(across.home !== null, "the child gets round the car and home");
assert.ok(across.rounds >= 1, "round the car");
assert.equal(across.touched, false, "never walking into it");
assert.equal(across.collisions, 0);
console.log(
  `A child beside a stopped car's side walks straight home with the ball (${(beside.home - beside.placed).toFixed(1)} s after picking it up, ${(free.home - free.placed).toFixed(1)} s with no car), and round one across their way (${(across.home - across.placed).toFixed(1)} s)`,
);
process.exit(0);
