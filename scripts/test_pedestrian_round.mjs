// Kitsilano rain s1-9 on West 5th Avenue. A bumper 0.26 m short of a child's route blocked the margin
// without blocking the route itself.
import assert from "node:assert/strict";
import { crossingWalker } from "./drive_setup.mjs";
import { Vehicle, CAR } from "../static/js/sim/vehicle.js";
import { Crowd } from "../static/js/sim/pedestrians.js";
import { obbOverlap } from "../static/js/sim/collision.js";

const FRONT = CAR.length - CAR.rearOverhang;
// The car faces east with its rear axle at the origin. The child walks north across its path.
function walk({ npc, x, seconds = 20, car = Object.assign(new Vehicle(0, 0, 0, 0), { id: "stopped" }) }) {
  const cross = { node: null, from: [x, -6], to: [x, 6], jaywalk: true };
  const ped = crossingWalker(cross, { id: "child", y: -1.6, speed: 1.5, child: true });
  const crowd = Object.create(Crowd.prototype);
  crowd.list = [ped];
  crowd.world = { t: 0, ego: npc ? new Vehicle(200, 200, 0, 0) : car, npcs: npc ? [car] : [] };
  let touched = false,
    at2 = null,
    crossingX = null,
    across = null;
  for (let k = 0; k < seconds * 60; k++) {
    crowd.step(1 / 60);
    crowd.world.t += 1 / 60;
    touched ||= obbOverlap(ped.obb(), car.obb());
    if (k === 2 * 60) at2 = ped.y;
    if (ped.y >= 0) crossingX ??= ped.x;
    if (across === null && (ped.gone || ped.y >= 5.9)) across = crowd.world.t;
  }
  return { touched, at2, crossingX, across, y: ped.y };
}

for (const npc of [false, true]) {
  const who = npc ? "traffic" : "the driven car";
  const r = walk({ npc, x: FRONT + 0.26 });
  assert.equal(r.touched, false, `${who}: never touches it`);
  assert.ok(r.crossingX > FRONT + 0.26, `${who}: detours past the front bumper`);
  assert.ok(r.at2 < -CAR.width / 2, `${who}: waits for it a while first (${r.at2.toFixed(2)})`);
  assert.ok(r.across !== null && r.across > 3, `${who}: goes round and across (${r.across?.toFixed(1)} s)`);
  // (with room to walk by, they never stop)
  const clear = walk({ npc, x: FRONT + 1.2, seconds: 12 });
  assert.equal(clear.touched, false);
  assert.ok(
    clear.across !== null && clear.across < 6,
    `${who}: walks straight by with room (${clear.across?.toFixed(1)} s)`,
  );
}
// A car still at the kerb waiting to pull out, its tail grazing their way (that s1-9 child's way home,
// round the stopped car, ran past the tail of one, which waited on others), is walked round like any car
// standing just short of their way, never through.
{
  const car = Object.assign(new Vehicle(0, 0, 0, 0), {
    id: "car_p1",
    pull: { lat: 2.5, t: 0, T: 3.5, wait: 1, moving: false },
  });
  const x = -CAR.rearOverhang - 0.2;
  const { touched, crossingX, y } = walk({ npc: true, car, x, seconds: 10 });
  assert.equal(touched, false, "never walks through a car waiting at the kerb");
  assert.ok(crossingX < x, "detours behind the rear bumper");
  assert.ok(y > CAR.width / 2, `walks round a car still waiting at the kerb (${y.toFixed(2)})`);
}
console.log("Pedestrians held up by a vehicle standing just short of their way walk round it");
process.exit(0);
