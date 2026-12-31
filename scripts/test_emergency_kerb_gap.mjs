// Kitsilano city snow s1-7 on West 6th Avenue (issue #239). Rules passed over a clear pull-over for an
// ambulance for 1.3 s, because the parked cars it was to stop beside counted as a closing gap ahead, and
// then stopped 0.192 m over where 0.2 m is giving way (docs/validation/snow-yield-2026-12-30.md).
// node --experimental-default-type=module scripts/test_emergency_kerb_gap.mjs
import assert from "./safe_assert.mjs";
import { MapData } from "../static/js/map/mapdata.js";
import { Route } from "../static/js/map/route.js";
import { RulesBrain } from "../static/js/brain/rules.js";
import { auditEmergency } from "../static/js/sim/emergency-audit.js";
import { Vehicle } from "../static/js/sim/vehicle.js";
import { World } from "../static/js/sim/world.js";
import { decideWithDriver } from "./drive_checks.mjs";
import { ambulance, drivePullOver, lateralOf } from "./emergency_fixtures.mjs";
import { signalGrid } from "./junction_fixtures.mjs";

const ARM = 150,
  LINE = 135;

// The car at `v` m/s in its lane's centre, a stop sign `toLine` m ahead of its front, cars parked `gap` m from its
// right side (centre to centre 1.9 m more) at `places` m ahead of it, and an ambulance coming up behind.
function setup({ weather, places, gap = 0.66, v = 1.96, toLine = 70 }) {
  const grid = signalGrid(ARM, LINE);
  grid.intersections = [];
  for (const edge of grid.edges) {
    edge.cls = "residential";
    if (edge.control) Object.assign(edge.control, { type: "stop", id: `stop_${edge.from}` });
  }
  const map = new MapData(grid);
  const world = new World(map, { parked: 0, pedestrians: 0, weather });
  const { spec } = world.ego;
  const x = -ARM + LINE - toLine - (spec.length - spec.rearOverhang);
  Object.assign(world.ego, { x, y: -1.6, psi: 0, v });
  const polyline = [
    [-ARM, -1.6],
    [ARM, -1.6],
  ];
  world.route = new Route({ id: "east", polyline, edges: ["w_in", "e_out"], turns: [] }, map);
  const parked = places.map((ahead) => {
    const car = Object.assign(new Vehicle(x + ahead, -1.6 - 1.9 - gap, 0, 0), {
      id: `kerb_${ahead}`,
      edge: "w_in",
      curb: "right",
    });
    world.parked.add(car);
    return car;
  });
  return { world, ev: ambulance(world), parked };
}

// The eastbound ambulance passes the car's centre in the next two audit ticks. (Half a metre either side: the
// car stands at a slight angle, which moves where the ambulance in the next lane draws level)
function overtake({ world, ev }) {
  const { ego } = world,
    middle = ego.spec.length / 2 - ego.spec.rearOverhang;
  for (const ahead of [-0.5, 0.5]) {
    ev.x = ego.x + middle + ahead - (ev.spec.length / 2 - ev.spec.rearOverhang);
    ev.path.s = ev.x + 200;
    world.t += 0.1;
    auditEmergency(world, world.roadInfo());
  }
  return world.violations.failed_to_yield;
}

for (const weather of ["dry", "rain", "fog", "snow"])
  for (const next of [10, 10.5, 11.5]) {
    const why = `${weather}, the next parked car ${next} m ahead`;
    const street = { weather, places: [next - 6.2, next, next + 18.4] };
    const drive = setup(street);
    const { touched } = await drivePullOver(drive.world, 10, { obstacles: drive.parked });
    const over = lateralOf(drive.world).toFixed(3);
    assert.equal(touched, false, `${why}: clear of the parked cars`);
    assert.equal(drive.world.ego.v < 0.05, true, `${why}: stopped`);
    assert.equal(overtake(drive), 0, `${why}: gives way (${over} m over)`);

    const { eligible, choice } = decideWithDriver(setup(street).world);
    const pull = eligible.find((c) => c.id === "pull_over");
    // The nose swings across the parked car's flank in the prediction, clear of it.
    assert.equal(pull?.sim.min_gap_m < 3, true, `${why}: a clear pull-over with a car beside its nose`);
    assert.equal(choice.candidateId, "pull_over", `${why}: Rules pulls over at once`);
  }

{
  // A gap closing up still counts against every manoeuvre that stays in the lane.
  const { world } = setup({ weather: "dry", places: [3.8, 10, 28.4] });
  const { snap, eligible } = decideWithDriver(world);
  const near = eligible.map((c) => ({ ...c, sim: { ...c.sim, min_gap_m: 2 } }));
  const terms = new Map(new RulesBrain().explain(snap, near).scores.map((s) => [s.id, s.terms.close_gap]));
  assert.equal(terms.get("keep_lane_limit"), 3);
  assert.equal(terms.get("pull_over"), undefined);
}
process.exit(0);
