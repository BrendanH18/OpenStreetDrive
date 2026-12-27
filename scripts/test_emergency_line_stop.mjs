// A car on its control line may still be outside the junction
// (docs/validation/merged-emergency-2026-11-12.md).
import assert from "node:assert/strict";
import { MapData, cumulative } from "../static/js/map/mapdata.js";
import { auditEmergency } from "../static/js/sim/emergency-audit.js";
import { Route } from "../static/js/map/route.js";
import { World } from "../static/js/sim/world.js";
import { Vehicle, CAR, AMBULANCE } from "../static/js/sim/vehicle.js";
import { EV_BOX_M, EV_SQUEEZE_M } from "../static/js/sim/emergency.js";
import { buildSnapshot } from "../static/js/brain/sensors.js";
import { sampleCandidates, simulateAll } from "../static/js/brain/candidates.js";
import { buildQuestions } from "../static/js/brain/state.js";
import { drivePullOver, pass } from "./emergency_fixtures.mjs";
import { signalGrid } from "./junction_fixtures.mjs";

const ARM = 150,
  LINE = 135,
  FRONT = CAR.length - CAR.rearOverhang;
// A four-way junction at the origin; the car comes in from the west along `w_in` (`control` on it, or none).
// `drift` makes the summed edge length of `w_in` run past its polyline, as rounded corners do along a route.
function setup({
  control = "signal",
  drift = 0,
  front = LINE - 0.5,
  v = 0,
  lateral = 0,
  line = LINE,
  crossHalf = 3.2,
} = {}) {
  const grid = signalGrid(ARM, line);
  if (control !== "signal") grid.intersections = [];
  for (const edge of grid.edges) {
    edge.cls = "residential";
    if (edge.id === "w_in") edge.length += drift;
    if (edge.id[0] === "n" || edge.id[0] === "s") edge.asphalt = [-crossHalf, crossHalf];
    if (!edge.control || control === "signal") continue;
    if (control) Object.assign(edge.control, { type: control, id: `stop_${edge.from}` });
    else delete edge.control;
  }
  const map = new MapData(grid);
  const world = new World(map, { parked: 0, pedestrians: 0 });
  Object.assign(world.ego, { x: -ARM + front - FRONT, y: -1.6 - lateral, psi: 0, v });
  world.route = new Route(
    {
      id: "east",
      polyline: [
        [-ARM, -1.6],
        [ARM, -1.6],
      ],
      edges: ["w_in", "e_out"],
      turns: [],
    },
    map,
  );
  return { world, map };
}
// An ambulance with its siren on along a lane polyline `pts` (sim/emergency.js), at (x, y) heading `psi`.
function ambulance(world, x, y, psi, v, pts) {
  const path = { pts, cum: cumulative(pts) };
  path.length = path.cum.at(-1);
  path.s = Math.hypot(x - pts[0][0], y - pts[0][1]);
  const ev = Object.assign(new Vehicle(x, y, psi, v, AMBULANCE), {
    id: "ambulance",
    kind: "ambulance",
    siren: true,
    path,
  });
  world.npcs.push(ev);
  return ev;
}
// one coming the other way down the street, 60 m ahead
const oncoming = (world) =>
  ambulance(world, world.ego.x + 60, 1.6, Math.PI, 8, [
    [ARM, 1.6],
    [-ARM, 1.6],
  ]);
const nodeAt = 0;
const plan = (world) => buildSnapshot(world).emergency;

// A siren catches a car at a red light. Starting a short pull-over on green would swing
// the car's tail into the ambulance that has already drawn alongside (city fog s1-5).
{
  const { world } = setup({ front: LINE - 1.4 });
  const { ego } = world;
  const y = ego.y + (CAR.width + AMBULANCE.width) / 2 + EV_SQUEEZE_M;
  const ev = ambulance(world, ego.x - 10, y, 0, 0, [
    [-ARM, y],
    [ARM, y],
  ]);
  while (world.t < 200 && buildSnapshot(world).intersection?.signal !== "red") world.t++;
  assert.equal(buildSnapshot(world).intersection?.signal, "red");
  auditEmergency(world, world.roadInfo());
  const approach = plan(world);
  assert.ok(approach.offset_m > 0 && approach.bumper_to_stop_m > 0, "still behind, the ambulance leaves room to steer");
  ev.x += 7;
  ev.path.s += 7;
  while (world.t < 300 && buildSnapshot(world).intersection?.signal !== "green") world.t++;
  assert.equal(buildSnapshot(world).intersection?.signal, "green");
  assert.equal(world.evCalls.get(ev.id)?.lead, false);
  const start = ego.x;
  const { touched } = await drivePullOver(world, 3, { obstacles: [ev], margin: 0.1 });
  assert.equal(touched, false, "the rear corner stays clear of the passing ambulance");
  assert.equal(ego.x, start, "hold the line while the ambulance is alongside");
  assert.equal(world.violations.failed_to_yield, 0);
  ego.v = 0.2;
  assert.equal(plan(world).stop_s_route, approach.stop_s_route, "a rolling car keeps its planned stop");
  ego.v = 0;
  ev.blockedBy = [ego];
  ev.blockedFor = 4;
  auditEmergency(world, world.roadInfo());
  assert.equal(world.evCalls.get(ev.id)?.lead, true);
  assert.equal(plan(world).bumper_to_stop_m, 0, "even an authorized lead waits for the ambulance to clear");
  ev.x += 15;
  ev.path.s += 15;
  assert.equal(plan(world) === null, true, "the hold ends when the ambulance passes");
}

// Stopped exactly where Rules stops for a red light, 0.5 m short of the line: not in the junction.
{
  const { world } = setup({ control: "signal" });
  oncoming(world);
  const em = plan(world);
  assert.ok(em && em.stop_s_route !== null, "a stop is planned");
  assert.equal(em.clearing, false, "stopped at the line, the car is short of the junction, not clearing it");
  assert.ok(em.stop_s_route <= LINE + 1e-6, `it stops behind the line (${(em.stop_s_route - LINE).toFixed(2)} m)`);
  // (and a hair nearer, as the real runs had it by rounding, likewise)
  const near = setup({ control: "signal", front: LINE - 0.5 + 1e-9 }).world;
  oncoming(near);
  const em2 = plan(near);
  assert.equal(em2.clearing, false);
  assert.ok(em2.stop_s_route <= LINE + 1e-6, "and stops behind the line");
}
// A little over a signal's line and still rolling, as a short stop overshoots (Calgary s2-2).
{
  const { world } = setup({ control: "signal", front: LINE + 0.26, v: 0.43 });
  oncoming(world);
  const em = plan(world);
  assert.equal(em.clearing, false, "a little over the line is still short of the junction");
  assert.ok(em.bumper_to_stop_m < 0.1, "and stops where it is, not further over the line");
}
// Crept past a stop sign's line to look (Mount Pleasant s1-1): it stops short of the junction, using the
// room up to it to pull over.
{
  const { world } = setup({ control: "stop", front: LINE + 1.5, v: 1.5 });
  oncoming(world);
  const em = plan(world);
  assert.equal(em.clearing, false, "crept up to look, it is short of the junction");
  const stopX = -ARM + em.stop_s_route;
  assert.ok(
    stopX <= nodeAt - EV_BOX_M - 0.5 + 1e-6 && stopX <= nodeAt - 3.2 + 1e-6,
    `its front stops out of the box (${(nodeAt - stopX).toFixed(1)} m from the node)`,
  );
  assert.ok(em.bumper_to_stop_m > 0.3, "with room to pull over in");
}
// Stopped at a stop sign whose line is 8.7 m from the node, past the stop 2.5 m short of the crossing street:
// it holds there, not creeping on over the line toward the junction (Kitsilano snow s1-2, which an earlier
// version of this change broke: the creep gave up the line stop without room to pull over).
{
  const line = ARM - 8.7;
  const { world } = setup({ control: "stop", line, front: line - 0.59, crossHalf: 7 });
  oncoming(world);
  const em = plan(world);
  assert.equal(em.clearing, false);
  assert.ok(
    em.stop_s_route <= line - 0.5 + 1e-6,
    `it stops short of its line (${(em.stop_s_route - line).toFixed(2)} m)`,
  );
}
// And at a signal 0.3 m short of its line, past the stop 0.5 m short of it: it holds there.
{
  const { world } = setup({ control: "signal", front: LINE - 0.3 });
  oncoming(world);
  const em = plan(world);
  assert.equal(em.clearing, false);
  assert.ok(
    em.bumper_to_stop_m < 0.05 && em.stop_s_route <= LINE,
    `it holds where it is (${em.bumper_to_stop_m.toFixed(2)} m)`,
  );
}
// Moving off over its line on a green (Kitsilano city fog s1-10, 2.4 m/s, 0.1 m over: stopping there left it in
// the lane over the line) it is on its way through, and clears the junction as before; at a red it holds.
for (const light of ["green", "red"]) {
  const { world } = setup({ control: "signal", front: LINE + 0.1, v: 2.42 });
  oncoming(world);
  let t = 0;
  while (t < 200 && buildSnapshot(world).intersection?.signal !== light) world.t = ++t;
  assert.equal(buildSnapshot(world).intersection?.signal, light, `the light shows ${light}`);
  world.evYield = null;
  assert.equal(plan(world).clearing, light === "green", `moving off over the line at ${light}`);
}
// Coming up past the line at speed is still clearing the junction, as before.
{
  const { world } = setup({ control: "signal", front: LINE - 0.3, v: 8 });
  oncoming(world);
  assert.equal(plan(world).clearing, true, "at 8 m/s over the line it clears the junction");
}
// The approach lane misses the junction node by 1.6 m. The bumper is 8.6 m from the node's
// projection, but 8.75 m from the node itself. There is room to brake before entering its box.
for (const [apart, clearing] of [
  [8.6, false],
  [7.6, true],
]) {
  const { world } = setup({ line: ARM - 7.5, front: ARM - apart, crossHalf: 7, v: 1 });
  while (world.t < 200 && buildSnapshot(world).intersection?.signal !== "red") world.t++;
  assert.equal(buildSnapshot(world).intersection?.signal, "red");
  ambulance(world, 1.6, -75, Math.PI / 2, 8, [
    [1.6, -ARM],
    [1.6, ARM],
  ]);
  const em = plan(world);
  assert.equal(em.clearing, clearing, `front ${Math.hypot(apart, 1.6).toFixed(2)} m from the node`);
  if (!clearing) assert.ok(em.stop_s_route < ARM - 7.5, "stop before the line for the crossing ambulance");
}

// What a model is told, standing 5 m short of a red light when the siren comes (Jev's Kitsilano city s1-2, s1-5 and
// s1-7, 3 December 2026): to pull over, which is driving, not to hold still for the light, and near its stop not
// that it has pulled over until it has moved to the side.
{
  const told = (front, lateral, queued = false) => {
    const { world } = setup({ control: "signal", front, lateral });
    oncoming(world);
    if (queued)
      world.npcs.push(Object.assign(new Vehicle(world.ego.x + CAR.length + 2.8, world.ego.y, 0, 0), { id: "q" }));
    while (world.t < 200 && buildSnapshot(world).intersection?.signal !== "red") world.t++;
    world.evYield = null;
    const snap = buildSnapshot(world);
    assert.equal(snap.intersection?.signal, "red", "the stopped driver faces a red light");
    const { motion } = buildQuestions(snap, simulateAll(sampleCandidates(snap, world), snap, world).eligible).questions;
    return { text: motion.instructions, drive: motion.criteria.drive, stop: motion.criteria.stop, snap };
  };
  const HELD = "the car has pulled over where it stops for it";
  for (const front of [LINE - 5, LINE - 2.2]) {
    const standing = told(front, 0);
    assert.ok(standing.snap.emergency.bumper_to_stop_m >= 1, "it has room to pull over");
    assert.ok(standing.text.includes("The car has not pulled over yet: pull over"), standing.text);
    assert.ok(!standing.text.includes("The car has pulled over"), standing.text);
    assert.ok(standing.drive.includes("Pulling over for an emergency vehicle (`pull_over`) is driving too"));
    assert.equal(standing.stop.includes(HELD), standing.snap.emergency.bumper_to_stop_m >= 2, standing.stop);
  }
  // once it has moved to the side, it holds still there
  const over = told(LINE - 2.2, told(LINE - 2.2, 0).snap.emergency.offset_m);
  assert.ok(over.text.includes("The car has pulled over: hold still"), over.text);
  assert.ok(!over.drive.includes("Pulling over for an emergency vehicle"));
  assert.ok(over.stop.includes(HELD), over.stop);
  // and one queued behind a stopped car has no room to
  const queued = told(LINE - 12, 0, true);
  assert.ok(queued.snap.emergency.bumper_to_stop_m >= 1 && queued.snap.following, "it is queued short of its stop");
  assert.ok(!queued.drive.includes("Pulling over for an emergency vehicle"));
}

// The junction's node where the polyline has it, not 7 m on by summed edge lengths (Montréal s1-2).
{
  // A comfortable stop at 151.3 m would run past both the real and the drifted box.
  const { world } = setup({ control: null, drift: 7, front: 130, v: 8 });
  assert.ok(world.route.edgeStarts[1] - world.route.laneEdgeStarts()[1] > 6, "the summed lengths run past the node");
  oncoming(world);
  const em = plan(world);
  assert.equal(em.clearing, false);
  assert.ok(Math.abs(em.stop_s_route - 141.5) < 1e-6, `stop 8.5 m before the node, got ${em.stop_s_route} m`);
}

// The audit: stopped a little over a signal's line, or still rolling to that stop, when the siren arrives, holding
// the line stop as the vehicle goes by is yielding; well over it, with room to pull over, it is not.
function auditPass(front, v, settle) {
  const { world } = setup({ control: "signal", front, v });
  const ev = ambulance(world, world.ego.x + 70, 1.6, Math.PI, 4, [
    [ARM, 1.6],
    [-ARM, 1.6],
  ]);
  auditEmergency(world, world.roadInfo());
  if (settle) {
    world.ego.x += settle;
    world.ego.v = 0;
    world.t = 1;
    auditEmergency(world, world.roadInfo());
  }
  return pass(world, ev, ARM);
}
assert.equal(auditPass(LINE + 0.4, 0, 0), 0, "stopped 0.4 m over the line at the call, holding it is yielding");
assert.equal(
  auditPass(LINE + 0.26, 0.43, 0.03),
  0,
  "rolling the last centimetres of a stop 0.26 m over the line, likewise",
);
assert.equal(auditPass(LINE + 2.5, 0, 0), 1, "2.5 m over the line is not a line stop: it had room to pull over");

// The audit: queued behind a stopped car when the siren arrives, then the queue moves up and stops again
// (Kitsilano snow s1-4: 1.6 m, to a red light, 3.5 s after it moved). Stopped in it again within the time a
// release leaves to pull over, and having moved up a car's length or less, the car is as boxed in as before.
function queuePass(moveUp, requeueAt) {
  const { world } = setup({ control: null, front: 60 });
  const ev = ambulance(world, world.ego.x + 70, 1.6, Math.PI, 4, [
    [ARM, 1.6],
    [-ARM, 1.6],
  ]);
  const lead = Object.assign(new Vehicle(world.ego.x + world.ego.spec.length + 2.8, world.ego.y, 0, 0), {
    id: "queue",
  });
  world.npcs.push(lead);
  auditEmergency(world, world.roadInfo());
  // (the queue moves off, and the car after it)
  lead.v = 1.5;
  world.t = 1;
  auditEmergency(world, world.roadInfo());
  lead.x += moveUp;
  world.ego.x += moveUp;
  world.ego.v = 0.5;
  world.t = requeueAt - 0.5;
  auditEmergency(world, world.roadInfo());
  lead.v = 0;
  world.ego.v = 0;
  world.t = requeueAt;
  auditEmergency(world, world.roadInfo());
  return pass(world, ev, ARM);
}
assert.equal(queuePass(1.6, 4.5), 0, "moved up 1.6 m with the queue and stopped in it again: still queued");
assert.equal(queuePass(12, 4.5), 1, "moved up 12 m: it had the room to pull over");
assert.equal(
  queuePass(1.6, 6),
  1,
  "stopped in it again only after the time a release leaves: it had that time to pull over",
);
// Still standing in the queue it was in at the call, the car is not what holds up a vehicle that has found a way
// past the queue's front but not past the car (Kitsilano snow s1-9, a fire truck coming the other way).
for (const queuedAtCall of [true, false]) {
  const { world } = setup({ control: null, front: 60, v: queuedAtCall ? 0 : 3 });
  const ev = ambulance(world, world.ego.x + 25, -0.7, Math.PI, 0, [
    [ARM, 1.6],
    [-ARM, 1.6],
  ]);
  world.npcs.push(
    Object.assign(new Vehicle(world.ego.x + world.ego.spec.length + 2.8, world.ego.y, 0, 0), { id: "queue" }),
  );
  auditEmergency(world, world.roadInfo());
  world.ego.v = 0;
  world.t = 7;
  ev.blockedBy = [world.ego];
  ev.blockedFor = 7;
  auditEmergency(world, world.roadInfo());
  assert.equal(
    world.violations.failed_to_yield,
    queuedAtCall ? 0 : 1,
    queuedAtCall ? "held in its queue, it is not the cause" : "a car that came up to the queue after the call still is",
  );
}

// The forward sims: an ambulance coming the other way, still angled across the road from its turn into the
// street, is not predicted to drive into a car stopped at the kerb (Kitsilano snow s1-4).
{
  const { world } = setup({ control: null, front: 60 });
  const ev = ambulance(world, world.ego.x + 18, 1.6, Math.PI + 0.5, 4, [
    [ARM, 1.6],
    [-ARM, 1.6],
  ]);
  const snap = buildSnapshot(world);
  assert.ok(snap.emergency, "the ambulance calls on the car");
  const candidates = sampleCandidates(snap, world);
  simulateAll(candidates, snap, world);
  const hit = candidates.filter((c) => c.sim?.collision?.id === "ambulance").map((c) => c.id);
  assert.equal(hit.length, 0, `no candidate is predicted to be run into by the ambulance (${hit.join(", ")})`);
  assert.ok(
    candidates.some((c) => c.id === "pull_over" && c.eligible),
    "pulling over stays eligible",
  );
  // (the same vehicle with its siren off is ordinary traffic, predicted straight on along its heading)
  ev.siren = false;
  const snap2 = buildSnapshot(world),
    plain = sampleCandidates(snap2, world);
  simulateAll(plain, snap2, world);
  assert.ok(
    plain.some((c) => c.sim?.collision?.id === "ambulance"),
    "ordinary traffic on that heading is still predicted to hit",
  );
}
// ...but its body is still where it is: one stopped in the car's lane ahead is still in the way.
{
  const { world } = setup({ control: null, front: 60, v: 8 });
  ambulance(world, world.ego.x + 12, -1.6, Math.PI, 0, [
    [ARM, 1.6],
    [-ARM, 1.6],
  ]);
  const snap = buildSnapshot(world),
    candidates = sampleCandidates(snap, world);
  simulateAll(candidates, snap, world);
  const pull = candidates.find((c) => c.id === "pull_over");
  assert.ok(pull, "pulling over is offered");
  assert.equal(
    pull.sim?.collision?.id,
    "ambulance",
    "pulling over at speed is predicted into the ambulance standing in the lane",
  );
}
process.exit(0);
