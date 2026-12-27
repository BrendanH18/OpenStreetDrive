// Drive-on authorization belongs to the physical emergency-yield audit, not the stop plan.
import assert from "node:assert/strict";
import { MapData } from "../static/js/map/mapdata.js";
import { auditEmergency } from "../static/js/sim/emergency-audit.js";
import { World } from "../static/js/sim/world.js";
import { Route } from "../static/js/map/route.js";
import { NpcFleet } from "../static/js/sim/npc.js";
import { buildSnapshot } from "../static/js/brain/sensors.js";
import { sampleCandidates } from "../static/js/brain/candidates.js";
import { emergencyJunction } from "./junction_fixtures.mjs";

function setup(right, atLine = false, speed = 0) {
  const { pack, route } = emergencyJunction();
  const map = new MapData(pack);
  const world = new World(map, { parked: 0, pedestrians: 0, weather: "snow" });
  Object.assign(world.ego, { x: 100, y: -right, v: speed });
  if (atLine) {
    const front = world.ego.spec.length - world.ego.spec.rearOverhang;
    world.map.edges.get("street").control = { type: "stop", id: "line", s_line: 100 + front + 0.368, all_way: false };
  }
  world.route = new Route(route, world.map);
  const fleet = new NpcFleet(world, { count: 0, bikes: 0 });
  const ev = fleet.emergency.dispatch({ relation: "behind", kind: "fire_truck", distance: 60 });
  assert.equal(ev?.kind, "fire_truck");
  ev.psi = world.ego.psi;
  ev.blockedBy = [world.ego];
  ev.blockedFor = 4;
  auditEmergency(world, world.roadInfo());
  return { world, ev };
}
{
  // With room to pull over, the request alone must not release the stop.
  const { world, ev } = setup(0.0134);
  const snap = buildSnapshot(world);
  assert.equal(world.evCalls.get(ev.id)?.lead === true, false, "the physical audit has not authorized driving on");
  assert.equal(snap.emergency?.lead, false, "sensing cannot release the stop before that authorization");
  assert.equal(
    sampleCandidates(snap, world).some((c) => c.id === "pull_over"),
    true,
    "keep the pull-over available",
  );
  assert.equal(
    sampleCandidates(snap, world).every((c) => c.law.kind !== "lane" || c.law.vTarget <= snap.emergency.max_speed_mps),
    true,
    "every lane candidate retains the siren response ceiling",
  );
  world.t = 10;
  world.ego.v = 3.1;
  auditEmergency(world, world.roadInfo());
  assert.equal(world.violations.failed_to_yield, 1, "driving on without pulling over still fails the late-yield audit");
}
{
  const { world, ev } = setup(0.3);
  assert.equal(world.evCalls.get(ev.id)?.lead, true);
  assert.equal(buildSnapshot(world).emergency?.lead, true, "a qualified drive-on instruction reaches sensing");
  // The instruction survives moving away from the curb and changing heading through a turn,
  // after the truck's original request has ended.
  world.t = 10;
  Object.assign(world.ego, { x: 105, y: 0, psi: -Math.PI / 2, v: 4 });
  ev.blockedBy = null;
  ev.blockedFor = 0;
  auditEmergency(world, world.roadInfo());
  assert.equal(
    buildSnapshot(world).emergency?.lead,
    true,
    "turning cannot create a second opinion about an authorized lead",
  );
  assert.equal(world.violations.failed_to_yield, 0);
  // A stop plan is disposable. Replacing it must not lose the physical authorization.
  world.evYield = null;
  assert.equal(buildSnapshot(world).emergency?.lead, true, "rebuilding the stop plan reads the same authorization");
}
{
  // Snow city s1-4: an already constrained line stop cannot steer farther right.
  const { world, ev } = setup(0.0134, true);
  assert.equal(!!world.evCalls.get(ev.id)?.stoppedAtLine, true, "the call captured the physical constraint");
  assert.equal(world.evCalls.get(ev.id)?.lead, true, "the same valid stop may accept the truck's drive-on instruction");
  assert.equal(buildSnapshot(world).emergency?.lead, true);
  // Moving through the right turn ends the line constraint, but not the instruction.
  world.t = 10;
  Object.assign(world.ego, { x: 118, y: 0, psi: -Math.PI / 2, v: 4 });
  ev.blockedBy = null;
  ev.blockedFor = 0;
  auditEmergency(world, world.roadInfo());
  assert.equal(world.evJunction, "b", "the moving front has entered the junction with the siren now to its right");
  assert.equal(!!world.evCalls.get(ev.id)?.stoppedAtLine, false);
  assert.equal(buildSnapshot(world).emergency?.lead, true);
  assert.equal(
    world.violations.failed_to_yield,
    0,
    "an authorized turn is neither a late yield nor a new crossing call",
  );
}
{
  const { world, ev } = setup(0.0134, true, 8);
  world.t = 4;
  world.ego.v = 0;
  auditEmergency(world, world.roadInfo());
  assert.equal(
    !!world.evCalls.get(ev.id)?.stoppedAtLine,
    false,
    "a late stop cannot manufacture the captured constraint",
  );
  assert.equal(buildSnapshot(world).emergency?.lead, false);
  world.t = 8;
  world.ego.v = 4;
  auditEmergency(world, world.roadInfo());
  assert.equal(world.violations.failed_to_yield, 1, "the shared state preserves penalties for a missed pull-over");
}
{
  const { world, ev } = setup(0.0134);
  world.evCalls.clear();
  Object.assign(world.ego, { x: 108, psi: -Math.PI / 2, v: 2 });
  ev.blockedBy = null;
  ev.blockedFor = 0;
  auditEmergency(world, world.roadInfo());
  world.t = 4;
  world.ego.x = 118;
  auditEmergency(world, world.roadInfo());
  assert.equal(world.evJunction, "b");
  assert.equal(
    world.violations.failed_to_yield,
    1,
    "entering for a crossing siren without drive-on authorization still fails",
  );
}
console.log("Emergency sensing and auditing share qualified drive-on authorization");
process.exit(0);
