// Winnipeg s1-1. A detour on Disraeli Freeway reused the old route's lane chain, placing the car two
// lanes to the left and hiding a pothole at 58 km/h.
import assert, { assertFields, near } from "./safe_assert.mjs";
import fs from "node:fs";
const { MapData, pointAt, headingAt } = await import("../static/js/map/mapdata.js");
const { Route } = await import("../static/js/map/route.js");
const { World } = await import("../static/js/sim/world.js");
const { browserRoute } = await import("../static/js/demo/routing.js");
const { buildSnapshot } = await import("../static/js/brain/sensors.js");
const { Autopilot } = await import("../static/js/brain/brain.js");
const { setWeather } = await import("../static/js/sim/weather.js");

const key = "19bb885c9cae"; // Winnipeg
const map = new MapData(JSON.parse(fs.readFileSync(`data/maps/${key}.v7.pack.json`)));
setWeather("dry");
const pose = (lane, s) => {
  const p = pointAt(lane.pts, lane.cum, s);
  return { x: p[0], y: p[1], heading: headingAt(lane.pts, lane.cum, s) };
};
const at = (id, k, f) => {
  const l = map.lane(id, k);
  return pose(l, l.length * f);
};

function rig(kind = "lane") {
  const world = new World(map, { seed: 1, parked: 0, pedestrians: 0 });
  const curb = map.lane("e10", 2);
  world.placeOnLane(curb, 20);
  world.ego.v = 10;
  // the route the car was on: onto the freeway from a side street, and on along it in the curb lane
  const from = at("e437", 0, 0.3),
    goal = at("e407", 2, 0.7);
  world.route = new Route(browserRoute(map, from, goal), map, world.ego.spec);
  const destination = at("e411", 0, 0.5);
  world.destination = [destination.x, destination.y];
  const autopilot = new Autopilot(world, {});
  autopilot.setBrain("rules");
  autopilot.enabled = true;
  const old = world.route,
    p = old.project(world.ego.x, world.ego.y),
    lane = buildSnapshot(world).lane;
  assert.equal(lane.index, 2, "in the curb lane on the old route");
  // (the law the car was executing, as candidates name it: by the old route's chain)
  autopilot.executing = {
    candidate: { id: kind === "lane" ? "keep_lane_target" : "hard_brake" },
    law: {
      kind,
      offset: lane.center,
      center: lane.center,
      lane: lane.delta,
      laneIdx: lane.index,
      chain: lane.chain,
      vTarget: 10,
      s0: p.s,
    },
    s0: p.s,
  };
  autopilot.lastStart = world.t * 1000;
  // A closure the car has seen sends the re-plan round it: without a server, through the browser's router.
  const real = world.roadClosures;
  world.roadClosures = { known: new Set(["seen"]), avoid: () => ["e513"] };
  const replan = async () => {
    await autopilot.reroute();
    world.roadClosures = real;
    assert.ok(world.route !== old, "re-planned");
    assert.equal(world.route.edges.join(), "e10,e407,e411", "onto Main Street, left from the freeway");
  };
  return { world, autopilot, law: autopilot.executing.law, replan };
}

{
  const { world, autopilot, law, replan } = rig();
  assert.ok(law.chain > 0, "the old route's chain for the freeway is not its first");
  const pending = new AbortController();
  autopilot.inFlight = pending;
  let onAbort;
  pending.signal.addEventListener("abort", () => {
    onAbort = [autopilot.rerouting, autopilot.executing === null, autopilot.inFlight === null];
  });
  await replan();
  assert.deepEqual(onAbort, [false, true, true], "cancellation sees the completed reroute");
  assert.equal(
    world.route.laneAt(world.route.project(world.ego.x, world.ego.y, 0).s).idx,
    0,
    "whose lane, ahead of the left turn, is the leftmost",
  );
  assert.ok(autopilot.executing === null, "the old route's lane manoeuvre is dropped");
  assert.equal(autopilot.lastStart, -Infinity, "and the car decides again at once");
  const snap = buildSnapshot(world, autopilot.executing);
  assert.equal(snap.lane.index, 2, "sensing finds the car in the curb lane, where it is");
  assert.equal(snap.lane.delta, 2, "two lanes right of the route's lane");
  // (kept, the old law would have put the car in the route's lane, seven metres to its left)
  const misled = buildSnapshot(world, { candidate: { id: "keep_lane_target" }, law, s0: law.s0 });
  assert.equal(misled.lane.index, 0, "the old law names the wrong lane on the new route");
}
{
  const { autopilot, replan } = rig("hard_brake");
  await replan();
  assert.ok(autopilot.executing === null, "the brake also steered along the old route");
  assert.equal(autopilot.lastStart, -Infinity);
}
{
  // Parking carries on through the route change.
  const { autopilot, replan } = rig();
  const park = { kind: "park", id: "space", phase: "in" };
  autopilot.executing = { candidate: { id: "park" }, law: park, s0: 0 };
  await replan();
  assert.ok(autopilot.executing?.law === park);
}

// From William Avenue, detour either way on Isabel Street to the same destination.
const curb = map.lane("e481", 1);
const start = curb.length - 100;
const from = pose(curb, start);
const goal = at("e345", 1, 0.5);
const left = { ...browserRoute(map, from, goal, { avoid: ["e343", "e271"] }), id: "left" };
const right = { ...browserRoute(map, from, goal, { avoid: ["e343", "e483"] }), id: "right" };
assert.equal(left.edges.slice(0, 2).join(), "e481,e483");
assert.equal(right.edges.slice(0, 2).join(), "e481,e271");
for (const motion of ["drive", "stop"]) {
  const world = new World(map, { seed: 1, parked: 0, pedestrians: 0 });
  world.placeOnLane(curb, start);
  world.ego.v = 8;
  world.route = new Route(left, map);
  world.destination = [goal.x, goal.y];
  const autopilot = new Autopilot(world, {});
  autopilot.brains.custom = {
    decide: (_snap, _eligible, request) =>
      request.questions.route
        ? { motion, candidateId: "change_left_hold", routeId: "right" }
        : { motion: "drive", candidateId: "keep_lane_target" },
  };
  autopilot.setBrain("custom");
  autopilot.setEnabled(true);
  autopilot.pendingRoutes = [left, right];
  const snap = buildSnapshot(world);
  assert.equal(snap.nav.next_turn, "left");
  assertFields(snap.lane, { route_index: 0, delta: 1 });
  const reply = autopilot.fire(snap, 0, []);
  // The car travels four metres in the curb lane while the driver answers.
  world.t = 0.5;
  world.placeOnLane(curb, start + 4);
  world.ego.v = 8;
  await reply;
  assert.equal(world.route.id, "right");
  assert.ok(autopilot.snap.route === world.route);
  assert.equal(autopilot.snap.lane.route_index, 1);
  assert.equal(autopilot.lastStart, -Infinity);
  assert.ok(autopilot.pendingRoutes === null);
  if (motion === "drive") {
    assert.ok(autopilot.executing === null, "no tick may execute the left change on the right turn");
    autopilot.step(1 / 60, world.t * 1000);
    await autopilot.firing;
    assert.equal(autopilot.executing.candidate.id, "keep_lane_target");
  } else {
    assert.equal(autopilot.executing.candidate.id, "hard_brake", "the stop takes effect immediately");
  }
  const { law, s0 } = autopilot.executing;
  near(s0, 4);
  near(law.s0, 4);
  assertFields(law, { laneIdx: 1, lane: 0, offset: 0 });
}
console.log("Re-planning drops the old route's lane manoeuvre and finds the car in its own lane");
process.exit(0);
