// A blocked lateral-gap search must not turn off-path traffic into leaders.
import assert from "node:assert/strict";
import { parkingPack } from "./junction_fixtures.mjs";
import { kitsilano } from "./progress_helpers.mjs";
import { fixtureWorld } from "../static/tests/jev-fixtures.js";
import { MapData } from "../static/js/map/mapdata.js";
import { World } from "../static/js/sim/world.js";
import { NpcFleet, NpcPath } from "../static/js/sim/npc.js";
import { Vehicle, FIRE_TRUCK, BIKE } from "../static/js/sim/vehicle.js";
import { obbOverlap } from "../static/js/sim/collision.js";

const map = kitsilano(),
  world = new World(map, { parked: 0, pedestrians: 0, weather: "fog" });
const fleet = new NpcFleet(world, { count: 0, bikes: 0 });
Object.assign(world.ego, { x: 334.901, y: 254.698, psi: -0.04677, v: 0 });
// Fog s1-9, just after the fire truck stands down. Hold the surrounding queue still.
const poses = [
  { id: "bike_6", x: 354.74411, y: 258.34087, psi: 3.137793, kind: "bike" },
  { id: "reversing_1_away", x: 327.32281, y: 254.97828, psi: -0.024607 },
];
for (const p of poses) {
  const body = Object.assign(new Vehicle(p.x, p.y, p.psi, 0, p.kind === "bike" ? BIKE : undefined), { id: p.id });
  world.parked.add(body);
}
const truck = Object.assign(new Vehicle(348.360578, 256.803788, 3.12309351, 0, FIRE_TRUCK), {
  id: "fire_truck",
  kind: "fire_truck",
  side: -0.875906,
  siren: false,
  age: 70,
  v0: 11.2,
  blockedFor: 0,
  driver: { aMax: 1.5, b: 3, s0: 3, T: 0.9, react: 0.3, lcRate: 0 },
});
truck.path = new NpcPath(map, () => 0.5);
truck.path.start("e519", 0, 173.4, [["e517", 0]]);
fleet.vehicles.push(truck);
let hit = false;
for (let k = 0; k < 8 * 60; k++) {
  fleet.emergency.step(truck, 1 / 60, [world.ego, truck]);
  world.t += 1 / 60;
  hit ||= [world.ego, ...world.parked.list].some((o) => obbOverlap(truck.obb(), o.obb()));
}
assert.equal(hit, false, "the actual body still keeps clear of the queue and parked cars");
assert.ok(truck.x < 343, `the fire truck carries on past the false leader: x=${truck.x}`);
// Cars beside the tail can close the lateral gap search while the forward line
// is empty. Until there is a verified opening, approach only at squeeze speed.
for (const x of [90, 94]) {
  const world = fixtureWorld();
  world.ego.x = 180;
  const fleet = new NpcFleet(world, { count: 0, bikes: 0 });
  const ev = fleet.emergency.dispatch({ relation: "behind", kind: "fire_truck", distance: 80 });
  Object.assign(ev, { y: 2.35, side: -2.35, v: 6 });
  for (const y of [0, 4.6]) world.parked.add(new Vehicle(x, y, 0, 0));
  for (let k = 0; k < 150; k++) {
    ev.x = 100; // Keep the row beside the tail while speed and steering evolve.
    const before = ev.v;
    fleet.emergency.step(ev, 1 / 60, [world.ego, ev]);
    world.t += 1 / 60;
    if (x === 90) {
      assert.ok(ev.a > 0, "bodies wholly behind the tail do not close the opening ahead");
      break;
    }
    if (k === 0) assert.ok(ev.a < 0, "slow down with no lateral opening");
    assert.equal(ev.side, -2.35, "hold the current line while blocked");
    assert.ok(Math.abs(ev.y - 2.35) < 1e-6, "stay between the parked cars");
    if (before <= 4 || k >= 90) assert.ok(ev.v <= 4, `keep to squeeze speed after braking: ${ev.v}`);
  }
}

// Both directions share just 6.4 m of road. A school bus clearing the junction and an
// oncoming car cannot stop abreast and leave a lane for the ambulance. The street ends
// in a U-turn, so the ambulance must also keep its place when it crosses the centre line.
function passQueue(opposite) {
  const map = new MapData(parkingPack(150, { parking: 0 }));
  const world = new World(map, { parked: 0, pedestrians: 0 });
  Object.assign(world.ego, { x: opposite, y: 1.6, psi: Math.PI, v: 0 });
  const fleet = new NpcFleet(world, { count: 0, bikes: 0 });
  fleet.nextPull = fleet.nextPark = Infinity;
  const bus = fleet.schoolBuses.add(map.lane("w_in", 0), 150, 0.3, [["e_out", 0]]);
  bus.school.every = Infinity;
  bus.x = 6;
  const ev = fleet.emergency.dispatch({ relation: "ahead", kind: "ambulance", distance: 90 });
  assert.ok(!!ev);
  let rear = null;
  for (let k = 0; k < 30 * 60; k++) {
    fleet.step(1 / 60);
    world.t += 1 / 60;
    if (bus.yieldEv && bus.v < 0.1) rear ??= bus.x - bus.spec.rearOverhang;
    assert.equal(ev.siren, true, "the ambulance passes without standing down");
    assert.ok(ev.path.s >= 0 && ev.path.currentEdge().id !== "e_in", "stay on the outbound leg");
    assert.ok(
      ev.corners().every(([, y]) => Math.abs(y) <= 3.2),
      "the ambulance stays on the road",
    );
    for (const other of [bus, world.ego])
      assert.equal(obbOverlap(ev.obb(), other.obb(), 0.1), false, "the real body clears both vehicles");
    if (ev.x - ev.spec.rearOverhang > Math.max(bus.front[0], opposite + world.ego.spec.rearOverhang)) {
      assert.equal(typeof rear, "number", "the bus pulled up for the siren");
      return rear;
    }
  }
  assert.fail("the ambulance never passed the queue");
}
assert.ok(passQueue(18) > 18, "the whole bus clears the opposing car before stopping");
assert.ok(passQueue(45) < 10, "with room to pass, the bus stops just beyond the junction");
process.exit(0);
