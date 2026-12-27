import assert, { assertFields } from "./safe_assert.mjs";
import { pathToFileURL } from "node:url";
import { fixtureMap } from "./drive_lab_maps.mjs";
const { busLaneActive, legalBusLane, auditBusLanes } = await import("../static/js/sim/bus-lanes.js");
const { CHALLENGES } = await import("../static/js/lab/challenges.js");
const { setupChallenge, evaluateChallenge } = await import("../static/js/lab/evaluation.js");
const { busTravelLane } = await import("../static/js/sim/bus.js");
const { NpcPath } = await import("../static/js/sim/npc.js");
const { toJevState, situationClauses } = await import("../static/js/brain/state.js");
const { buildSnapshot } = await import("../static/js/brain/sensors.js");
const { failures } = await import("../static/js/bench/metrics.js");
const map = fixtureMap("7165f1c807a8", { directory: pathToFileURL("data/maps/") }),
  c = CHALLENGES.find((c) => c.id === "bus-lanes");
assert.equal(map.buslanes.length > 0, true);
const timed = { hours: [{ days: [0, 1, 2, 3, 4], start: 420, end: 540 }], allowed: ["bus"] };
assert.equal(busLaneActive(timed, { hour: 8, weekday: 0 }), true);
assert.equal(busLaneActive(timed, { hour: 9, weekday: 0 }), false);
assert.equal(busLaneActive(timed, { hour: 8, weekday: 6 }), false);
assert.equal(busLaneActive(timed, null), false);
const e = map.edges.get(map.buslanes[0].edge),
  r = map.buslanes[0];
assert.equal(legalBusLane(map, e.id, r.lane, { hour: 8 }, "straight", 20), false);
assert.equal(legalBusLane(map, e.id, r.lane, { hour: 8 }, "right", 50), true);
assert.equal(legalBusLane(map, e.id, r.lane, { hour: 8 }, "right", 51), false);
assert.equal(legalBusLane(map, e.id, r.lane, { hour: 8 }, "straight", 100, false, "bus"), true);
assert.equal(legalBusLane(map, e.id, r.lane, { hour: 8 }, "straight", 100, true), true);
const ctx = setupChallenge(map, c);
assert.ok(ctx.scenario.route.turns.some((t) => t.dir === "right"));
const snap = buildSnapshot(ctx.world);
assert.equal(snap.bus_lane.in_effect, true);
assert.equal(toJevState(snap, [], {}).bus_lane.in_effect, true);
assert.equal(
  situationClauses(snap).some((t) => t.includes("final 50 m")),
  true,
);
const path = new NpcPath(map, () => 0.5);
const main = ctx.scenario.start.edge;
assert.equal(main, "e708");
assert.ok(map.successors("e706").includes(main));
assert.equal(map.classifyTurn(map.turnAngle("e706", main)), "straight");
assert.equal(map.lane("e706", 2).idx, 2);
assert.equal(path.laneInto("e706", 2, main), 2);
path.busLanePolicy = { clock: ctx.world.clock };
assert.equal(path.laneInto("e706", 2, main), 1);
path.busLanePolicy.bus = true;
assert.equal(path.laneInto("e706", 0, main), 2);
assert.equal(busTravelLane(map, map.edges.get(main), ctx.world.clock), 2);
const west8th = map.edges.get("e629");
assert.equal(busTravelLane(map, west8th, ctx.world.clock), 0);
assert.equal(busTravelLane(map, west8th, null), 1);
const buslane = map.lane(main, 2);
ctx.world.placeOnLane(buslane, 15);
ctx.world.ego.v = 5;
auditBusLanes(ctx.world, 1);
assert.equal(ctx.world.busLanesSeen, true);
assert.equal(ctx.world.violations.bus_lane_driving, 5);
ctx.world.placeOnLane(buslane, buslane.length - 30);
ctx.world.ego.v = 5;
auditBusLanes(ctx.world, 1);
assert.equal(ctx.world.violations.bus_lane_driving, 5);
// (driven by hand, with no route: the lane the car is in still counts, and there is no turn to excuse it)
const route = ctx.world.route;
ctx.world.route = null;
ctx.world.busLanesSeen = false;
auditBusLanes(ctx.world, 1);
assert.equal(ctx.world.busLanesSeen, true);
assert.equal(ctx.world.violations.bus_lane_driving, 10);
ctx.world.route = route;
ctx.world.busLanes = false;
delete ctx.world.route.busLanePolicy;
assert.equal("bus_lane" in buildSnapshot(ctx.world), false);
assert.equal(failures({ bus_lane_driving: 2 }).includes("drove in a reserved bus lane"), true);

for (const brain of ["rules", "cautious"]) {
  const result = await evaluateChallenge(map, c, { brain, limit: 120 });
  assertFields(result, { pass: true, bus_lane_driving: 0 });
  assert.equal(result.lane_changes > 0, true);
  console.log(
    brain,
    JSON.stringify({
      pass: result.pass,
      arrived: result.arrived,
      time: result.duration_s,
      bus: result.bus_lane_driving,
      failures: result.failures,
    }),
  );
}
process.exit(0);
