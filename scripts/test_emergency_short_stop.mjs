// Pulling right before the car stops at a line, behind a queue or after clearing a junction.
import assert from "node:assert/strict";
import { kitsilano } from "./progress_helpers.mjs";
import { fixtureWorld } from "../static/tests/jev-fixtures.js";
import { routeFromLanes } from "../static/js/demo/routing.js";
import { Route } from "../static/js/map/route.js";
import { auditEmergency } from "../static/js/sim/emergency-audit.js";
import { NpcFleet } from "../static/js/sim/npc.js";
import { Vehicle } from "../static/js/sim/vehicle.js";
import { World } from "../static/js/sim/world.js";
import { drivePullOver } from "./emergency_fixtures.mjs";
import { buildSnapshot } from "../static/js/brain/sensors.js";
import { sampleCandidates } from "../static/js/brain/candidates.js";

function dispatch(world, kind, distance = 80) {
  const fleet = new NpcFleet(world, { count: 0, bikes: 0 });
  const ev = fleet.emergency.dispatch({ relation: "behind", kind, distance });
  assert.equal(ev?.kind, kind);
  return ev;
}

// Hold the siren and the obstacle still until the car finishes pulling over.
async function stopShort(world, obstacle) {
  const { touched } = await drivePullOver(world, 8, { obstacles: [obstacle], margin: 0.3 });
  assert.equal(touched, false, `${world.weather}: preserves clearance`);
  assert.ok(Math.abs(world.ego.v) < 0.05, `${world.weather}: stopped`);
  assert.ok(world.roadInfo().lateral >= 0.2, `${world.weather}: pulled right before stopping`);
}

const map = kitsilano();
{
  const world = new World(map, { parked: 0, pedestrians: 0, weather: "fog" });
  const lane = map.lane("e553", 0);
  world.route = new Route(routeFromLanes(map, [lane, map.lane("e350", 0)]), map);
  world.placeOnLane(lane, 77.4);
  world.ego.v = 0.964;
  dispatch(world, "fire_truck", 70);
  let snap = buildSnapshot(world);
  assert.equal(snap.emergency.steer_at_stop, true, "the signal leaves less than normal steering room");
  assert.equal(sampleCandidates(snap, world).find((c) => c.id === "pull_over").law.steerAtStop, true);
  world.placeOnLane(lane, 50);
  world.evYield = null;
  snap = buildSnapshot(world);
  assert.equal(snap.emergency.steer_at_stop, false, "an open approach keeps the ordinary pursuit distance");
}
for (const weather of ["dry", "fog", "rain", "snow"]) {
  const world = fixtureWorld({ weather }),
    front = world.ego.spec.length - world.ego.spec.rearOverhang;
  Object.assign(world.ego, { x: 100, v: 0.964 });
  const control = { type: "stop", id: "short", s_line: 100 + front + 2.89, all_way: false };
  Object.assign(world.map.edges.get("street"), { control, lane_width: 3.2 });
  // Rebuild the route's controls after adding the line.
  world.route = new Route({ id: "straight", polyline: world.route.pts, edges: world.route.edges }, world.map);
  const parked = new Vehicle(105, -4.5, 0, 0);
  world.parked.add(parked);
  const ev = dispatch(world, "ambulance");
  world.evYield = {
    id: ev.id,
    route: world.route,
    stop: control.s_line - 0.5,
    speed: world.ego.v,
    since: 0,
    tight: true,
    clearing: false,
    lead: false,
  };
  await stopShort(world, parked);
  assert.ok(world.ego.x + front < control.s_line, `${weather}: stays short of the line`);
  const [cx, cy] = world.ego.center;
  const cos = Math.cos(world.ego.psi),
    sin = Math.sin(world.ego.psi);
  const call = world.evCalls.get(ev.id);
  assert.ok(call?.ahead < 0, `${weather}: the ambulance approaches from behind`);
  for (const [t, ahead] of [
    [9.9, -0.1],
    [10, 0.1],
  ]) {
    ev.x = cx + ahead * cos - 3.2 * sin - (ev.spec.length / 2 - ev.spec.rearOverhang);
    ev.y = cy + ahead * sin + 3.2 * cos;
    ev.path.s = ev.x;
    world.t = t;
    auditEmergency(world, world.roadInfo());
    assert.ok(Math.abs(call.ahead - ahead) < 1e-6, `${weather}: audited centre offset at ${t} s`);
  }
  assert.equal(world.violations.failed_to_yield, 0, `${weather}: yields as the ambulance draws level`);
}
// A stop cut short by the queue ahead, not by a line: the plan leaves ordinary steering room, but the car
// stops behind the queue's last car, so it steers for that stop too. In Kitsilano city rain s1-12 a fire
// truck called while the car crept at 1.1 m/s behind a queue on Balsam Street, cars parked close beside
// it; pursuing the ordinary lookahead, it stopped 0.14 m right of its lane's centre, short of the 0.2 m
// the audit takes as pulled over (here, 0.17 m).
for (const weather of ["dry", "rain"]) {
  const world = fixtureWorld({ weather }),
    front = world.ego.spec.length - world.ego.spec.rearOverhang;
  Object.assign(world.ego, { x: 100, v: 1.1 });
  // (cars parked close beside the lane: it pulls over only as far as they leave room)
  for (let x = 92; x < 125; x += 6) world.parked.add(new Vehicle(x, -4, 0, 0));
  // (the queue's last car, standing 5.5 m ahead)
  const lead = new Vehicle(0, 0, 0, 0);
  lead.x = 100 + front + 5.5 + lead.spec.rearOverhang;
  lead.id = "car_queue";
  lead.kind = "car";
  dispatch(world, "fire_truck");
  world.npcs.push(lead);
  const snap = buildSnapshot(world);
  assert.equal(snap.emergency.steer_at_stop, false, `${weather}: the plan alone leaves ordinary steering room`);
  assert.equal(
    sampleCandidates(snap, world).find((c) => c.id === "pull_over").law.steerAtStop,
    true,
    `${weather}: the queue's stop is short`,
  );
  await stopShort(world, lead);
}

// The rounded turn in Kitsilano city snow s1-7 leaves the rear axle only about
// 1.7 m of straight road before stopping. Ordinary pursuit leaves it 0.14 m over.
// The angled car clears the 3 s candidate sweep, but the nose would enter its
// margin about 3.3 s into a tight turn. Check clearance all the way to rest.
for (const [parked, tight] of [
  [new Vehicle(-317.65, 173.05, -0.04, 0), true],
  [new Vehicle(-315.75, 173.18, 0.14, 0), false],
  [null, false], // With the parking lane free, ordinary pursuit already gets over.
]) {
  const world = new World(map, { parked: 0, pedestrians: 0, weather: "snow" });
  const lanes = ["e271", "e535", "e219"].map((id) => map.lane(id, 0));
  world.route = new Route(routeFromLanes(map, lanes), map);
  world.placeOnLane(lanes[0], 74);
  world.ego.v = 2.75;
  if (parked) world.parked.add(parked);
  const ev = dispatch(world, "ambulance", 60);
  const first = buildSnapshot(world).emergency;
  assert.equal(first.clearing, true);
  assert.equal(first.steer_at_stop, false, "the call leaves ample room before the turn");
  if (parked) assert.ok(Math.abs(first.offset_m - 0.3) < 1e-6, "both parked cars leave the same target");
  const { touched, autopilot } = await drivePullOver(world, 14, { obstacles: parked ? [parked] : [], margin: 0.3 });
  assert.equal(touched, false, "keeps the parked-car margin throughout the turn");
  assert.equal(world.evYield.stop, first.stop_s_route, "the car keeps its original stop");
  assert.equal(autopilot.executing.candidate.id, "pull_over");
  assert.equal(!!autopilot.executing.law.steerAtStop, tight, "finish tightly only when necessary and clear");
  assert.equal(world.ego.v, 0);
  if (tight || !parked) {
    const road = world.roadInfo();
    assert.equal(road.edge.id, "e219");
    assert.ok(road.lateral >= 0.2, "the rear axle reaches the side of the lane");
    assert.ok(Math.abs(road.heading_error) < 0.05, "stops square to the exit lane");
    // The ambulance has followed the car around the corner and needs it to drive on.
    const [x, y] = road.lane.pts[0];
    ev.path.start(road.edge.id, road.lane.idx, 0, []);
    Object.assign(ev, { x, y, psi: world.ego.psi, v: 0, blockedBy: [world.ego], blockedFor: 7 });
    auditEmergency(world, road);
    assert.equal(world.evCalls.get(ev.id)?.lead, true, "the pull-over qualifies for a drive-on instruction");
    assert.equal(world.violations.failed_to_yield, 0);
  }
}

{
  const world = fixtureWorld({ weather: "snow" });
  Object.assign(world.ego, { x: 100, v: 2.75 });
  world.map.edges.get("street").lane_width = 3.2;
  const parked = new Vehicle(112, -2.8, 0, 0);
  world.parked.add(parked);
  const ev = dispatch(world, "ambulance");
  world.evYield = {
    id: ev.id,
    route: world.route,
    stop: 114,
    speed: world.ego.v,
    since: 0,
    tight: false,
    clearing: true,
  };
  await stopShort(world, parked);
  assert.equal(world.evYield.tight, false, "clearing a junction on a straight keeps ordinary pursuit");
}
console.log("Emergency stops finish steering with full clearance before a line, in a queue and after a turn");
process.exit(0);
