// A pedestrian must wait for a stopped car's occupied body, and continue once it clears.
import assert from "./safe_assert.mjs";
import { crossingWalker } from "./drive_setup.mjs";
import { Vehicle } from "../static/js/sim/vehicle.js";
import { Crowd, Pedestrian } from "../static/js/sim/pedestrians.js";
import { obbOverlap } from "../static/js/sim/collision.js";

for (const npc of [false, true]) {
  const car = new Vehicle(0, 0, 0, 0),
    far = new Vehicle(100, 100, 0, 0);
  const cross = { node: null, from: [1, -6], to: [1, 6], jaywalk: true };
  const ped = crossingWalker(cross);
  const crowd = Object.create(Crowd.prototype);
  Object.assign(crowd, { list: [ped], world: { t: 0, ego: npc ? far : car, npcs: npc ? [car] : [] } });
  let touched = false;
  for (let k = 0; k < 8 * 60; k++) {
    crowd.step(1 / 60);
    touched ||= obbOverlap(ped.obb(), car.obb());
  }
  assert.equal(touched, false, `${npc ? "traffic" : "ego"}: no pedestrian collision`);
  assert.equal(ped.v, 0, "waits short of the occupied body");
  assert.ok(ped.y < -1, "has not crossed through the car");
  car.x = 20;
  for (let k = 0; k < 8 * 60; k++) crowd.step(1 / 60);
  assert.ok(ped.y >= 6, "continues across once the car clears");
}

function sidewalk(car, x, y, psi, to, npc = false) {
  const ped = new Pedestrian({ x, y, psi, speed: 1.4, v: 0, path: [{ p: to }], crossing: null, home: true });
  const crowd = Object.create(Crowd.prototype);
  const world = { t: 0, ego: npc ? new Vehicle(100, 100) : car, npcs: npc ? [car] : [] };
  Object.assign(crowd, { list: [ped], world });
  return { ped, crowd };
}

// At a tight corner the crossing itself is clear, but the sidewalk beyond it cuts diagonally
// through the front corner of a car waiting at the junction.
for (const npc of [false, true]) {
  const car = new Vehicle();
  const cross = { from: [2, 5], to: [2, 2.5] };
  const { ped, crowd } = sidewalk(car, ...cross.from, -Math.PI / 2, [5, -2.5], npc);
  ped.path.unshift({ p: cross.to, cross });
  ped.crossing = cross;
  for (let k = 0; k < 15 * 60; k++) {
    crowd.step(1 / 60);
    assert.equal(obbOverlap(ped.obb(), car.obb(), 0.3), false, "leaves room for the car to move off");
  }
  assert.equal(ped.crossing === null, true, "finished the crossing");
  assert.ok(ped.y < cross.to[1] && ped.v === 0, "waits on the next leg");
  assert.equal(ped.path.length, 1, "keeps the sidewalk destination without a crosswalk detour");
  car.v = 1;
  for (let k = 0; k < 10 * 60; k++) {
    car.x += car.v / 60;
    crowd.step(1 / 60);
    if (k < 60) assert.equal(ped.v, 0, "still waits while the moving car blocks the way");
    assert.equal(obbOverlap(ped.obb(), car.obb()), false, "never walks into the departing car");
  }
  assert.equal(ped.gone, true, "resumes after the tail clears");
}

{
  const car = Object.assign(new Vehicle(0, 0, 0, 0), { id: "tram" });
  const cross = { node: null, from: [1, -6], to: [1, 0], streetcar: car.id, boarding: true };
  const rider = crossingWalker(cross, { id: "rider", boarding: true, streetcar: car.id });
  const crowd = Object.create(Crowd.prototype);
  Object.assign(crowd, { list: [rider], world: { t: 0, ego: new Vehicle(100, 100, 0, 0), npcs: [car] } });
  for (let k = 0; k < 8 * 60; k++) crowd.step(1 / 60);
  assert.equal(!!rider.gone, true, "a rider can still board their own streetcar");
}
console.log("Pedestrians wait for stationary cars and resume after they clear");
process.exit(0);
