// A driver backing out of a nose-to-nose standoff must see the driven car behind it.
import assert from "./safe_assert.mjs";
import { signalPack } from "./junction_fixtures.mjs";
import { approachingCar } from "./junction_drives.mjs";
import { offstageFleet } from "./drive_setup.mjs";
import { MapData } from "../static/js/map/mapdata.js";
import { CAR, Vehicle } from "../static/js/sim/vehicle.js";
import { NpcFleet } from "../static/js/sim/npc.js";
import { obbOverlap } from "../static/js/sim/collision.js";
import { phaseOf } from "../static/js/sim/signals.js";
import { setWeather } from "../static/js/sim/weather.js";

// Two metres to a red light, with the opposing car another 20 m beyond it.
{
  const map = new MapData(signalPack(100, 92));
  const { world, fleet } = offstageFleet(map, 1);
  const signal = map.intersections.get("sig");
  world.t = signal.plan.B.start + 1;
  const front = CAR.length - CAR.rearOverhang;
  const n = approachingCar(world, "waiting", "w", 92 - 2 - front, { fleet });
  const start = n.x;
  const opposing = (id, gap) => Object.assign(new Vehicle(n.front[0] + gap + front, n.y, Math.PI), { id });
  const far = opposing("far", 22),
    a = opposing("a", 1.5),
    b = opposing("b", 1.5);
  // Four seconds each at a distance, with changing leaders, then with the same close leader.
  for (const [i, leader] of [far, far, a, b, a, a].entries()) {
    world.ego = leader;
    for (let k = 0; k < 2 * 60; k++) {
      fleet.step(1 / 60);
      world.t += 1 / 60;
      if (i < 5) assert.ok(!n.backoff && n.x === start, "only a sustained close standoff warrants reversing");
    }
    assert.equal(phaseOf(signal, world.t).A, "red");
    assert.equal(n.lead?.id, leader.id);
    if (leader === far) assert.ok(n.lead.gap > 20, "the red light is separate from the physical leader");
  }
  assert.ok(n.backoff && n.x < start && n.v < 0, "backs off for one continuously close opposing car");
}

for (const weather of ["dry", "rain", "snow"]) {
  setWeather(weather);
  for (const blocked of [true, false]) {
    const ego = new Vehicle(blocked ? -7.63 : -30, 0, 0, 0);
    const n = new Vehicle(0, 0, 0, 0);
    n.backoff = { left: 6, t: 0 };
    const fleet = { world: { ego, obstaclesNear: () => [n] } };
    let touched = false;
    for (let k = 0; k < 8 * 60 && n.backoff; k++) {
      NpcFleet.prototype.backOff.call(fleet, n, 1 / 60);
      touched ||= obbOverlap(n.obb(), ego.obb());
    }
    assert.equal(touched, false, `${weather}: reversed clear of the ego`);
    assert.equal(!!n.backoff, false, `${weather}: finished backing off`);
    assert.equal(n.v, 0, `${weather}: stopped`);
    assert.ok(
      blocked ? n.x > -3 : n.x < -6,
      `${weather}: ${blocked ? "kept room behind" : "reversed when clear"}, x=${n.x}`,
    );
  }
}
console.log("Traffic back-off sees the driven car and still reverses on a clear road");
process.exit(0);
