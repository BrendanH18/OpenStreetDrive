import assert, { assertFields } from "./safe_assert.mjs";
import { fixtureMap } from "./drive_lab_maps.mjs";
import { signalPack, signalRoutes } from "./junction_fixtures.mjs";
import { driveThrough, redTurn } from "./junction_drives.mjs";
import { pedestrian, trackEntry } from "./red_turn_fixtures.mjs";
const { MapData } = await import("../static/js/map/mapdata.js");
const { routeFromLanes } = await import("../static/js/demo/routing.js");
const { CAR } = await import("../static/js/sim/vehicle.js");
const { phaseOf, StopMemory } = await import("../static/js/sim/signals.js");
const { stepWorld } = await import("../static/js/sim/step.js");
const { buildSnapshot } = await import("../static/js/brain/sensors.js");
const { decide } = await import("./drive_checks.mjs");
const { toJevState, buildQuestions, situationClauses } = await import("../static/js/brain/state.js");
const { buildLlmPrompt } = await import("../static/js/brain/llm-prompt.js");
const { RulesBrain } = await import("../static/js/brain/rules.js");
const { NpcFleet, NpcPath } = await import("../static/js/sim/npc.js");
const { CHALLENGES } = await import("../static/js/lab/challenges.js");
const { evaluateChallenge } = await import("../static/js/lab/evaluation.js");
const { rng } = await import("../static/js/common.js");

// The driven approach from the west and the exit to the north are marked one-way below.
// Traffic from the right comes from the south. The stop lines are 8 m before the centre.
const ARM = 150,
  LINE = ARM - 8,
  HALF = 1.6;
const FRONT = CAR.length - CAR.rearOverhang;
// On a two-lane one-way approach, lane 0 is on the left and lane 1 on the right.
function junction({ arms, buildings = [], westLanes = 1 } = {}) {
  const pack = signalPack(ARM, LINE, { arms, westLanes });
  const map = new MapData({ ...pack, bbox: [-75.71, 45.4, -75.68, 45.42], buildings });
  return { map, routeData: signalRoutes(map, ARM, westLanes === 2 ? 1 : 0) };
}
const { map, routeData } = junction();
map.edges.get("w_in").oneway = true;
map.edges.get("n_out").oneway = true;
const STRAIGHT = routeData("e_out", null),
  LEFT = routeData("n_out", "left");
const AT_LINE = -8 - 0.8 - FRONT; // rear axle with the front bumper 0.8 m short of the line
const { car, setup, passesLine } = redTurn(map, LEFT, AT_LINE, HALF, { leftOnRed: true });

const { leftOnRedAllowed, leftOnRedRegion } = await import("../static/js/sim/left-on-red.js");
for (const box of [
  [-123.17, 49.26, -123.15, 49.27],
  [-123.38, 48.42, -123.36, 48.44],
  [-114.087, 51.034, -114.063, 51.045],
  [-106.7, 52.12, -106.6, 52.14],
  [-97.15, 49.892, -97.131, 49.903],
  [-75.71, 45.4, -75.68, 45.42],
  [-63.59, 44.64, -63.57, 44.66],
])
  assert.equal(leftOnRedRegion(box), true, String(box));
assert.equal(leftOnRedRegion([0, 0, 1, 1]), false);
assert.equal(leftOnRedRegion([-75.75, 45.45, -75.7, 45.5]), false, "Gatineau must not inherit Ottawa eligibility");
const ready = () => decide(setup({ stopped: true }));
assert.equal(ready().snap.intersection.left_on_red?.go, true);
assert.equal(decide(setup()).snap.intersection.left_on_red?.go, false);
assert.equal(decide(setup({ stopped: true })).snap.intersection.right_on_red, null);
for (const id of ["w_in", "n_out"]) {
  map.edges.get(id).oneway = false;
  assert.equal(ready().snap.intersection.left_on_red, undefined);
  map.edges.get(id).oneway = true;
}
for (const bbox of [
  [-73.59, 45.51, -73.57, 45.53],
  [-71.24, 46.8, -71.21, 46.82],
]) {
  const prior = map.routingBbox;
  map.routingBbox = bbox;
  assert.equal(ready().snap.intersection.left_on_red, undefined);
  map.routingBbox = prior;
}
map.edges.get("w_in").control.no_left_on_red = true;
assert.equal(ready().snap.intersection.left_on_red, undefined);
map.edges.get("w_in").control.no_left_on_red = false;
const off = setup({ stopped: true });
off.leftOnRed = false;
assert.equal(decide(off).snap.intersection.left_on_red, undefined);
assert.equal(off.leftOnRedSeen, false);
const pedWorld = setup({ stopped: true });
pedestrian(pedWorld, { crossing: true });
assert.equal(decide(pedWorld).snap.intersection.left_on_red?.wait_for?.kind, "pedestrian");
const approaching = car("from_right", HALF, -45, Math.PI / 2, 11);
assert.equal(decide(setup({ stopped: true, npcs: [approaching] })).snap.intersection.left_on_red?.go, false);
assert.equal(passesLine(decide(setup({ x: -40, v: 8 }))), false, "no candidate crosses before the full stop");
assert.equal(
  passesLine(decide(setup({ stopped: true, npcs: [approaching] }))),
  false,
  "no candidate crosses into traffic from the right",
);
assert.equal(passesLine(decide(off)), false, "disabled feature never permits crossing red");
const r = ready();
assert.equal(passesLine(r), true, "a safe candidate can cross after stopping");
assert.equal(new RulesBrain().decideSync(r.snap, r.eligible).motion, "drive");
assert.equal(toJevState(r.snap, r.eligible, {}).intersection.left_on_red.stop_completed, true);
assert.ok(situationClauses(r.snap).some((c) => c.includes("a left turn on red is allowed")));
const state = toJevState(r.snap, r.candidates, {}),
  { questions } = buildQuestions(r.snap, r.eligible);
assert.ok(questions.motion.criteria.stop.includes("the car may turn left on red"));
assert.ok(buildLlmPrompt(r.snap, { state, questions }).messages[0].content.includes("intersection.left_on_red"));

for (const [label, opts, expected] of [
  ["legal", { stopped: true }, 0],
  ["rolling", {}, 1],
  ["stopped 20 m upstream", { stopped: true, x: -8 - FRONT - 20 }, 1],
  ["straight", { stopped: true, route: STRAIGHT }, 1],
]) {
  const w = setup(opts);
  const path = w.route;
  driveThrough(w, path, { seconds: 10 });
  assert.equal(w.violations.red_lights_run, expected, label);
}
{
  const w = setup();
  driveThrough(w, w.route, { speed: 0, seconds: 0.4 });
  driveThrough(w, w.route, { speed: 0.3, seconds: 0.2 });
  driveThrough(w, w.route, { speed: 0, seconds: 0.4 });
  driveThrough(w, w.route, { seconds: 10 });
  assert.equal(w.violations.red_lights_run, 1, "two short pauses separated by rolling do not make a full stop");
}

// No red-only signs here. An ordinary ban starting during the turn must give the
// same verdict whether or not the red-only policy is enabled.
map.restrictions.push({
  from: "w_in",
  to: ["n_out"],
  kind: "no_left_turn",
  condition: { days: [0], start: 540, end: 600 },
});
for (const enabled of [false, true]) {
  const w = setup({ stopped: true });
  w.redTurnSigns = enabled;
  w.clock = { weekday: 0, hour: 8 };
  assert.equal(buildSnapshot(w).intersection.left_on_red?.go, true);
  driveThrough(w, w.route, { seconds: 1 });
  const entry = w.lastSignal?.rightOnRed;
  assert.equal(entry?.turned, false);
  assert.equal(entry.leftExits.join(","), "n_out");
  w.clock.hour = 9;
  assert.equal(leftOnRedAllowed(w, "w_in", "n_out"), false, "a new entry is now prohibited");
  driveThrough(w, w.route, { seconds: 9 });
  assert.equal(entry.turned, true);
  assert.equal(w.violations.red_lights_run, 0, `the ban began after entry, redTurnSigns=${enabled}`);
}
map.restrictions.pop();

for (const id of ["w_in", "n_out"]) {
  map.edges.get(id).oneway = false;
  const w = setup({ stopped: true });
  driveThrough(w, w.route, { seconds: 10 });
  assert.equal(w.violations.red_lights_run, 1, `audit two-way ${id}`);
  map.edges.get(id).oneway = true;
}
const cutOff = setup({ stopped: true, npcs: [car("priority", HALF, -45, Math.PI / 2, 11)] });
driveThrough(cutOff, cutOff.route, { seconds: 10 });
assert.ok(cutOff.violations.failed_to_yield > 0, "audit catches cutting off traffic from the right");
const manual = setup({ stopped: true }),
  manualPath = manual.route;
manual.route = null;
manual.destination = null;
driveThrough(manual, manualPath, { seconds: 10 });
assert.equal(manual.violations.red_lights_run, 0, "manual legal left");

// Split the west approach 10 m before the crossing, with the stop line 8 m
// before that first vertex. The middle edge goes straight and need not be one-way.
{
  const pack = signalPack(ARM, LINE);
  const west = pack.edges.find((e) => e.id === "w_in"),
    signal = pack.intersections[0];
  pack.nodes.push({ id: "near", x: -10, y: 0 });
  signal.vertices.push("near");
  signal.x = -5;
  signal.approaches.find((a) => a.edge === west.id).s_line = LINE - 10;
  west.control.s_line = LINE - 10;
  west.to = "near";
  west.length -= 10;
  west.pts[1] = [-10, 0];
  pack.lanes.find((l) => l.edge === west.id).pts[1] = [-10, -HALF];
  const link = {
    ...pack.edges.find((e) => e.id === "e_out"),
    id: "link",
    from: "near",
    to: "c",
    length: 10,
    pts: [west.pts[1], [0, 0]],
  };
  pack.edges.push(link);
  pack.lanes.push({ edge: link.id, idx: 0, pts: link.pts.map(([x]) => [x, -HALF]) });
  const grouped = new MapData({ ...pack, bbox: map.routingBbox });
  grouped.edges.get("w_in").oneway = grouped.edges.get("n_out").oneway = true;
  const route = (exit) =>
    routeFromLanes(
      grouped,
      ["w_in", "link", exit].map((id) => grouped.lane(id, 0)),
    );
  const { setup: atSignal } = redTurn(grouped, route("n_out"), AT_LINE - 10, HALF, { leftOnRed: true });
  const first = { from: "w_in", to: ["link"] };
  const last = { from: "link", to: ["n_out"] };
  for (const [exit, sign, allowed] of [
    ["n_out", null, true],
    ["n_out", first, false],
    ["n_out", last, false],
    ["s_out", last, true],
  ]) {
    grouped.redTurns = sign ? [sign] : [];
    const w = atSignal({ stopped: true, route: route(exit) });
    w.clock = { weekday: 0, hour: 8 };
    w.redTurnSigns = !!sign;
    const path = w.route;
    const sensed = buildSnapshot(w).intersection;
    const direction = exit === "n_out" ? "left" : "right";
    assert.equal(sensed.turn, direction);
    assert.equal(!!sensed.no_turn_on_red, !allowed);
    assert.equal(!!sensed[`${direction}_on_red`]?.go, allowed);

    const fleet = new NpcFleet(w, { count: 0, bikes: 0 });
    const npc = car("turning", AT_LINE - 10, -HALF, 0, 0, { stopMem: new StopMemory() });
    npc.path = new NpcPath(grouped, rng(2));
    npc.path.start("w_in", 0, LINE - 10 - FRONT - 0.8, [
      ["link", 0],
      [exit, 0],
    ]);
    const approach = npc.path.edges[0];
    npc.stopMem.update(approach.control, 0.8, 0, 1);
    assert.equal(fleet.rightOnRed(npc, approach, 0.8, npc.path.s + FRONT, 1 / 30), allowed);
    w.route = w.destination = null;
    driveThrough(w, path, { seconds: 12 });
    assert.ok(Math.abs(w.ego.y) > 30);
    assert.equal(w.violations.red_lights_run, allowed ? 0 : 1);
  }
  // With the crossing outside the group, the same short link is a straight exit.
  grouped.intersections.get("sig").vertices = ["near"];
  grouped.redTurns = [last];
  const separate = atSignal({ stopped: true });
  separate.redTurnSigns = true;
  const straight = buildSnapshot(separate).intersection;
  assertFields(straight, { turn: "straight", no_turn_on_red: undefined, left_on_red: undefined });
  const separatePath = separate.route;
  separate.route = separate.destination = null;
  driveThrough(separate, separatePath, { seconds: 12 });
  assert.equal(separate.violations.red_lights_run, 1, "a later left cannot legalize going straight on red");
}

// From a two-lane one-way approach, only the leftmost lane may turn left on red.
{
  const two = junction({ westLanes: 2 });
  two.map.edges.get("w_in").oneway = true;
  two.map.edges.get("n_out").oneway = true;
  assert.equal(two.routeData("n_out", "left").polyline[0][1], -1.6, "the default route starts in the right lane");
  assert.equal(two.map.edges.get("n_out").lanes, 1, "only the approach has a second lane");
  // (the wider approach lengthens its green: its own red, with the street from the left on green)
  const red2 = two.map.intersections.get("sig").plan.B.start + 1;
  assert.equal(phaseOf(two.map.intersections.get("sig"), red2).A, "red");
  for (const [label, lane, y, expected] of [
    ["leftmost lane", 0, HALF, 0],
    ["right-hand lane", 1, -HALF, 1],
  ]) {
    const w = setup({ stopped: true, on: two.map, route: two.routeData("n_out", "left", lane), y, t: red2 });
    driveThrough(w, w.route, { seconds: 10 });
    assert.equal(w.violations.red_lights_run, expected, `left on red from the ${label}`);
  }
}
// Scrambles are excluded even when the red is not currently in its all-walk phase.
const { setScrambles } = await import("../static/js/sim/signals.js");
const inter = map.intersections.get("sig");
inter.scramblePlan = { ...inter.plan, scramble: true };
const scrambleWorld = setup({ stopped: true });
setScrambles(true);
assert.equal(decide(scrambleWorld).snap.intersection.left_on_red, undefined);
driveThrough(scrambleWorld, scrambleWorld.route, { seconds: 10 });
assert.equal(scrambleWorld.violations.red_lights_run, 1, "scramble left is a red-light run");
setScrambles(false);
delete inter.scramblePlan;
for (const bbox of [
  [-73.59, 45.51, -73.57, 45.53],
  [-71.24, 46.8, -71.21, 46.82],
]) {
  const prior = map.routingBbox;
  map.routingBbox = bbox;
  const w = setup({ stopped: true });
  driveThrough(w, w.route, { seconds: 10 });
  assert.equal(w.violations.red_lights_run, 1, "Québec left is a red-light run");
  map.routingBbox = prior;
}

{
  const w = setup({ route: null });
  Object.assign(w.ego, { x: 100, y: 100, v: 0 });
  const fleet = new NpcFleet(w, { count: 0, bikes: 0 });
  const n = car("npc", -8 - 30 - FRONT, -HALF, 0, 6, {
    v0: 12,
    driver: { aMax: 1.5, b: 2, s0: 2, T: 1.2, react: 0.5, lcRate: 0 },
    stopMem: new StopMemory(),
    frozen: 0,
    waiting: 0,
  });
  n.path = new NpcPath(map, rng(2));
  n.path.start("w_in", 0, LINE - 30 - FRONT, [["n_out", 0]]);
  fleet.vehicles.push(n);
  const entry = trackEntry(inter, "A", 60);
  for (let i = 0; i < 22 * 60 && n.y < 20; i++) {
    fleet.step(1 / 60);
    w.t += 1 / 60;
    entry.sample(w.t, n.v, LINE - ARM - n.front[0]);
  }
  assert.ok(n.y > 20, "NPC turned left");
  assert.equal(entry.light, "red", "NPC crossed the line on red");
  assert.ok(entry.stoppedFor >= 0.7, `NPC held stop for ${entry.stoppedFor.toFixed(3)} s`);
}
const challenge = CHALLENGES.find((c) => c.id === "left-on-red");
const calgary = fixtureMap("a53c5bcf6438.v7.pack.json");
const arenaResults = [];
for (const brain of ["rules", "cautious"]) {
  const result = await evaluateChallenge(calgary, challenge, { brain });
  arenaResults.push(result);
  assert.equal(result.pass, true, JSON.stringify({ brain, status: result.report?.status, failures: result.failures }));
  console.log(`✓ Left on red challenge passes with ${brain} in ${result.time_s} s`);
}
const { setupChallenge } = await import("../static/js/lab/evaluation.js");
for (const brain of ["rules", "cautious"]) {
  const ctx = setupChallenge(calgary, challenge, { brain });
  const w = ctx.world,
    path = w.route;
  const { sRoute, control } = path.controls.find((c) => c.edge === "e594");
  const entry = trackEntry(calgary.intersections.get(control.id), control.group, 60);
  let audited = false;
  for (let k = 0; k < 60 * 65 && w.route; k++) {
    const before = w.egoStop.completed;
    stepWorld(ctx, 1 / 60, w.t * 1000);
    if (ctx.autopilot.firing) await ctx.autopilot.firing;
    if (entry.light === null) entry.sample(w.t, w.ego.v, sRoute - path.project(...w.ego.front, path.hint).s);
    if (!audited && w.lastSignal?.rightOnRed) {
      audited = true;
      assert.equal(before, true, `${brain} full stop before crossing`);
      assert.equal(w.lastSignal.rightOnRed.edge, "e594");
    }
  }
  ctx.autopilot.setEnabled(false);
  assert.equal(audited, true, `${brain} turn recorded at the signal`);
  assert.equal(entry.light, "red", `${brain} crossed on red`);
  assert.ok(entry.stoppedFor >= 0.7, `${brain} held stop for ${entry.stoppedFor.toFixed(3)} s`);
  console.log(`✓ ${brain} crosses on red after a ${entry.stoppedFor.toFixed(2)} s full stop`);
}
const { validateEvaluation, EVALUATION_SCHEMA } = await import("../static/js/lab/history.js");
const { CHALLENGE_VERSION } = await import("../static/js/lab/challenges.js");
const saved = validateEvaluation({
  schema: EVALUATION_SCHEMA,
  challenge_version: CHALLENGE_VERSION,
  created_at: new Date().toISOString(),
  status: "complete",
  results: arenaResults,
});
console.log(
  `Arena history: two runs each for Rules and cautious add ${(((JSON.stringify(saved.results).length * 4) / (9 * 1024 * 1024)) * 100).toFixed(2)}% of the 9 MB cap`,
);
process.exit(0);
