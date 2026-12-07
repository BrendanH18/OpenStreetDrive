// Mount Pleasant city seed 2, s2-2. East 11th Avenue (e71) bends left into Guelph Street (e194) at a node
// with no other way on, and a car stands in Guelph Street's parking lane just past the bend, on its
// outside. A school bus's front corner swings out over it there, so a bus that has turned into East 11th
// cannot get round and stands at the bend for good: the car, an ambulance and everything behind them
// stood too, and the drive timed out. A school bus checks the corners its next turn commits it to, on
// round every bend after it that leaves no other way, and goes another way while it still can; it is
// never placed where it is already committed to such a corner. With the bend clear it still drives it.
//
// Waiting there to turn left into East 11th, the car stood in its own lane on Prince Edward Street
// (e118) while an ambulance came down the middle of the road and passed it: the oncoming audit counted
// a failure to yield. Standing still with its whole front on its own side of the street it came in on,
// short of the turn, the car is in no oncoming vehicle's way; moving, or across the centreline, it
// still counts.
// node --experimental-default-type=module scripts/test_school_bus_bend.mjs
import fs from "node:fs";
import assert from "./safe_assert.mjs";
globalThis.document = { querySelector: () => null };
const { MapData } = await import("../static/js/map/mapdata.js");
const { World } = await import("../static/js/sim/world.js");
const { NpcFleet } = await import("../static/js/sim/npc.js");
const { Vehicle, CAR } = await import("../static/js/sim/vehicle.js");
const { obbOverlap } = await import("../static/js/sim/collision.js");

const key = "7165f1c807a8";
const map = new MapData(JSON.parse(fs.readFileSync(new URL(`../data/maps/${key}.v6.pack.json`, import.meta.url))));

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
  console.log("✓ a school bus is not placed where it is committed to a bend it cannot get round");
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
  console.log("✓ spawn() drops a bus it would place committed to a blocked bend");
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
    world.t += 1 / 60;
    if (parked) touched ||= obbOverlap(bus.obb(), parked.obb(), 0);
    if (bus.x > 510 && bus.y < -195) east = true;
    if (bus.y > -170 && bus.x > 580) round = true;
    if (Math.abs(bus.v) < 0.1) stood += 1 / 60;
    if (round || bus.y < -260) break;
  }
  return { touched, east, round, stood, way: bus.path.edges.map((e) => e.id).join(",") };
}

const blocked = drive(true);
assert.equal(blocked.touched, false, "the bus never touches the car parked past the bend");
assert.equal(blocked.east, false, `it does not turn into East 11th (${blocked.way})`);
assert.ok(blocked.stood < 10, `it does not stand for good: ${blocked.stood.toFixed(1)} s`);
console.log("✓ a school bus whose turn commits it to the blocked bend goes another way");
const open = drive(false);
assert.equal(open.east, true, `with the bend clear it turns into East 11th (${open.way})`);
assert.equal(open.round, true, "and gets round the bend into Guelph Street");
console.log("✓ with the bend clear it still drives it");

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
console.log("✓ a car standing on its own side short of its left turn is not failing to yield to oncoming traffic");
process.exit(0);
