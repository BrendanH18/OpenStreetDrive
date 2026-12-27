// A car waiting for someone to park has no room to pull over. Include the last metre of creeping up to
// the queue (Kitsilano s1-7 at 06:30).
import assert from "node:assert/strict";
import { parkingStreet } from "../static/tests/straight-roads.js";
import { auditEmergency, heldInQueue } from "../static/js/sim/emergency-audit.js";
import { World } from "../static/js/sim/world.js";
import { Route } from "../static/js/map/route.js";
import { NpcFleet } from "../static/js/sim/npc.js";
import { Vehicle } from "../static/js/sim/vehicle.js";

const { MAP: map, LANE } = parkingStreet();
function pass({ parker, phase = "reverse", hold = 0.2, parkedAt = Infinity, creep = null }) {
  const world = new World(map, { parked: 0, pedestrians: 0, parkers: true });
  // (`creep`: at the call, the car is still `from` metres short of where it stops, at `v` m/s)
  Object.assign(world.ego, { x: 100 - (creep?.from ?? 0), y: -LANE, psi: 0, v: creep?.v ?? 0 });
  world.route = new Route({ id: "straight", polyline: map.lane("in", 0).pts, edges: ["in"] }, map);
  const fleet = new NpcFleet(world, { count: 0, bikes: 0 });
  const FRONT = world.ego.spec.length - world.ego.spec.rearOverhang;
  if (parker) {
    // its rear bumper 7 m ahead of the car's front, reversing in; the car at its hold line
    const P = new Vehicle(100 + FRONT + 7 + world.ego.spec.rearOverhang, -LANE, 0, -0.8);
    P.id = "car_p1";
    P.parker = { phase, plan: { h: 0 }, line: [100 + FRONT + hold, -LANE], hold: 7 };
    world.parkers.active.push(P);
    world.npcs.push(P);
  }
  const ev = fleet.emergency.dispatch({ relation: "behind", kind: "ambulance", distance: 60 });
  assert.equal(ev?.kind, "ambulance");
  ev.v = 12;
  // It comes up behind, then goes round through the other lane, never held up by the car.
  for (let k = 0; k <= 40; k++) {
    world.t = k * 0.25;
    if (creep && world.t >= creep.from / creep.v) Object.assign(world.ego, { x: 100, v: 0 });
    if (world.t === parkedAt) {
      world.parkers.active.length = 0;
      world.npcs = [ev];
    }
    ev.path.s = ev.x = 40 + ev.v * world.t;
    ev.y = k > 12 ? LANE : -LANE;
    auditEmergency(world, world.roadInfo());
    if (Number.isFinite(parkedAt)) {
      const rec = world.evCalls.get(ev.id);
      if (k === 0) assert.equal(rec?.stoppedInQueue?.id, "car_p1", "queued when the siren arrives");
      if (world.t === parkedAt) {
        assert.equal(rec?.released, parkedAt);
        assert.equal(!!rec.stoppedInQueue, false, "the parker has left the lane");
      }
      if (world.t === 4.75 || world.t === 5)
        assert.equal(Math.sign(rec?.ahead), world.t === 5 ? 1 : -1, "draws level at 5 s");
    }
  }
  assert.equal(world.evCalls.has(ev.id), false, "the call ends once the ambulance passes");
  return { failed: world.violations.failed_to_yield, queued: parker ? (heldInQueue(world, FRONT)?.id ?? null) : null };
}

const held = pass({ parker: true });
assert.equal(held.queued, "car_p1", "the car at the parker's hold line is queued behind it");
assert.equal(held.failed, 0, "holding the stop behind a reversing parker is yielding");
assert.equal(pass({ parker: true, phase: "stop" }).failed, 0, "and behind one stopped to start reversing");
// (not one still signalling on its way to the space: the car could still pull over short of it)
assert.equal(pass({ parker: true, phase: "approach" }).failed, 1, "a parker still approaching its space is no queue");
// (nor one whose hold line is well ahead: the car had room to pull over before it)
assert.equal(pass({ parker: true, hold: 6 }).failed, 1, "a hold line 6 m ahead leaves room to pull over");
// The parker gets into its space half a second before the vehicle draws level: released from the queue,
// the car has as long to pull over as it had from the call (Edmonton's city smoke s1-1).
assert.equal(pass({ parker: true, parkedAt: 4.5 }).failed, 0, "released just before the vehicle passes: no failure");
assert.equal(
  pass({ parker: true, parkedAt: 0.5 }).failed,
  1,
  "released long before it passes: staying in the lane fails",
);
assert.equal(
  pass({ parker: false }).failed,
  1,
  "with no parker ahead, staying in the lane as it passes is a failure to yield",
);
// The call comes as the car creeps the last 1.5 m up to the hold line at 1.8 m/s.
assert.equal(
  pass({ parker: true, creep: { from: 1.5, v: 1.8 } }).failed,
  0,
  "creeping up to the hold line at the call, then holding it: yielding",
);
assert.equal(
  pass({ parker: true, phase: "approach", creep: { from: 1.5, v: 1.8 } }).failed,
  1,
  "but not behind a parker still on its way to the space",
);
assert.equal(
  pass({ parker: true, creep: { from: 8, v: 2.5 } }).failed,
  1,
  "nor from 8 m back: it had room to pull over first",
);
console.log("A car held behind a reversing parker yields to an emergency vehicle going round");
process.exit(0);
