// An emergency vehicle squeezing past the driven car must not lose the line just clear of it to a
// rounding error and stand beside the car, or in front of it, until it stands down.
//
// Kitsilano city s1-5 (the 3 December model runs, ROADMAP 1.8, reported as a fire truck stopped nose to
// nose with the car): the tapes no longer replay past the re-route at about 50 s, so the drive
// was replayed with the tape's answers and Rules where they ran out. On Trafalgar Street the car stood in
// its lane, not pulled over, and a fire truck came up behind it. The only line clear of the car ran
// EV_SQUEEZE_M from its body: `threadGap`'s candidate `left - half`. Its check `c + half <= left` came out
// a hair over and rejected it, so the search picked a line beyond the cars parked on the far side, and
// steering toward it from alongside swung the truck's rear overhang into the car. It stopped beside the
// car, and with both standing still the rounding never changed: neither moved for 20 s, until the truck
// stood down. Coming toward the car the same loss would leave no line at all; that is checked below too.
// node --experimental-default-type=module scripts/test_emergency_nose_to_nose.mjs
import assert from "./safe_assert.mjs";
globalThis.document = { querySelector: () => null };
const { MapData } = await import("../static/js/map/mapdata.js");
const { World } = await import("../static/js/sim/world.js");
const { CAR, Vehicle, FIRE_TRUCK } = await import("../static/js/sim/vehicle.js");
const { NpcFleet, NpcPath } = await import("../static/js/sim/npc.js");
const { StopMemory } = await import("../static/js/sim/signals.js");
const { obbOverlap } = await import("../static/js/sim/collision.js");
const { EV_SQUEEZE_M, evOffset, threadGap } = await import("../static/js/sim/emergency.js");

// A two-way residential street as Kitsilano's: one 3.2 m lane each way, parking lanes on both sides.
const street = (id, from, to, pts) => ({
  id,
  from,
  to,
  pts,
  length: 400,
  lanes: 1,
  lane_width: 3.2,
  width: 6.4,
  lane_offsets: [1.6],
  asphalt: [-5.3, 5.3],
  parking: [2.1, 2.1],
  cls: "residential",
  limit: 8.3,
  oneway: false,
});
const east = street("east", "a", "b", [
  [0, 0],
  [400, 0],
]);
const west = street("west", "b", "a", [
  [400, 0],
  [0, 0],
]);
const map = new MapData({
  bbox: [0, 0, 1, 1],
  extent: [-20, -40, 420, 40],
  edges: [east, west],
  lanes: [
    {
      edge: "east",
      idx: 0,
      pts: [
        [0, -1.6],
        [400, -1.6],
      ],
    },
    {
      edge: "west",
      idx: 0,
      pts: [
        [400, 1.6],
        [0, 1.6],
      ],
    },
  ],
  nodes: [
    { id: "a", x: 0, y: 0 },
    { id: "b", x: 400, y: 0 },
  ],
  intersections: [],
  stops: [],
  buildings: [],
});

// The gap search itself: whenever a car's body blocks the middle of the road, the line just clear of it
// on either side is found, never lost to rounding.
{
  const half = FIRE_TRUCK.width / 2 + EV_SQUEEZE_M,
    preferred = evOffset(east, 0, FIRE_TRUCK);
  let lost = 0,
    checked = 0;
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
    if (got === null || Math.abs(got - best) > 1e-6) lost++;
  }
  assert.equal(checked > 500, true, `the sweep reaches the squeeze lines (${checked})`);
  assert.equal(lost, 0, `the line just clear of the car is found every time (lost ${lost} of ${checked})`);
}
console.log("✓ the gap search keeps the line just clear of a car beside the truck's way");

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
