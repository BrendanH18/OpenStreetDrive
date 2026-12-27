// Check the jittered car at a bend. Skipping a bad placement still consumes its random draws and
// identifier.
import assert from "./safe_assert.mjs";
import { cityKeys, fixtureMap } from "./drive_lab_maps.mjs";
import { projectPoint } from "../static/js/map/mapdata.js";
import { World } from "../static/js/sim/world.js";
import { obbOverlap } from "../static/js/sim/collision.js";
import { Vehicle } from "../static/js/sim/vehicle.js";

const LIMIT_M = 0.3;
// Project the four corners independently of the parking lane's admission tests.
function reach(map, { edge, curb }, corners) {
  const e = map.edges.get(edge),
    right = curb === "right";
  const inner = right ? e.asphalt[1] - e.parking[1] : e.asphalt[0] + e.parking[0];
  let worst = -Infinity;
  for (const corner of corners) {
    const q = projectPoint(e.pts, e.cum, corner);
    worst = Math.max(worst, right ? inner - q.lateral : q.lateral - inner);
  }
  return worst;
}

let cars = 0,
  crossings = 0,
  emptied = 0,
  worstBay = -Infinity,
  worst = -Infinity;
for (const file of cityKeys) {
  const map = fixtureMap(file, { layers: ["crossings"] });
  for (const seed of [1, 7]) {
    const { parked, crowd } = new World(map, { seed, parked: 1, pedestrians: 0, pxo: true });
    // Check the jittered bodies against the actual sidewalk-to-sidewalk path, including the far kerb.
    for (const { id, ends } of crowd.marked) {
      const [x, y] = ends[1],
        [a, b] = ends[-1];
      const stripe = {
        center: [(x + a) / 2, (y + b) / 2],
        heading: Math.atan2(b - y, a - x),
        halfLength: Math.hypot(b - y, a - x) / 2,
        halfWidth: 1.5,
      };
      for (const car of parked.near(...stripe.center, stripe.halfLength + 5))
        assert.equal(obbOverlap(stripe, car.obb()), false, `${file} seed ${seed}: ${car.id} blocks ${id}`);
      crossings++;
    }
    const slots = new Set(parked.slots);
    let empty = 0;
    for (const slot of parked.slots) {
      // A slot records the rear axle of a car parked square in the bay, even when it is empty.
      const nominal = new Vehicle(slot.x, slot.y, slot.psi);
      worstBay = Math.max(worstBay, reach(map, slot, nominal.corners()));
      if (!slot.occupant) empty++;
    }
    const ids = new Set();
    for (const car of parked.list) {
      assert.ok(slots.has(car.slot) && car.slot.occupant === car, `${file} seed ${seed}: ${car.id} owns its bay`);
      worst = Math.max(worst, reach(map, car, car.corners()));
      ids.add(car.id);
      cars++;
    }
    assert.equal(ids.size, parked.list.length, `${file} seed ${seed}: car numbers stay unique`);
    assert.equal(parked.list.length + empty, parked.slots.length, `${file} seed ${seed}: one car per bay, or none`);
    emptied += empty;
  }
}
assert.ok(crossings > 0, "tested marked crossing layers");
assert.ok(Number.isFinite(worst) && Number.isFinite(worstBay), "measured both parked cars and nominal bays");
assert.ok(worstBay <= LIMIT_M + 1e-9, `a nominal bay reaches ${worstBay} m into a travel lane`);
assert.ok(worst <= LIMIT_M + 1e-9, `a parked car reaches ${worst} m into a travel lane`);
assert.ok(emptied > 0, "some bays that pass the bay check are left empty for their car's footprint");

console.log(
  `Parked cars keep their jittered bodies within ${LIMIT_M} m of the travel lane (${cars} cars, worst ${worst.toFixed(3)} m; ${emptied} bays left empty)`,
);
process.exit(0);
