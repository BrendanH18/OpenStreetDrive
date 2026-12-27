// West 8th Avenue has a stop sign 48 m before Arbutus. A detour can start between the sign and the
// junction.
import assert from "node:assert/strict";
import { resample, stopPack } from "./junction_fixtures.mjs";
import { approachingCar } from "./junction_drives.mjs";
const { MapData, joinLanes } = await import("../static/js/map/mapdata.js");
const { Route } = await import("../static/js/map/route.js");
const { World } = await import("../static/js/sim/world.js");
const { CAR } = await import("../static/js/sim/vehicle.js");
const { setWeather } = await import("../static/js/sim/weather.js");
const { buildSnapshot } = await import("../static/js/brain/sensors.js");
const { sampleCandidates, simulateAll } = await import("../static/js/brain/candidates.js");
const { RulesBrain } = await import("../static/js/brain/rules.js");

// Two-way residential streets crossing at the origin, one 3.2 m lane each way. West Street's arms
// (w, e) have stop signs `before` metres short of the centre; North Street (n, s) has none. The car
// comes from the west (travel +x, its lane at y = -1.6) and goes straight on.
const ARM = 150,
  HALF = 1.6;
function junction(before) {
  return new MapData(stopPack(ARM, ARM - before, { stops: ["w", "e"] }));
}
// straight on from the west arm, from `start` metres along it
function straight(map, start = 0) {
  const pts = resample(joinLanes(map.lane("w_in", 0).pts, map.lane("e_out", 0).pts)).filter(([x]) => x >= -ARM + start);
  return { id: "straight", polyline: pts, edges: ["w_in", "e_out"], turns: [], start_s: start, goal_s: 120 };
}
const FRONT = CAR.length - CAR.rearOverhang;

const FAR = junction(50),
  NEAR = junction(8);
{
  // the junction beyond a sign that stands well short of it
  const past = FAR.junctionPastStop("w_in");
  assert.deepEqual(
    [past?.type, past?.rule, past?.junction],
    ["uncontrolled", "minor", "c"],
    "a sign 50 m short: the junction is still given way at",
  );
  assert.ok(past.s_line > ARM - 10, `at the junction (${past.s_line.toFixed(1)} m along the 150 m street)`);
  assert.equal(NEAR.junctionPastStop("w_in"), null, "a sign at the junction is the junction's control");
  assert.equal(FAR.junctionPastStop("n_in"), null, "nor is there one on a street without a sign");
  assert.equal(FAR.priorityOf("w_in"), null, "the street's own control is still its stop sign");
  // a route through it stops at the sign, then gives way at the junction
  const data = straight(FAR);
  assert.equal(data.polyline.length, 2 * ARM + 1, "one point per metre, including both ends");
  assert.equal(data.polyline.at(-1)[0], ARM, "the sampled route reaches the end of the east arm");
  const route = new Route(data, FAR);
  assert.deepEqual(
    route.controls.map((c) => c.control.type),
    ["stop", "uncontrolled"],
  );
  assert.ok(route.controls[1].sRoute - route.controls[0].sRoute > 35);
  assert.deepEqual(
    new Route(straight(NEAR), NEAR).controls.map((c) => c.control.type),
    ["stop"],
    "a sign at the junction: only the stop",
  );
  // (a route planned from past the sign still has the junction: a detour, say)
  assert.deepEqual(
    new Route(straight(FAR, ARM - 30), FAR).controls.map((c) => c.control.type),
    ["uncontrolled"],
  );
}

{
  // Past the sign, having stopped there, with a car coming down North Street from the car's left due
  // at the junction in 3 s: the car gives way to it at the junction.
  setWeather("dry");
  const world = new World(FAR, { parked: 0, pedestrians: 0 });
  Object.assign(world.ego, { x: -50 - FRONT, y: -HALF, psi: 0, v: 0 });
  world.resetContactHistory();
  world.route = new Route(straight(FAR), FAR);
  world.destination = world.route.endPoint();
  world.npcs = [];
  for (let i = 0; i < 30; i++) {
    world.tick++;
    world.t += 1 / 30;
    world.audit(1 / 30, world.roadInfo());
  }
  assert.ok(world.egoStop.completed, "the stop is made at the sign");
  // 20 m on, front 30 m short of the centre, at 6 m/s
  Object.assign(world.ego, { x: -30 - FRONT, v: 6 });
  world.resetContactHistory();
  const crossing = approachingCar(world, "crossing", "n", ARM - 33 - FRONT, { v: 11 });
  assert.ok(Math.abs(crossing.y - FRONT - 33) < 1e-9, "the crossing car's bumper is 33 m north of the centre");
  assert.equal(crossing.path.edges[1].id, "s_out", "it continues straight through");
  world._road = world.roadInfo();
  const snap = buildSnapshot(world);
  const i = snap.intersection;
  assert.equal(i?.control, "uncontrolled", "the junction is ahead (before: no control at all)");
  assert.equal(i.give_way?.rule, "minor");
  assert.equal(i.give_way.wait_for?.id, "crossing", "the car crossing from the left is waited for");
  assert.equal(i.give_way.go, false);
  const candidates = sampleCandidates(snap, world),
    { eligible } = simulateAll(candidates, snap, world);
  const choice = new RulesBrain().decideSync(snap, eligible);
  const law = candidates.find((c) => c.id === choice.candidateId)?.law;
  assert.ok(
    choice.motion === "stop" ||
      (choice.motion === "drive" &&
        Number.isFinite(law?.stopAtRoute) &&
        law.stopAtRoute + FRONT <= i.give_way.hold_s_route + 0.2),
    `Rules stops short of the junction (${choice.candidateId})`,
  );
}
process.exit(0);
