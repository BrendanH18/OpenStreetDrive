// A stood-down ambulance can clear a car beside it before merging into ordinary traffic.
import assert from "node:assert/strict";
import { fixtureWorld } from "../static/tests/jev-fixtures.js";
import { NpcFleet, NpcPath } from "../static/js/sim/npc.js";
import { Vehicle, AMBULANCE } from "../static/js/sim/vehicle.js";
import { StopMemory } from "../static/js/sim/signals.js";
import { obbOverlap } from "../static/js/sim/collision.js";

function stoodDown(weather, id) {
  const world = fixtureWorld({ weather });
  world.followingDistance = true;
  Object.assign(world.ego, { x: 108, y: 0, psi: 0, v: 0 });
  const fleet = new NpcFleet(world, { count: 0, bikes: 0 });
  fleet.nextPull = fleet.nextPark = Infinity;
  const ambulance = Object.assign(new Vehicle(100, 2.4, 0, 0, AMBULANCE), {
    id,
    kind: "ambulance",
    siren: false,
    age: 30,
    v0: 8,
    driver: { aMax: 2, b: 3, s0: 3, T: 0.9, react: 0.3, lcRate: 0 },
    stopMem: new StopMemory(),
    frozen: 0,
    waiting: 0,
    path: new NpcPath(world.map, () => 0.5),
  });
  ambulance.path.start("street", 0, 100);
  fleet.vehicles.push(ambulance);
  return { world, fleet, ambulance };
}

function passAndRejoin({ world, fleet, ambulance }, seconds) {
  for (let k = 0; k < seconds * 60 && ambulance.x < 180; k++) {
    fleet.step(1 / 60);
    world.t += 1 / 60;
    assert.ok(!obbOverlap(ambulance.obb(), world.ego.obb(), 0.05), `${world.weather}: clears the stopped car`);
  }
  assert.ok(ambulance.x - ambulance.spec.rearOverhang > world.ego.front[0], `${world.weather}: passes the car`);
  assert.ok(Math.abs(ambulance.y) < 0.1, `${world.weather}: rejoins the ordinary lane`);
  assert.equal(ambulance.evRejoin, null);
}

for (const weather of ["dry", "rain", "snow"]) {
  const ctx = stoodDown(weather, "stood_down");
  ctx.ambulance.side = -2.4;
  passAndRejoin(ctx, 30);
}
{
  const ctx = stoodDown("dry", "blocked");
  const { world, fleet, ambulance } = ctx;
  const blocker = new Vehicle(116, 2.4, 0, 0);
  world.parked.add(blocker);
  for (let k = 0; k < 24 * 60; k++) {
    fleet.step(1 / 60);
    world.t += 1 / 60;
    assert.ok(ambulance.front[0] < blocker.x - blocker.spec.rearOverhang, "stays behind the blocker");
    for (const other of [world.ego, blocker]) assert.ok(!obbOverlap(ambulance.obb(), other.obb(), 0.05));
  }
  assert.ok(ambulance.v < 0.1, "an occupied passing line still requires a stop");
  const stoppedAt = ambulance.x;
  world.parked.remove(blocker);
  passAndRejoin(ctx, 25);
  assert.ok(ambulance.x > stoppedAt && ambulance.x > 150, "resumes when the passing line opens");
}
process.exit(0);
