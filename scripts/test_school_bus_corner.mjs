// Calgary s2-1, 11 Avenue SW e478 to 7 Street SW e546. A parked car blocks the bus's left turn, leaving
// e479 as the gentler alternative.
import assert from "node:assert/strict";
import { bareMap } from "./drive_lab_maps.mjs";
import { World } from "../static/js/sim/world.js";
import { NpcFleet } from "../static/js/sim/npc.js";
import { Vehicle, CAR } from "../static/js/sim/vehicle.js";
import { obbOverlap } from "../static/js/sim/collision.js";

const map = bareMap("a53c5bcf6438");
const lane = map.lane("e478", 0);

function setup(parkedAtCorner, parkedStraightOn) {
  const world = new World(map, { seed: 1, parked: 0, pedestrians: 0 });
  // (near enough that the fleet keeps the bus, off its way)
  Object.assign(world.ego, { x: -240, y: 420 });
  const fleet = new NpcFleet(world, { count: 0, bikes: 0, seed: 3 });
  fleet.nextPull = fleet.nextPark = Infinity;
  // (where parked_1922 stood: its body's centre, heading south in 7 Street's west parking lane)
  let parked = null;
  if (parkedAtCorner) {
    const psi = (-93.2 * Math.PI) / 180,
      back = CAR.length / 2 - CAR.rearOverhang;
    parked = Object.assign(new Vehicle(-286.03 - Math.cos(psi) * back, 354.48 - Math.sin(psi) * back, psi, 0), {
      id: "parked_corner",
      edge: "e546",
      curb: "right",
    });
    world.parked.add(parked);
  }
  // (and one standing in 11 Avenue's left lane just past the junction, so straight on is blocked too)
  let ahead = null;
  if (parkedStraightOn) {
    ahead = Object.assign(new Vehicle(-292, 364.7, Math.PI + 0.045, 0), {
      id: "parked_ahead",
      edge: "e479",
      curb: "left",
    });
    world.parked.add(ahead);
  }
  return { world, fleet, parked, ahead };
}

function drive(parkedAtCorner, parkedStraightOn = false) {
  const { world, fleet, parked, ahead } = setup(parkedAtCorner, parkedStraightOn);
  // in the left lane, planning the left turn, as the bus was once its lane change was done
  const bus = fleet.schoolBuses.add(lane, 120, 6, [["e546", 0]]);
  bus.school.every = Infinity;
  let touched = false,
    turned = false,
    gaveUp = false,
    right = false,
    stood = 0;
  for (let k = 0; k < 90 * 60; k++) {
    fleet.step(1 / 60);
    world.t += 1 / 60;
    if (parked) touched ||= obbOverlap(bus.obb(), parked.obb(), 0);
    if (ahead) touched ||= obbOverlap(bus.obb(), ahead.obb(), 0);
    right = bus.path.currentEdge().id === "e547" && bus.y > 390;
    if (bus.path.edges.some((e) => e.id === "e479")) gaveUp = true;
    if (bus.y < 330) turned = true;
    if (Math.abs(bus.x + 280) < 8 && Math.abs(bus.y - 364) < 8 && bus.v < 0.1) stood += 1 / 60;
    if (bus.x < -330 || turned || right) break;
  }
  return { touched, turned, gaveUp, right, stood, x: bus.x, way: bus.path.edges.map((e) => e.id).join(",") };
}

const blocked = drive(true);
assert.equal(blocked.touched, false, "the bus never touches the car parked by the corner");
assert.equal(blocked.turned, false, "it does not turn into 7 Street over the parked car");
assert.equal(blocked.gaveUp, true, "it goes straight on along 11 Avenue instead");
assert.ok(blocked.x < -330, `it carries on through the junction: x=${blocked.x.toFixed(1)}`);
assert.ok(blocked.stood < 30, `it does not stand in the junction: ${blocked.stood.toFixed(1)} s`);
const clear = drive(false);
assert.equal(clear.turned, true, "with nothing parked there it turns left into 7 Street");
assert.equal(clear.gaveUp, false);
// With straight on blocked as well, the replacement is checked too: it takes the next way it can make.
const both = drive(true, true);
assert.equal(both.touched, false, "the bus touches neither parked car");
assert.equal(both.right, true, `it goes right into e547 (${both.way})`);
assert.equal(both.way.includes("e479"), false, `it does not keep straight on over the car there (${both.way})`);

function trapped() {
  const { world, fleet } = setup(true, true);
  const right = Object.assign(new Vehicle(-279, 380, Math.PI / 2, 0), { id: "parked_right", edge: "e547" });
  world.parked.add(right);
  return { world, fleet, buses: fleet.schoolBuses, right };
}
{
  const { world, buses, right } = trapped();
  const bus = buses.add(lane, 120, 6, [["e546", 0]]);
  const state = () => [
    bus.path.edges.map((e) => e.id).join(","),
    bus.path.s,
    bus.path.random.getState(),
    bus.cornerChecked,
  ];
  const before = state();
  assert.ok(bus.path.currentEdge().sEnd - bus.path.s > 12);
  assert.equal(buses.cornerTrapped(bus), true);
  assert.equal(buses.avoidCorner(bus), false);
  assert.deepEqual(state(), before, "failed probes leave the route, cursor, RNG and checked turn unchanged");
  world.parked.remove(right);
  assert.equal(buses.avoidCorner(bus), true);
  assert.equal(bus.path.edges[1].id, "e547");
}
{
  const { world, fleet, buses, right } = trapped();
  buses.lanes = [lane];
  buses.random = () => (120 - 5) / (lane.length - 10);
  assert.equal(buses.spawn([0, 1e9]) === null, true, "no bus may spawn on the trapped approach");
  assert.deepEqual([fleet.vehicles.length, buses.list.length, buses.count], [0, 0, 0]);
  world.parked.remove(right);
  assert.ok(buses.spawn([0, 1e9]) != null, "the same spawn succeeds once a turn clears");
}
process.exit(0);
