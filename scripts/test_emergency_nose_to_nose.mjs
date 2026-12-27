// Kitsilano s1-5, Trafalgar Street. The Dec 3 tape needed Rules after a reroute. Rounding erased the
// last safe path, leaving a fire truck stuck beside the car until stand-down.
import assert from "./safe_assert.mjs";
import { emergencyStreet } from "./straight_roads.mjs";
import { World } from "../static/js/sim/world.js";
import { CAR, Vehicle, FIRE_TRUCK } from "../static/js/sim/vehicle.js";
import { NpcFleet, NpcPath } from "../static/js/sim/npc.js";
import { StopMemory } from "../static/js/sim/signals.js";
import { obbOverlap } from "../static/js/sim/collision.js";
import { EV_SQUEEZE_M, evOffset, threadGap } from "../static/js/sim/emergency.js";

const { map, east, west } = emergencyStreet();

// The gap search itself: whenever a car's body blocks the middle of the road, the line just clear of it
// on either side is found, never lost to rounding.
{
  const half = FIRE_TRUCK.width / 2 + EV_SQUEEZE_M,
    preferred = evOffset(east, 0, FIRE_TRUCK);
  let checked = 0;
  for (let k = 0; k <= 2000; k++) {
    // (a car in the next lane over, or in this one, its left side anywhere from 4.6 m to 0.6 m left)
    const left = -4.6 + k * 0.002,
      right = left + 1.9 + (k % 7) * 0.013;
    const spans = [[left, right]];
    const lo = east.asphalt[0] - 1.6 + FIRE_TRUCK.width / 2 + 0.2,
      hi = 1.6 - FIRE_TRUCK.width / 2;
    const clear = (c) => spans.every(([a, b]) => c + half <= a + 1e-6 || c - half >= b - 1e-6);
    if (clear(preferred)) continue;
    const sides = [left - half, right + half].filter((c) => c >= lo - 1e-9 && c <= hi + 1e-9);
    if (!sides.length) continue;
    checked++;
    const best = sides.reduce((p, c) => (Math.abs(c - preferred) < Math.abs(p - preferred) ? c : p));
    const got = threadGap(east, 0, FIRE_TRUCK, preferred, spans);
    assert.ok(Number.isFinite(got) && Math.abs(got - best) <= 1e-6, `span ${k}: expected ${best}, got ${got}`);
  }
  assert.equal(checked > 500, true, `the sweep reaches the squeeze lines (${checked})`);
}

// A fire truck answering a call along the street, behind the car (going its way) or ahead of it (coming
// toward it). Driving up from 30 m off at 8 m/s, or standing where it stopped in s1-5: alongside the car
// with its rear 4.3 m ahead of the car's, 2.33 m left of the car's lane's centre, or in front of the car,
// nose to nose 4 m off.
function truckFor(relation, standing, world) {
  const behind = relation === "behind";
  const edge = behind ? east : west;
  const front = FIRE_TRUCK.length - FIRE_TRUCK.rearOverhang,
    egoFront = CAR.length - CAR.rearOverhang;
  // (rear axle along the street, x)
  const x = behind ? (standing ? 204.3 : 170) : standing ? 200 + egoFront + 4 + front : 240;
  const side = behind && standing ? -2.33 : evOffset(edge, 0, FIRE_TRUCK);
  const lane = behind ? -1.6 : 1.6,
    y = lane + (behind ? -side : side);
  const n = Object.assign(new Vehicle(x, y, behind ? 0 : Math.PI, standing ? 0 : 8, FIRE_TRUCK), {
    id: "fire_truck_1",
    kind: "fire_truck",
    siren: true,
    side,
    age: 0,
    relation,
    v0: 11.2,
    driver: { aMax: FIRE_TRUCK.maxAccel * 0.85, b: 3, s0: 3, T: 0.9, react: 0.3, lcRate: 0 },
    stopMem: new StopMemory(),
    frozen: 0,
    waiting: 0,
    blockedBy: null,
    blockedFor: 0,
  });
  n.path = new NpcPath(map, () => 0.5, { world });
  n.path.start(edge.id, 0, behind ? x : 400 - x);
  return n;
}

// The car standing in its lane, not pulled over, `dy` m left of its lane's centre and turned `dpsi`, a car
// parked on the far side across from it; the fire truck must get past it with its siren on, clear of both.
function meet(relation, standing, dy, dpsi) {
  const world = new World(map, { parked: 0, pedestrians: 0 });
  Object.assign(world.ego, { x: 200, y: -1.6 + dy, psi: dpsi, v: 0 });
  const parked = new Vehicle(203, 4.185, 0, 0);
  parked.id = "parked_far_side";
  world.parked.add(parked);
  const fleet = new NpcFleet(world, { count: 0, bikes: 0 });
  fleet.nextPull = fleet.nextPark = Infinity;
  const truck = truckFor(relation, standing, world);
  fleet.vehicles.push(truck);
  const ego = world.ego;
  let touched = false,
    passed = false;
  for (let k = 0; k < 25 * 60 && truck.siren && !passed; k++) {
    fleet.emergency.step(truck, 1 / 60, [ego, truck]);
    world.t += 1 / 60;
    touched ||= obbOverlap(truck.obb(), ego.obb(), 0) || obbOverlap(truck.obb(), parked.obb(), 0);
    // (its rear past the car's front, or, coming the other way, past the car's rear)
    const at = ego.toLocal(truck.x, truck.y).ahead;
    passed =
      relation === "behind"
        ? at - FIRE_TRUCK.rearOverhang > ego.spec.length - ego.spec.rearOverhang
        : at + FIRE_TRUCK.rearOverhang < -ego.spec.rearOverhang;
  }
  return { passed, siren: truck.siren, touched };
}

for (const relation of ["behind", "ahead"])
  for (const standing of [false, true]) {
    const stuck = [],
      touched = [];
    let runs = 0;
    // (driving up: the car anywhere across a 0.6 m band, square or turned; standing: in its lane's
    // centre to within 2 cm, finely, as the rounding is a matter of the last bit)
    const placements = [];
    if (standing) for (let i = 0; i <= 200; i++) placements.push([Math.round((i - 100) * 2) / 10000, 0]);
    else
      for (const dpsi of [0, -0.03, 0.02])
        for (let i = 0; i <= 30; i++) placements.push([Math.round((-0.3 + i * 0.02) * 1000) / 1000, dpsi]);
    for (const [dy, dpsi] of placements) {
      const r = meet(relation, standing, dy, dpsi);
      runs++;
      if (!r.passed || !r.siren) stuck.push(`${dy}/${dpsi}`);
      if (r.touched) touched.push(`${dy}/${dpsi}`);
    }
    const how = `${relation}, ${standing ? "standing" : "driving up"}`;
    assert.equal(touched.length, 0, `${how}: the truck never touches the car or the parked car (${touched})`);
    assert.equal(
      stuck.length,
      0,
      `${how}: the truck gets past the car with its siren on; stuck at ${stuck.length} of ${runs} (dy/dpsi ${stuck.slice(0, 8).join(", ")})`,
    );
    console.log(`✓ ${how}: the fire truck gets past a car not pulled over (${runs} placements)`);
  }
process.exit(0);
