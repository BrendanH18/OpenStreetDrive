// Reservations made by the other free-drive features must be safe for traffic's parking planner.
// Run with Node 22: node --experimental-default-type=module scripts/test_parking_reservations.mjs
import assert, { near } from "./safe_assert.mjs";
import { fixtureMap, names } from "./drive_lab_maps.mjs";
import { parkingStreet } from "../static/tests/straight-roads.js";
import { pointAt, headingAt, projectPoint } from "../static/js/map/mapdata.js";
import { World } from "../static/js/sim/world.js";
import { NpcFleet, NpcPath } from "../static/js/sim/npc.js";
import { Vehicle, CAR } from "../static/js/sim/vehicle.js";
import { ParkedCars, reserveSlot } from "../static/js/sim/parking.js";
import { freeStretches } from "../static/js/sim/parallel-park.js";
import { parkerPlan } from "../static/js/sim/parkers.js";
import { cloneState } from "../static/js/lab/recorder.js";

function driver(fleet, lane, s) {
  const n = new Vehicle(...pointAt(lane.pts, lane.cum, s), headingAt(lane.pts, lane.cum, s), 5);
  n.path = new NpcPath(fleet.map, fleet.random);
  n.path.start(lane.edge, lane.idx, s);
  return n;
}

const map = fixtureMap(names.kitsilano);
const parked = new ParkedCars(map, { density: 0 });
const moved = new Vehicle(0, 0);
parked.add(moved);
moved.x += 100;
parked.add(moved);
assert.equal(parked.list.length, 1);
assert.equal(parked.added.length, 1);
assert.equal(parked.remove(moved), true);
parked.add(moved);
assert.equal(parked.near(moved.x, moved.y, 5).length, 1);

// Original failure: a driveway reserved a bay with "driveway", and taken() read its vehicle spec.
// This is the world combination used by free drives, not a hand-written reservation fixture.
const world = new World(map, { seed: 21, pedestrians: 0, parkers: true, driveways: true });
const fleet = new NpcFleet(world, { count: 0, bikes: 0, seed: 4 });
const reserved = world.parked.slots.filter((s) => s.reserved && s.curb === "right");
assert.equal(reserved.length > 0, true, "mapped driveways reserve parking bays");
let planned = 0;
for (const id of new Set(reserved.map((s) => s.edge))) {
  const edge = map.edges.get(id),
    lane = map.lane(id, edge.lanes - 1);
  const spaces = freeStretches(world, edge, CAR);
  const plan = parkerPlan(world, driver(fleet, lane, 2));
  if (plan) planned++;
  for (const slot of reserved.filter((s) => s.edge === id)) {
    const r = slot.reserved;
    assert.equal(typeof r, "object");
    assert.equal(
      !!r.owner && Number.isFinite(r.sFrom) && r.sFrom < r.sTo,
      true,
      "a reservation states its owner and kerb span",
    );
    assert.equal(
      spaces.every((s) => s.b <= r.sFrom || s.a >= r.sTo),
      true,
      "a traffic car leaves driveway reservations clear",
    );
    assert.equal(plan?.plan.slots.includes(slot) || false, false, "a traffic car never plans a reserved bay");
  }
}
assert.equal(planned > 0, true, "traffic can still find parking on blocks with driveways");
console.log(`✓ traffic parking plans around ${reserved.length} driveway reservations without throwing`);

const slot = world.parked.slots.find((s) => s.curb === "right" && !s.occupant && !s.reserved);
assert.equal(!!slot, true);
const edge = map.edges.get(slot.edge),
  owner = new Vehicle(slot.x, slot.y, slot.psi, 0);
const s = projectPoint(edge.pts, edge.cum, [slot.x, slot.y]).s;
reserveSlot(map, slot, owner);
assert.equal(slot.reserved.owner === owner, true);
assert.equal(slot.reserved.sFrom, s - owner.spec.rearOverhang - 0.5);
assert.equal(slot.reserved.sTo, s - owner.spec.rearOverhang + owner.spec.length + 0.5);

// Checkpoint cloning keeps owner and slot identity together, so release still finds the restored car.
const copy = cloneState({ slot, owner });
assert.equal(copy.slot.reserved.owner === copy.owner, true);
assert.equal(copy.owner === owner, false);
assert.deepEqual([copy.slot.reserved.sFrom, copy.slot.reserved.sTo], [slot.reserved.sFrom, slot.reserved.sTo]);

// On the open eastbound twin s is x. Measured along the closed lane it would be 220 - x.
const { MAP } = parkingStreet();
const street = new World(MAP, { pedestrians: 0, parked: 0 });
street.parked.spawn(21, 0);
const zone = street.workZones.place({ closed: "out", open: "in", a: 90 });
const bay = zone.bays.find((b) => b.edge === zone.open && b.x > 70 && b.x < 90);
assert.ok(bay?.reserved?.owner === zone.closure);
const rear = bay.x - zone.closure.spec.rearOverhang;
near(bay.reserved.sFrom, rear - 0.5);
near(bay.reserved.sTo, rear + zone.closure.spec.length + 0.5);
street.workZones.retire(zone);
assert.equal(bay.reserved, null);

// The owner need not be a vehicle. Only the owner can use the reserved kerb.
const open = MAP.edges.get(bay.edge);
const span = { sFrom: 0, sTo: open.length };
reserveSlot(MAP, bay, { id: "kerb-work" }, span);
assert.equal(freeStretches(street, open, CAR).length, 0);
reserveSlot(MAP, bay, street.ego, span);
assert.ok(freeStretches(street, open, CAR).length > 0, "the car ignores its own parking reservation");
street.park = { slots: [bay] };
street.resetContactHistory();
assert.equal(bay.reserved, null, "moving the car releases its own bays");

// The driver has only this bay 35 m ahead. A manually parked ego has no reservation.
street.parked.slots = [bay];
const traffic = new NpcFleet(street, { count: 0, bikes: 0 });
const car = driver(traffic, MAP.lane(bay.edge, 0), bay.x - 35);
traffic.vehicles.push(car);
Object.assign(street.ego, { y: bay.y, psi: bay.psi, v: 0 });
for (const gap of [0, 13]) {
  street.ego.x = bay.x + gap;
  assert.ok(traffic.maybePark() === null);
  assert.ok(!bay.reserved && !car.parking && !car.signal, `ego ${gap} m from the bay`);
}
street.ego.x = bay.x + 13.1;
assert.ok(traffic.maybePark() === car && bay.reserved?.owner === car && car.parking?.slot === bay);
assert.equal(car.signal, "right");
process.exit(0);
