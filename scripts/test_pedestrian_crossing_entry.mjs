// A person waits at the curb for a car already occupying the crossing, so neither traps the other.
import assert from "./safe_assert.mjs";
import { crossingWalker, straightWorld } from "./drive_setup.mjs";
import { Crowd, Pedestrian } from "../static/js/sim/pedestrians.js";
import { stepWorld } from "../static/js/sim/step.js";
import { STREETCAR, Vehicle } from "../static/js/sim/vehicle.js";
import { obbOverlap } from "../static/js/sim/collision.js";
import { segmentHitsBox } from "../static/js/sim/crosswalk.js";

function crossing(x, v) {
  const world = straightWorld();
  Object.assign(world.ego, { x, y: 0, psi: 0, v });
  const cross = { node: null, from: [40, -6], to: [40, 6], jaywalk: true };
  const ped = crossingWalker(cross, { crossing: null });
  world.crowd.list.push(ped);
  return { world, crowd: world.crowd, car: world.ego, cross, ped };
}

function checkEntry(speed, walk = false) {
  const { car, crowd, cross, ped } = crossing(39, speed);
  if (walk) crowd.mayCross = () => true;
  assert.equal(crowd.occupiedCrossing(ped, cross), true, `${speed}: the car occupies the crossing`);
  for (let k = 0; k < 8 * 60; k++) {
    crowd.step(1 / 60);
    assert.equal(obbOverlap(ped.obb(), car.obb()), false, "never touches the blocking car");
    assert.equal(ped.crossing === null, true, `${speed}: waits before starting`);
    assert.equal(ped.x, cross.from[0]);
    assert.equal(ped.y, cross.from[1], "stays on the sidewalk, letting the car clear");
  }
  car.x = 90;
  assert.equal(crowd.occupiedCrossing(ped, cross), false, "the car cleared the crossing");
  for (let k = 0; k < 10 * 60; k++) {
    crowd.step(1 / 60);
    assert.equal(obbOverlap(ped.obb(), car.obb()), false);
  }
  assert.equal(ped.x, cross.to[0]);
  assert.equal(ped.y, cross.to[1], `${speed}: reaches the far curb after the car clears`);
  assert.equal(!!ped.gone, true, "leaves after reaching the far curb");
}

// Already on the crossing. Follow both actors until the walker reaches the far curb.
for (const [axle, v, input] of [
  [4, -2, { brake: true }],
  [-6.7, 2, { throttle: 0.1 }],
  [-6.7, 2, { hardBrake: true }],
]) {
  const { world, car, ped, cross } = crossing(40 + axle, v);
  Object.assign(ped, { crossing: cross, y: -2, v: ped.speed });
  world.resetContactHistory();
  const ctx = { world, fleet: { step() {} }, autopilot: { enabled: false }, input };
  let entered = false;
  for (let k = 0; k < 12 * 60 && !ped.gone; k++) {
    stepWorld(ctx, 1 / 60, world.t * 1000);
    const occupied = segmentHitsBox(cross.from, cross.to, car.obb());
    if (occupied) entered = true;
    if (!input.hardBrake && (!entered || occupied)) assert.equal(ped.y, -2, "wait for the rear bumper");
  }
  assert.equal(entered, !input.hardBrake);
  assert.equal(world.violations.collisions, 0);
  assert.equal(ped.gone, true, "resumes when clear");
}

// Exercise each streetcar exemption on its own, with another car between the door and the curb.
function checkRider(speed, boarding) {
  const tram = Object.assign(new Vehicle(0, 0, 0, speed, STREETCAR), { id: "tram" });
  const car = Object.assign(new Vehicle(0, -3), { id: "other" });
  const curb = [1, -6],
    door = [1, -STREETCAR.width / 2];
  const rider = new Pedestrian({ boarding, streetcar: tram.id });
  const cross = boarding ? { from: curb, to: door } : { from: door, to: curb, streetcar: tram.id };
  const crowd = Object.create(Crowd.prototype);
  crowd.world = { ego: car, npcs: [tram] };
  const action = boarding ? "boarding" : "alighting";
  assert.equal(crowd.occupiedCrossing(rider, cross), true, `the other car blocks ${action}`);
  car.x = 50;
  assert.equal(crowd.occupiedCrossing(rider, cross), false, `the rider's own tram allows ${action}`);
  if (boarding) {
    Object.assign(rider, { x: door[0], y: door[1] - 0.5, psi: Math.PI / 2, speed: 1.36 });
    assert.equal(crowd.threat(rider, 0, 1), null, "a boarding rider can walk up to the door");
  }
}

for (const speed of [0, 1.2]) {
  checkEntry(speed);
  checkRider(speed, true);
  checkRider(speed, false);
}
checkEntry(1.2, true); // Even with a walk signal, the moving car itself must block entry.

console.log("Pedestrians wait at the curb for occupied crossings and resume after they clear");
process.exit(0);
