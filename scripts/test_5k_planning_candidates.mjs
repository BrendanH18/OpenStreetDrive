import assert, { assertFields } from "./safe_assert.mjs";
import { assertCandidateBatch, assertPrediction } from "../static/js/brain/candidate-validation.js";
import { HORIZON_S, SIM_DT, sampleCandidates, simulateAll, speedVsTarget } from "../static/js/brain/candidates.js";
import { buildQuestions, needsMotionQuestion, toJevState } from "../static/js/brain/state.js";
import { buildSnapshot } from "../static/js/brain/sensors.js";
import { TrafficVehicle } from "../static/js/sim/traffic-vehicle.js";
import { BUS } from "../static/js/sim/vehicle.js";
import { crossingPedestrian } from "../static/tests/jev-fixtures.js";
import { planningDrive } from "./drive_setup.mjs";

const candidate = (fields) => ({ id: "merge_left", law: { kind: "lane", vTarget: 5, ...fields } });
const shift = { from: -1, start: 5, len: 10 };
const detour = { from: -1, full: 6, back: 6, to: 10, shift: -2 };
const turnaround = {
  kind: "turnaround",
  vTarget: 2,
  id: "uturn@31",
  phase: "forward",
  sTurn: 31,
  psiOut: Math.PI,
  side: 1,
  outLo: 4,
  outHi: 8,
  legs: 0,
  travelled: 0,
};
const parking = {
  kind: "park",
  mode: "in",
  vTarget: 0,
  phase: "align",
  id: "bay",
  ox: 10,
  oy: 20,
  h: Math.PI / 2,
  kerbW: 2,
  R: 5.8,
  phi1: 0.5,
  backU: 12,
  frontU: 17,
  goalU: 14,
  goalW: 2,
  startU: 20,
  legs: 0,
  travelled: 0,
};
const pullOut = { ...parking, mode: "out", phase: "out_wait", laneW: -1, startW: 1.1, endU: 19 };
const prediction = {
  max_accel: 1.5,
  max_decel: 2,
  max_lateral_accel: 1.2,
  min_clearance_m: Infinity,
  end_speed: -0.3,
  progress_m: -1,
  lane_err_end: -0.5,
  heading_err_deg: -4,
  min_gap_m: Infinity,
  off_road_fraction: 0,
  end: [0, 7],
};

assert.throws(() => assertCandidateBatch({}), /batch must be an array/);
assert.throws(() => assertCandidateBatch(Array(1)), /index 0 needs an id/);
assert.throws(() => assertCandidateBatch([{ id: " " }]), /index 0 needs an id/);
assert.throws(() => assertCandidateBatch([candidate(), candidate()]), /Duplicate candidate id: merge_left/);
assert.throws(() => assertCandidateBatch([{ id: "empty", law: [] }]), /empty has invalid law$/);
assert.throws(() => assertCandidateBatch([{ ...candidate(), laneUntil: -Infinity }]), /laneUntil/);
assert.throws(() => assertCandidateBatch([{ ...candidate(), laneTarget: -2 }]), /laneTarget/);
assert.doesNotThrow(() => assertCandidateBatch([{ ...candidate(), laneUntil: Infinity, laneTarget: 0 }]));

for (const [law, error] of [
  [{ kind: "constructor" }, /law.kind/],
  [{ vTarget: -1 }, /law.vTarget/],
  [{ kind: "steer", steer: Infinity }, /law.steer/],
  [{ kind: "reverse", target: [12, NaN] }, /law.target/],
  [{ offset: Infinity }, /law.offset/],
  [{ center: "0" }, /law.center/],
  [{ lane: 0.5 }, /law.lane$/],
  [{ laneIdx: -1 }, /law.laneIdx/],
  [{ s0: NaN }, /law.s0/],
  [{ stopAt: "2" }, /law.stopAt$/],
  [{ stopAtRoute: Infinity }, /law.stopAtRoute/],
  [{ stopDecel: -2 }, /law.stopDecel/],
  [{ stopReaction: -0.02 }, /law.stopReaction/],
  [{ shift: true }, /law.shift$/],
  [{ shift: { ...shift, from: NaN } }, /law.shift.from/],
  [{ shift: { ...shift, start: Infinity } }, /law.shift.start/],
  [{ shift: { ...shift, len: 0 } }, /law.shift.len/],
  [{ detour: 4 }, /law.detour$/],
  [{ detour: { ...detour, from: Infinity } }, /law.detour bounds/],
  [{ detour: { ...detour, to: 5 } }, /law.detour order/],
  [{ detour: { ...detour, shift: NaN } }, /law.detour.shift/],
  [{ slowTo: { from: 1, to: 2, mps: 2 } }, /law.slowTo$/],
  [{ slowTo: [null] }, /law.slowTo\[0\]$/],
  [{ slowTo: [{ from: 8, to: 1, mps: 0 }] }, /law.slowTo\[0\] bounds/],
  [{ slowTo: [{ from: 1, to: 8, mps: -1 }] }, /law.slowTo\[0\].mps/],
  [{ ...turnaround, id: "" }, /law.id/],
  [{ ...turnaround, phase: "paused" }, /law.phase/],
  [{ ...turnaround, sTurn: NaN }, /law.sTurn/],
  [{ ...turnaround, psiOut: Infinity }, /law.psiOut/],
  [{ ...turnaround, side: 0 }, /law.side/],
  [{ ...turnaround, outLo: -1 }, /law.outLo/],
  [{ ...turnaround, outHi: 8.4 }, /law.outHi$/],
  [{ ...turnaround, outHi: 4 }, /law.outHi range/],
  [{ ...turnaround, legs: 1.5 }, /law.legs/],
  [{ ...turnaround, travelled: -1 }, /law.travelled/],
  [{ ...parking, mode: "__proto__" }, /law.mode/],
  [{ ...parking, phase: "out_wait" }, /law.phase/],
  [{ ...parking, ox: Infinity }, /law.ox/],
  [{ ...parking, oy: NaN }, /law.oy/],
  [{ ...parking, h: "east" }, /law.h/],
  [{ ...parking, kerbW: Infinity }, /law.kerbW/],
  [{ ...parking, R: 0 }, /law.R/],
  [{ ...parking, phi1: -1 }, /law.phi1/],
  [{ ...parking, backU: NaN }, /law.backU/],
  [{ ...parking, frontU: Infinity }, /law.frontU/],
  [{ ...parking, frontU: 10 }, /law parking bounds/],
  [{ ...parking, goalW: NaN }, /law parking goal/],
  [{ ...parking, startU: Infinity }, /law.startU/],
  [{ ...pullOut, startW: false }, /law pull-out lateral frame/],
  [{ ...pullOut, endU: NaN }, /law.endU/],
]) {
  assert.throws(() => assertCandidateBatch([candidate(law)]), error, error.toString());
}
for (const law of [
  { shift, detour, offset: -2, stopAt: -1, stopAtRoute: -1 },
  { shift: null, detour: null, stopAt: null, slowTo: [] },
  { kind: "steer", steer: -0.3, vTarget: 0 },
  { kind: "reverse", target: null },
  { kind: "reverse", target: [-2, 0] },
  { kind: "hard_brake", vTarget: undefined },
  { ...turnaround, phase: "stuck" },
  { ...parking, phase: "parked" },
  { ...pullOut, phase: "done" },
  { slowTo: [{ from: -2, to: 3, mps: 0 }] },
]) {
  assert.doesNotThrow(() => assertCandidateBatch([candidate(law)]));
}
assert.doesNotThrow(() => assertPrediction({ id: "valid_reverse", sim: prediction }));
assert.throws(() => assertPrediction({ id: "absent" }), /absent has invalid prediction sim$/);
for (const [field, value] of [
  ["max_accel", -1],
  ["max_decel", Infinity],
  ["max_lateral_accel", "0"],
  ["min_clearance_m", -Infinity],
  ["end_speed", NaN],
  ["progress_m", Infinity],
  ["lane_err_end", null],
  ["heading_err_deg", NaN],
  ["min_gap_m", "unknown"],
  ["off_road_fraction", -0.1],
  ["off_road_fraction", 1.1],
  ["end", [10]],
]) {
  assert.throws(
    () => assertPrediction({ id: "named_candidate", sim: { ...prediction, [field]: value } }),
    new RegExp(`named_candidate has invalid prediction sim\\.${field}`),
  );
}

const road = planningDrive(60, 110, 5);
// A car pulling away on a converging approach reaches the nudge before we can pass it.
// Coasting at the same initial speed or accelerating in parallel leaves the nudge clear.
for (const side of [-1, 1]) {
  const merging = road.at(15, 10);
  const car = new TrafficVehicle(30, -side * 3.5, (side * Math.PI) / 9, 0.5);
  car.id = "joining";
  merging.npcs.push(car);
  const nudge = candidate({ offset: -side * 0.5, vTarget: 11 });
  const brake = { id: "hard_brake", law: { kind: "hard_brake", offset: 0 } };
  const predict = () => simulateAll([nudge, brake], buildSnapshot(merging), merging);
  predict();
  assert.equal(nudge.eligible, true);
  car.ax = car.a = 2;
  predict();
  assert.equal(nudge.sim.collision?.id, car.id);
  assert.equal(nudge.reject, "collision");
  assert.equal(brake.eligible, true);
  car.psi = 0;
  predict();
  assert.equal(nudge.eligible, true);
}

const world = road.at(15, 5);
const snap = buildSnapshot(world);
const options = sampleCandidates(snap, world);
assert.equal(options.at(-1).id, "hard_brake");
assert.equal(options.length, new Set(options.map((c) => c.id)).size);
// Off centre near the destination, seven speeds and eight nudges already fill the slots before the brake.
// Both stops displace extra speeds without losing a line. With room, preserve every speed in order.
const busy = road.at(80, 5);
busy.ego.y = 0.6;
busy.crowd.list.push(crossingPedestrian(98));
const busySnap = buildSnapshot(busy);
const crowded = sampleCandidates(busySnap, busy);
assert.equal(crowded.length, 16);
assert.deepEqual(
  crowded.slice(0, 2).map((c) => c.id),
  ["stop_for_pedestrian", "stop_at_destination"],
);
const nudges = (list) => list.filter((c) => c.law.kind === "lane" && c.law.offset).map((c) => c.law.offset);
assert.deepEqual(nudges(crowded), [-0.5, -0.5, 0.5, 0.5, -1, 1]);
assert.equal(crowded.at(-1).id, "hard_brake");
const roomy = sampleCandidates({ ...busySnap, pedestrian: null, nav: null }, busy);
assert.deepEqual(nudges(roomy), [-0.5, -0.5, 0.5, 0.5, -1, -1, 1, 1]);
const passing = { go: true, going: true, beside: true, limit_mps: 5, detour };
const committed = sampleCandidates({ ...busySnap, cyclist_pass: passing }, busy);
assert.deepEqual(
  committed.map((c) => c.id),
  ["pass_cyclist", "hard_brake"],
);
assert.ok(committed.every((c) => c.law.detour === detour));

// A bus stops with its nose half a metre from the lane's centre. Only a full metre shift clears it.
// The first speed for that line switches from target to hold as the target drops below our speed.
for (const side of [-1, 1]) {
  const approach = road.at(80, 5);
  approach.ego.y = -side * 0.6;
  approach.crowd.list.push(crossingPedestrian(108));
  const bus = new TrafficVehicle(87, side * (BUS.length - BUS.rearOverhang + 0.5), (-side * Math.PI) / 2, 0, BUS);
  bus.id = "crossing_bus";
  bus.kind = BUS.kind;
  approach.npcs.push(bus);
  const view = buildSnapshot(approach);
  const slowing = { ...view, target: { ...view.target, v: 4 } };
  for (const scene of [view, slowing]) {
    const choices = sampleCandidates(scene, approach);
    const { eligible } = simulateAll(choices, scene, approach);
    assert.equal(choices.at(-1).sim.collision?.id, bus.id);
    assert.equal(eligible.length, 1);
    assert.equal(eligible[0].law.offset, side);
    assert.ok(eligible[0].id.endsWith(scene === view ? "_target" : "_hold"));
  }
}
const cap = { speed_mps: 2, stop: false };
const amber = sampleCandidates({ ...snap, amber_clear: cap }, world);
assert.ok(amber.some((c) => c.law.kind === "lane"));
assert.ok(amber.every((c) => c.law.vTarget === undefined || c.law.vTarget <= cap.speed_mps));
assert.equal(simulateAll([], snap, world).eligible.length, 0);
assert.throws(() => simulateAll([candidate({ vTarget: NaN })], snap, world), /merge_left has invalid law.vTarget/);
assert.throws(() => simulateAll([options[0], options[0]], snap, world), /Duplicate candidate id/);
assert.equal(options[0].sim, undefined);
const sim = simulateAll(options, snap, world);
assert.equal(sim.mustStop, false);
assert.ok(sim.eligible.length > 1);
const c = sim.eligible[0];
assert.equal(c.trace.length, Math.round(HORIZON_S / SIM_DT) + 1);
assert.equal(c.trace[0][0], world.ego.x);
assert.equal(c.trace.at(-1)[0], c.sim.end[0]);
assert.equal(c.trace.at(-1)[1], c.sim.end[1]);
assert.equal(c.sim.static_collision, null);
assert.equal(c.sim.crosses_stop_line, false);
assert.equal(c.sim.min_gap_m, Infinity);
assert.equal(c.sim.min_clearance_m, Infinity);
assert.equal(c.sim.off_road_fraction, 0);
assert.equal(c.sim.stays_on_road, true);
assert.equal(c.sim.stays_in_lane, true);
assertFields(world.ego, { x: 15, v: 5 });
const state = toJevState({ ...snap, traffic: undefined }, options);
assert.equal(Object.hasOwn(state, "traffic"), false);
assert.equal(Object.hasOwn(state, "rejected"), false);
assert.equal(state.candidates.map((x) => x.id).join(), sim.eligible.map((x) => x.id).join());
assert.equal(needsMotionQuestion({ traffic: undefined }), false);
const named = { ...c, id: "__proto__" };
const { questions } = buildQuestions(snap, [c, named]);
assert.equal(Object.hasOwn(questions.vector.criteria, "__proto__"), true);
assert.match(Object.getOwnPropertyDescriptor(questions.vector.criteria, "__proto__").value, /m, clear/);
assert.equal(Object.getPrototypeOf(questions.vector.criteria) === Object.prototype, true);
const single = buildQuestions(snap, [named]);
assert.equal(Object.getOwnPropertyDescriptor(single.local.vector.probabilities, "__proto__").value, 1);
const cyclist = toJevState({ ...snap, cyclist_pass: { possible: false, why: "constructor", speed: 1 } }, []);
assert.equal(cyclist.cyclist_pass.pass, "not here: the passing conditions are not met");
const known = toJevState({ ...snap, cyclist_pass: { possible: false, why: "junction", speed: 1 } }, []);
assert.match(known.cyclist_pass.pass, /junction ahead/);
assert.equal(speedVsTarget(0, 0), "at target");
assert.equal(speedVsTarget(0.05, 4), "stopped");
assert.equal(speedVsTarget(0.06, 4), "below target");
assert.equal(speedVsTarget(4.6, 4), "above target");
process.exit(0);
