// Mount Pleasant city covering row 7, seed 1, s1-1. A school bus coming south on Main Street (e707, e149)
// turns right into East 6th Avenue (e711), where the car stands at the stop sign on East 6th 17 m short of
// Main. The bus has the right of way, but its front corner swings over the car's lane there: it pulled
// in, stopped part way round with its nose across the car's way, and neither could move until the car's
// deadlock creep ran into it. Turning with the right of way, a school bus that would sweep over one
// standing off its way waits where a stop line on its approach would be, while it can still stop there
// comfortably, and turns once that one has gone. With nobody there it turns without stopping.
// node --experimental-default-type=module scripts/test_school_bus_turn_wait.mjs
import fs from "node:fs";
import assert from "./safe_assert.mjs";
globalThis.document = { querySelector: () => null };
const { MapData } = await import("../static/js/map/mapdata.js");
const { World } = await import("../static/js/sim/world.js");
const { NpcFleet } = await import("../static/js/sim/npc.js");
const { obbOverlap } = await import("../static/js/sim/collision.js");

const map = new MapData(
  JSON.parse(fs.readFileSync(new URL("../data/maps/7165f1c807a8.v6.pack.json", import.meta.url))),
);
// (where the car stood at the stop line, heading east)
const STOP = { x: 133.7, y: 332.1, psi: -0.03, v: 0 };

// `leaveAt`: when the car drives off (moved out of the way), or never; `standing`: whether it is there.
function drive({ standing = true, leaveAt = Infinity } = {}) {
  const world = new World(map, { seed: 1, parked: 0, pedestrians: 0 });
  Object.assign(world.ego, standing ? STOP : { x: 60, y: 250, psi: 0, v: 0 });
  const fleet = new NpcFleet(world, { count: 0, bikes: 0, seed: 3 });
  fleet.nextPull = fleet.nextPark = Infinity;
  const bus = fleet.schoolBuses.add(map.lane("e707", 2), 10, 10, [
    ["e149", 2],
    ["e711", 0],
    ["e30", 0],
  ]);
  bus.school.every = Infinity;
  let touched = false,
    waitedAt = null,
    stood = 0,
    round = false;
  for (let k = 0; k < 60 * 60; k++) {
    if (world.t >= leaveAt) Object.assign(world.ego, { x: 60, y: 250, psi: 0, v: 0 });
    fleet.step(1 / 60);
    world.t += 1 / 60;
    touched ||= obbOverlap(bus.obb(), world.ego.obb(), 0);
    if (Math.abs(bus.v) < 0.1) {
      stood += 1 / 60;
      waitedAt ??= { y: bus.y, t: world.t };
    }
    // (into East 6th, heading west, clear of Main; not some other way west, gone another way after
    // waiting for the car for good: scripts/test_corner_sweep.mjs)
    if (bus.x < 125 && bus.path.edges.some((e) => e.id === "e711")) {
      round = true;
      break;
    }
  }
  return { touched, waitedAt, stood, round, bus };
}

const blocked = drive();
assert.equal(blocked.touched, false, "the bus never touches the car standing at the stop line");
assert.ok(blocked.waitedAt !== null, "it waits for the car");
// (its rear axle north of where it begins to turn, short of East 6th's asphalt: it stood at y 336.5 in the soak)
assert.ok(blocked.waitedAt.y > 345, `it waits on Main short of the corner, at y ${blocked.waitedAt.y.toFixed(1)}`);
assert.equal(blocked.round, false, "and does not turn while the car is there");
console.log("✓ a school bus whose turn would sweep over the car at the stop line waits short of the corner");

const released = drive({ leaveAt: 20 });
assert.equal(released.touched, false, "the bus never touches the car");
assert.equal(released.round, true, "once the car has gone, it turns into East 6th");
console.log("✓ it turns once the car has gone");

const clear = drive({ standing: false });
assert.equal(clear.round, true, "with nobody there it turns into East 6th");
assert.ok(clear.stood < 0.5, `without stopping: it stood ${clear.stood.toFixed(1)} s`);
console.log("✓ with nobody in its sweep it turns without stopping");
process.exit(0);
