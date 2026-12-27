// Mount Pleasant s2-2, East 11th into Guelph (e71 to e194). The school bus swings over a parked car
// just beyond the bend. A moving vehicle or one over the centre line still counts as oncoming.
import { bareMap } from "./drive_lab_maps.mjs";
import assert from "./safe_assert.mjs";
import { World } from "../static/js/sim/world.js";
import { NpcFleet } from "../static/js/sim/npc.js";
import { Vehicle, CAR } from "../static/js/sim/vehicle.js";
import { obbOverlap } from "../static/js/sim/collision.js";

const map = bareMap("7165f1c807a8");

function setup(parkedAtBend) {
  const world = new World(map, { seed: 1, parked: 0, pedestrians: 0 });
  // (near enough that the fleet keeps the bus, off its way)
  Object.assign(world.ego, { x: 440, y: -260 });
  const fleet = new NpcFleet(world, { count: 0, bikes: 0, seed: 3 });
  fleet.nextPull = fleet.nextPark = Infinity;
  let parked = null;
  if (parkedAtBend) {
    // (where parked_902 stood: in Guelph Street's east parking lane, heading north, just past the bend)
    parked = Object.assign(new Vehicle(588.4, -185.8, 1.58, 0), { id: "parked_bend", edge: "e194", curb: "right" });
    world.parked.add(parked);
  }
  return { world, fleet, parked };
}

// Placed on East 11th where the soak's bus was, it is already committed to the bend.
{
  const { fleet } = setup(true);
  const bus = fleet.schoolBuses.add(map.lane("e71", 0), 61, 6);
  assert.equal(fleet.schoolBuses.cornerTrapped(bus), true, "a bus on East 11th is committed to the blocked bend");
  const clear = setup(false).fleet;
  const free = clear.schoolBuses.add(map.lane("e71", 0), 61, 6);
  assert.equal(clear.schoolBuses.cornerTrapped(free), false, "with the bend clear it is not");
}

// spawn() itself drops such a bus: offered only that spot on East 11th, it places none at the blocked
// bend and one with the bend clear.
{
  const offer = (parkedAtBend) => {
    const { fleet } = setup(parkedAtBend);
    const sb = fleet.schoolBuses,
      lane = map.lane("e71", 0);
    sb.lanes = [lane];
    // (the lane, then 61 m along it: the soak's spot)
    const draws = [0.5, (61 - 5) / (lane.length - 10)];
    let k = 0;
    sb.random = () => draws[k++ % 2];
    const before = sb.count;
    sb.spawn([0, 1e9]);
    const placed = fleet.vehicles.filter(
      (v) => v.kind === "school_bus" && Math.hypot(v.x - lane.pts[0][0], v.y - lane.pts[0][1]) < lane.length + 1,
    ).length;
    return { placed, counted: sb.count - before };
  };
  const trapped = offer(true),
    clear = offer(false);
  assert.equal(trapped.placed, 0, "spawn kept a bus committed to the blocked bend");
  assert.equal(trapped.counted, 0);
  assert.equal(clear.placed, 1, "spawn placed no bus with the bend clear");
}

// Coming down Prince Edward Street planning the left into East 11th.
function drive(parkedAtBend) {
  const { world, fleet, parked } = setup(parkedAtBend);
  const bus = fleet.schoolBuses.add(map.lane("e118", 0), 5, 6, [["e71", 0]]);
  bus.school.every = Infinity;
  let touched = false,
    east = false,
    round = false,
    stood = 0;
  for (let k = 0; k < 60 * 60; k++) {
    fleet.step(1 / 60);
    assert.ok(fleet.vehicles.includes(bus), "the bus stays in the fleet through the junction");
    world.t += 1 / 60;
    if (parked) touched ||= obbOverlap(bus.obb(), parked.obb(), 0);
    if (bus.x > 510 && bus.y < -195) east = true;
    if (bus.y > -170 && bus.x > 580) round = true;
    if (Math.abs(bus.v) < 0.1) stood += 1 / 60;
    if (round || bus.y < -260) break;
  }
  return { touched, east, round, stood, y: bus.y, way: bus.path.edges.map((e) => e.id).join(",") };
}

const blocked = drive(true);
assert.equal(blocked.touched, false, "the bus never touches the car parked past the bend");
assert.equal(blocked.east, false, `it does not turn into East 11th (${blocked.way})`);
assert.ok(blocked.y < -260, `it clears the junction southbound on Prince Edward Street: y=${blocked.y}`);
assert.ok(blocked.stood < 10, `it does not stand for good: ${blocked.stood.toFixed(1)} s`);
const open = drive(false);
assert.equal(open.east, true, `with the bend clear it turns into East 11th (${open.way})`);
assert.equal(open.round, true, "and gets round the bend into Guelph Street");

// The oncoming audit, the car standing on Prince Edward Street short of its left turn.
function audit({ v = 0, x = 493.75 } = {}) {
  const world = new World(map, { seed: 1, parked: 0, pedestrians: 0 });
  const psi = -1.647;
  Object.assign(world.ego, { x, y: -188.83, psi, v });
  const e = map.edges.get("e118"),
    approach = Math.atan2(e.pts[1][1] - e.pts[0][1], e.pts[1][0] - e.pts[0][0]);
  world.lastSignal = {
    centre: [494.91, -200.65],
    nodes: new Set([e.to]),
    approaches: new Set(map.inn.get(e.to) || []),
    edge: "e118",
    facing: approach + Math.PI,
    exit: -0.02,
    counted: false,
    manualStop: false,
  };
  // coming north at 8 m/s, 12 m short of the car's front, its line 1 m to the car's left of the front's middle
  const FRONT = CAR.length - CAR.rearOverhang,
    fx = x + Math.cos(psi) * FRONT,
    fy = -188.83 + Math.sin(psi) * FRONT,
    h = psi + Math.PI;
  const other = new Vehicle(fx - Math.cos(h) * 12 + Math.sin(h), fy - Math.sin(h) * 12 - Math.cos(h), h, 8);
  other.id = "down_the_middle";
  world.npcs = [other];
  world.auditOncoming();
  return world.violations.failed_to_yield;
}
assert.equal(audit(), 0, "standing in its own lane short of the turn, the car fails to yield to no one");
assert.equal(audit({ v: 2 }), 1, "moving there, it still counts");
assert.equal(audit({ x: 495.6 }), 1, "standing across the centreline, it still counts");
process.exit(0);
