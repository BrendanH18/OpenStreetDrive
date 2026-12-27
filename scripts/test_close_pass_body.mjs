// Kitsilano s1-7, West 8th Avenue. On an angle, measuring at the axle can miss a close pass at the
// corner of the car.
import assert, { near } from "./safe_assert.mjs";
import { throughWorld } from "./drive_setup.mjs";
import { Vehicle, BIKE, CAR } from "../static/js/sim/vehicle.js";
import { hooks } from "../static/js/sim/features/index.js";

const passingAudits = hooks("audit", "beforeReservedLane");

// A two-way street, one 3.5 m lane each way, 50 km/h (a metre's passing distance); the car's lane
// centre at y = 0 and a cyclist stopped in it, 2.6 m to the right of it.
function street() {
  const world = throughWorld(
    {
      y: 1.75,
      both: { lane_width: 3.5, lane_offsets: [1.75], asphalt: [-3.5, 3.5], parking: [0, 0], limit: 13.8 },
    },
    { passCyclists: true },
  );
  world.npcs.push(Object.assign(new Vehicle(0, -2.6, 0, 0, BIKE), { id: "bike_t", kind: "bike" }));
  return world;
}
// The car going by on a straight line at heading `-angle` (toward the cyclist's side), its rear axle `y0`
// from the lane's centre where it is level with the cyclist: the close passes counted.
function pass(angle, y0) {
  const world = street(),
    road = { limit: 13.8 };
  let minGap = Infinity;
  for (let d = -16; d <= 16; d += 0.1) {
    Object.assign(world.ego, { x: d * Math.cos(angle), y: y0 - d * Math.sin(angle), psi: -angle, v: 5 });
    for (const audit of passingAudits) audit(world, road);
    const record = world.bikePasses.get("bike_t");
    if (record) minGap = Math.min(minGap, record.min);
  }
  return {
    minGap,
    count: world.violations.close_passes || 0,
    clearance: world.events.find((e) => e.type === "close_pass")?.clearance_m ?? null,
  };
}

const parallel = pass(0, -0.5);
assert.equal(parallel.count, 1, "side by side and parallel, 0.83 m off: a close pass");
near(parallel.minGap, 0.825);
near(parallel.clearance, 0.83);
const wide = pass(0, -0.3);
near(wide.minGap, 1.025);
assert.equal(wide.count, 0);
// At 0.08 rad the old parallel estimate falls to 0.83 m on the safe pass. Measure the perpendicular
// distance from the cyclist's front left corner to the car's path, less the car's half-width.
const angle = 0.08;
for (const [y, count] of [
  [-0.2, 0],
  [-0.5, 1],
]) {
  const angled = pass(angle, y);
  const expected =
    (2.6 + y - BIKE.width / 2) * Math.cos(angle) - (BIKE.length - BIKE.rearOverhang) * Math.sin(angle) - CAR.width / 2;
  near(angled.minGap, expected);
  assert.equal(angled.count, count, `angled, ${expected.toFixed(2)} m off`);
  if (count) near(angled.clearance, 0.7);
}
process.exit(0);
