// A contraflow rider turning across a car's way at a shallow angle (sim/contraflow.js riderConflict). On
// Mount Pleasant, East 10th Avenue (one-way west, a contraflow lane on the driver's left) meets
// Kingsway on the diagonal. A rider coming east along the contraflow lane turns left onto Kingsway; a car
// going west turns right onto it. The rider's turn crosses the car's curve at about 50 degrees and joins
// its lane. riderConflict took any part of the rider's way within 60 degrees of the car's as "going
// the same way" and skipped it, so only a sliver of the turn, narrower than its 1 m samples, counted
// as crossing: from one step to the next the car saw the rider, then not, braked, then sped up, and
// cut it off (the audit, World's frontOnPath, takes only 30 degrees as going the same way). Covering
// rows 2, 5, 7 and 9, seed 1, s1-2: failed to yield, and twice a collision and a stall. Checks:
// - wherever the rider's samples fall along its way, the car sees the same conflict;
// - a rider crossing a car's way at 45 degrees is crossing it, not going its way;
// - a rider riding along the car's way, or joining it at less than 30 degrees, is not a conflict.
// node --experimental-default-type=module scripts/test_contraflow_merge.mjs
import assert from "./safe_assert.mjs";
const { cumulative } = await import("../static/js/map/mapdata.js");
const { RiderPath, riderConflict } = await import("../static/js/sim/contraflow.js");
const { CAR } = await import("../static/js/sim/vehicle.js");

let checks = 0;
function test(name, fn) {
  fn();
  checks++;
  console.log(`✓ ${name}`);
}

const BIKE = {
  kind: "bike",
  wheelbase: 1.05,
  length: 1.8,
  width: 0.65,
  rearOverhang: 0.35,
};
// The car's route (arc length from 195.935) and the rider's way (from 99.656) round the junction of East
// 10th Avenue and Kingsway, as the drive had them at t = 41.6 s.
const ROUTE_FROM = 195.935;
const ROUTE = [
  [352.66, -53.81],
  [343.66, -53.72],
  [336.66, -53.84],
  [327.67, -54.13],
  [326.68, -54],
  [325.7, -53.8],
  [324.74, -53.52],
  [323.83, -53.12],
  [322.96, -52.62],
  [322.15, -52.03],
  [321.4, -51.38],
  [320.72, -50.65],
  [320.11, -49.86],
  [319.54, -49.04],
  [303.65, -24.78],
];
const RIDER_FROM = 99.656;
const RIDER = [
  [300, -58.1],
  [313.933, -57.369],
  [319.957, -57.05],
  [321.302, -56.885],
  [322.341, -56.55],
  [323.075, -56.043],
  [323.504, -55.366],
  [323.627, -54.518],
  [323.444, -53.5],
  [322.956, -52.31],
  [322.162, -50.95],
  [310, -32.4],
];

function lineOf(pts, from = 0) {
  const cum = cumulative(pts).map((c) => c + from);
  return { pts, cum };
}
function rider(pts, s, v = 6) {
  const path = new RiderPath();
  assert.equal(path.add("way", pts, true, null, null), true);
  path.s = s;
  return { path, spec: BIKE, v, stopS: null };
}
const approach = (front, v) => ({ front, spec: CAR, v, lat: 0, vMax: 8, clearance: 1 });

test("the car sees the rider turning across its way wherever the rider's samples fall", () => {
  const line = lineOf(ROUTE, ROUTE_FROM);
  // (the rider's start moved along so its way keeps the drive's arc lengths)
  const way = [...RIDER];
  const lead = Math.hypot(RIDER[1][0] - RIDER[0][0], RIDER[1][1] - RIDER[0][1]);
  const shift = RIDER_FROM - lead;
  let seen = 0,
    missed = 0,
    meets = 0;
  // the rider 15.7 to 13.7 m short of the crossing, a step of the car's 60 Hz clock at a time, the car
  // 10 m short of it at 5.3 m/s
  for (let k = 0; k <= 20; k++) {
    const s = 97.6 + k * 0.1 - shift;
    const c = riderConflict(rider(way, s), line, approach(214.5 + k * 0.09, 5.3));
    if (c && c.at !== null) {
      seen++;
      if (c.meet) meets++;
    } else missed++;
  }
  assert.equal(missed, 0, `missed the crossing at ${missed} of 21 rider positions`);
  assert.equal(seen, 21);
  assert.equal(meets, 0);
});

// (the car's way: east along y = 0, its arc length the x coordinate; the car's front 20 m short of x = 40)
const STRAIGHT = lineOf([
  [0, 0],
  [100, 0],
]);

test("a rider crossing a car's way at 45 degrees is crossing it", () => {
  // heading north-east, across the car's way at (40, 0), 45 degrees from the car's heading
  for (let k = 0; k < 10; k++) {
    const s = 8 + k * 0.1;
    const way = [
      [20, -20],
      [50, 10],
    ];
    const c = riderConflict(rider(way, s, 4), STRAIGHT, approach(20, 4));
    assert.equal(!!c && c.at !== null && !c.meet, true, `no crossing with the rider ${s} m along`);
  }
});

test("a rider riding along the car's way, or joining it at less than 30 degrees, is not a conflict", () => {
  // ahead of the car, going its way
  const ahead = [
    [25, 0.2],
    [70, 0.2],
  ];
  for (let k = 0; k < 10; k++) assert.equal(riderConflict(rider(ahead, k * 0.1, 5), STRAIGHT, approach(20, 5)), null);
  // joining its way from the right at 20 degrees, at (38.2, 0)
  const t = Math.tan((20 * Math.PI) / 180);
  const joining = [
    [30, -3],
    [30 + 3 / t, 0],
    [80, 0],
  ];
  for (let k = 0; k < 10; k++) {
    const c = riderConflict(rider(joining, k * 0.1, 5), STRAIGHT, approach(20, 5));
    assert.equal(c === null || c.at === null, true, `a conflict with the rider ${k * 0.1} m along`);
  }
});

console.log(`${checks} checks passed`);
